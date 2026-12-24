# AGENTS.md — Guía de Ingeniería para Minerva

Este archivo sirve como referencia rápida para cualquier agente o desarrollador que trabaje en **Minerva**, una aplicación de escritorio ligera y minimalista para notas enriquecidas y recordatorios tipo Google Calendar.

---

## 1. Principios y Restricciones del Proyecto

- **Bajo consumo obligatorio:** Prohibido introducir Electron, navegadores embebidos completos o runtimes pesados.
- **Stack oficial:** **Rust + Tauri v2** (WebView2 nativo en Windows) + **SQLite embebido (`rusqlite` bundled con FTS5)** + **TypeScript puro (Vite + TipTap/ProseMirror)** sin frameworks JS pesados.
- **Local-first:** Todos los datos se almacenan localmente en `<app_data_dir>/minerva.db` (`%APPDATA%\com.minerva.desktop\minerva.db` en Windows). Incluye migración automática desde la ruta heredada `com.notacal.desktop/notacal.db`. Las exportaciones se guardan por defecto en `Documentos\Minerva` (`app.path().document_dir()`).
- **Idioma de la UI:** Español (`es`), con formatos de fecha locales (lunes como primer día de la semana).
- **Licencia:** GNU GPL-3.0 (`GPL-3.0-only`).

---

## 2. Estructura del Repositorio

```text
minerva/
├── AGENTS.md                        # Esta guía
├── README.md                        # Documentación de uso para usuarios
├── CONTRIBUTING.md                  # Guía de contribución y Conventional Commits
├── SECURITY.md                      # Política de seguridad y reporte privado
├── LICENSE                          # Licencia GNU GPL-3.0
├── .github/workflows/ci.yml         # CI Windows (build + cargo test) y releases NSIS en tags v*
├── docs/                            # Planes y registros de mejoras (v1.1, v1.2, v2.0, v2.1, v2.2, v2.3)
├── .claude/skills/                  # Guías por área para agentes (backend, editor, exportación, calendario, interfaz, verificar)
├── index.html                       # Entrada Vite
├── package.json / tsconfig.json     # Scripts y dependencias frontend
├── vite.config.ts                   # Configuración Vite (puerto 1420)
├── src/                             # Frontend TypeScript (sin React/Vue)
│   ├── main.ts                      # Shell, navegación de la barra lateral, temas, atajos globales y preferencias
│   ├── styles.css                   # Importa src/styles/ en orden
│   ├── styles/                      # Estilos por área (base, shell, editor, calendar, dialogs...)
│   ├── testSetup.ts                 # Preparación de Vitest (<dialog> en jsdom)
│   ├── types.ts                     # Tipos compartidos (camelCase, espejo de Rust)
│   ├── api.ts                       # Bridge tipado sobre invoke(), listen() y plugin-dialog
│   ├── editor/
│   │   ├── notesView.ts             # Vista de notas: crea TipTap y conecta los controladores
│   │   ├── notesShell.ts            # HTML de la vista de notas
│   │   ├── noteSession.ts           # Nota abierta: autoguardado, salida, contraseñas y versiones
│   │   ├── notesList.ts             # Lista, búsqueda, etiquetas, filtros y papelera
│   │   ├── folderList.ts            # Carpetas de la barra lateral
│   │   ├── toolbar.ts               # Barra de formato, brocha y barra de enlace
│   │   ├── popovers.ts              # Menús desplegables: uno abierto a la vez
│   │   ├── findBar.ts               # Buscar y reemplazar en la nota
│   │   ├── overflowBar.ts           # Pasa a un menú los botones que no caben
│   │   ├── noteSaveQueue.ts         # Cola de autoguardado: un guardado a la vez y sin perder ediciones
│   │   ├── fontSizeExtension.ts     # Extensión TipTap para tamaño de fuente en textStyle
│   │   ├── lineHeightExtension.ts   # Extensión TipTap para interlineado en párrafo/títulos
│   │   ├── paragraphSpacingExtension.ts  # Espaciado antes/después de párrafo (pt)
│   │   ├── interactiveImageExtension.ts  # Imágenes redimensionables, alineación, pie y borrado
│   │   ├── codeBlockLanguageExtension.ts # Bloques de código con lowlight, selector de lenguaje y copiar
│   │   ├── calendarTaskItemExtension.ts  # Checklists con botón rápido para agendar recordatorio
│   │   ├── findHighlightExtension.ts     # Decoraciones de resaltado y navegación en Ctrl+F
│   │   ├── slashCommandMenu.ts      # Menú flotante /, enlaces internos [[Nota]] y #etiquetas
│   │   ├── bubbleMenu.ts            # Barra contextual flotante (aparece tras soltar ratón)
│   │   ├── editorHelpers.ts         # Brocha (Format Painter), mayúsculas, estadísticas, Outline y #tags
│   │   ├── plainEditor.ts           # Modo Básico: editor de texto plano con resaltado y números de línea
│   │   ├── textOperations.ts        # Búsqueda, operaciones de líneas y saneado de HTML (`sanitizeNoteHtml`)
│   │   ├── richDocumentExtensions.ts # Sangría, celdas, callouts, desplegables, saltos de página, índice, comentarios y chips
│   │   ├── paginationExtension.ts   # Paginación visual A4
│   │   ├── tableFloatingBar.ts      # Barra flotante de tablas
│   │   ├── commentsController.ts    # Panel de comentarios
│   │   ├── tabsSplitController.ts   # Pestañas de notas y vista dividida
│   │   ├── cryptoAndAttachmentsUi.ts # Diálogos de contraseña y panel de adjuntos
│   │   ├── stage2Modals.ts          # Símbolos, comentario nuevo y búsqueda global
│   │   ├── historyModal.ts          # Modal de historial de versiones local (snapshots)
│   │   └── templatesModal.ts        # Galería de plantillas integradas y personalizadas
│   ├── calendar/
│   │   ├── calendarView.ts          # Vistas Mes/Semana/Día/Agenda, Drag & Drop, resize y Deshacer
│   │   └── eventModal.ts            # Modal de recordatorios, validación inline y "Crear nota de reunión"
│   └── utils/
│       ├── commandPalette.ts        # Paleta rápida global (Ctrl+K) con iconografía SVG
│       ├── date.ts                  # Fechas locales, formato ES y proyección de recurrencias
│       ├── recurrence.fixtures.json # Casos de recurrencia que comprueban Rust y TypeScript
│       ├── noteSummary.ts           # Resumen de una nota para las listas y sus #etiquetas
│       ├── tags.fixtures.json       # Casos de etiquetas que comprueban Rust y TypeScript
│       ├── collapsible.ts           # Secciones plegables de la barra lateral
│       ├── modal.ts                 # Base de los modales: <dialog>, foco, Escape y anidados
│       ├── dialogs.ts               # Modales propios, toasts con Deshacer/errores y guía F1
│       ├── icons.ts                 # Iconografía vectorial SVG minimalista
│       └── sound.ts                 # Tono de alerta con Web Audio API
└── src-tauri/                       # Backend nativo Rust (Tauri v2)
    ├── Cargo.toml                   # Crates (`minerva`), `zip`, `quick-xml`, `base64`, `tauri-plugin-dialog`
    ├── tauri.conf.json              # Configuración ventana (`Minerva`), bundle NSIS e iconos
    ├── capabilities/default.json    # Permisos Tauri v2 (core + notification + dialog)
    ├── icons/                       # icon.svg e icon-small.svg (hasta 32 px) son la fuente de los .png y del .ico
    └── src/
        ├── main.rs                  # Entrypoint (`minerva_lib::run()`)
        ├── lib.rs                   # Setup, single-instance, autostart, dialog, migración DB, tray
        ├── commands.rs              # Comandos IPC #[tauri::command]
        ├── backup.rs                # Respaldos ZIP, copias automáticas y restauración al arrancar
        ├── crypto.rs                # Cifrado de notas (Argon2 + AES-256-GCM) y SHA-256 de adjuntos
        ├── export.rs                # Motor nativo de exportación (.txt, .md, .html, .docx, .odt, .pdf, .zip)
        ├── import_doc.rs            # Motor nativo de importación (.txt, .md, .html, .docx)
        ├── scheduler.rs             # Loop Tokio (10s) para notificaciones nativas + evento UI
        ├── quit.rs                  # Cierre seguro: guarda la nota abierta antes de salir
        ├── startup_error.rs         # Diálogo nativo si la base de datos no se puede abrir
        ├── tray.rs                  # Icono y menú de la bandeja del sistema
        └── db/
            ├── recurrence.rs        # Cálculo de ocurrencias de una serie
            ├── tags.rs              # #etiquetas del texto de una nota
            ├── models.rs            # Structs Serialize/Deserialize (#[serde(rename_all = "camelCase")])
            └── mod.rs               # SQLite, WAL, migraciones, FTS5, snapshots, plantillas, backups y tests
```

---

## 3. Comandos de Desarrollo, Pruebas y Compilación (Windows)

### Frontend
```powershell
npm install
npm run build        # Ejecuta `tsc && vite build` -> genera dist/
npm test             # Pruebas de frontend (Vitest)
```

### Backend Rust y Pruebas Unitarias
Si `cl.exe`/`link.exe` no están en el `PATH` por defecto, inicializar primero `vcvars64.bat` (Visual Studio C++ Build Tools):
```powershell
cargo test --manifest-path src-tauri/Cargo.toml
```

### Compilar Ejecutable Standalone (`minerva.exe`) e Instalador NSIS
> **CRÍTICO (Tauri v2):** Compilar `cargo build --release` **sin** `--features custom-protocol` hará que el ejecutable intente conectarse a `http://localhost:1420` (`ERR_CONNECTION_REFUSED`). Usar siempre `--features custom-protocol` o `npm run tauri -- build`.

```powershell
# 1. Compilar frontend actualizado
npm run build

# 2. Compilar binario release con frontend embebido (~6 MB)
cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml

# 3. O compilar + generar instalador de Windows NSIS (~2.3 MB)
npm run tauri -- build --bundles nsis

# Artefactos resultantes:
# src-tauri\target\release\minerva.exe
# src-tauri\target\release\bundle\nsis\Minerva_2.3.0_x64-setup.exe
```

---

## 4. Convenciones y Puntos Críticos (Gotchas)

1. **Fechas siempre en hora local (`YYYY-MM-DDTHH:MM:SS`):**
   - Nunca usar `new Date().toISOString().slice(0, 10)` para lógica de calendario. Usar siempre `toDateKey(date)` y `toLocalIso(date)` en `src/utils/date.ts`, y `Local::now().naive_local()` en Rust.
2. **Eventos `all_day` y alertas:**
   - Un evento `all_day = true` guarda `start_at` como `YYYY-MM-DDT00:00:00`, pero `is_reminder_due()` en `src-tauri/src/db/mod.rs` calcula la hora base de notificación a las `09:00:00` local.
3. **Contrato IPC Rust ↔ TypeScript:**
   - Todos los structs en `src-tauri/src/db/models.rs` usan `#[serde(rename_all = "camelCase")]` y deben mantenerse sincronizados 1:1 con `src/types.ts` y `src/api.ts`.
4. **FTS5 y Soft Delete (Papelera):**
   - La tabla virtual `notes_fts` se mantiene explícitamente en `db/mod.rs`. Al enviar una nota a la papelera (`deleted_at IS NOT NULL`), debe eliminarse de `notes_fts`; al restaurarla, debe reinsertarse.
5. **Single Instance, Autostart, Dialog y System Tray:**
   - `tauri-plugin-single-instance` debe registrarse **primero** en `tauri::Builder::default()`, seguido de `tauri-plugin-autostart`, `tauri-plugin-notification` y `tauri-plugin-dialog`.
   - Antes de recompilar `minerva.exe`, cerrar cualquier instancia en ejecución desde la bandeja (*clic derecho → Salir*) para evitar errores `LNK1104`.
6. **Sin `window.prompt` / `window.confirm` / `window.alert`:**
   - Usar siempre `src/utils/dialogs.ts` (modales nuevos con `src/utils/modal.ts`) y la iconografía SVG de `src/utils/icons.ts` para mantener el estilo minimalista en modo claro y oscuro.
7. **Exportación directa a PDF en Windows:**
   - `export::export_pdf_direct` usa `ICoreWebView2_7::PrintToPdf` desde una ventana WebView2 oculta temporal (`webview2-com` 0.39 + `windows-core` 0.62, alineados con `wry`).
8. **Notas cifradas:**
   - `content_html` guarda el texto cifrado, con los comentarios dentro, y `content_plain` queda vacío. No se indexan en `notes_fts`, no admiten snapshots y se guardan con `update_encrypted_note`; `update_note` las rechaza.
   - Si una operación borra texto por cifrado, debe terminar con `finish_plaintext_cleanup`: borrar la fila no lo elimina del archivo.
9. **Adjuntos (`<app_data_dir>/attachments/<sha256>`):**
   - El HTML los referencia como `http://minerva-asset.localhost/<sha256>`. `cleanup_orphan_attachments` borra los que no tienen fila en `note_attachments` ni aparecen en una plantilla.
   - Todo método nuevo que escriba el `content_html` de una nota debe llamar a `link_html_attachments_locked`, o sus imágenes pueden perderse al purgar otra nota.
10. **HTML de notas fuera de TipTap:**
   - La CSP bloquea los scripts insertados, pero es la segunda barrera. Pasar siempre por `sanitizeNoteHtml` el HTML importado y cualquier `contentHtml` que se asigne con `innerHTML`.
11. **Nodos nuevos del editor:**
   - Añadirlos en los dos parsers de `export.rs` (`parse_pm_*` y `doc_from_html`); si falta uno en línea, su texto desaparece del archivo exportado.
12. **Carpetas:** máximo 3 niveles; el backend valida profundidad y ciclos.
13. **Cierre de la app:** *Salir* y cerrar la ventana sin bandeja pasan por `quit::request_quit`, que espera hasta 10 s a que la interfaz guarde. No llamar a `app.exit` directamente.
14. **Respaldo y restauración:** los datos se sustituyen al arrancar, en `backup::open_with_restore`. No abrir la base antes ni añadir archivos de datos sin incluirlos en `backup.rs`.
15. **Pruebas obligatorias tras cambios:**
   - Validar siempre con `npm run build` (`tsc && vite build`), `npm test` y `cargo test --manifest-path src-tauri/Cargo.toml`.
