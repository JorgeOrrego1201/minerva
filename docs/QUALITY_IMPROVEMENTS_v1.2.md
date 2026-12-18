# Plan y Registro de Mejoras de Productividad — NotaCal v1.2 (Prioridad Media)

Este documento registra las mejoras de **Prioridad Media** implementadas en NotaCal v1.2 sobre la base de v1.1.

---

## 1. Inicio automático con Windows (`tauri-plugin-autostart`)
- Registro del plugin oficial `tauri-plugin-autostart` en `src-tauri/src/lib.rs` (después de `tauri-plugin-single-instance`).
- Arranque silencioso en bandeja del sistema cuando Windows lanza la app con el argumento `--autostart` y la preferencia `minimize_to_tray` está activa.
- Nuevos comandos IPC `get_autostart_enabled` y `set_autostart_enabled`, conectados a un interruptor en el modal de **Preferencias**.

## 2. Tablas, enlaces clicables e imágenes pegadas en Notas
- **Tablas redimensionables (`@tiptap/extension-table` + row/header/cell):** menú contextual en la barra Word (`⊞`) para insertar tablas 3×3, añadir/eliminar filas y columnas, alternar fila de encabezado y eliminar la tabla.
- **Enlaces clicables (`@tiptap/extension-link`):** diálogo modal propio (`linkDialog`) para insertar/editar/quitar enlaces, barra contextual al colocar el cursor dentro de un enlace (*Abrir enlace / Editar / Quitar*), soporte `Ctrl+Clic`, y comando nativo `open_external_url` que valida el esquema (`http://`, `https://`, `mailto:`) y abre el navegador predeterminado del sistema.
- **Imágenes (`@tiptap/extension-image`):** inserción desde botón (`🖼`), pegado directo desde el portapapeles (`Ctrl+V`) y arrastrar/soltar archivos de imagen sobre el papel, con compresión/redimensionado automático (máx. 1400 px en WebP cuando conviene) para mantener SQLite y las exportaciones HTML/JSON ligeras.

## 3. Drag & Drop y redimensionamiento en el Calendario
- **Vista Mes:** arrastrar cualquier ficha de recordatorio a otro día lo reprograma manteniendo su rango horario.
- **Vistas Semana y Día:**
  - Arrastrar cualquier bloque horario a otro día u hora lo mueve con ajuste automático (*snap*) de **15 minutos**, preservando su duración.
  - Tirador inferior (`.resize-handle`) en cada bloque para estirar o acortar su duración en incrementos de 15 minutos con vista previa en vivo.

## 4. Paleta rápida global (`Ctrl+K`)
- Nuevo módulo `src/utils/commandPalette.ts` accesible mediante `Ctrl+K` o desde el botón `🔎` en la barra lateral.
- Búsqueda instantánea unificada sobre **notas**, **recordatorios** y **acciones rápidas** (*Crear nota*, *Crear recordatorio*, *Cambiar vista*, *Alternar tema*, *Preferencias*) con navegación por teclado (`↑`/`↓`, `Enter`, `Esc`).

## 5. Instalador nativo de Windows (NSIS)
- Configuración lista en `src-tauri/tauri.conf.json` (`bundle.targets: ["nsis"]`) para generar el instalador `.exe` de Windows con acceso directo en Menú Inicio e identidad oficial en el Centro de Notificaciones de Windows.
