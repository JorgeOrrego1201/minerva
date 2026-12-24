import { describe, expect, it } from "vitest";
import type { RecurrenceRule, ReminderEvent } from "../types";
import {
  currentOccurrence,
  eventLastDay,
  expandRecurringEventsForRange,
  firstOccurrenceAfter,
  formatEventTimeEs,
  occurrenceStart,
  overdueOccurrence,
  parseLocalIso,
} from "./date";
import fixtures from "./recurrence.fixtures.json";

function event(startAt: string, endAt: string, rule: RecurrenceRule = "NONE"): ReminderEvent {
  return {
    id: "e",
    title: "Evento",
    description: "",
    startAt,
    endAt,
    allDay: false,
    color: "#2563EB",
    category: "General",
    recurrenceRule: rule,
    remindBeforeMinutes: 10,
    status: "PENDING",
    lastNotifiedAt: null,
    snoozeUntil: null,
    linkedNoteId: null,
    createdAt: startAt,
    updatedAt: startAt,
    lastNotifiedOccurrence: null,
    recurrenceAnchorDay: Number(startAt.slice(8, 10)),
  };
}

const startsIn = (ev: ReminderEvent, from: string, to: string) =>
  expandRecurringEventsForRange([ev], parseLocalIso(from), parseLocalIso(to)).map((e) => e.startAt);

describe("recurrencias (mismos casos que Rust)", () => {
  it.each(fixtures)("$name", ({ start, rule, anchorDay, after, next }) => {
    const series = {
      startAt: start,
      recurrenceRule: rule as RecurrenceRule,
      recurrenceAnchorDay: anchorDay,
    };
    const first = firstOccurrenceAfter(series, after);
    expect(next.map((_, i) => occurrenceStart(series, first + i))).toEqual(next);
  });
});

describe("expandRecurringEventsForRange", () => {
  it("una serie diaria sigue visible años después", () => {
    const ev = event("2026-01-01T08:00:00", "2026-01-01T08:15:00", "DAILY");
    expect(startsIn(ev, "2029-05-01", "2029-05-02")).toEqual([
      "2029-05-01T08:00:00",
      "2029-05-02T08:00:00",
    ]);
  });

  it("incluye la repetición que empezó antes del rango y sigue en curso", () => {
    const ev = event("2026-01-05T22:00:00", "2026-01-07T01:00:00", "WEEKLY");
    expect(startsIn(ev, "2026-01-14", "2026-01-14")).toEqual(["2026-01-12T22:00:00"]);
    expect(startsIn(ev, "2026-01-15", "2026-01-15")).toEqual([]);
  });

  it("un evento que acaba a las 00:00 no ocupa el día siguiente", () => {
    const ev = event("2026-01-05T23:00:00", "2026-01-06T00:00:00");
    expect(eventLastDay(ev)).toBe("2026-01-05");
    expect(startsIn(ev, "2026-01-06", "2026-01-06")).toEqual([]);
  });
});

describe("ocurrencia actual y atrasada", () => {
  const ev = event("2026-01-01T08:00:00", "2026-01-01T08:15:00", "DAILY");

  it("salta a la de hoy y conserva la atrasada", () => {
    expect(currentOccurrence(ev, "2026-03-10").startAt).toBe("2026-03-10T08:00:00");
    expect(overdueOccurrence(ev, "2026-03-10")!.startAt).toBe("2026-03-09T08:00:00");
  });

  it("no hay atrasada si la serie aún no ha empezado", () => {
    expect(currentOccurrence(ev, "2025-12-01").startAt).toBe(ev.startAt);
    expect(overdueOccurrence(ev, "2025-12-01")).toBeNull();
  });
});

describe("formatEventTimeEs", () => {
  it("añade la fecha de fin solo si termina otro día", () => {
    expect(formatEventTimeEs(event("2026-12-23T09:00:00", "2026-12-23T10:00:00"))).toBe("09:00 – 10:00");
    expect(formatEventTimeEs(event("2026-12-23T23:00:00", "2026-12-24T00:00:00"))).toBe("23:00 – 00:00");
    expect(formatEventTimeEs(event("2026-12-23T23:00:00", "2026-12-24T01:00:00"))).toBe("23:00 – 24 dic, 01:00");
    const allDay = { ...event("2026-12-23T00:00:00", "2026-12-25T23:59:00"), allDay: true };
    expect(formatEventTimeEs(allDay)).toBe("Todo el día, hasta el 25 dic");
  });
});
