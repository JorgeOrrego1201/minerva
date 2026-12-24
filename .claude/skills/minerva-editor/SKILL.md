---
name: minerva-editor
description: Editor de notas de Minerva (TipTap/ProseMirror y editor de texto plano). Usar al tocar src/editor, crear o cambiar nodos, marcas o extensiones, la barra de herramientas, el menú /, el autoguardado, la paginación A4, las pestañas, los comentarios, la búsqueda o el flujo de notas cifradas en la UI.
---

# Editor de notas

`src/editor/notesView.ts` (unas 2.600 líneas) crea los controladores y los conecta. No lo leas entero: busca el método con `grep -nE "^  (public|private) " src/editor/notesView.ts`. Pon la lógica nueva en el controlador de su área o en un módulo aparte.

| Archivo | Contenido |
| :--- | :--- |
| `noteSession.ts` | Nota abierta: autoguardado, salida, contraseñas y versiones automáticas |
| `notesList.ts`, `folderList.ts` | Barra lateral: lista, búsqueda, etiquetas, filtros y carpetas |
| `toolbar.ts`, `popovers.ts`, `findBar.ts` | Barra de formato, menús y búsqueda en la nota |
| `notesShell.ts` | HTML de la vista |
| `richDocumentExtensions.ts` | Sangría, celdas con color, callout, toggle, salto de página, índice, comentarios, smart chips |
| `paginationExtension.ts` | Hojas A4 mediante decoraciones |
| `plainEditor.ts` | Modo Básico: `textarea` sobre un fondo con resaltado |
| `textOperations.ts` | Funciones puras: búsqueda, operaciones de línea, saneado de pegado, texto a HTML |
| `editorHelpers.ts` | Brocha, estadísticas, esquema, etiquetas, operaciones de bloque |
| `tabsSplitController.ts`, `commentsController.ts`, `cryptoAndAttachmentsUi.ts` | Controladores conectados por *hooks* |
| `stage2Modals.ts`, `historyModal.ts`, `templatesModal.ts` | Modales |

## Dos modos de edición

`note.editorMode` es `rich` (TipTap) o `plain` (`PlainCodeEditor`). Ambos editores existen siempre; `applyActiveNoteModeAndLock` muestra uno u otro. Toda acción sobre la nota debe contemplar los dos con `session.isPlain()`.

En modo `plain` la fuente es `contentPlain`, y `contentHtml` es un `<pre><code>` generado por `plainTextToSafeHtml`.

## Ciclo de vida de la nota

- **Abrir:** `selectNote` guarda lo pendiente, carga la nota y rellena el editor con `isHydrating = true`. Cualquier `setContent` programático necesita esa bandera y `false` como segundo argumento; si no, dispara un guardado.
- **Guardar:** `scheduleAutosave()` marca la nota como pendiente en `NoteSaveQueue`, que espera 450 ms y hace un guardado a la vez. `NoteSession.capture` reúne los datos antes de la primera espera; `write` elige entre `updateNote` y `updateEncryptedNote`.
- **Antes de operar** sobre la nota activa sin salir de ella (cifrar, convertir, bloquear): `if (!(await this.flushPendingSave())) return;`.
- **Antes de sustituirla o cerrarla:** `if (!(await this.confirmLeaveActiveNote())) return;`. Si el guardado falla, el usuario elige entre reintentar, copiar o descartar. `selectNote` ya lo hace, pero puede quedarse en la nota actual.
- **Al cerrarla**, usa `session.close()`. Si un comando reescribe la nota abierta, llama a `this.session.saves.reset()` antes de recargarla.
- **Carpeta:** `moveNoteToFolder`, nunca `updateNote`.
- **Permiso para editar:** comprueba `session.isEditable()`. Cubre papelera, solo lectura y cifrado sin desbloquear; mirar solo `deletedAt` no basta.
- **Tras cambiar datos:** `list.refresh()` actualiza listas, etiquetas, pestañas y enlaces entrantes. Tras autoguardar, `list.showSaved(nota)` solo cambia su tarjeta.
- **Las listas llevan `NoteSummary`**, sin contenido. Si necesitas el texto o el HTML de una nota, pídela con `api.getNote`.

Para cambiar el documento entero usa `loadEditorContent`, no `setContent`: así `Ctrl+Z` no recupera la nota anterior. Lo que muestre texto de la nota (esquema, comentarios, contadores) debe vaciarse en `clearLockedNote`.

Con una nota cifrada sin desbloquear, el editor está **vacío a propósito**. Leer `editor.getHTML()` en ese estado da una nota en blanco; no lo guardes ni lo exportes. Y copiar el contenido de una desbloqueada a otra nota lo deja en claro.

`contentPlain` alimenta la búsqueda, las etiquetas y las estadísticas. Se obtiene con `getText`, así que un nodo atómico sin `renderText` no aparece ahí.

## Añadir un nodo o marca

El HTML guardado en SQLite es el formato permanente. `renderHTML` y `parseHTML` deben ser simétricos, y el HTML ya guardado por usuarios debe seguir leyéndose.

1. Define el nodo en `richDocumentExtensions.ts` o en un archivo propio, con atributos `data-*` y clase `minerva-*`. Declara sus comandos en `declare module "@tiptap/core"`.
2. Regístralo en `initEditor`.
3. Dale una entrada en el menú `/` (`buildSlashItems`) y, si procede, en la barra.
4. **Añádelo a la exportación** (skill `minerva-exportacion`). Un nodo desconocido en línea desaparece sin aviso.
5. Estilos para tema claro, oscuro e impresión.
6. Comprueba que no rompe la paginación.

Para un `NodeView`, sigue el patrón de `CalloutBlock`: `getPos()` puede ser `undefined`; `update` devuelve `false` si cambia el tipo; `stopEvent` cubre los controles propios; nada se modifica si `!editor.isEditable`.

Los atributos que escriben `style` (`textAlign`, `lineHeight`, `spaceBefore`, `indent`...) conviven en el mismo elemento: TipTap los fusiona, así que devuelve solo tu propiedad.

## Paginación A4

`PaginationExtension` no altera el documento: mide el DOM y dibuja los saltos con `Decoration.widget`. Se activa con el ancho `standard` y se desactiva con `full`.

- Las medidas están **duplicadas**: constantes `A4_*` en TypeScript, `.editor-paper.is-paginated` y `.minerva-pg-*` en `styles.css` (794, 1123, 68 y 60 px), y `@page` en `export.rs`. Cámbialas juntas.
- Mide con `offsetHeight` porque el papel usa `zoom` de CSS. Prueba al 75 % y al 200 %.
- `signature` evita el bucle medir → decorar → medir. Si añades datos al diseño, inclúyelos en ella.
- Los widgets llevan `data-minerva-pg` y la medición los ignora.
- No mide si el editor está oculto; usa `refreshPagination()` al volver a mostrarlo.
- Las listas se parten por elemento. Un bloque más alto que una página no se parte.

## Convenciones

- Enlaces internos: `<a href="minerva-note://<id>">`. `list_backlinks` calcula los enlaces entrantes buscando esa cadena en `content_html`.
- Imágenes: `insertImageFile` las guarda como adjunto. En notas cifradas quedan en Base64 dentro del contenido cifrado.
- Clases `notacal-*`: nombre heredado y presente en HTML guardado. No las renombres; usa `minerva-*` en lo nuevo.
- Atajos: `handleKeyDown` del editor para los de texto, `main.ts` para los globales. La brocha es `Ctrl+Alt+C` / `Ctrl+Alt+V`; `Ctrl+Shift+V` pega sin formato.
- HTML externo: pasa por `sanitizeExternalPastedHtml`, que limpia formato pero **no** elimina atributos `on*`. No es una barrera de seguridad; para eso está `sanitizeNoteHtml`.
- `innerHTML` con `contentHtml` (vista dividida, historial) no pasa por el esquema de TipTap: usa siempre `sanitizeNoteHtml`. Si un nodo nuevo guarda etiquetas o atributos poco comunes, comprueba que los conserva.

Al terminar, sigue la skill `minerva-verificar`.
