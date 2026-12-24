// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import type { CreateEventInput, ReminderEvent } from "../types";
import { CalendarView } from "./calendarView";

const HOUR = 54;

describe("CalendarView", () => {
  let root: HTMLElement;
  let view: CalendarView;

  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const stored = async (id: string) => (await api.listEvents()).find((e) => e.id === id)!;
  const create = (title: string, startAt: string, endAt: string, extra: Partial<CreateEventInput> = {}) =>
    api.createEvent({ title, startAt, endAt, allDay: false, color: "#2563EB", category: "General", ...extra });
  const show = async (mode: string) => {
    await view.refresh();
    $(`[data-view="${mode}"]`).click();
  };
  const undo = async (id: string, prev: ReminderEvent) => {
    [...document.querySelectorAll<HTMLButtonElement>("button")]
      .filter((b) => b.textContent?.includes("Deshacer"))
      .pop()!
      .click();
    await vi.waitFor(async () => expect(await stored(id)).toEqual(prev));
  };
  const setValue = (sel: string, value: string) => {
    $<HTMLInputElement>(sel).value = value;
    $(sel).dispatchEvent(new Event("change", { bubbles: true }));
  };
  const submit = () => $("#ev-form").dispatchEvent(new Event("submit", { cancelable: true }));

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 2, 10, 12, 0) });
    Element.prototype.scrollIntoView = () => {};
    for (const ev of await api.listEvents()) await api.deleteEvent(ev.id);
    root = document.createElement("div");
    document.body.appendChild(root);
    view = new CalendarView(root, () => [], () => {});
    await view.refresh();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("Próximos muestra y completa la repetición de hoy", async () => {
    const ev = { ...(await create("Pastilla", "2026-01-01T18:00:00", "2026-01-01T18:15:00", { recurrenceRule: "DAILY" })) };
    await view.refresh();
    const btn = $<HTMLButtonElement>("[data-complete-id]");
    expect(btn.dataset.occ).toBe("2026-03-10T18:00:00");
    btn.click();
    await vi.waitFor(async () => expect((await stored(ev.id)).startAt).toBe("2026-03-11T18:00:00"));
    await vi.waitFor(() => expect(document.body.textContent).toContain("Deshacer"));
    await undo(ev.id, ev);
  });

  it("Agenda lista la atrasada, la de hoy y 30 días; las futuras no se completan", async () => {
    await create("Pastilla", "2026-01-01T18:00:00", "2026-01-01T18:15:00", { recurrenceRule: "DAILY" });
    await show("agenda");
    const starts = [...document.querySelectorAll<HTMLElement>("[data-ag-complete]")].map((b) => b.dataset.occ);
    expect(starts).toEqual(["2026-03-09T18:00:00", "2026-03-10T18:00:00"]);
    expect(document.querySelectorAll(".check-placeholder")).toHaveLength(30);
  });

  it("un aviso antiguo no reabre un recordatorio ya completado", async () => {
    const ev = await create("Llamar", "2026-03-10T11:00:00", "2026-03-10T11:30:00");
    const alert = { ...ev };
    await api.completeEvent(ev.id);
    await view.completeFromAlert(alert);
    expect((await stored(ev.id)).status).toBe("COMPLETED");
  });

  it("a las 23:00 propone terminar a las 00:00 del día siguiente", async () => {
    view.openCreateModal({ startHour: 23, prefillTitle: "Tarde" });
    expect($<HTMLInputElement>("#ev-end-date").value).toBe("2026-03-11");
    submit();
    await vi.waitFor(async () => expect(await api.listEvents()).toHaveLength(1));
    expect((await api.listEvents())[0]).toMatchObject({
      startAt: "2026-03-10T23:00:00",
      endAt: "2026-03-11T00:00:00",
    });
  });

  it("23:00 – 00:00 marcado como todo el día ocupa un solo día", async () => {
    view.openCreateModal({ startHour: 23, prefillTitle: "Tarde" });
    $<HTMLInputElement>("#ev-all-day").click();
    expect($<HTMLInputElement>("#ev-end-date").value).toBe("2026-03-10");
    $<HTMLInputElement>("#ev-all-day").click();
    expect($<HTMLInputElement>("#ev-end-date").value).toBe("2026-03-11");
  });

  it("cambiar el inicio desplaza el final y editar avisa de que se actualizó", async () => {
    const ev = await create("Turno", "2026-03-10T23:00:00", "2026-03-11T01:00:00");
    await view.refresh();
    view.openCreateModal({ event: { ...ev } });
    setValue("#ev-date", "2026-03-20");
    expect($<HTMLInputElement>("#ev-end-date").value).toBe("2026-03-21");
    submit();
    await vi.waitFor(() => expect(document.body.textContent).toContain("Recordatorio actualizado"));
    expect(await stored(ev.id)).toMatchObject({ startAt: "2026-03-20T23:00:00", endAt: "2026-03-21T01:00:00" });
  });

  it("rechaza un final anterior al inicio", async () => {
    view.openCreateModal({ startHour: 9, prefillTitle: "Mal" });
    setValue("#ev-end-date", "2026-03-09");
    submit();
    expect($("#ev-time-error").classList.contains("hidden")).toBe(false);
    expect(await api.listEvents()).toHaveLength(0);
  });

  it("dibuja en cada día la parte de un evento que cruza la medianoche", async () => {
    await create("Turno", "2026-03-10T23:00:00", "2026-03-11T01:00:00");
    await show("week");
    const blocks = [...document.querySelectorAll<HTMLElement>(".time-event-block")];
    expect(blocks.map((b) => [b.closest<HTMLElement>("[data-col-date]")!.dataset.colDate, b.style.top, b.style.height])).toEqual([
      ["2026-03-10", `${23 * HOUR}px`, `${HOUR}px`],
      ["2026-03-11", "0px", `${HOUR}px`],
    ]);
    expect(blocks.map((b) => b.getAttribute("draggable"))).toEqual(["true", "false"]);
    expect(blocks.map((b) => b.querySelector(".resize-handle") !== null)).toEqual([false, true]);
  });

  it("redimensionar la parte final conserva el inicio y se puede deshacer", async () => {
    const ev = { ...(await create("Turno", "2026-03-10T23:00:00", "2026-03-11T01:00:00")) };
    await show("week");
    $(".resize-handle").dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientY: 0 }));
    window.dispatchEvent(new MouseEvent("pointermove", { clientY: HOUR }));
    window.dispatchEvent(new MouseEvent("pointerup", { clientY: HOUR }));
    await vi.waitFor(async () => expect((await stored(ev.id)).endAt).toBe("2026-03-11T02:00:00"));
    expect((await stored(ev.id)).startAt).toBe(ev.startAt);
    await vi.waitFor(() => expect(document.body.textContent).toContain("Deshacer"));
    await undo(ev.id, ev);
  });

  it("arrastrar en Mes desde el segundo día mueve lo arrastrado y conserva la duración", async () => {
    const ev = { ...(await create("Turno", "2026-03-10T23:00:00", "2026-03-11T01:10:00")) };
    await show("month");
    const drag = (el: Element, type: string) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(e, { dataTransfer: { setData() {}, getData: () => ev.id, setDragImage() {} } });
      el.dispatchEvent(e);
    };
    drag($('[data-cell-date="2026-03-11"] [data-ev-id]'), "dragstart");
    drag($('[data-cell-date="2026-03-13"]'), "drop");
    await vi.waitFor(async () =>
      expect(await stored(ev.id)).toMatchObject({ startAt: "2026-03-12T23:00:00", endAt: "2026-03-13T01:10:00" })
    );
  });
});
