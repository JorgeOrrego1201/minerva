# AGENTS.md — Guía de Ingeniería para Minerva

Este archivo sirve como referencia rápida para cualquier agente o desarrollador que trabaje en **Minerva**, una aplicación de escritorio ligera y minimalista para notas enriquecidas y recordatorios tipo Google Calendar.

---

## 1. Principios y Restricciones del Proyecto

- **Bajo consumo obligatorio:** Prohibido introducir Electron, navegadores embebidos completos o runtimes pesados.
- **Stack oficial:** **Rust + Tauri v2** (WebView2 nativo en Windows) + **SQLite embebido (`rusqlite` bundled con FTS5)** + **TypeScript puro (Vite + TipTap/ProseMirror)** sin frameworks JS pesados.
- **Local-first:** Todos los datos se almacenan localmente en `<app_data_dir>/minerva.db` (`%APPDATA%\com.minerva.desktop\minerva.db` en Windows). Incluye migración automática desde la ruta heredada `com.notacal.desktop/notacal.db`.
- **Idioma de la UI:** Español (`es`), con formatos de fecha locales (lunes como primer día de la semana).

---

## 2. Estructura del Repositorio

```text
notes_app/
├── AGENTS.md                        # Esta guía
├── README.md                        # Documentación de uso para usuarios
├── docs/                            # Planes y registros de mejoras (v1.1, v1.2, v2.0)
├── index.html                       # Entrada Vite
├── package.json / tsconfig.json     # Scripts y dependencias frontend
├── vite.config.ts                   # Configuración Vite (puerto 1420)
├── src/                             # Frontend TypeScript (sin React/Vue)
│   ├── main.ts                      # Shell, rail lateral, temas, transiciones y preferencias
│   ├── styles.css                   # Diseño minimalista, animaciones, tema claro/oscuro y print
│   ├── types.ts                     # Tipos compartidos (camelCase, espejo de Rust)
│   ├── api.ts                       # Bridge tipado sobre invoke() y listen() de Tauri
│   ├── editor/
│   │   ├── notesView.ts             # Notas, carpetas, papelera, menús Word, tablas y TipTap
│   │   ├── fontSizeExtension.ts     # Extensión TipTap para tamaño de fuente en textStyle
│   │   └── lineHeightExtension.ts   # Extensión TipTap para interlineado en párrafo/títulos
│   ├── calendar/
│   │   ├── calendarView.ts          # Vistas Mes/Semana/Día/Agenda, Drag & Drop y resize
│   │   └── eventModal.ts            # Modal de creación/edición de recordatorios
│   └── utils/
│       ├── commandPalette.ts        # Paleta rápida global (Ctrl+K)
│       ├── date.ts                  # Fechas locales, formato ES y proyección de recurrencias
│       ├── dialogs.ts               # Modales propios (confirm, carpeta, enlace, toasts)
│       ├── icons.ts                 # Iconografía vectorial SVG minimalista
│       └── sound.ts                 # Tono de alerta con Web Audio API
└── src-tauri/                       # Backend nativo Rust (Tauri v2)
    ├── Cargo.toml                   # Crates (`minerva`) y feature `custom-protocol`
    ├── tauri.conf.json              # Configuración ventana (`Minerva`), bundle NSIS e iconos
    ├── capabilities/default.json    # Permisos Tauri v2 (core + notification)
    ├── icons/                       # 32x32.png, 128x128.png, icon.png, icon.ico
    └── src/
        ├── main.rs                  # Entrypoint (`minerva_lib::run()`)
        ├── lib.rs                   # Setup, single-instance, autostart, migración DB, tray
        ├── commands.rs              # Comandos IPC #[tauri::command]
        ├── scheduler.rs             # Loop Tokio (10s) para notificaciones nativas + evento UI
        ├── tray.rs                  # Icono y menú de la bandeja del sistema
        └── db/
            ├── models.rs            # Structs Serialize/Deserialize (#[serde(rename_all = "camelCase")])
            └── mod.rs               # SQLite, WAL, migraciones, FTS5, papelera, backups y tests
```

---

## 3. Comandos de Desarrollo, Pruebas y Compilación (Windows)

### Frontend
```powershell
npm install
npm run build        # Ejecuta `tsc && vite build` -> genera dist/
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

# 2. Compilar binario release con frontend embebido (~5 MB)
cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml

# 3. O compilar + generar instalador de Windows NSIS (~2 MB)
npm run tauri -- build --bundles nsis

# Artefactos resultantes:
# src-tauri\target\release\minerva.exe
# src-tauri\target\release\bundle\nsis\Minerva_2.0.0_x64-setup.exe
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
5. **Single Instance, Autostart y System Tray:**
   - `tauri-plugin-single-instance` debe registrarse **primero** en `tauri::Builder::default()`, seguido de `tauri-plugin-autostart`.
   - Antes de recompilar `minerva.exe`, cerrar cualquier instancia en ejecución desde la bandeja (*clic derecho → Salir*) para evitar errores `LNK1104`.
6. **Sin `window.prompt` / `window.confirm` / `window.alert`:**
   - Usar siempre `src/utils/dialogs.ts` y la iconografía SVG de `src/utils/icons.ts` para mantener el estilo minimalista en modo claro y oscuro.
7. **Pruebas obligatorias tras cambios:**
   - Validar siempre con `npm run build` (`tsc && vite build`) y `cargo test --manifest-path src-tauri/Cargo.toml`.
