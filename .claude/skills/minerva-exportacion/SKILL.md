---
name: minerva-exportacion
description: Motores nativos de exportación (txt, md, html, docx, odt, pdf, zip) e importación (txt, md, html, docx) de Minerva. Usar al tocar export.rs o import_doc.rs, al añadir un formato, cuando algo se ve mal o falta en un archivo exportado, o al crear un nodo del editor que deba exportarse.
---

# Exportación e importación

Archivos: `src-tauri/src/export.rs`, `src-tauri/src/import_doc.rs`, comandos al final de `commands.rs`.

Se generan los formatos a mano con `zip`, `quick-xml` y texto. No añadas bibliotecas de documentos pesadas.

## Dos caminos de entrada, un solo AST

```text
nota abierta   → JSON de ProseMirror → doc_from_prosemirror_json ┐
lote, modo plain → HTML guardado     → doc_from_html             ┴→ ExportDoc → render_txt / render_markdown / render_docx / render_odt

html y pdf → usan el HTML directamente (render_html_standalone), sin AST
```

Consecuencia: **un cambio que solo toque un parser funciona al exportar una nota y falla en lote, o al revés.** Es el error más fácil de cometer aquí.

## Soportar un nodo o atributo nuevo

1. `Block`, `Inline`, `TextMarks` o `ParaStyle`, si no cabe en lo existente.
2. `parse_pm_block` (bloques) o `parse_pm_inline` (en línea y marcas). El nombre es el `name` de TipTap.
3. `parse_html_blocks` o `parse_html_inlines`, leyendo el mismo `data-*` que escribe `renderHTML`.
4. Los cuatro renderizadores. Al ampliar `Block`, el compilador señala los `match` pendientes; con un campo nuevo no avisa.
5. CSS en `render_html_standalone`, para HTML y PDF.
6. Pruebas de **ambos** parsers.

Comportamiento ante lo desconocido: en bloques se conserva el contenido hijo; en línea, `parse_pm_inline` devuelve vacío y **el texto se pierde**. Por eso todo nodo en línea nuevo necesita su rama, como la de `smartChip`. La sangría (`indent`) tampoco llega al AST, y `tocBlock` se omite a propósito.

## Detalles por formato

- **docx:** las imágenes y enlaces necesitan su relación en `DocxCtx` (`add_image`, `add_hyperlink`).
- **odt:** `mimetype` debe ser la primera entrada del ZIP y sin comprimir; hay una prueba que lo exige.
- **Texto en XML:** siempre por `escape_xml`.
- **pdf:** `export_pdf_direct` abre una ventana WebView2 oculta con un HTML temporal y llama a `PrintToPdf`, con 20 s de límite. Solo Windows. `webview2-com` y `windows-core` deben seguir alineados con la versión de `wry`: no los actualices por separado. No está disponible en lote.
- **La paginación en pantalla no se exporta:** en PDF decide `@page`; solo se transmite el salto manual `pageBreak`.
- **Imágenes:** los renderizadores solo entienden URIs `data:`. Los comandos ya convierten las URL `minerva-asset` con `resolve_asset_urls_to_data_uris`; hazlo también en cualquier ruta nueva.

## Archivos y nombres

Usa `sanitize_filename`, `resolve_unique_path` (sufijos `-2`, `-3`) y `write_bytes_to_file`. La exportación rápida nunca sobrescribe. El lote excluye las notas cifradas; mantenlo.

## Importación

`import_document_from_path` elige por extensión y devuelve `ImportedDocument` con HTML **que TipTap sepa leer**: listas de tareas con `data-type="taskList"` / `taskItem` y `data-checked`, y `<p>` dentro de celdas y elementos de lista. `contentPlain` también es necesario: alimenta la búsqueda.

El archivo importado es contenido no confiable. `import_html` solo quita `<script>` y `<style>`; la barrera real es `sanitizeNoteHtml` (`src/editor/textOperations.ts`), que `openImportDocumentDialog` aplica antes de crear la nota. Cualquier otra vía de importación debe hacer lo mismo.

## Añadir un formato

Exportar: `render_note_bytes`, la lista permitida de `export_batch_zip`, `ExportFormat` en `types.ts`, `filterMap` en `api.ts`, `EXPORT_FORMAT_ITEMS` en `notesView.ts` y `batchExportDialog`. Importar: `import_document_from_path` y el filtro de `pickImportDocumentPath`.

## Verificar

Las pruebas inspeccionan el XML dentro del ZIP y hacen ida y vuelta docx → importación. Que pasen no garantiza que Word lo abra sin avisos: si cambiaste la estructura, pide al usuario que abra un archivo real en Word y LibreOffice, o indica que no se ha comprobado.

```bash
cargo test --manifest-path src-tauri/Cargo.toml export::
cargo test --manifest-path src-tauri/Cargo.toml import_doc::
```
