export const MONTHS_ES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

export const MONTHS_SHORT_ES = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
];

export const WEEKDAYS_SHORT_ES = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
export const WEEKDAYS_MINI_ES = ["L", "M", "X", "J", "V", "S", "D"];

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function toLocalIso(d: Date): string {
  return `${toDateKey(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function parseLocalIso(iso: string): Date {
  const [datePart, timePart = "00:00:00"] = iso.split("T");
  const [y, m, d] = datePart.split("-").map(Number);
  const [hh = 0, mm = 0, ss = 0] = timePart.split(":").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, hh, mm, ss);
}

export function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function addDays(d: Date, delta: number): Date {
  const res = new Date(d);
  res.setDate(res.getDate() + delta);
  return res;
}

/** Returns Monday of the week containing `d`. */
export function startOfWeekMonday(d: Date): Date {
  const res = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = res.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  res.setDate(res.getDate() + diff);
  return res;
}

/** Returns 42 dates (6 weeks, Monday-first) covering the month of `year, month`. */
export function buildMonthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const start = startOfWeekMonday(first);
  const days: Date[] = [];
  for (let i = 0; i < 42; i++) {
    days.push(addDays(start, i));
  }
  return days;
}

export function formatTimeHM(iso: string): string {
  const parts = iso.split("T")[1];
  if (!parts) return "00:00";
  return parts.slice(0, 5);
}

export function formatRelativeDateEs(iso: string): string {
  const d = parseLocalIso(iso);
  const now = new Date();
  if (isSameDay(d, now)) {
    return `Hoy, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  const yesterday = addDays(now, -1);
  if (isSameDay(d, yesterday)) {
    return `Ayer, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  return `${d.getDate()} ${MONTHS_SHORT_ES[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatFullDateEs(d: Date): string {
  const weekdayIdx = d.getDay() === 0 ? 6 : d.getDay() - 1;
  return `${WEEKDAYS_SHORT_ES[weekdayIdx]}, ${d.getDate()} de ${MONTHS_ES[d.getMonth()].toLowerCase()} de ${d.getFullYear()}`;
}

export function recurrenceLabelEs(rule: string): string {
  switch (rule) {
    case "DAILY":
      return "Diario";
    case "WEEKLY":
      return "Semanal";
    case "MONTHLY":
      return "Mensual";
    default:
      return "";
  }
}

export function remindBeforeLabelEs(minutes: number): string {
  if (minutes < 0) return "Sin alerta";
  if (minutes === 0) return "A la hora exacta";
  if (minutes < 60) return `${minutes} min antes`;
  if (minutes === 60) return "1 hora antes";
  if (minutes === 1440) return "1 día antes";
  return `${Math.round(minutes / 60)} h antes`;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

import type { DisplayEvent, RecurrenceRule, ReminderEvent } from "../types";

export function advanceLocalDate(dt: Date, rule: RecurrenceRule, originalDayOfMonth?: number): Date | null {
  if (rule === "DAILY") {
    return addDays(dt, 1);
  }
  if (rule === "WEEKLY") {
    return addDays(dt, 7);
  }
  if (rule === "MONTHLY") {
    const nextYear = dt.getMonth() === 11 ? dt.getFullYear() + 1 : dt.getFullYear();
    const nextMonth = (dt.getMonth() + 1) % 12;
    const targetDay = originalDayOfMonth ?? dt.getDate();
    const maxDayInMonth = new Date(nextYear, nextMonth + 1, 0).getDate();
    const clampedDay = Math.min(targetDay, maxDayInMonth);
    return new Date(
      nextYear,
      nextMonth,
      clampedDay,
      dt.getHours(),
      dt.getMinutes(),
      dt.getSeconds()
    );
  }
  return null;
}

/**
 * Expands recurring events into virtual occurrences within [rangeStart, rangeEnd]
 * so Month, Week, and Day views render full recurring series like Google Calendar.
 */
export function expandRecurringEventsForRange(
  events: ReminderEvent[],
  rangeStart: Date,
  rangeEnd: Date
): DisplayEvent[] {
  const startKey = toDateKey(rangeStart);
  const endKey = toDateKey(rangeEnd);
  const out: DisplayEvent[] = [];

  for (const ev of events) {
    const baseStartKey = ev.startAt.slice(0, 10);
    const baseEndKey = ev.endAt.slice(0, 10);

    // Include the base event if it overlaps the visible range
    if (baseEndKey >= startKey && baseStartKey <= endKey) {
      out.push({ ...ev, isProjected: false });
    }

    if (ev.recurrenceRule === "NONE" || ev.status === "COMPLETED") {
      continue;
    }

    const baseStart = parseLocalIso(ev.startAt);
    const baseEnd = parseLocalIso(ev.endAt);
    const durationMs = Math.max(0, baseEnd.getTime() - baseStart.getTime());
    const anchorDay = baseStart.getDate();

    let curStart = advanceLocalDate(baseStart, ev.recurrenceRule, anchorDay);
    let safety = 0;

    while (curStart && safety < 200) {
      safety++;
      const curStartKey = toDateKey(curStart);
      if (curStartKey > endKey) break;

      const curEnd = new Date(curStart.getTime() + durationMs);
      const curEndKey = toDateKey(curEnd);

      if (curEndKey >= startKey) {
        out.push({
          ...ev,
          startAt: toLocalIso(curStart),
          endAt: toLocalIso(curEnd),
          isProjected: true,
        });
      }

      curStart = advanceLocalDate(curStart, ev.recurrenceRule, anchorDay);
    }
  }

  return out;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatHumanDateTimeEs(iso: string): string {
  const dt = parseLocalIso(iso);
  if (Number.isNaN(dt.getTime())) return iso.replace("T", " ");
  const day = dt.getDate();
  const mon = MONTHS_SHORT_ES[dt.getMonth()];
  const year = dt.getFullYear();
  const hm = `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
  const nowYear = new Date().getFullYear();
  return year === nowYear ? `${day} ${mon}, ${hm}` : `${day} ${mon} ${year}, ${hm}`;
}
