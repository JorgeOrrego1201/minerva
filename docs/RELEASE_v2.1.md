# Notas de Lanzamiento — Minerva v2.1.0

Este documento registra todas las funcionalidades y mejoras de usabilidad implementadas en **Minerva v2.1.0**, completando el [ROADMAP_v2.1_EXPORT_EDITOR_LICENSE.md](./ROADMAP_v2.1_EXPORT_EDITOR_LICENSE.md) y una auditoría completa basada en las 10 heurísticas de usabilidad de Nielsen (NN/g).

---

## 1. Exportación Multiformato, Carpeta `Documentos\Minerva` e Importación
- **Gestión nativa de archivos (`tauri-plugin-dialog`):**
  - Resolución y creación automática de `Documentos\Minerva`, configurable desde **Preferencias** con acceso directo *"Abrir carpeta de exportaciones"*.
  - Popover compacto de exportación con pestañas **Rápido (1 clic)** y **Guardar como...**, resolución automática de colisiones (`-2`, `-3`, ...) y toasts con botones **Abrir archivo** y **Mostrar en carpeta**.
- **Motor nativo en Rust (`src-tauri/src/export.rs`):**
  - `.docx` (OOXML nativo con estilos, colores, tablas, enlaces e imágenes embebidas).
  - `.odt` (OpenDocument Text ISO/IEC 26300 compatible con LibreOffice Writer y Word).
  - `.pdf` directo a archivo en Windows vía `ICoreWebView2_7::PrintToPdf` (conservando además `window.print()`).
  - `.md` (CommonMark/GFM), `.html` autónomo y `.txt` estructurado con tablas alineadas.
  - **Exportación en lote:** empaquetado de carpetas o todas las notas en `.zip` o subcarpeta.
- **Importación de documentos (`src-tauri/src/import_doc.rs`):** convierte `.docx`, `.md`, `.html` (saneado) y `.txt` directamente en notas de Minerva.

## 2. Mejoras del Editor (Estilo Google Docs / Word) y Productividad
- **Navegación y estructura:** Esquema del documento (**Outline**) con seguimiento al hacer scroll, menú rápido **`/` (Slash Commands)**, galería de **Plantillas** (5 integradas + guardar notas propias en SQLite), **etiquetas `#tags`** con filtro lateral y **enlaces internos `[[Nota]]`** con recuperación guiada si la nota destino no existe.
- **Herramientas de edición avanzada:**
  - **Bubble Menu** flotante al seleccionar texto (aparece solo tras soltar el botón del ratón).
  - **Copiar formato (Brocha)** con botón, pill de estado activo y atajos `Ctrl+Shift+C` / `Ctrl+Shift+V`.
  - **Espaciado antes/después de párrafo**, **superíndice / subíndice**, **cambio de mayúsculas/minúsculas**, y **bloques de código con resaltado (`lowlight`)**, selector de lenguaje y botón *Copiar*.
  - **Imágenes interactivas** redimensionables, alineables, con pie de imagen editable y botón de borrado.
  - **Historial de versiones local (Snapshots)** en SQLite con instantáneas automáticas/manuales, previsualización y restauración con respaldo previo.
  - **Corrector ortográfico en español**, popover de **estadísticas detalladas** (incluyendo tiempo estimado de lectura), **zoom (`75%–200%`)** y alternancia de **ancho estándar / completo**.
- **Sinergia Notas ↔ Calendario:** botón contextual en cada ítem de checklist para agendarlo como recordatorio vinculado, y botón **"Crear nota de reunión"** dentro de cualquier evento del calendario.

## 3. Pulido de Usabilidad (10 Heurísticas de Nielsen)
- **Control y prevención de errores:** cierre con `Escape` y confirmación ante cambios sin guardar en Preferencias y Recordatorios, validación inline de horas, **Deshacer** en toasts (papelera, mover carpeta, completar/reprogramar eventos) y toasts de error más legibles con cierre manual.
- **Buscar y reemplazar (`Ctrl+F`):** resaltado visual de coincidencias + navegación *Anterior / Siguiente* (`Enter` / `Shift+Enter`).
- **Interfaz más limpia:** barra de herramientas descongestionada (*Más formato*), acciones de nota separadas en menú `⋯`, carpetas renombrables sin botón `×` accidental, **arrastrar y soltar notas sobre carpetas**, **menú contextual con clic derecho** en la lista de notas, iconografía 100% SVG, `:focus-visible`, preservación del estado previo de sidebars en Modo Enfoque y **Guía rápida de atajos (`F1`)**.

## 4. Open Source y CI/CD
- Licencia **GNU GPL-3.0 (`GPL-3.0-only`)**, [CONTRIBUTING.md](../CONTRIBUTING.md), [SECURITY.md](../SECURITY.md) y workflow [.github/workflows/ci.yml](../.github/workflows/ci.yml) para compilación, pruebas automáticas y generación de releases de Windows (`minerva.exe` + `Minerva_2.1.0_x64-setup.exe`).
