import { api } from "../api";
import {
  CATEGORY_PRESETS,
  type CalendarViewMode,
  type DisplayEvent,
  type Note,
  type NoteSummary,
  type ReminderEvent,
} from "../types";
import {
  MONTHS_ES,
  MONTHS_SHORT_ES,
  WEEKDAYS_MINI_ES,
  WEEKDAYS_SHORT_ES,
  addDays,
  addMinutesIso,
  buildMonthGrid,
  currentOccurrence,
  escapeHtml,
  eventLastDay,
  expandRecurringEventsForRange,
  formatEventTimeEs,
  formatFullDateEs,
  formatTimeHM,
  isSameDay,
  minutesBetween,
  overdueOccurrence,
  pad2,
  parseLocalIso,
  recurrenceLabelEs,
  remindBeforeLabelEs,
  startOfWeekMonday,
  toDateKey,
} from "../utils/date";
import { showStatusToast } from "../utils/dialogs";
import { bindCollapsibleSections } from "../utils/collapsible";
import { icons } from "../utils/icons";
import { EventModal, type EventModalDefaults } from "./eventModal";

const HOUR_HEIGHT = 54;
const DAY_MINUTES = 24 * 60;
/** Days of a recurring series listed in Agenda. */
const AGENDA_SERIES_DAYS = 30;

/** Part of an event drawn in one day column. */
interface PositionedEvent {
  ev: DisplayEvent;
  startMins: number;
  endMins: number;
  /** Whether the event really starts / ends in this column, and not in another day. */
  startsHere: boolean;
  endsHere: boolean;
  topPx: number;
  heightPx: number;
  col: number;
  totalCols: number;
}

/** Shorter blocks show the time and title in one line. */
const TWO_LINE_BLOCK_PX = 44;

// Month view sizes in styles.css: weekday row, padding and header of a cell, and chip plus gap
const MONTH_WEEKDAYS_HEIGHT = 30;
const MONTH_CELL_CHROME = 38;
const MONTH_CHIP_STEP = 24;

function eventLabel(ev: ReminderEvent): string {
  const extras = [
    ev.recurrenceRule !== "NONE" ? "se repite" : "",
    ev.status === "COMPLETED" ? "completado" : "",
  ].filter(Boolean);
  return [ev.title, formatEventTimeEs(ev), ...extras].join(", ");
}

export class CalendarView {
  private root: HTMLElement;
  private events: ReminderEvent[] = [];
  private getNotes: () => NoteSummary[];
  private onOpenNote: (noteId: string) => void;
  private onTodayCountChanged?: (count: number) => void;
  private modal: EventModal;

  private viewMode: CalendarViewMode = "month";
  private focusDate = new Date();
  private miniMonthDate = new Date();
  private enabledCategories = new Set<string>(CATEGORY_PRESETS.map((c) => c.name));
  private agendaFilter: "pending" | "completed" | "all" = "pending";
  private nowLineTimer: number | null = null;
  private suppressNextClick = false;
  /** Day the dragged month chip was picked from; it may not be the first day of the event. */
  private dragOriginDay: string | null = null;
  private sidebarCollapsed = false;
  private renderedMonthRows = 0;

  private layoutEl!: HTMLElement;
  private sidebarToggleBtn!: HTMLButtonElement;
  private rangeTitleEl!: HTMLElement;
  private miniCalEl!: HTMLElement;
  private upcomingEl!: HTMLElement;
  private mainBodyEl!: HTMLElement;

  constructor(
    root: HTMLElement,
    getNotes: () => NoteSummary[],
    onOpenNote: (noteId: string) => void,
    onTodayCountChanged?: (count: number) => void,
    onCreateMeetingNote?: (ev: ReminderEvent) => Promise<Note>
  ) {
    this.root = root;
    this.getNotes = getNotes;
    this.onOpenNote = onOpenNote;
    this.onTodayCountChanged = onTodayCountChanged;
    this.modal = new EventModal(
      () => this.refresh(),
      (noteId) => this.onOpenNote(noteId),
      (ev) => this.completeEventWithUndo(ev.id, currentOccurrence(ev, toDateKey(new Date())).startAt),
      onCreateMeetingNote
    );
    this.renderShell();
    this.bindEvents();
  }

  public async load(): Promise<void> {
    await this.refresh();
    if (!this.nowLineTimer) {
      this.nowLineTimer = window.setInterval(() => {
        if (this.viewMode === "week" || this.viewMode === "day") {
          this.updateNowLine();
        }
      }, 60_000);
    }
  }

  public async refresh(): Promise<void> {
    this.events = await api.listEvents();
    this.emitTodayPendingCount();
    this.renderMiniCalendar();
    this.renderUpcoming();
    this.renderMainView();
  }

  public openCreateModal(defaults: EventModalDefaults = {}): void {
    this.modal.open(
      {
        date: defaults.date ?? this.focusDate,
        startHour: defaults.startHour,
        event: defaults.event,
        prefillTitle: defaults.prefillTitle,
        prefillDescription: defaults.prefillDescription,
        linkedNoteId: defaults.linkedNoteId,
      },
      this.getNotes()
    );
  }

  /** Every event, with each pending series at its current occurrence. */
  public getAllEvents(): ReminderEvent[] {
    const todayKey = toDateKey(new Date());
    return this.events.map((ev) => currentOccurrence(ev, todayKey));
  }

  public toggleSidebar(forceState?: boolean): void {
    this.sidebarCollapsed =
      forceState !== undefined ? forceState : !this.sidebarCollapsed;
    this.applySidebarState();
    try {
      localStorage.setItem("minerva.calSidebarCollapsed", String(this.sidebarCollapsed));
    } catch {
      // ignore storage errors
    }
  }

  public isSidebarCollapsed(): boolean {
    return this.sidebarCollapsed;
  }

  private applySidebarState(): void {
    this.layoutEl.classList.toggle("sidebar-collapsed", this.sidebarCollapsed);
    this.sidebarToggleBtn.classList.toggle("active", this.sidebarCollapsed);
    this.sidebarToggleBtn.title = this.sidebarCollapsed
      ? "Mostrar barra lateral (Ctrl+\\)"
      : "Ocultar barra lateral (Ctrl+\\)";
    this.sidebarToggleBtn.setAttribute("aria-pressed", String(this.sidebarCollapsed));
  }

  public openEventById(eventId: string): void {
    const ev = this.events.find((e) => e.id === eventId);
    if (!ev) return;
    this.focusDate = parseLocalIso(currentOccurrence(ev, toDateKey(new Date())).startAt);
    this.miniMonthDate = new Date(this.focusDate.getFullYear(), this.focusDate.getMonth(), 1);
    this.renderMiniCalendar();
    this.renderMainView();
    this.openCreateModal({ event: ev });
  }

  private emitTodayPendingCount(): void {
    const today = new Date();
    const expanded = expandRecurringEventsForRange(this.events, today, today);
    const count = expanded.filter((ev) => ev.status !== "COMPLETED").length;
    this.onTodayCountChanged?.(count);
  }

  private renderShell(): void {
    this.root.innerHTML = `
      <div class="calendar-layout" id="calendar-layout">
        <aside class="app-sidebar calendar-sidebar">
          <div data-nav-slot="top"></div>
          <div class="sidebar-create">
            <button class="btn btn-primary" id="btn-create-event" title="Crear recordatorio (Ctrl+N)">
              ${icons.plus(15)} <span>Crear recordatorio</span>
            </button>
          </div>

          <div class="sidebar-scroll">
            <div class="mini-cal" id="mini-cal-mount"></div>

            <section class="sidebar-section">
              <div class="section-header-row">
                <button type="button" class="section-label section-toggle" data-section-toggle="upcoming" aria-controls="upcoming-list">${icons.chevronRightSm(12)} Próximos recordatorios</button>
              </div>
              <div class="upcoming-list" id="upcoming-list"></div>
            </section>

            <section class="sidebar-section">
              <div class="section-header-row">
                <button type="button" class="section-label section-toggle" data-section-toggle="categories" aria-controls="category-filters">${icons.chevronRightSm(12)} Categorías</button>
              </div>
              <div class="category-filters" id="category-filters">
                ${CATEGORY_PRESETS.map(
                  (c) => `
                    <label class="side-row">
                      <input type="checkbox" checked data-cat-filter="${c.name}" />
                      <span class="side-row-label">${c.name}</span>
                      <span class="dot" style="background:${c.color}"></span>
                    </label>`
                ).join("")}
              </div>
            </section>
          </div>
          <div data-nav-slot="bottom"></div>
        </aside>

        <section class="calendar-main">
          <header class="calendar-header">
            <div class="cal-nav-group">
              <button class="icon-btn sidebar-toggle-btn" id="btn-toggle-cal-sidebar" title="Ocultar barra lateral (Ctrl+\\)">${icons.panelLeft(16)}</button>
              <button class="btn btn-ghost btn-sm" id="btn-cal-today">Hoy</button>
              <div class="nav-arrows">
                <button class="icon-btn" id="btn-cal-prev" title="Anterior" aria-label="Anterior">${icons.chevronLeft(16)}</button>
                <button class="icon-btn" id="btn-cal-next" title="Siguiente" aria-label="Siguiente">${icons.chevronRight(16)}</button>
              </div>
              <h1 class="cal-range-title" id="cal-range-title"></h1>
            </div>

            <div class="cal-actions-group">
              <div class="segmented-control" id="view-switcher" role="group" aria-label="Vista del calendario">
                <button class="seg-btn active" data-view="month" aria-pressed="true">Mes</button>
                <button class="seg-btn" data-view="week" aria-pressed="false">Semana</button>
                <button class="seg-btn" data-view="day" aria-pressed="false">Día</button>
                <button class="seg-btn" data-view="agenda" aria-pressed="false">Agenda</button>
              </div>
            </div>
          </header>

          <div class="calendar-body" id="calendar-body"></div>
        </section>
      </div>
    `;

    this.layoutEl = this.root.querySelector("#calendar-layout")!;
    this.sidebarToggleBtn = this.root.querySelector("#btn-toggle-cal-sidebar")!;
    this.rangeTitleEl = this.root.querySelector("#cal-range-title")!;
    this.miniCalEl = this.root.querySelector("#mini-cal-mount")!;
    this.upcomingEl = this.root.querySelector("#upcoming-list")!;
    this.mainBodyEl = this.root.querySelector("#calendar-body")!;
  }

  private bindEvents(): void {
    bindCollapsibleSections(this.root);
    this.root.querySelector("#btn-create-event")!.addEventListener("click", () => {
      this.openCreateModal({ date: this.focusDate });
    });

    this.sidebarToggleBtn.addEventListener("click", () => this.toggleSidebar());
    window.addEventListener("resize", () => {
      if (this.viewMode !== "month" || this.mainBodyEl.clientHeight === 0) return;
      if (this.monthCellRows() !== this.renderedMonthRows) this.renderMainView();
    });
    try {
      this.sidebarCollapsed = localStorage.getItem("minerva.calSidebarCollapsed") === "true";
    } catch {
      this.sidebarCollapsed = false;
    }
    this.applySidebarState();

    this.root.querySelector("#btn-cal-today")!.addEventListener("click", () => {
      this.focusDate = new Date();
      this.miniMonthDate = new Date();
      this.renderMiniCalendar();
      this.renderMainView();
    });

    this.root.querySelector("#btn-cal-prev")!.addEventListener("click", () => this.stepRange(-1));
    this.root.querySelector("#btn-cal-next")!.addEventListener("click", () => this.stepRange(1));

    this.root.querySelector("#view-switcher")!.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-view]");
      if (!btn) return;
      this.setViewMode(btn.dataset.view as CalendarViewMode);
    });

    this.root.querySelectorAll<HTMLInputElement>("[data-cat-filter]").forEach((chk) => {
      chk.addEventListener("change", () => {
        const cat = chk.dataset.catFilter!;
        if (chk.checked) this.enabledCategories.add(cat);
        else this.enabledCategories.delete(cat);
        this.renderMiniCalendar();
        this.renderUpcoming();
        this.renderMainView();
      });
    });
  }

  private setViewMode(mode: CalendarViewMode): void {
    this.viewMode = mode;
    this.root.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === mode);
      b.setAttribute("aria-pressed", String(b.dataset.view === mode));
    });
    this.renderMainView();
  }

  private stepRange(dir: -1 | 1): void {
    const d = new Date(this.focusDate);
    if (this.viewMode === "month") {
      d.setMonth(d.getMonth() + dir);
    } else if (this.viewMode === "week") {
      d.setDate(d.getDate() + dir * 7);
    } else {
      d.setDate(d.getDate() + dir);
    }
    this.focusDate = d;
    this.miniMonthDate = new Date(d.getFullYear(), d.getMonth(), 1);
    this.renderMiniCalendar();
    this.renderMainView();
  }

  private getFilteredEvents(): ReminderEvent[] {
    return this.events.filter((ev) => {
      if (this.enabledCategories.has(ev.category)) return true;
      const isPreset = CATEGORY_PRESETS.some((p) => p.name === ev.category);
      return !isPreset && this.enabledCategories.has("General");
    });
  }

  private eventsForDay(dateKey: string, list: DisplayEvent[]): DisplayEvent[] {
    return list
      .filter((ev) => ev.startAt.slice(0, 10) <= dateKey && eventLastDay(ev) >= dateKey)
      .sort((a, b) => {
        if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
        return a.startAt.localeCompare(b.startAt);
      });
  }

  // ==================== MINI CALENDAR ====================

  private renderMiniCalendar(): void {
    const year = this.miniMonthDate.getFullYear();
    const month = this.miniMonthDate.getMonth();
    const days = buildMonthGrid(year, month);
    const today = new Date();
    const filtered = this.getFilteredEvents();
    const expanded = expandRecurringEventsForRange(filtered, days[0], days[days.length - 1]);

    const daysWithEvents = new Set<string>();
    expanded.forEach((ev) => {
      if (ev.status === "COMPLETED") return;
      const lastDay = eventLastDay(ev);
      days.map(toDateKey)
        .filter((key) => key >= ev.startAt.slice(0, 10) && key <= lastDay)
        .forEach((key) => daysWithEvents.add(key));
    });

    this.miniCalEl.innerHTML = `
      <div class="mini-cal-header">
        <span class="mini-cal-title">${MONTHS_ES[month]} ${year}</span>
        <div class="mini-cal-arrows">
          <button class="icon-btn-xs" id="mini-prev" title="Mes anterior" aria-label="Mes anterior">${icons.chevronLeft(14)}</button>
          <button class="icon-btn-xs" id="mini-next" title="Mes siguiente" aria-label="Mes siguiente">${icons.chevronRight(14)}</button>
        </div>
      </div>
      <div class="mini-cal-weekdays">
        ${WEEKDAYS_MINI_ES.map((w) => `<span>${w}</span>`).join("")}
      </div>
      <div class="mini-cal-grid">
        ${days
          .map((d) => {
            const key = toDateKey(d);
            const otherMonth = d.getMonth() !== month;
            const isToday = isSameDay(d, today);
            const isSelected = isSameDay(d, this.focusDate);
            const hasEvent = daysWithEvents.has(key);
            return `
              <button class="mini-day ${otherMonth ? "muted" : ""} ${isToday ? "today" : ""} ${isSelected ? "selected" : ""}" data-mini-date="${key}" aria-label="${escapeHtml(formatFullDateEs(d).toLowerCase())}${hasEvent ? ", con recordatorios" : ""}"${isSelected ? ' aria-current="date"' : ""}>
                <span>${d.getDate()}</span>
                ${hasEvent ? `<span class="mini-dot"></span>` : ""}
              </button>`;
          })
          .join("")}
      </div>
    `;

    this.miniCalEl.querySelector("#mini-prev")!.addEventListener("click", () => {
      this.miniMonthDate = new Date(year, month - 1, 1);
      this.renderMiniCalendar();
    });
    this.miniCalEl.querySelector("#mini-next")!.addEventListener("click", () => {
      this.miniMonthDate = new Date(year, month + 1, 1);
      this.renderMiniCalendar();
    });
    this.miniCalEl.querySelectorAll<HTMLButtonElement>("[data-mini-date]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [y, m, day] = btn.dataset.miniDate!.split("-").map(Number);
        this.focusDate = new Date(y, m - 1, day);
        this.miniMonthDate = new Date(y, m - 1, 1);
        this.renderMiniCalendar();
        this.renderMainView();
      });
    });
  }

  // ==================== UPCOMING SIDEBAR (LOCAL TIMEZONE FIX) ====================

  private renderUpcoming(): void {
    const todayKey = toDateKey(new Date());
    const upcoming = this.getFilteredEvents()
      .filter((ev) => ev.status !== "COMPLETED")
      .map((ev) => currentOccurrence(ev, todayKey))
      .filter((ev) => eventLastDay(ev) >= todayKey)
      .sort((a, b) => a.startAt.localeCompare(b.startAt))
      .slice(0, 6);

    if (upcoming.length === 0) {
      this.upcomingEl.innerHTML = `<div class="list-empty-sm">Sin recordatorios pendientes</div>`;
      return;
    }

    this.upcomingEl.innerHTML = upcoming
      .map((ev) => {
        const d = parseLocalIso(ev.startAt);
        const dateLabel = `${d.getDate()} ${MONTHS_SHORT_ES[d.getMonth()]}`;
        const timeLabel = ev.allDay ? "Todo el día" : formatTimeHM(ev.startAt);
        return `
          <div class="upcoming-item" data-up-id="${ev.id}">
            <button class="check-circle" data-complete-id="${ev.id}" data-occ="${ev.startAt}" title="Completar" aria-label="Completar ${escapeHtml(ev.title)}">✓</button>
            <button type="button" class="upcoming-info">
              <span class="upcoming-title">${escapeHtml(ev.title)}</span>
              <span class="upcoming-meta">
                <span class="dot" style="background:${escapeHtml(ev.color)}"></span>
                <span>${dateLabel} · ${timeLabel}</span>
              </span>
            </button>
          </div>`;
      })
      .join("");

    this.upcomingEl.querySelectorAll<HTMLButtonElement>("[data-complete-id]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await this.completeEventWithUndo(btn.dataset.completeId!, btn.dataset.occ!);
      });
    });

    this.upcomingEl.querySelectorAll<HTMLElement>("[data-up-id]").forEach((item) => {
      item.addEventListener("click", () => {
        const ev = this.events.find((x) => x.id === item.dataset.upId);
        if (ev) this.openCreateModal({ event: ev });
      });
    });
  }

  // ==================== MAIN VIEW DISPATCH ====================

  private renderMainView(): void {
    const filtered = this.getFilteredEvents();
    if (this.viewMode === "month") {
      this.rangeTitleEl.textContent = `${MONTHS_ES[this.focusDate.getMonth()]} de ${this.focusDate.getFullYear()}`;
      this.renderMonthView(filtered);
    } else if (this.viewMode === "week") {
      const start = startOfWeekMonday(this.focusDate);
      const end = addDays(start, 6);
      if (start.getMonth() === end.getMonth()) {
        this.rangeTitleEl.textContent = `${start.getDate()} – ${end.getDate()} de ${MONTHS_ES[start.getMonth()].toLowerCase()} de ${start.getFullYear()}`;
      } else {
        this.rangeTitleEl.textContent = `${start.getDate()} ${MONTHS_SHORT_ES[start.getMonth()]} – ${end.getDate()} ${MONTHS_SHORT_ES[end.getMonth()]} ${end.getFullYear()}`;
      }
      this.renderWeekView(start, filtered);
    } else if (this.viewMode === "day") {
      this.rangeTitleEl.textContent = formatFullDateEs(this.focusDate);
      this.renderDayView(this.focusDate, filtered);
    } else {
      this.rangeTitleEl.textContent = "Agenda de recordatorios";
      this.renderAgendaView(filtered);
    }

    this.mainBodyEl.classList.remove("cal-view-enter");
    void this.mainBodyEl.offsetWidth;
    this.mainBodyEl.classList.add("cal-view-enter");
  }

  // ==================== MONTH VIEW (WITH RECURRING PROJECTION) ====================

  /** Chips that fit in a month cell with the current window height. */
  private monthCellRows(): number {
    const height = this.mainBodyEl.clientHeight;
    if (height === 0) return 4;
    const cell = (height - MONTH_WEEKDAYS_HEIGHT) / 6;
    return Math.min(8, Math.max(2, Math.floor((cell - MONTH_CELL_CHROME) / MONTH_CHIP_STEP)));
  }

  private renderMonthView(events: ReminderEvent[]): void {
    const year = this.focusDate.getFullYear();
    const month = this.focusDate.getMonth();
    const days = buildMonthGrid(year, month);
    const today = new Date();
    const expanded = expandRecurringEventsForRange(events, days[0], days[days.length - 1]);

    const rows = this.monthCellRows();
    this.renderedMonthRows = rows;

    this.mainBodyEl.innerHTML = `
      <div class="month-view">
        <div class="month-weekdays">
          ${WEEKDAYS_SHORT_ES.map((w) => `<div class="month-wd-cell">${w}</div>`).join("")}
        </div>
        <div class="month-grid">
          ${days
            .map((d) => {
              const key = toDateKey(d);
              const other = d.getMonth() !== month;
              const isToday = isSameDay(d, today);
              const dayEvents = this.eventsForDay(key, expanded);
              // The "+N más" link takes one of the rows
              const visible = dayEvents.slice(0, dayEvents.length > rows ? rows - 1 : rows);
              const overflow = dayEvents.length - visible.length;
              return `
                <div class="month-cell ${other ? "other-month" : ""} ${isToday ? "is-today" : ""}" data-cell-date="${key}">
                  <div class="month-cell-header">
                    <span class="day-number ${isToday ? "today-badge" : ""}">${d.getDate()}</span>
                  </div>
                  <div class="month-cell-events">
                    ${visible
                      .map((ev) => {
                        const completed = ev.status === "COMPLETED";
                        const projected = Boolean(ev.isProjected);
                        const timeTxt = ev.allDay ? "" : `<span class="chip-time">${formatTimeHM(ev.startAt)}</span>`;
                        const tip = eventLabel(ev);
                        return `
                          <button class="event-chip ${completed ? "completed" : ""} ${projected ? "projected" : ""}" data-ev-id="${ev.id}" draggable="${!projected}" style="--ev-color:${escapeHtml(ev.color)}" title="${escapeHtml(tip)}">
                            ${timeTxt}
                            <span class="chip-title">${escapeHtml(ev.title)}</span>
                            ${ev.recurrenceRule !== "NONE" ? `<span class="chip-rec" aria-hidden="true">↻</span><span class="sr-only">se repite</span>` : ""}
                          </button>`;
                      })
                      .join("")}
                    ${
                      overflow > 0
                        ? `<button class="overflow-link" data-overflow-date="${key}" aria-label="Ver ${overflow} más del ${escapeHtml(formatFullDateEs(d).toLowerCase())}">+${overflow} más</button>`
                        : ""
                    }
                  </div>
                </div>`;
            })
            .join("")}
        </div>
      </div>
    `;

    this.mainBodyEl.querySelectorAll<HTMLElement>("[data-cell-date]").forEach((cell) => {
      cell.addEventListener("click", (e) => {
        if ((e.target as HTMLElement).closest("[data-ev-id], [data-overflow-date]")) return;
        const [y, m, day] = cell.dataset.cellDate!.split("-").map(Number);
        this.openCreateModal({ date: new Date(y, m - 1, day), startHour: 9 });
      });

      cell.addEventListener("dragover", (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        cell.classList.add("drop-target");
      });
      cell.addEventListener("dragleave", () => {
        cell.classList.remove("drop-target");
      });
      cell.addEventListener("drop", async (e) => {
        e.preventDefault();
        cell.classList.remove("drop-target");
        const evId = e.dataTransfer?.getData("text/plain");
        if (!evId) return;
        await this.moveEventByDays(evId, this.dragOriginDay, cell.dataset.cellDate!);
      });
    });

    this.mainBodyEl.querySelectorAll<HTMLElement>("[data-ev-id]").forEach((chip) => {
      chip.addEventListener("click", (e) => {
        e.stopPropagation();
        const ev = this.events.find((x) => x.id === chip.dataset.evId);
        if (ev) this.openCreateModal({ event: ev });
      });
      chip.addEventListener("dragstart", (e) => {
        if (chip.getAttribute("draggable") !== "true") {
          e.preventDefault();
          return;
        }
        e.dataTransfer?.setData("text/plain", chip.dataset.evId!);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
        this.dragOriginDay = chip.closest<HTMLElement>("[data-cell-date]")?.dataset.cellDate ?? null;
        chip.classList.add("dragging");
      });
      chip.addEventListener("dragend", () => {
        chip.classList.remove("dragging");
      });
    });

    this.mainBodyEl.querySelectorAll<HTMLElement>("[data-overflow-date]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const [y, m, day] = btn.dataset.overflowDate!.split("-").map(Number);
        this.focusDate = new Date(y, m - 1, day);
        this.setViewMode("day");
      });
    });
  }

  // ==================== WEEK & DAY TIME GRID ====================

  private renderWeekView(weekStart: Date, events: ReminderEvent[]): void {
    const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
    this.renderTimeGrid(days, events);
  }

  private renderDayView(day: Date, events: ReminderEvent[]): void {
    this.renderTimeGrid([day], events);
  }

  private renderTimeGrid(days: Date[], events: ReminderEvent[]): void {
    const today = new Date();
    const hours = Array.from({ length: 24 }, (_, h) => h);
    const colStyle = `grid-template-columns: 60px repeat(${days.length}, minmax(0, 1fr))`;
    const expanded = expandRecurringEventsForRange(events, days[0], days[days.length - 1]);

    const allDayRowHtml = days
      .map((d) => {
        const key = toDateKey(d);
        const allDayEvs = this.eventsForDay(key, expanded).filter((e) => e.allDay);
        return `
          <div class="allday-col" data-allday-date="${key}">
            ${allDayEvs
              .map(
                (ev) => `
                  <button class="event-chip ${ev.status === "COMPLETED" ? "completed" : ""} ${ev.isProjected ? "projected" : ""}" data-ev-id="${ev.id}" style="--ev-color:${escapeHtml(ev.color)}">
                    <span class="chip-title">${escapeHtml(ev.title)}</span>
                  </button>`
              )
              .join("")}
          </div>`;
      })
      .join("");

    const dayColumnsHtml = days
      .map((d) => {
        const key = toDateKey(d);
        const timed = this.eventsForDay(key, expanded).filter((e) => !e.allDay);
        const positioned = layoutTimedEvents(timed, key);
        const isToday = isSameDay(d, today);

        return `
          <div class="time-day-col ${isToday ? "is-today-col" : ""}" data-col-date="${key}" style="height:${24 * HOUR_HEIGHT}px">
            ${hours
              .map(
                (h) =>
                  `<div class="hour-slot" data-slot-date="${key}" data-slot-hour="${h}" style="height:${HOUR_HEIGHT}px"></div>`
              )
              .join("")}
            ${isToday ? `<div class="now-line" id="cal-now-line"><span class="now-dot"></span></div>` : ""}
            ${positioned
              .map((p) => {
                const widthPct = 100 / p.totalCols;
                const leftPct = p.col * widthPct;
                const completed = p.ev.status === "COMPLETED";
                const projected = Boolean(p.ev.isProjected);
                return `
                  <div class="time-event-block ${completed ? "completed" : ""} ${projected ? "projected" : ""} ${p.heightPx < TWO_LINE_BLOCK_PX ? "is-short" : ""}" role="button" tabindex="0" aria-label="${escapeHtml(eventLabel(p.ev))}" title="${escapeHtml(eventLabel(p.ev))}" data-ev-id="${p.ev.id}" draggable="${!projected && p.startsHere}"
                       style="top:${p.topPx}px;height:${p.heightPx}px;left:calc(${leftPct}% + 2px);width:calc(${widthPct}% - 4px);--ev-color:${escapeHtml(p.ev.color)}">
                    <div class="teb-title">${escapeHtml(p.ev.title)}</div>
                    <div class="teb-time">${p.heightPx < TWO_LINE_BLOCK_PX ? formatTimeHM(p.ev.startAt) : formatEventTimeEs(p.ev)}${p.ev.recurrenceRule !== "NONE" && p.heightPx >= TWO_LINE_BLOCK_PX ? " · ↻" : ""}</div>
                    ${days.length === 1 && p.ev.description ? `<div class="teb-desc">${escapeHtml(p.ev.description)}</div>` : ""}
                    ${!projected && p.endsHere ? `<div class="resize-handle" data-resize-id="${p.ev.id}" data-start-mins="${p.startMins}" data-end-mins="${p.endMins}" title="Arrastra para cambiar la duración"></div>` : ""}
                  </div>`;
              })
              .join("")}
          </div>`;
      })
      .join("");

    this.mainBodyEl.innerHTML = `
      <div class="timegrid-view">
        <div class="timegrid-header" style="${colStyle}">
          <div class="time-gutter-head">Hora</div>
          ${days
            .map((d) => {
              const wd = WEEKDAYS_SHORT_ES[d.getDay() === 0 ? 6 : d.getDay() - 1];
              const isToday = isSameDay(d, today);
              return `
                <div class="tg-day-head ${isToday ? "is-today" : ""}">
                  <span class="tg-wd">${wd}</span>
                  <span class="tg-num ${isToday ? "today-badge" : ""}">${d.getDate()}</span>
                </div>`;
            })
            .join("")}
        </div>

        <div class="timegrid-allday" style="${colStyle}">
          <div class="allday-label">Todo el día</div>
          ${allDayRowHtml}
        </div>

        <div class="timegrid-scroll" id="timegrid-scroll">
          <div class="timegrid-body" style="${colStyle}">
            <div class="time-gutter" style="height:${24 * HOUR_HEIGHT}px">
              ${hours
                .map(
                  (h) =>
                    `<div class="gutter-hour" style="height:${HOUR_HEIGHT}px"><span>${pad2(h)}:00</span></div>`
                )
                .join("")}
            </div>
            ${dayColumnsHtml}
          </div>
        </div>
      </div>
    `;

    this.updateNowLine();

    const scrollEl = this.mainBodyEl.querySelector<HTMLElement>("#timegrid-scroll");
    if (scrollEl) {
      scrollEl.scrollTop = 7.5 * HOUR_HEIGHT;
    }

    this.mainBodyEl.querySelectorAll<HTMLElement>("[data-slot-date]").forEach((slot) => {
      slot.addEventListener("click", () => {
        if (this.suppressNextClick) {
          this.suppressNextClick = false;
          return;
        }
        const [y, m, day] = slot.dataset.slotDate!.split("-").map(Number);
        const hr = Number(slot.dataset.slotHour);
        this.openCreateModal({ date: new Date(y, m - 1, day), startHour: hr });
      });
    });

    // Drop target on entire day column for 15-min precision drag & drop
    this.mainBodyEl.querySelectorAll<HTMLElement>(".time-day-col").forEach((colEl) => {
      colEl.addEventListener("dragover", (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        colEl.classList.add("drop-col-active");
      });
      colEl.addEventListener("dragleave", (e) => {
        if (!colEl.contains(e.relatedTarget as Node | null)) {
          colEl.classList.remove("drop-col-active");
        }
      });
      colEl.addEventListener("drop", async (e) => {
        e.preventDefault();
        colEl.classList.remove("drop-col-active");
        const evId = e.dataTransfer?.getData("text/plain");
        if (!evId) return;
        const rect = colEl.getBoundingClientRect();
        const relY = Math.max(0, Math.min(24 * HOUR_HEIGHT - 1, e.clientY - rect.top));
        const rawMinutes = (relY / HOUR_HEIGHT) * 60;
        const snappedMinutes = Math.min(23 * 60 + 45, Math.max(0, Math.round(rawMinutes / 15) * 15));
        await this.moveEventToDateAndMinute(evId, colEl.dataset.colDate!, snappedMinutes);
      });
    });

    this.mainBodyEl.querySelectorAll<HTMLElement>("[data-ev-id]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        if (this.suppressNextClick) {
          this.suppressNextClick = false;
          return;
        }
        const ev = this.events.find((x) => x.id === el.dataset.evId);
        if (ev) this.openCreateModal({ event: ev });
      });
      if (el.getAttribute("role") === "button") {
        el.addEventListener("keydown", (e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          el.click();
        });
      }

      el.addEventListener("dragstart", (e) => {
        if (el.getAttribute("draggable") !== "true") {
          e.preventDefault();
          return;
        }
        e.dataTransfer?.setData("text/plain", el.dataset.evId!);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
        el.classList.add("dragging");
      });
      el.addEventListener("dragend", () => {
        el.classList.remove("dragging");
      });
    });

    // Bottom-edge duration resize (15-min snap)
    this.mainBodyEl.querySelectorAll<HTMLElement>("[data-resize-id]").forEach((handle) => {
      handle.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const evId = handle.dataset.resizeId!;
        const ev = this.events.find((x) => x.id === evId);
        const block = handle.closest<HTMLElement>(".time-event-block");
        if (!ev || !block) return;

        // The block may be the last part of an event that started another day
        const dayKey = block.closest<HTMLElement>("[data-col-date]")!.dataset.colDate!;
        const startMins = Number(handle.dataset.startMins);
        const origEndMins = Number(handle.dataset.endMins);
        const endAtFor = (mins: number) => addMinutesIso(`${dayKey}T00:00:00`, mins);
        const originY = e.clientY;
        const timeLabelEl = block.querySelector<HTMLElement>(".teb-time");
        let latestEndMins = origEndMins;

        block.classList.add("resizing");

        const onMove = (me: PointerEvent) => {
          const deltaPx = me.clientY - originY;
          const deltaMins = (deltaPx / HOUR_HEIGHT) * 60;
          const snapped = Math.round((origEndMins + deltaMins) / 15) * 15;
          latestEndMins = Math.min(DAY_MINUTES, Math.max(startMins + 15, snapped));
          const newHeight = Math.max(20, ((latestEndMins - startMins) / 60) * HOUR_HEIGHT);
          block.style.height = `${newHeight}px`;
          if (timeLabelEl) {
            const resized = { ...ev, endAt: endAtFor(latestEndMins) };
            timeLabelEl.textContent = `${formatEventTimeEs(resized)}${ev.recurrenceRule !== "NONE" ? " · ↻" : ""}`;
          }
        };

        const onUp = async () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          block.classList.remove("resizing");
          this.suppressNextClick = true;
          window.setTimeout(() => {
            this.suppressNextClick = false;
          }, 120);

          if (latestEndMins !== origEndMins) {
            await this.persistMovedEvent(
              ev,
              ev.startAt,
              endAtFor(latestEndMins),
              "Duración actualizada"
            );
          }
        };

        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });
    });
  }

  private async moveEventByDays(
    evId: string,
    fromDateKey: string | null,
    toKey: string
  ): Promise<void> {
    const ev = this.events.find((x) => x.id === evId);
    if (!ev) return;
    const fromKey = fromDateKey ?? ev.startAt.slice(0, 10);
    const delta = minutesBetween(`${fromKey}T00:00:00`, `${toKey}T00:00:00`);
    if (delta === 0) return;
    const startAt = addMinutesIso(ev.startAt, delta);
    const day = parseLocalIso(startAt);
    await this.persistMovedEvent(
      ev,
      startAt,
      addMinutesIso(ev.endAt, delta),
      `Movido al ${day.getDate()} ${MONTHS_SHORT_ES[day.getMonth()]}`
    );
  }

  private async moveEventToDateAndMinute(
    evId: string,
    targetDateKey: string,
    startTotalMins: number
  ): Promise<void> {
    const ev = this.events.find((x) => x.id === evId);
    if (!ev) return;
    const startAt = addMinutesIso(`${targetDateKey}T00:00:00`, startTotalMins);
    if (startAt === ev.startAt) return;
    await this.persistMovedEvent(
      ev,
      startAt,
      addMinutesIso(startAt, minutesBetween(ev.startAt, ev.endAt)),
      `Reprogramado a las ${formatTimeHM(startAt)}`
    );
  }

  /** `occurrenceStartAt` is the occurrence shown to the user, which may not be the stored one. */
  public async completeEventWithUndo(evId: string, occurrenceStartAt: string): Promise<void> {
    const found = this.events.find((e) => e.id === evId);
    if (!found) return;
    const prev = { ...found };
    try {
      await api.completeEvent(evId, occurrenceStartAt);
      await this.refresh();
    } catch (err) {
      showStatusToast(`No se pudo actualizar el recordatorio: ${err}`, "error");
      return;
    }
    const label =
      prev.status === "COMPLETED"
        ? `"${prev.title}" marcado como pendiente`
        : `"${prev.title}" completado`;
    showStatusToast(label, "success", {
      actionLabel: "Deshacer",
      onAction: () => void this.undoChange(prev, "Cambio deshecho"),
    });
  }

  /** An alert can stay on screen after its reminder was completed elsewhere: never reopen it. */
  public async completeFromAlert(alert: ReminderEvent): Promise<void> {
    await this.refresh();
    const ev = this.events.find((e) => e.id === alert.id);
    if (!ev || ev.status === "COMPLETED") return;
    if (ev.recurrenceRule !== "NONE" && ev.startAt > alert.startAt) return;
    await this.completeEventWithUndo(ev.id, alert.startAt);
  }

  private async undoChange(prev: ReminderEvent, message: string): Promise<void> {
    try {
      await api.restoreEvent(prev);
      await this.refresh();
      showStatusToast(message, "info");
    } catch (err) {
      showStatusToast(`No se pudo deshacer: ${err}`, "error");
    }
  }

  private async persistMovedEvent(
    ev: ReminderEvent,
    startAt: string,
    endAt: string,
    toastMsg: string
  ): Promise<void> {
    const prev = { ...ev };
    try {
      await api.updateEvent({
        id: ev.id,
        title: ev.title,
        description: ev.description,
        startAt,
        endAt,
        allDay: ev.allDay,
        color: ev.color,
        category: ev.category,
        recurrenceRule: ev.recurrenceRule,
        remindBeforeMinutes: ev.remindBeforeMinutes,
        status: ev.status,
        linkedNoteId: ev.linkedNoteId,
      });
      await this.refresh();
      showStatusToast(toastMsg, "success", {
        actionLabel: "Deshacer",
        onAction: () => void this.undoChange(prev, "Horario restaurado"),
      });
    } catch (err) {
      showStatusToast(`No se pudo reprogramar: ${err}`, "error");
    }
  }

  private updateNowLine(): void {
    const line = this.mainBodyEl.querySelector<HTMLElement>("#cal-now-line");
    if (!line) return;
    const now = new Date();
    const mins = now.getHours() * 60 + now.getMinutes();
    line.style.top = `${(mins / 60) * HOUR_HEIGHT}px`;
  }

  // ==================== AGENDA VIEW ====================

  /** Pending series: last overdue occurrence, the current one and those of the next 30 days. */
  private agendaOccurrences(ev: ReminderEvent): DisplayEvent[] {
    if (ev.recurrenceRule === "NONE" || ev.status === "COMPLETED") return [ev];
    const today = new Date();
    const todayKey = toDateKey(today);
    const overdue = overdueOccurrence(ev, todayKey);
    const upcoming = expandRecurringEventsForRange([ev], today, addDays(today, AGENDA_SERIES_DAYS));
    if (upcoming.length === 0) upcoming.push(currentOccurrence(ev, todayKey));
    return overdue ? [overdue, ...upcoming] : upcoming;
  }

  private renderAgendaView(events: ReminderEvent[]): void {
    const list = events
      .filter((ev) => {
        if (this.agendaFilter === "pending") return ev.status !== "COMPLETED";
        if (this.agendaFilter === "completed") return ev.status === "COMPLETED";
        return true;
      })
      .flatMap((ev) => this.agendaOccurrences(ev))
      .sort((a, b) => a.startAt.localeCompare(b.startAt));
    const currentStarts = new Map(this.getAllEvents().map((ev) => [ev.id, ev.startAt]));

    const groups = new Map<string, DisplayEvent[]>();
    for (const ev of list) {
      const key = ev.startAt.slice(0, 10);
      const arr = groups.get(key) ?? [];
      arr.push(ev);
      groups.set(key, arr);
    }

    const sortedDates = Array.from(groups.keys()).sort();

    this.mainBodyEl.innerHTML = `
      <div class="agenda-view">
        <div class="agenda-toolbar">
          <div class="segmented-control" role="group" aria-label="Filtrar recordatorios">
            <button class="seg-btn ${this.agendaFilter === "pending" ? "active" : ""}" data-af="pending" aria-pressed="${this.agendaFilter === "pending"}">Pendientes</button>
            <button class="seg-btn ${this.agendaFilter === "completed" ? "active" : ""}" data-af="completed" aria-pressed="${this.agendaFilter === "completed"}">Completados</button>
            <button class="seg-btn ${this.agendaFilter === "all" ? "active" : ""}" data-af="all" aria-pressed="${this.agendaFilter === "all"}">Todos</button>
          </div>
        </div>
        <div class="agenda-list">
          ${
            sortedDates.length === 0
              ? `<div class="agenda-empty">No hay recordatorios en esta vista.</div>`
              : sortedDates
                  .map((dateKey) => {
                    const [y, m, d] = dateKey.split("-").map(Number);
                    const dateObj = new Date(y, m - 1, d);
                    const dayItems = groups.get(dateKey)!;
                    return `
                      <div class="agenda-group">
                        <h2 class="agenda-date-heading">${formatFullDateEs(dateObj)}</h2>
                        ${dayItems
                          .map((ev) => {
                            const completed = ev.status === "COMPLETED";
                            // Completing a later occurrence would silently skip the ones before it
                            const isFuture = ev.startAt > (currentStarts.get(ev.id) ?? ev.startAt);
                            const rec = recurrenceLabelEs(ev.recurrenceRule);
                            const alertTxt = remindBeforeLabelEs(ev.remindBeforeMinutes);
                            return `
                              <div class="agenda-card ${completed ? "completed" : ""}" data-ag-ev="${ev.id}">
                                ${
                                  isFuture
                                    ? `<span class="check-placeholder" title="Repetición futura" aria-hidden="true">${icons.repeat(13)}</span>`
                                    : `<button class="check-circle ${completed ? "checked" : ""}" data-ag-complete="${ev.id}" data-occ="${ev.startAt}" title="Completar / Reactivar" aria-label="${completed ? "Reactivar" : "Completar"} ${escapeHtml(ev.title)}">✓</button>`
                                }
                                <span class="agenda-color-bar" style="background:${escapeHtml(ev.color)}"></span>
                                <div class="agenda-card-main">
                                  <button type="button" class="agenda-card-title">${escapeHtml(ev.title)}</button>
                                  ${ev.description ? `<div class="agenda-card-desc">${escapeHtml(ev.description)}</div>` : ""}
                                  <div class="agenda-card-badges">
                                    <span class="badge">${formatEventTimeEs(ev)}</span>
                                    <span class="badge">${escapeHtml(ev.category)}</span>
                                    <span class="badge badge-icon">${icons.bell(11)} ${alertTxt}</span>
                                    ${rec ? `<span class="badge badge-icon">${icons.repeat(11)} ${rec}</span>` : ""}
                                    ${ev.linkedNoteId ? `<button class="badge badge-link badge-icon" data-ag-note="${ev.linkedNoteId}">${icons.fileText(11)} Ver nota</button>` : ""}
                                  </div>
                                </div>
                              </div>`;
                          })
                          .join("")}
                      </div>`;
                  })
                  .join("")
          }
        </div>
      </div>
    `;

    this.mainBodyEl.querySelectorAll<HTMLButtonElement>("[data-af]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.agendaFilter = btn.dataset.af as "pending" | "completed" | "all";
        this.renderMainView();
        this.mainBodyEl.querySelector<HTMLElement>(`[data-af="${this.agendaFilter}"]`)?.focus();
      });
    });

    this.mainBodyEl.querySelectorAll<HTMLButtonElement>("[data-ag-complete]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await this.completeEventWithUndo(btn.dataset.agComplete!, btn.dataset.occ!);
      });
    });

    this.mainBodyEl.querySelectorAll<HTMLButtonElement>("[data-ag-note]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.onOpenNote(btn.dataset.agNote!);
      });
    });

    this.mainBodyEl.querySelectorAll<HTMLElement>("[data-ag-ev]").forEach((card) => {
      card.addEventListener("click", () => {
        const ev = this.events.find((x) => x.id === card.dataset.agEv);
        if (ev) this.openCreateModal({ event: ev });
      });
    });
  }
}

function layoutTimedEvents(events: DisplayEvent[], dayKey: string): PositionedEvent[] {
  const midnight = `${dayKey}T00:00:00`;
  const items: PositionedEvent[] = events.map((ev) => {
    const startMins = Math.max(0, minutesBetween(midnight, ev.startAt));
    let endMins = Math.min(DAY_MINUTES, minutesBetween(midnight, ev.endAt));
    if (endMins <= startMins) endMins = Math.min(DAY_MINUTES, startMins + 45);
    return {
      ev,
      startMins,
      endMins,
      startsHere: ev.startAt.slice(0, 10) === dayKey,
      endsHere: eventLastDay(ev) === dayKey,
      topPx: (startMins / 60) * HOUR_HEIGHT,
      heightPx: Math.max(24, ((endMins - startMins) / 60) * HOUR_HEIGHT),
      col: 0,
      totalCols: 1,
    };
  });

  items.sort((a, b) => a.startMins - b.startMins || b.endMins - a.endMins);
  const colEnds: number[] = [];
  for (const item of items) {
    let placed = -1;
    for (let c = 0; c < colEnds.length; c++) {
      if (colEnds[c] <= item.startMins) {
        placed = c;
        colEnds[c] = item.endMins;
        break;
      }
    }
    if (placed === -1) {
      placed = colEnds.length;
      colEnds.push(item.endMins);
    }
    item.col = placed;
  }

  for (const a of items) {
    let maxCol = a.col;
    for (const b of items) {
      if (a.startMins < b.endMins && b.startMins < a.endMins) {
        if (b.col > maxCol) maxCol = b.col;
      }
    }
    a.totalCols = maxCol + 1;
  }

  return items;
}
