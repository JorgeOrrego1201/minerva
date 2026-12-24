import { api } from "../api";
import {
  CATEGORY_PRESETS,
  type Note,
  type RecurrenceRule,
  type ReminderEvent,
} from "../types";
import {
  addMinutesIso,
  escapeHtml,
  eventLastDay,
  formatFullDateEs,
  minutesBetween,
  pad2,
  parseLocalIso,
  toDateKey,
} from "../utils/date";
import { confirmDialog, showStatusToast } from "../utils/dialogs";
import { icons } from "../utils/icons";

export interface EventModalDefaults {
  date?: Date;
  startHour?: number;
  event?: ReminderEvent;
  prefillTitle?: string;
  prefillDescription?: string;
  linkedNoteId?: string | null;
}

export class EventModal {
  private overlay: HTMLElement;
  private onSaved: () => Promise<void>;
  private onOpenNote: (noteId: string) => void;
  private onComplete: (ev: ReminderEvent) => Promise<void>;
  private onCreateMeetingNote?: (ev: ReminderEvent) => Promise<Note>;
  private editingEvent: ReminderEvent | null = null;
  private selectedColor = CATEGORY_PRESETS[0].color;
  private selectedCategory = CATEGORY_PRESETS[0].name;
  private isDirty = false;
  private onKeyBound: (e: KeyboardEvent) => void;

  constructor(
    onSaved: () => Promise<void>,
    onOpenNote: (noteId: string) => void,
    onComplete: (ev: ReminderEvent) => Promise<void>,
    onCreateMeetingNote?: (ev: ReminderEvent) => Promise<Note>
  ) {
    this.onSaved = onSaved;
    this.onOpenNote = onOpenNote;
    this.onComplete = onComplete;
    this.onCreateMeetingNote = onCreateMeetingNote;
    this.overlay = document.createElement("div");
    this.overlay.className = "modal-overlay hidden";
    document.body.appendChild(this.overlay);

    this.onKeyBound = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !this.overlay.classList.contains("hidden")) {
        e.preventDefault();
        void this.requestClose();
      }
    };
    document.addEventListener("keydown", this.onKeyBound);

    this.overlay.addEventListener("click", (e) => {
      if (e.target === this.overlay) void this.requestClose();
    });
  }

  public open(defaults: EventModalDefaults, notes: Note[]): void {
    this.editingEvent = defaults.event ?? null;
    this.isDirty = false;
    const ev = this.editingEvent;

    let initialStart: string;
    let initialEnd: string;
    if (ev) {
      initialStart = ev.startAt;
      initialEnd = ev.endAt;
      if (ev.allDay) {
        // Useful hours in case "Todo el día" is turned off
        initialStart = `${ev.startAt.slice(0, 10)}T09:00:00`;
        initialEnd = `${ev.endAt.slice(0, 10)}T10:00:00`;
      }
      this.selectedColor = ev.color;
      this.selectedCategory = ev.category;
    } else {
      const hour = defaults.startHour ?? Math.min(23, new Date().getHours() + 1);
      initialStart = `${toDateKey(defaults.date ?? new Date())}T${pad2(hour)}:00:00`;
      initialEnd = addMinutesIso(initialStart, 60);
      this.selectedColor = CATEGORY_PRESETS[0].color;
      this.selectedCategory = CATEGORY_PRESETS[0].name;
    }

    const allDay = ev ? ev.allDay : false;
    const recurrence = ev ? ev.recurrenceRule : "NONE";
    const remindBefore = ev ? ev.remindBeforeMinutes : 15;
    const linkedNoteId = ev?.linkedNoteId ?? defaults.linkedNoteId ?? "";
    const initialTitle = ev?.title ?? defaults.prefillTitle ?? "";
    const initialDesc = ev?.description ?? defaults.prefillDescription ?? "";

    this.overlay.innerHTML = `
      <div class="modal-card event-modal-card" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>${ev ? "Editar recordatorio" : "Nuevo recordatorio"}</h3>
          <button class="icon-btn-xs" id="ev-close-btn" title="Cerrar (Esc)">${icons.close(15)}</button>
        </div>
        <form id="ev-form" class="modal-body">
          <div class="form-field">
            <input id="ev-title" class="input-title" type="text" required placeholder="Añade un título..." value="${escapeHtml(initialTitle)}" />
          </div>

          ${
            ev && ev.recurrenceRule !== "NONE"
              ? `<p class="field-hint">Los cambios se aplican a toda la serie, desde el ${formatFullDateEs(parseLocalIso(ev.startAt)).replace(/^./, (l) => l.toLowerCase())}.</p>`
              : ""
          }
          <div class="form-row-2">
            <div class="form-field">
              <label for="ev-date">Empieza</label>
              <div class="date-time-row">
                <input id="ev-date" type="date" required value="${initialStart.slice(0, 10)}" />
                <input id="ev-start-time" type="time" required aria-label="Hora de inicio" value="${initialStart.slice(11, 16)}" ${allDay ? "disabled" : ""} />
              </div>
            </div>
            <div class="form-field">
              <label for="ev-end-date">Termina</label>
              <div class="date-time-row">
                <input id="ev-end-date" type="date" required value="${initialEnd.slice(0, 10)}" />
                <input id="ev-end-time" type="time" required aria-label="Hora de fin" value="${initialEnd.slice(11, 16)}" ${allDay ? "disabled" : ""} />
              </div>
            </div>
          </div>
          <div id="ev-time-error" class="inline-field-error hidden" role="alert">El final debe ser posterior al inicio.</div>

          <div class="allday-row">
            <label class="checkbox-inline">
              <input id="ev-all-day" type="checkbox" ${allDay ? "checked" : ""} />
              <span>Todo el día</span>
            </label>
            <span class="field-hint ${allDay ? "" : "hidden"}" id="ev-allday-hint">Las alertas de todo el día se anclan a las 09:00</span>
          </div>

          <div class="form-field">
            <label>Categoría y color</label>
            <div class="category-swatches" id="ev-category-swatches">
              ${CATEGORY_PRESETS.map(
                (p) => `
                  <button type="button" class="cat-swatch ${this.selectedColor === p.color ? "active" : ""}" data-color="${p.color}" data-cat="${p.name}">
                    <span class="dot" style="background:${p.color}"></span>
                    <span>${p.name}</span>
                  </button>`
              ).join("")}
            </div>
          </div>

          <div class="form-row-2">
            <div class="form-field">
              <label for="ev-recurrence">Repetir</label>
              <select id="ev-recurrence">
                <option value="NONE" ${recurrence === "NONE" ? "selected" : ""}>No se repite</option>
                <option value="DAILY" ${recurrence === "DAILY" ? "selected" : ""}>Todos los días</option>
                <option value="WEEKLY" ${recurrence === "WEEKLY" ? "selected" : ""}>Cada semana</option>
                <option value="MONTHLY" ${recurrence === "MONTHLY" ? "selected" : ""}>Cada mes</option>
              </select>
            </div>
            <div class="form-field">
              <label for="ev-remind">Notificación / Alerta</label>
              <select id="ev-remind">
                <option value="0" ${remindBefore === 0 ? "selected" : ""}>A la hora exacta</option>
                <option value="5" ${remindBefore === 5 ? "selected" : ""}>5 minutos antes</option>
                <option value="15" ${remindBefore === 15 ? "selected" : ""}>15 minutos antes</option>
                <option value="30" ${remindBefore === 30 ? "selected" : ""}>30 minutos antes</option>
                <option value="60" ${remindBefore === 60 ? "selected" : ""}>1 hora antes</option>
                <option value="1440" ${remindBefore === 1440 ? "selected" : ""}>1 día antes</option>
                <option value="-1" ${remindBefore === -1 ? "selected" : ""}>Sin notificación</option>
              </select>
            </div>
          </div>

          <div class="form-field">
            <label for="ev-linked-note">Vincular con una nota (opcional)</label>
            <div class="linked-note-row">
              <select id="ev-linked-note">
                <option value="">Ninguna nota vinculada</option>
                ${notes
                  .map(
                    (n) =>
                      `<option value="${n.id}" ${linkedNoteId === n.id ? "selected" : ""}>${escapeHtml(n.title || "Sin título")}</option>`
                  )
                  .join("")}
              </select>
              ${
                linkedNoteId
                  ? `<button type="button" class="btn btn-sm" id="ev-open-linked-note">Abrir nota</button>`
                  : this.onCreateMeetingNote
                    ? `<button type="button" class="btn btn-sm btn-ghost" id="ev-create-meeting-note" title="Generar nota de reunión prellenada y vincularla">Crear nota de reunión</button>`
                    : ""
              }
            </div>
          </div>

          <div class="form-field">
            <label for="ev-desc">Descripción</label>
            <textarea id="ev-desc" rows="3" placeholder="Detalles adicionales, enlaces, agenda...">${escapeHtml(initialDesc)}</textarea>
          </div>

          <div class="modal-footer">
            <div class="modal-footer-left">
              ${ev ? `<button type="button" class="btn btn-danger-ghost" id="ev-delete-btn">Eliminar</button>` : ""}
              ${
                ev
                  ? `<button type="button" class="btn btn-ghost" id="ev-complete-btn">${ev.status === "COMPLETED" ? "Marcar pendiente" : "✓ Completar"}</button>`
                  : ""
              }
            </div>
            <div class="modal-footer-right">
              <button type="button" class="btn btn-ghost" id="ev-cancel-btn">Cancelar</button>
              <button type="submit" class="btn btn-primary">Guardar</button>
            </div>
          </div>
        </form>
      </div>
    `;

    this.overlay.classList.remove("hidden");

    const titleInput = this.overlay.querySelector<HTMLInputElement>("#ev-title")!;
    const formEl = this.overlay.querySelector<HTMLFormElement>("#ev-form")!;
    titleInput.focus();

    formEl.addEventListener("input", () => {
      this.isDirty = true;
    });
    formEl.addEventListener("change", () => {
      this.isDirty = true;
    });

    this.overlay.querySelector("#ev-close-btn")!.addEventListener("click", () => void this.requestClose());
    this.overlay.querySelector("#ev-cancel-btn")!.addEventListener("click", () => void this.requestClose());

    const allDayCheck = this.overlay.querySelector<HTMLInputElement>("#ev-all-day")!;
    const allDayHint = this.overlay.querySelector<HTMLElement>("#ev-allday-hint")!;
    const startDateEl = this.overlay.querySelector<HTMLInputElement>("#ev-date")!;
    const endDateEl = this.overlay.querySelector<HTMLInputElement>("#ev-end-date")!;
    const startTimeEl = this.overlay.querySelector<HTMLInputElement>("#ev-start-time")!;
    const endTimeEl = this.overlay.querySelector<HTMLInputElement>("#ev-end-time")!;
    const timeErrorEl = this.overlay.querySelector<HTMLElement>("#ev-time-error")!;

    const readRange = (): { startAt: string; endAt: string } | null => {
      if (!startDateEl.value || !endDateEl.value) return null;
      if (allDayCheck.checked) {
        return { startAt: `${startDateEl.value}T00:00:00`, endAt: `${endDateEl.value}T23:59:00` };
      }
      if (!startTimeEl.value || !endTimeEl.value) return null;
      return {
        startAt: `${startDateEl.value}T${startTimeEl.value}:00`,
        endAt: `${endDateEl.value}T${endTimeEl.value}:00`,
      };
    };

    const validateTimes = (): boolean => {
      const range = readRange();
      const valid = range !== null && range.endAt > range.startAt;
      timeErrorEl.classList.toggle("hidden", valid);
      return valid;
    };

    // Moving the start moves the end with it, keeping the duration
    let lastStart = `${startDateEl.value}T${startTimeEl.value}:00`;
    const onStartChanged = () => {
      if (!startDateEl.value || !startTimeEl.value) return;
      const start = `${startDateEl.value}T${startTimeEl.value}:00`;
      if (endDateEl.value && endTimeEl.value) {
        const end = `${endDateEl.value}T${endTimeEl.value}:00`;
        const movedEnd = addMinutesIso(end, minutesBetween(lastStart, start));
        endDateEl.value = movedEnd.slice(0, 10);
        endTimeEl.value = movedEnd.slice(11, 16);
      }
      lastStart = start;
      validateTimes();
    };
    // "change", not "input": while a year is being typed the date is valid but wrong
    startDateEl.addEventListener("change", onStartChanged);
    startTimeEl.addEventListener("change", onStartChanged);
    endDateEl.addEventListener("change", () => validateTimes());
    endTimeEl.addEventListener("input", () => validateTimes());

    allDayCheck.addEventListener("change", () => {
      const start = `${startDateEl.value}T${startTimeEl.value}:00`;
      const end = `${endDateEl.value}T${endTimeEl.value}:00`;
      if (start.length !== 19 || end.length !== 19) return;
      if (allDayCheck.checked && end > start) {
        // 23:00 – 00:00 belongs to one day, not two
        endDateEl.value = eventLastDay({ startAt: start, endAt: end });
      } else if (!allDayCheck.checked && end <= start) {
        const fixedEnd = addMinutesIso(start, 60);
        endDateEl.value = fixedEnd.slice(0, 10);
        endTimeEl.value = fixedEnd.slice(11, 16);
      }
    });
    allDayCheck.addEventListener("change", () => {
      startTimeEl.disabled = allDayCheck.checked;
      endTimeEl.disabled = allDayCheck.checked;
      allDayHint.classList.toggle("hidden", !allDayCheck.checked);
      validateTimes();
    });

    this.overlay.querySelectorAll<HTMLButtonElement>(".cat-swatch").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.isDirty = true;
        this.selectedColor = btn.dataset.color!;
        this.selectedCategory = btn.dataset.cat!;
        this.overlay.querySelectorAll(".cat-swatch").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
      });
    });

    this.overlay.querySelector("#ev-open-linked-note")?.addEventListener("click", () => {
      const nid = this.overlay.querySelector<HTMLSelectElement>("#ev-linked-note")!.value;
      if (nid) {
        this.close();
        this.onOpenNote(nid);
      }
    });

    this.overlay.querySelector("#ev-create-meeting-note")?.addEventListener("click", async () => {
      if (!this.onCreateMeetingNote) return;
      const title = titleInput.value.trim() || "Reunión";
      const range = readRange();
      if (!range || !validateTimes()) {
        endTimeEl.focus();
        return;
      }
      const { startAt, endAt } = range;
      const isAllDay = allDayCheck.checked;
      const description = this.overlay.querySelector<HTMLTextAreaElement>("#ev-desc")!.value.trim();
      const recurrenceRule = this.overlay.querySelector<HTMLSelectElement>("#ev-recurrence")!
        .value as RecurrenceRule;
      const remindBeforeMinutes = Number(
        this.overlay.querySelector<HTMLSelectElement>("#ev-remind")!.value
      );

      try {
        // Ensure event exists first or build draft
        const draftEv: ReminderEvent = this.editingEvent
          ? {
              ...this.editingEvent,
              title,
              description,
              startAt,
              endAt,
              allDay: isAllDay,
              color: this.selectedColor,
              category: this.selectedCategory,
              recurrenceRule,
              remindBeforeMinutes,
            }
          : await api.createEvent({
              title,
              description,
              startAt,
              endAt,
              allDay: isAllDay,
              color: this.selectedColor,
              category: this.selectedCategory,
              recurrenceRule,
              remindBeforeMinutes,
              linkedNoteId: null,
            });

        const createdNote = await this.onCreateMeetingNote(draftEv);
        await api.updateEvent({
          id: draftEv.id,
          title: draftEv.title,
          description: draftEv.description,
          startAt: draftEv.startAt,
          endAt: draftEv.endAt,
          allDay: draftEv.allDay,
          color: draftEv.color,
          category: draftEv.category,
          recurrenceRule: draftEv.recurrenceRule,
          remindBeforeMinutes: draftEv.remindBeforeMinutes,
          status: draftEv.status,
          linkedNoteId: createdNote.id,
        });
        this.close();
        await this.onSaved();
        this.onOpenNote(createdNote.id);
        showStatusToast("Nota de reunión creada y vinculada al evento", "success");
      } catch (err) {
        showStatusToast(`No se pudo crear la nota de reunión: ${err}`, "error");
      }
    });

    this.overlay.querySelector("#ev-delete-btn")?.addEventListener("click", async () => {
      if (!this.editingEvent) return;
      const ok = await confirmDialog({
        title: "Eliminar recordatorio",
        message: `¿Eliminar "${this.editingEvent.title}"?`,
        confirmText: "Eliminar",
        danger: true,
      });
      if (!ok) return;
      await api.deleteEvent(this.editingEvent.id);
      this.close();
      await this.onSaved();
      showStatusToast("Recordatorio eliminado", "info");
    });

    this.overlay.querySelector("#ev-complete-btn")?.addEventListener("click", async () => {
      if (!this.editingEvent) return;
      const ev = this.editingEvent;
      this.close();
      await this.onComplete(ev);
    });

    this.overlay.querySelector<HTMLFormElement>("#ev-form")!.addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = titleInput.value.trim();
      if (!title) return;
      const range = readRange();
      if (!range || !validateTimes()) {
        endTimeEl.focus();
        return;
      }

      const { startAt, endAt } = range;
      const isAllDay = allDayCheck.checked;
      const description = this.overlay.querySelector<HTMLTextAreaElement>("#ev-desc")!.value.trim();
      const recurrenceRule = this.overlay.querySelector<HTMLSelectElement>("#ev-recurrence")!
        .value as RecurrenceRule;
      const remindBeforeMinutes = Number(
        this.overlay.querySelector<HTMLSelectElement>("#ev-remind")!.value
      );
      const linkedNoteVal =
        this.overlay.querySelector<HTMLSelectElement>("#ev-linked-note")!.value || null;

      try {
        if (this.editingEvent) {
          await api.updateEvent({
            id: this.editingEvent.id,
            title,
            description,
            startAt,
            endAt,
            allDay: isAllDay,
            color: this.selectedColor,
            category: this.selectedCategory,
            recurrenceRule,
            remindBeforeMinutes,
            status: this.editingEvent.status,
            linkedNoteId: linkedNoteVal,
          });
        } else {
          await api.createEvent({
            title,
            description,
            startAt,
            endAt,
            allDay: isAllDay,
            color: this.selectedColor,
            category: this.selectedCategory,
            recurrenceRule,
            remindBeforeMinutes,
            linkedNoteId: linkedNoteVal,
          });
        }

        const wasEditing = this.editingEvent !== null;
        this.close();
        await this.onSaved();
        showStatusToast(
          wasEditing ? "Recordatorio actualizado" : "Recordatorio guardado",
          "success"
        );
      } catch (err) {
        showStatusToast(`No se pudo guardar: ${err}`, "error");
      }
    });
  }

  private async requestClose(): Promise<void> {
    if (this.isDirty) {
      const ok = await confirmDialog({
        title: "Descartar cambios",
        message: "Tienes cambios sin guardar en este recordatorio. ¿Deseas cerrar sin guardar?",
        confirmText: "Descartar",
        cancelText: "Seguir editando",
        danger: true,
      });
      if (!ok) return;
    }
    this.close();
  }

  public close(): void {
    this.overlay.classList.add("hidden");
    this.editingEvent = null;
    this.isDirty = false;
  }
}
