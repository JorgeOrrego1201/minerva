---
name: minerva-backend
description: Backend Rust de Minerva y su contrato con TypeScript. Usar al crear o cambiar un comando Tauri (IPC), una tabla, columna o migración SQLite, un ajuste de Preferencias, la búsqueda FTS5, el cifrado de notas, los adjuntos, los snapshots o las copias de seguridad.
---

# Backend, base de datos e IPC

Archivos: `src-tauri/src/{lib,commands,crypto,backup,startup_error}.rs`, `src-tauri/src/db/{mod,models}.rs`, `src/api.ts`, `src/types.ts`.

`commands.rs` es una capa fina: la lógica y la validación viven en métodos de `Database` (`db/mod.rs`), que se pueden probar sin Tauri. Todo devuelve `Result<T, String>` con el error en español, porque ese texto llega tal cual al toast del usuario.

## Añadir un comando IPC

1. Struct en `db/models.rs` con `#[serde(rename_all = "camelCase")]`.
2. Método en `impl Database` y prueba en `mod tests`.
3. `#[tauri::command]` en `commands.rs`.
4. Registro en `generate_handler![]` de `lib.rs`. Si se olvida, compila igual y falla al invocarlo.
5. Tipo espejo en `src/types.ts` y método en `src/api.ts`, **con rama `if (!isTauri())`** sobre `mockStore` para que la UI siga funcionando en el navegador.

- Los argumentos se escriben `snake_case` en Rust y `camelCase` en `invoke`. Los `Option` se envían como `null`, no `undefined`.
- Un comando síncrono se ejecuta en el hilo principal y congela la ventana. Si es pesado, hazlo `async` y ejecuta el trabajo con `blocking(move || ...)`: `async` por sí solo ocupa un hilo del runtime.
- Mientras un método tiene la conexión, los comandos síncronos esperan y la ventana también. Para una lectura larga, abre otra conexión, como `copy_to`.
- Las listas usan `NoteSummary`. `map_summary` y `summarizeNote` (`src/utils/noteSummary.ts`) deben dar lo mismo; las etiquetas se comprueban con `tags.fixtures.json`.
- Los comandos propios no necesitan permisos; los de plugins sí, en `capabilities/default.json`, que solo cubre la ventana `main`.

## El mutex de la conexión no es reentrante

`Database` guarda un `Mutex<Connection>`. Llamar a otro método público (`self.get_note(...)`) con `conn` bloqueado **cuelga la app**. Opciones ya usadas en el código:

- Funciones auxiliares con sufijo `_locked` que reciben `&Connection`.
- Cerrar el bloqueo en un bloque `{ ... }` antes de llamar al otro método (ver `purge_note`).

## Esquema y migraciones

La versión está en `PRAGMA user_version` y la constante `SCHEMA_VERSION`. Si la base es anterior, `init_schema` la copia a `backups/minerva-pre-migracion-*.db` y ejecuta los pasos pendientes de `run_migrations` en una transacción. Una base nueva pasa por los mismos pasos, y una de versión futura se rechaza.

No cambies `migrate_to_v1`: no volverá a ejecutarse en las bases ya migradas. Para añadir una columna a `notes`:

1. Sube `SCHEMA_VERSION` y añade `if from < N` en `run_migrations`.
2. En ese paso, usa `ALTER TABLE` con `DEFAULT` si es `NOT NULL`.
3. Si lleva índice, créalo después del `ALTER`.
4. `map_note` lee por posición: añade la columna **al final** y actualiza `NOTE_COLUMNS` y todos los `SELECT` que lo usan (`grep -n "is_encrypted, deleted_at" src-tauri/src/db/mod.rs`). `SUMMARY_COLUMNS` comparte las posiciones.
5. `Note` en Rust, `create_note`, `Note` en `types.ts` y el mock de `createNote`.

Las plantillas integradas solo se siembran si no existe ninguna: editar `seed_builtin_templates_locked` no cambia las de usuarios actuales.

## Añadir un ajuste de Preferencias

`AppSettings` se guarda como pares clave/valor de texto. Hay que tocar:

- `models.rs`: el campo con `#[serde(default = ...)]` y el `impl Default`.
- `db/mod.rs`: el `match` de `get_settings`, y la validación y la lista `pairs` de `update_settings`.
- `types.ts` y `mockStore.settings` en `api.ts`.
- `main.ts`: valor inicial, control en `openSettingsModal` y lectura en `#set-save`.
- `NotesView.applyEditorSettings`, si afecta al editor.

El estado puramente visual (anchos de panel, pestañas abiertas) va en `localStorage` con prefijo `minerva.`, no aquí.

## Invariantes que no se pueden romper

**FTS5.** `notes_fts` no tiene triggers; se mantiene a mano con `DELETE` + `INSERT`. Solo contiene notas activas y sin cifrar. Todo cambio de título, texto, papelera o cifrado debe actualizarla. Las consultas del usuario pasan siempre por `build_fts_query`.

**Notas cifradas** (Argon2id + AES-256-GCM en `crypto.rs`):
- `content_html` contiene el criptograma en Base64 y `content_plain` queda vacío. Nunca trates ese `content_html` como HTML.
- `update_note` las rechaza; se guardan con `update_encrypted_note`, que genera salt y nonce nuevos cada vez.
- El texto cifrado contiene un `DecryptedNoteContent`: HTML, texto y comentarios. Un campo nuevo necesita `#[serde(default)]` para abrir las notas ya cifradas.
- Los comentarios se cambian con `save_encrypted_comments`; `create_note_comment` rechaza notas cifradas. Los que dejó en claro v2.1 pasan al contenido cifrado al desbloquear la nota.
- Al cifrar se borran sus snapshots, comentarios y entrada FTS. Una función nueva que copie contenido (caché, índice, historial, exportación) debe excluirlas o pedir la contraseña.
- Borrar una fila no borra su texto del archivo. Todo lo que elimine texto por cifrado llama a `mark_cleanup_pending_locked` en su transacción y después a `finish_plaintext_cleanup` (compacta FTS, `VACUUM` y vacía el WAL). Lo pendiente se reintenta al arrancar.
- Duplicar usa `duplicate_encrypted_note`, que copia el texto cifrado tal cual.
- El título y los adjuntos **no** se cifran (ver `SECURITY.md`). No prometas lo contrario en la UI.
- La contraseña no se guarda ni se registra; solo vive en memoria en `NoteSession.passwords`.

**Adjuntos.** El archivo está en `<datos>/attachments/<sha256>` y se comparte entre notas. El HTML lo referencia como `http://minerva-asset.localhost/<sha256>`.
- `cleanup_orphan_attachments` borra del disco lo que no tenga fila en `note_attachments` ni aparezca en una plantilla; **no mira el HTML de las notas**. Todo método que escriba el `content_html` de una nota debe llamar a `link_html_attachments_locked` (con el HTML en claro si la nota está cifrada), o la imagen se perderá al purgar la nota original.
- Para sacar contenido de la app, usa antes `resolve_asset_urls_to_data_uris`.

**Carpetas.** Máximo 3 niveles, sin ciclos (`validate_folder_parent_locked`). Borrar una carpeta deja sus notas y subcarpetas sin padre; no las elimina.

**Snapshots.** Máximo 40 por nota. Los `auto` idénticos al último se omiten.

**Escrituras.** Una operación con varias escrituras va en una transacción: `let conn = begin(&mut guard)?` y `commit(conn)?` antes de devolver. Sin `commit`, se deshace todo.

## Respaldo y restauración (`backup.rs`)

- `create_zip` guarda la base y los adjuntos. Las copias automáticas (`minerva-auto-*.zip`, una al día) conservan las 7 últimas; el borrado solo reconoce ese nombre exacto.
- `export_backup_json` es una exportación de datos, no un respaldo: no lleva historial, comentarios, plantillas ni adjuntos.
- Restaurar tiene dos mitades. `prepare_restore` valida y migra el archivo en `restore-staging/`, sin tocar los datos; `confirm_restore` lo deja en `restore-pending/` y la app se reinicia. `open_with_restore` hace el cambio **antes** de abrir la base.
- El cambio anota cada fase en `restore-state.json` para continuar o deshacerse si se corta. Un paso nuevo debe poder repetirse y tener su prueba de interrupción. Nada puede abrir la base antes de `open_with_restore`.
- Los datos sustituidos quedan en `backups/antes-de-restaurar-*`, y se restauran eligiendo su `minerva.db`.
- Un archivo de datos nuevo en `<datos>` debe entrar en `create_zip`, en la lista permitida de `extract_zip` y en `data_items`.
- La base no debe tener *triggers* ni vistas: `check_file` rechaza los respaldos que los tengan.

La ventana principal se crea en `setup` (`create: false` en `tauri.conf.json`), cuando la base ya está abierta. Si no abre, `startup_error.rs` muestra un diálogo nativo.

## Seguridad

La CSP bloquea los scripts insertados, pero el frontend tiene acceso a todos los comandos: no la relajes con `unsafe-inline` ni `unsafe-eval` en `script-src`. Valida en Rust las rutas, URLs y hashes que lleguen por IPC (ver `open_external_url` y `resolve_attachment_bytes`).

- `open_file_in_os` y `reveal_in_folder` solo aceptan rutas registradas con `AppState::remember` o dentro de `backups/`. Un comando que cree un archivo para el usuario debe registrarlo.
- Un archivo exportado lleva siempre la extensión de su formato (`with_export_extension`).
- Los adjuntos ejecutables (`RUNNABLE_EXTENSIONS`) se confirman con un diálogo nativo, que la interfaz no puede responder.

## Pruebas

`Database::open_in_memory()` para lógica; `open_in_temp_dir()` si intervienen adjuntos o respaldos, borrando la carpeta al final. Para migraciones, crea a mano la tabla antigua y comprueba que `Database::open` la actualiza sin perder datos.

Al terminar, sigue la skill `minerva-verificar`.
