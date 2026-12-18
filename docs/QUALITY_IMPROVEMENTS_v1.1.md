# Plan y Registro de Mejoras de Calidad — NotaCal v1.1

Este documento registra las mejoras de calidad de **Prioridad Alta** detectadas tras la primera revisión técnica de NotaCal v1.0 y su diseño de implementación.

---

## 1. Instancia única (`tauri-plugin-single-instance`)
- **Problema:** Abrir `notacal.exe` dos veces creaba procesos simultáneos, duplicando el icono en la bandeja del sistema y disparando notificaciones repetidas del planificador.
- **Solución:** Registrar `tauri-plugin-single-instance` como primer plugin en `src-tauri/src/lib.rs`. Cuando una segunda instancia intenta abrirse, se cierra inmediatamente y la instancia original restaura (`unminimize`), muestra (`show`) y enfoca (`set_focus`) la ventana principal.

## 2. Correcciones técnicas críticas
1. **Zona horaria local en "Próximos recordatorios":**
   - *Antes:* `calendarView.ts` comparaba fechas contra `new Date().toISOString().slice(0, 10)` (UTC), ocultando eventos de hoy después de las 19:00 en UTC-5.
   - *Después:* Uso estricto de `toDateKey(new Date())` en hora local en todo el frontend.
2. **Guardado sin pérdidas al cerrar/ocultar la ventana:**
   - *Antes:* El editor guardaba con *debounce* de `450 ms`; cerrar la ventana antes de ese intervalo podía descartar las últimas pulsaciones.
   - *Después:* Flush inmediato de `saveActiveNoteNow()` en `beforeunload`, `visibilitychange` (al ocultarse) y `window` `blur`.
3. **Hora inteligente para alertas de eventos "Todo el día":**
   - *Antes:* Los eventos `all_day` tenían `start_at` a las `00:00:00`, disparando avisos a medianoche o la noche anterior.
   - *Después:* En `is_reminder_due` (`src-tauri/src/db/mod.rs`), cuando `all_day == true`, la hora base de alerta se evalúa a las **09:00:00 hora local** del día del evento.
4. **Validación de fechas y arranque resiliente en Rust:**
   - Validación en `create_event` y `update_event` asegurando `end_at >= start_at` (ajustando o retornando error legible si es inválido).
   - Eliminación de `.expect()` innecesarios durante la inicialización, propagando errores claros a `tauri::Builder::setup`.

## 3. Proyección visual de eventos recurrentes (estilo Google Calendar)
- **Problema:** Un recordatorio con `DAILY`, `WEEKLY` o `MONTHLY` solo aparecía en su próxima fecha pendiente hasta completarse.
- **Solución:** Proyección determinística en cliente (`expandRecurringEventsForRange`) para las vistas **Mes**, **Semana** y **Día**, mostrando las ocurrencias futuras dentro del rango visible (con borde punteado para distinguir ocurrencias proyectadas de la actual). Al hacer clic se edita la serie completa.

## 4. Modales propios acordes al tema (sin `prompt()` / `confirm()`)
- **Problema:** `window.prompt` y `window.confirm` bloquean el hilo de renderizado y no respetan el modo oscuro ni la identidad visual de NotaCal.
- **Solución:** Módulo `src/utils/dialogs.ts` con:
  - `confirmDialog()` para eliminaciones y acciones destructivas.
  - `folderDialog()` con entrada de nombre y selector visual de color para nuevas carpetas.
  - `showStatusToast()` para confirmaciones no bloqueantes (respaldo creado, nota enviada a papelera, nota restaurada).

## 5. Papelera de reciclaje para notas (Soft Delete) y contador diario en Sidebar
- **Papelera:**
  - Migración idempotente en SQLite: columna `deleted_at TEXT` en `notes`.
  - Nuevos comandos IPC: `list_trashed_notes`, `restore_note`, `purge_note`, `empty_trash`.
  - Al eliminar una nota se marca `deleted_at` y se retira de `notes_fts`; desde la sección **Papelera** se puede restaurar (re-indexando en FTS5) o eliminar permanentemente.
- **Contador diario:**
  - Badge numérico en el botón **Agenda** de la barra lateral con la cantidad de recordatorios pendientes del día actual.

## 6. Persistencia de geometría de ventana y Copias de Seguridad
- **Geometría de ventana:** Guardado en tabla `settings` (`window_width`, `window_height`, `window_x`, `window_y`, `window_maximized`) y restauración segura en el arranque (verificando límites mínimos).
- **Respaldo de datos:**
  - `get_data_info`: muestra ruta de `notacal.db`, tamaño y conteo de notas/recordatorios en Preferencias.
  - `create_sqlite_backup`: genera copia íntegra consistente mediante `VACUUM INTO` dentro de `<app_data_dir>/backups/`.
  - `export_backup_json`: exporta un archivo `.json` descargable con carpetas, notas, papelera, recordatorios y ajustes.
  - `open_data_folder`: abre el directorio de datos local en el Explorador de Windows.

## 7. Sincronización de colores en barra Word y Buscar/Reemplazar con ProseMirror
- **Sincronización de colores:** `syncToolbarState()` actualiza dinámicamente las barras de color de texto y resaltado según el formato bajo el cursor.
- **Buscar y reemplazar:** Reemplazo mediante transacciones nativas de ProseMirror (`state.tr.insertText`) recorriendo nodos de texto (`doc.descendants`), preservando el historial de deshacer (`Ctrl+Z`) y el formato del resto del documento.

---

## Próximas mejoras candidatas (v1.2 / Prioridad Media)
- Inicio automático con Windows (`tauri-plugin-autostart`).
- Tablas, enlaces clicables e imágenes pegadas en notas.
- Drag & Drop y redimensionamiento de eventos en el calendario.
- Paleta rápida (`Ctrl+K`) y paquete instalador NSIS para Menú Inicio.
