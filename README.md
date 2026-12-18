# NotaCal — Notas Enriquecidas y Recordatorios de Escritorio (v1)

Aplicación de escritorio ligera construida con **Rust + Tauri v2 + WebView2 nativo + SQLite (FTS5)** y **TipTap (ProseMirror)** en el frontend, diseñada para ofrecer una experiencia completa de edición de texto y calendario con mínimo consumo de recursos (sin Electron).

## Características de la v1

### Módulo de Notas
- **Editor enriquecido tipo Word / LibreOffice:** negrita, cursiva, subrayado, tachado, código en línea, familia tipográfica, tamaño de letra, color de texto, resaltado multicolor, títulos (`H1`–`H3`) y alineación (izquierda, centro, derecha, justificado).
- **Listas, tablas, enlaces e imágenes:** listas con viñetas (anidables con `Tab` / `Shift+Tab`), listas numeradas, listas de verificación, **tablas redimensionables**, **enlaces clicables** (abren en tu navegador predeterminado) e **imágenes pegadas (`Ctrl+V`) o arrastradas**.
- **Organización y búsqueda:** carpetas personalizadas por color, fijar notas, **papelera de reciclaje** (restaurar o vaciar), autoguardado automático, contador de palabras/caracteres, buscar y reemplazar (`Ctrl+F`), búsqueda instantánea de texto completo con **SQLite FTS5**, y exportación a `.html`, `.txt` o impresión/PDF.

### Módulo de Recordatorios y Calendario (estilo Google Calendar)
- **Cuatro vistas:** **Mes**, **Semana** (rejilla de 24 horas con línea roja de hora actual y bloques proporcionales), **Día** y **Agenda**.
- **Drag & Drop y redimensionamiento:** arrastra recordatorios entre días/horas (ajuste de 15 min) y estira el borde inferior de un bloque para cambiar su duración.
- **Mini-calendario interactivo**, proyección visual de eventos recurrentes, filtros por categoría/color, contador diario en la barra lateral y panel de **Próximos recordatorios**.
- **Recordatorios completos:** fecha, hora de inicio/fin, opción de todo el día, recurrencia (**Diaria**, **Semanal**, **Mensual**), aviso anticipado (a la hora exacta, 5/15/30 min, 1 h o 1 día antes) y **vinculación directa a notas**.
- **Alertas, instancia única y segundo plano:** instancia única, inicio automático opcional con Windows, planificador nativo en Rust que dispara **notificaciones nativas de Windows** y tarjetas de alerta con sonido suave y botones de **Posponer (5/15 min)** y **Completar**, además de respaldos SQLite/JSON desde Preferencias.
- **Bandeja del sistema (System Tray):** al cerrar la ventana se minimiza a la bandeja (configurable) para que los recordatorios sigan funcionando en segundo plano.

## Comandos principales

```powershell
# Instalar dependencias del frontend
npm install

# Ejecutar en modo desarrollo (ventana nativa de escritorio)
npm run tauri dev

# Ejecutar pruebas unitarias del backend Rust (SQLite + FTS5 + scheduler)
cargo test --manifest-path src-tauri/Cargo.toml

# Compilar ejecutable nativo optimizado (con frontend embebido)
npm run build
cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml

# O generar instalador completo de Windows (.exe / NSIS)
npm run tauri build
```

## Atajos de teclado
- `Ctrl + K`: Abrir **Paleta rápida** (buscar notas, recordatorios y acciones)
- `Ctrl + 1`: Cambiar a **Notas**
- `Ctrl + 2`: Cambiar a **Calendario / Agenda**
- `Ctrl + N`: Crear nueva nota o nuevo recordatorio (según la vista activa)
- `Ctrl + F`: Buscar y reemplazar dentro de la nota actual
- `Ctrl + Clic`: Abrir enlace externo dentro de una nota
- `Tab` / `Shift + Tab`: Aumentar / disminuir sangría en listas
