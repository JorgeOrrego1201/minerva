# Minerva — Notas Enriquecidas y Recordatorios de Escritorio (v2.2)

Aplicación de escritorio ligera y minimalista construida con **Rust + Tauri v2 + WebView2 nativo + SQLite (FTS5)** y **TipTap (ProseMirror)**, diseñada para ofrecer una experiencia completa de edición de documentos y calendario con mínimo consumo de recursos (sin Electron).

## Características principales

### Módulo de Notas (estilo Google Docs / Word)
- **Tipografía y formato profesional:** vista previa real de encabezados (`Normal`, `Título 1`–`Título 3`), 11 familias tipográficas previsualizadas, **18 tamaños predefinidos + tamaño libre (`6–200 px`)**, **interlineado (`1,0`–`2,5`)**, **espaciado antes/después de párrafo**, superíndice (`x²`), subíndice (`H₂O`), cambio rápido de mayúsculas/minúsculas, color de texto, resaltado multicolor, alineación y **Copiar formato (Brocha)**.
- **Dos modos de edición:** documento enriquecido o **modo Básico** de texto plano, con números de línea y resaltado según el lenguaje.
- **Edición fluida:**
  - **Menú rápido `/` (Slash Commands)** para insertar encabezados, listas, checklists, tablas, citas, bloques de código, imágenes o fecha actual sin soltar el teclado.
  - **Barra flotante contextual (Bubble Menu)** al seleccionar texto (aparece tras soltar el ratón para no estorbar).
  - **Esquema del documento (Outline)** navegable con seguimiento al hacer scroll.
  - **Bloques de código con resaltado de sintaxis** (`lowlight`), selector de lenguaje y botón *Copiar*.
  - **Imágenes interactivas** redimensionables arrastrando la esquina, alineables, con pie de imagen y eliminación directa.
  - **Tablas estilo Word:** cuadrícula interactiva `8×8` (clic o arrastre) + dimensiones manuales (`4x4`, `1x2`, etc.).
- **Organización, productividad y seguridad:**
  - **Carpetas editables** (renombrar/cambiar color), **arrastrar y soltar notas sobre carpetas**, menú contextual con clic derecho, fijar notas, **etiquetas `#tags`** y **enlaces internos `[[Nota]]`** tipo wiki personal.
  - **Subcarpetas** de hasta 3 niveles, **pestañas** de notas abiertas y **vista dividida** para consultar una nota mientras editas otra.
  - **Comentarios** sobre fragmentos del texto, que se pueden marcar como resueltos.
  - **Archivos adjuntos** de hasta 25 MB, guardados una sola vez aunque se usen en varias notas.
  - **Cifrado por nota con contraseña** (Argon2 + AES-256-GCM). Una nota cifrada no aparece en las búsquedas por contenido ni en la exportación en lote. **Si olvidas la contraseña, la nota no se puede recuperar.**
  - **Galería de plantillas** (5 integradas: *En blanco*, *Minuta de reunión*, *Lista semanal*, *Cornell* y *Documento técnico* + guardar notas propias como plantilla).
  - **Historial de versiones local (Snapshots)** en SQLite con instantáneas automáticas/manuales, previsualización y restauración segura.
  - **Buscar y reemplazar (`Ctrl+F`)** con resaltado visual y navegación *Anterior / Siguiente*, búsqueda instantánea **SQLite FTS5**, corrector ortográfico en español, estadísticas detalladas (incluyendo tiempo de lectura), zoom (`75%–200%`), ancho estándar/completo y papelera de reciclaje con **Deshacer**.

### Exportación Avanzada e Importación
- **Carpeta predeterminada `Documentos\Minerva`** (configurable desde Preferencias) con **Exportación rápida (1 clic)** y diálogo nativo **Guardar como...** (`tauri-plugin-dialog`), además de botones *Abrir archivo* y *Mostrar en carpeta*.
- **6 formatos nativos:** Microsoft Word (`.docx`), OpenDocument Text / LibreOffice (`.odt`), PDF directo a archivo (`.pdf` vía WebView2 `PrintToPdf`), Markdown (`.md`), HTML autónomo (`.html`) y Texto plano (`.txt`).
- **Exportación en lote:** exporta una carpeta o todas las notas a un archivo `.zip` o subcarpeta.
- **Importación de documentos:** convierte archivos `.docx`, `.md`, `.html` y `.txt` directamente en notas de Minerva.

### Módulo de Recordatorios y Calendario (estilo Google Calendar)
- **Cuatro vistas fluidas:** **Mes**, **Semana** (rejilla de 24 h con línea de hora actual), **Día** y **Agenda**.
- **Drag & Drop y redimensionamiento** con ajuste de 15 minutos y opción **Deshacer** en toasts.
- **Sinergia Notas ↔ Calendario:** convierte cualquier ítem de checklist en un recordatorio vinculado con 1 clic, o genera una **Nota de reunión** prellenada desde cualquier evento del calendario.
- **Interfaz sobria** en tonos neutros, con una sola barra lateral para navegar, buscar y organizar, y **tema claro, oscuro o según el sistema**.
- **Sistema nativo:** instancia única, inicio automático opcional con Windows, notificaciones nativas + sonido + *Posponer*/*Completar*, bandeja del sistema (System Tray) y exportación de datos en JSON.
- **Copias de seguridad:** una automática al día (se conservan las 7 últimas) y respaldos completos `.zip` con imágenes y adjuntos. Se restauran desde *Preferencias → Datos → Restaurar respaldo*, también en otro equipo.

## Comandos principales

```powershell
# Instalar dependencias del frontend
npm install

# Ejecutar en modo desarrollo
npm run tauri -- dev

# Validar frontend (TypeScript + Vite)
npm run build

# Ejecutar pruebas unitarias del backend Rust (SQLite, FTS5, exportación e importación)
cargo test --manifest-path src-tauri/Cargo.toml

# Compilar ejecutable nativo optimizado (con frontend embebido)
npm run build
cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml

# Generar instalador nativo de Windows (.exe / NSIS)
npm run tauri -- build --bundles nsis
```

## Atajos de teclado
- `Ctrl + K`: Abrir **Paleta rápida** (notas, recordatorios y acciones)
- `F1`: Abrir **Guía rápida y atajos de teclado**
- `Ctrl + S`: Guardar nota y crear instantánea manual en el historial
- `Ctrl + F`: Buscar y reemplazar con resaltado (`Enter` / `Shift + Enter` navega coincidencias)
- `Ctrl + Shift + F`: Buscar en todas las notas
- `Ctrl + Tab`: Cambiar entre las pestañas de notas abiertas
- `Ctrl + Alt + C` / `Ctrl + Alt + V`: Copiar y aplicar formato (Brocha)
- `Ctrl + Shift + V`: Pegar sin formato
- `Alt + ↑` / `Alt + ↓`: Mover la línea o el bloque
- `Ctrl + D`: Duplicar la línea o la selección
- `Ctrl + Shift + O`: Mostrar / ocultar **Esquema del documento**
- `Ctrl + Shift + H`: Abrir **Historial de versiones**
- `Ctrl + +` / `Ctrl + -` / `Ctrl + 0`: Ajustar o restablecer zoom del documento
- `Ctrl + \`: Ocultar / mostrar el **panel lateral** de Notas o Calendario
- `Ctrl + Shift + \`: Activar / salir del **Modo enfoque**
- `Ctrl + 1` / `Ctrl + 2`: Cambiar entre **Notas** y **Agenda**
- `Ctrl + N`: Crear nueva nota o nuevo recordatorio
- `Ctrl + Clic`: Abrir enlace externo dentro de una nota
- `Tab` / `Shift + Tab`: Aumentar / disminuir sangría en listas

## Contribuir y Licencia
- Consulta [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md) y [SECURITY.md](SECURITY.md) para guías de desarrollo y seguridad.
- Este proyecto se distribuye bajo la licencia **GNU General Public License v3.0 (`GPL-3.0-only`)**. Consulta el archivo [LICENSE](LICENSE) para ver los términos completos.
