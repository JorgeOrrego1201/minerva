---
name: minerva-calendario
description: Calendario y recordatorios de Minerva. Usar al tocar src/calendar, src/utils/date.ts, scheduler.rs o los métodos de eventos de la base de datos, y ante problemas de fechas, zona horaria, recurrencias, alertas, posponer, completar o arrastrar eventos.
---

# Calendario y recordatorios

Archivos: `src/calendar/{calendarView,eventModal}.ts`, `src/utils/date.ts`, `src-tauri/src/scheduler.rs`, `src-tauri/src/db/recurrence.rs`, sección EVENTS de `src-tauri/src/db/mod.rs`.

## Fechas

Todo es hora local sin zona, `YYYY-MM-DDTHH:MM:SS`, y se compara como texto.

- TypeScript: `toDateKey`, `toLocalIso`, `parseLocalIso`, `addDays`. No uses `toISOString()` ni `new Date("YYYY-MM-DD")`: ambos pasan por UTC. Los `toISOString` de `api.ts` son del mock del navegador; no los copies.
- Rust: `Local::now().naive_local()`, `now_local_str`, `parse_local_dt`.
- Suma días con `addDays`, no con 86.400.000 ms: hay cambios de hora.
- La semana empieza en lunes y `getDay()` da 0 para domingo: usa `startOfWeekMonday`.
- "Todo el día" va de `T00:00:00` del primer día a `T23:59:00` del último.
- Para calcular horas usa `addMinutesIso` y `minutesBetween`, que ignoran el cambio de hora.
- Un evento puede cruzar la medianoche. Su último día es `eventLastDay(ev)`, no `endAt.slice(0, 10)`: si acaba a las 00:00, no ocupa ese día. Muestra el horario con `formatEventTimeEs`.

## Estados y alertas

`status` es `PENDING`, `SNOOZED` o `COMPLETED`. `remind_before_minutes = -1` significa sin alerta.

Cuando la interfaz emite `ui-ready` (o a los 15 s), y luego cada 10 s, `scheduler.rs` llama a `fetch_and_mark_due_reminders`, que notifica en Windows y emite `reminder-triggered`. La decisión está en `due_occurrence`:

- Avisa una vez por ocurrencia: `last_notified_occurrence` guarda el inicio de la última avisada. Una serie sigue avisando aunque la anterior no se haya completado.
- El evento que devuelve lleva `start_at` y `end_at` de la ocurrencia avisada, no los de la fila.
- "Todo el día" toma como base las 09:00 (`ALL_DAY_ALERT_HOUR`).
- Si la app estaba cerrada, avisa solo de la última ocurrencia y hasta 24 h después; luego no.
- `SNOOZED` vuelve a avisar en `snooze_until`, sin impedir la ocurrencia siguiente.

`update_event` reinicia el aviso solo si cambian el inicio, la antelación, "todo el día" o la repetición. Si añades un campo que afecte a cuándo suena, inclúyelo en `reset_notif`. *Deshacer* usa `restore_event`, que repone también el estado de aviso; no uses `update_event` para eso.

## Recurrencias

`NONE`, `DAILY`, `WEEKLY` y `MONTHLY`. Se guarda **una sola fila** por serie:

- Las repeticiones las calcula el cliente en `expandRecurringEventsForRange` (`isProjected: true`, mismo `id`). No se arrastran ni redimensionan; al pulsarlas se edita la serie.
- `complete_event` recibe el inicio de la ocurrencia **mostrada**, adelanta la serie a la primera posterior y la deja en `PENDING`. Si esa ocurrencia ya se había completado, no hace nada. No queda registro de las pasadas.
- `currentOccurrence` da la ocurrencia sobre la que actuar (hoy o la siguiente) y `overdueOccurrence`, la última atrasada. Completar una posterior a la actual saltaría las intermedias: Agenda no lo ofrece.
- `recurrence_anchor_day` guarda el día original de las mensuales: 31 ene → 28 feb → 31 mar.

La regla está **duplicada**: `db/recurrence.rs` y `occurrenceStart`/`firstOccurrenceAfter` en `date.ts`. Las pruebas de ambas leen `src/utils/recurrence.fixtures.json`. Una regla nueva va en las dos, en ese archivo, en `RecurrenceRule`, `recurrenceLabelEs` y el selector del modal.

## Interfaz

- Semana y Día dibujan un bloque por cada día que ocupa el evento: se arrastra desde el primero y se redimensiona desde el último. En Mes, arrastrar desplaza tantos días como haya entre la celda de origen y la de destino. Mover conserva siempre la duración.
- Completa siempre por `completeEventWithUndo`.
- Arrastre y redimensionado con ajuste de 15 min, siempre por `persistMovedEvent`, que ofrece **Deshacer**. Tras redimensionar, `suppressNextClick` evita abrir el modal.
- `updateEvent` exige el objeto completo, no un parche: envía todos los campos o perderás datos.
- `HOUR_HEIGHT` fija los píxeles por hora y se usa en todos los cálculos.
- Tras cualquier cambio, `refresh()` repinta vistas, próximos y el contador del día.
- Escapa con `escapeHtml` títulos, descripciones, categorías y colores.

## Unión con las notas

`linkedNoteId` conecta evento y nota, y se vacía al purgarla. Las dos vistas no se importan entre sí: se comunican con *callbacks* definidos en `main.ts` (tarea → recordatorio, evento → nota de reunión, smart chip → abrir evento).

## Verificar

Prueba la lógica en Rust pasando `now` a `fetch_and_mark_due_reminders`; no esperes al reloj. Casos que merecen prueba: fin de mes, diciembre → enero, todo el día y posponer. Para la UI, sigue `minerva-verificar`.
