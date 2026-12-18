# Minerva — Notas Enriquecidas y Recordatorios de Escritorio (v2.0)

Aplicación de escritorio ligera y minimalista construida con **Rust + Tauri v2 + WebView2 nativo + SQLite (FTS5)** y **TipTap (ProseMirror)**, diseñada para ofrecer una experiencia completa de edición de texto y calendario con mínimo consumo de recursos (sin Electron).

## Características principales

### Módulo de Notas (estilo Word / LibreOffice)
- **Tipografía completa y menús personalizados:** vista previa real de encabezados (`Normal`, `Título 1`–`Título 3`), 11 familias tipográficas previsualizadas en su propia fuente, **18 tamaños predefinidos + tamaño de letra personalizado escribible (`6–200 px`)**, e **interlineado configurable (`1,0` a `2,5`)**.
- **Formato avanzado:** negrita, cursiva, subrayado, tachado, código en línea, color de texto, resaltado multicolor y alineación (izquierda, centro, derecha, justificado).
- **Tablas interactivas, listas, enlaces e imágenes:**
  - **Creador de tablas estilo Word:** cuadrícula interactiva `8×8` (clic o arrastrar y soltar) + entrada manual (`4x4`, `1x2`, etc.) y herramientas contextuales de filas/columnas.
  - Listas con viñetas (anidables con `Tab` / `Shift+Tab`), listas numeradas y listas de tareas interactivas.
  - **Enlaces clicables** (abren en el navegador del sistema) e **imágenes pegadas (`Ctrl+V`) o arrastradas**.
- **Organización y seguridad:** carpetas por color, fijar notas, **papelera de reciclaje**, autoguardado con flush al cerrar, buscar y reemplazar (`Ctrl+F`), búsqueda instantánea **SQLite FTS5** y exportación a `.html`, `.txt` o impresión/PDF.

### Módulo de Recordatorios y Calendario (estilo Google Calendar)
- **Cuatro vistas fluidas:** **Mes**, **Semana** (rejilla de 24 horas con línea de hora actual), **Día** y **Agenda**.
- **Drag & Drop y redimensionamiento:** arrastra recordatorios entre días/horas (ajuste de 15 min) y estira el borde inferior de un bloque para cambiar su duración.
- **Mini-calendario interactivo**, proyección visual de recurrencias (Diaria, Semanal, Mensual), filtros por categoría, contador diario en la barra lateral y vinculación directa con notas.
- **Sistema nativo:** instancia única, inicio automático opcional con Windows, notificaciones nativas + sonido + *Posponer*/*Completar*, bandeja del sistema (System Tray) y respaldos SQLite/JSON desde Preferencias.

## Comandos principales

```powershell
# Instalar dependencias del frontend
npm install

# Ejecutar en modo desarrollo
npm run tauri dev

# Ejecutar pruebas unitarias del backend Rust (SQLite + FTS5 + scheduler)
cargo test --manifest-path src-tauri/Cargo.toml

# Compilar ejecutable nativo optimizado (con frontend embebido)
npm run build
cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml

# Generar instalador nativo de Windows (.exe / NSIS)
npm run tauri -- build --bundles nsis
```

## Atajos de teclado
- `Ctrl + K`: Abrir **Paleta rápida** (buscar notas, recordatorios y acciones)
- `Ctrl + \`: Ocultar / mostrar el **panel lateral** de Notas o Calendario
- `Ctrl + Shift + \`: Activar / salir del **Modo enfoque** (oculta todos los paneles laterales)
- `Ctrl + 1`: Cambiar a **Notas**
- `Ctrl + 2`: Cambiar a **Calendario / Agenda**
- `Ctrl + N`: Crear nueva nota o nuevo recordatorio (según la vista activa)
- `Ctrl + F`: Buscar y reemplazar dentro de la nota actual
- `Ctrl + Clic`: Abrir enlace externo dentro de una nota
- `Tab` / `Shift + Tab`: Aumentar / disminuir sangría en listas

## Licencia
Este proyecto se distribuye bajo la licencia **GNU General Public License v3.0 (`GPL-3.0-only`)**. Consulta el archivo [LICENSE](LICENSE) para ver los términos completos.
