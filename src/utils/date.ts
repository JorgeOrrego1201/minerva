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

/** For searching without telling accents or case apart. */
export function foldText(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

import type { DisplayEvent, ReminderEvent } from "../types";

type SeriesDates = Pick<ReminderEvent, "startAt" | "recurrenceRule"> &
  Partial<Pick<ReminderEvent, "recurrenceAnchorDay">>;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/**
 * Clock time as a number, ignoring daylight saving: the difference between two values is what
 * a wall clock shows. Only for arithmetic; use parseLocalIso to get a real Date.
 */
function clockMs(iso: string): number {
  const [datePart, timePart = "00:00:00"] = iso.split("T");
  const [y, m, d] = datePart.split("-").map(Number);
  const [hh = 0, mm = 0, ss = 0] = timePart.split(":").map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1, hh, mm, ss);
}

function isoFromClock(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19);
}

export function addMinutesIso(iso: string, minutes: number): string {
  return isoFromClock(clockMs(iso) + minutes * MINUTE_MS);
}

export function minutesBetween(fromIso: string, toIso: string): number {
  return Math.round((clockMs(toIso) - clockMs(fromIso)) / MINUTE_MS);
}

/** Last day an event occupies. One that ends at 00:00 does not reach into that day. */
export function eventLastDay(ev: Pick<ReminderEvent, "startAt" | "endAt">): string {
  const end = clockMs(ev.endAt);
  return isoFromClock(end > clockMs(ev.startAt) ? end - 1000 : end).slice(0, 10);
}

/** Schedule of an event, with the end date when it finishes on another day. */
export function formatEventTimeEs(ev: Pick<ReminderEvent, "startAt" | "endAt" | "allDay">): string {
  const lastDay = eventLastDay(ev);
  const [, month, day] = lastDay.split("-").map(Number);
  const endDate = lastDay === ev.startAt.slice(0, 10) ? "" : `${day} ${MONTHS_SHORT_ES[month - 1]}`;
  if (ev.allDay) return endDate ? `Todo el día, hasta el ${endDate}` : "Todo el día";
  return `${formatTimeHM(ev.startAt)} – ${endDate ? `${endDate}, ` : ""}${formatTimeHM(ev.endAt)}`;
}

/**
 * Start of the occurrence `index` of a series; 0 is the stored event. Same rules as
 * `db/recurrence.rs`, checked against `recurrence.fixtures.json`.
 */
export function occurrenceStart(ev: SeriesDates, index: number): string | null {
  if (index < 0) return null;
  const start = clockMs(ev.startAt);
  switch (ev.recurrenceRule) {
    case "DAILY":
      return isoFromClock(start + index * DAY_MS);
    case "WEEKLY":
      return isoFromClock(start + index * 7 * DAY_MS);
    case "MONTHLY": {
      const base = new Date(start);
      const month = base.getUTCMonth() + index;
      const daysInMonth = new Date(Date.UTC(base.getUTCFullYear(), month + 1, 0)).getUTCDate();
      const day = Math.min(ev.recurrenceAnchorDay ?? base.getUTCDate(), daysInMonth);
      return isoFromClock(Date.UTC(base.getUTCFullYear(), month, day) + (start % DAY_MS));
    }
    default:
      return index === 0 ? ev.startAt : null;
  }
}

/** Index of the first occurrence that starts after `momentIso`. */
export function firstOccurrenceAfter(ev: SeriesDates, momentIso: string): number {
  const start = clockMs(ev.startAt);
  const moment = clockMs(momentIso);
  if (moment < start) return 0;
  switch (ev.recurrenceRule) {
    case "DAILY":
      return Math.floor((moment - start) / DAY_MS) + 1;
    case "WEEKLY":
      return Math.floor((moment - start) / (7 * DAY_MS)) + 1;
    case "MONTHLY": {
      const from = new Date(start);
      const to = new Date(moment);
      const months =
        (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth();
      return clockMs(occurrenceStart(ev, months)!) > moment ? months : months + 1;
    }
    default:
      return 1;
  }
}

function occurrenceAt(ev: ReminderEvent, index: number): DisplayEvent | null {
  const startAt = occurrenceStart(ev, index);
  if (startAt === null) return null;
  return {
    ...ev,
    startAt,
    endAt: addMinutesIso(startAt, minutesBetween(ev.startAt, ev.endAt)),
    isProjected: index > 0,
  };
}

/** Index of the first occurrence still taking place on `dayKey` or later. */
function firstIndexEndingFrom(ev: ReminderEvent, dayKey: string): number {
  const duration = Math.max(0, minutesBetween(ev.startAt, ev.endAt));
  let index = firstOccurrenceAfter(ev, addMinutesIso(`${dayKey}T00:00:00`, -duration - 1));
  for (;;) {
    const occ = occurrenceAt(ev, index);
    if (!occ || eventLastDay(occ) >= dayKey) return index;
    index++;
  }
}

function isActiveSeries(ev: ReminderEvent): boolean {
  return ev.recurrenceRule !== "NONE" && ev.status !== "COMPLETED";
}

/**
 * The occurrence to act on: for a pending series, the first one of `todayKey` or later. Any
 * other event is returned as it is, even if it is overdue.
 */
export function currentOccurrence(ev: ReminderEvent, todayKey: string): DisplayEvent {
  const occ = isActiveSeries(ev) ? occurrenceAt(ev, firstIndexEndingFrom(ev, todayKey)) : null;
  return occ ?? { ...ev, isProjected: false };
}

/** The last occurrence that ended before `todayKey` without being completed. */
export function overdueOccurrence(ev: ReminderEvent, todayKey: string): DisplayEvent | null {
  return isActiveSeries(ev) ? occurrenceAt(ev, firstIndexEndingFrom(ev, todayKey) - 1) : null;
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
    if (!isActiveSeries(ev)) {
      if (eventLastDay(ev) >= startKey && ev.startAt.slice(0, 10) <= endKey) {
        out.push({ ...ev, isProjected: false });
      }
      continue;
    }
    for (let index = firstIndexEndingFrom(ev, startKey); ; index++) {
      const occ = occurrenceAt(ev, index);
      if (!occ || occ.startAt.slice(0, 10) > endKey) break;
      out.push(occ);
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
