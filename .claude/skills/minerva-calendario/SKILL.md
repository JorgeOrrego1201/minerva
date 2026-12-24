---
name: minerva-calendario
description: Calendario y recordatorios de Minerva. Usar al tocar src/calendar, src/utils/date.ts, scheduler.rs o los métodos de eventos de la base de datos, y ante problemas de fechas, zona horaria, recurrencias, alertas, posponer, completar o arrastrar eventos.
---

# Calendario y recordatorios

Archivos: `src/calendar/{calendarView,eventModal}.ts`, `src/utils/date.ts`, `src-tauri/src/scheduler.rs`, sección EVENTS de `src-tauri/src/db/mod.rs`.

## Fechas

Todo es hora local sin zona, `YYYY-MM-DDTHH:MM:SS`, y se compara como texto.

- TypeScript: `toDateKey`, `toLocalIso`, `parseLocalIso`, `addDays`. No uses `toISOString()` ni `new Date("YYYY-MM-DD")`: ambos pasan por UTC. Los `toISOString` de `api.ts` son del mock del navegador; no los copies.
- Rust: `Local::now().naive_local()`, `now_local_str`, `parse_local_dt`.
- Suma días con `addDays`, no con 86.400.000 ms: hay cambios de hora.
- La semana empieza en lunes y `getDay()` da 0 para domingo: usa `startOfWeekMonday`.
- "Todo el día" va de `T00:00:00` a `T23:59:00`.

## Estados y alertas

`status` es `PENDING`, `SNOOZED` o `COMPLETED`. `remind_before_minutes = -1` significa sin alerta.

Cada 10 s, `scheduler.rs` llama a `fetch_and_mark_due_reminders`, que notifica en Windows y emite `reminder-triggered`. La decisión está en `is_reminder_due`:

- Avisa una sola vez: `last_notified_at` impide repetir.
- "Todo el día" toma como base las 09:00 (`ALL_DAY_ALERT_HOUR`).
- Si la app estaba cerrada, avisa hasta 24 h después del inicio; luego no.
- `SNOOZED` depende solo de `snooze_until` y vuelve a `PENDING` al sonar.

`update_event` reinicia el aviso solo si cambian el inicio, la antelación o "todo el día". Si añades un campo que afecte a cuándo suena, inclúyelo en `reset_notif`.

## Recurrencias

`NONE`, `DAILY`, `WEEKLY` y `MONTHLY`. Se guarda **una sola fila** por serie:

- Las repeticiones futuras las calcula el cliente en `expandRecurringEventsForRange` (`isProjected: true`, mismo `id`). No se arrastran ni redimensionan; al pulsarlas se edita la serie.
- Completar una recurrente **adelanta** sus fechas al siguiente ciclo y la deja en `PENDING`; no pasa a `COMPLETED`. No queda registro de las pasadas.
- Hasta completarla, no avisa de los ciclos siguientes.
- La expansión se detiene tras 200 repeticiones: una serie diaria sin completar deja de verse unos 200 días después de su fecha base.

La regla de avance está **duplicada**: `advance_datetime` (Rust) y `advanceLocalDate` (TypeScript). Una regla nueva va en ambas, en `RecurrenceRule`, `recurrenceLabelEs` y el selector del modal. Ya difieren en `MONTHLY`: el cliente conserva el día original (31 → 28 → 31) y Rust lo pierde al completar (31 → 28 → 28).

## Interfaz

- Los eventos no abarcan varios días en la UI: el modal tiene una sola fecha y arrastrar en la vista Mes coloca inicio y fin en el mismo día.
- Arrastre y redimensionado con ajuste de 15 min, siempre por `persistMovedEvent`, que ofrece **Deshacer**. Tras redimensionar, `suppressNextClick` evita abrir el modal.
- `updateEvent` exige el objeto completo, no un parche: envía todos los campos o perderás datos.
- `HOUR_HEIGHT` fija los píxeles por hora y se usa en todos los cálculos.
- Tras cualquier cambio, `refresh()` repinta vistas, próximos y el contador del día.
- Escapa con `escapeHtml` títulos, descripciones, categorías y colores.

## Unión con las notas

`linkedNoteId` conecta evento y nota, y se vacía al purgarla. Las dos vistas no se importan entre sí: se comunican con *callbacks* definidos en `main.ts` (tarea → recordatorio, evento → nota de reunión, smart chip → abrir evento).

## Verificar

Prueba la lógica en Rust pasando `now` a `fetch_and_mark_due_reminders`; no esperes al reloj. Casos que merecen prueba: fin de mes, diciembre → enero, todo el día y posponer. Para la UI, sigue `minerva-verificar`.
