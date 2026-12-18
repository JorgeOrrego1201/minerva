import "./styles.css";
import { api } from "./api";
import { CalendarView } from "./calendar/calendarView";
import { NotesView } from "./editor/notesView";
import type { AppSettings, ReminderEvent } from "./types";
import { escapeHtml, formatBytes, formatTimeHM, toDateKey } from "./utils/date";
import { CommandPalette } from "./utils/commandPalette";
import { showStatusToast } from "./utils/dialogs";
import { playAlertChime } from "./utils/sound";

type ActiveTab = "notes" | "calendar";

class NotaCalApp {
  private activeTab: ActiveTab = "notes";
  private settings: AppSettings = {
    theme: "light",
    minimizeToTray: true,
    soundEnabled: true,
  };

  private notesView!: NotesView;
  private calendarView!: CalendarView;
  private palette!: CommandPalette;
  private notesRoot!: HTMLElement;
  private calendarRoot!: HTMLElement;
  private agendaBadgeEl!: HTMLElement;
  private alertStackEl!: HTMLElement;
  private settingsOverlay!: HTMLElement;

  public async init(): Promise<void> {
    this.renderAppShell();

    this.settings = await api.getSettings();
    this.applyTheme(this.settings.theme);

    this.notesView = new NotesView(this.notesRoot);
    this.calendarView = new CalendarView(
      this.calendarRoot,
      () => this.notesView.getAllNotes(),
      (noteId) => {
        this.switchTab("notes");
        void this.notesView.openNoteById(noteId);
      },
      (todayCount) => {
        this.agendaBadgeEl.textContent = todayCount > 99 ? "99+" : String(todayCount);
        this.agendaBadgeEl.classList.toggle("hidden", todayCount <= 0);
      }
    );

    await Promise.all([this.notesView.load(), this.calendarView.load()]);

    this.palette = new CommandPalette({
      getNotes: () => this.notesView.getAllNotes(),
      getEvents: () => this.calendarView.getAllEvents(),
      onOpenNote: (noteId) => {
        this.switchTab("notes");
        void this.notesView.openNoteById(noteId);
      },
      onOpenEvent: (eventId) => {
        this.switchTab("calendar");
        this.calendarView.openEventById(eventId);
      },
      onNewNote: () => {
        this.switchTab("notes");
        void this.notesView.createNewNote();
      },
      onNewReminder: () => {
        this.switchTab("calendar");
        this.calendarView.openCreateModal();
      },
      onGoNotes: () => this.switchTab("notes"),
      onGoCalendar: () => this.switchTab("calendar"),
      onToggleTheme: () => {
        document.querySelector<HTMLButtonElement>("#btn-theme-toggle")?.click();
      },
      onOpenSettings: () => {
        void this.openSettingsModal();
      },
    });

    this.bindGlobalEvents();
    await this.bindTauriListeners();
  }

  private renderAppShell(): void {
    const app = document.querySelector<HTMLElement>("#app")!;
    app.innerHTML = `
      <div class="app-shell">
        <nav class="nav-rail" aria-label="Navegación principal">
          <div class="rail-brand" title="NotaCal — Notas y Recordatorios">
            <span class="brand-logo">N</span>
          </div>

          <div class="rail-tabs">
            <button class="rail-btn active" id="tab-notes" data-tab="notes" title="Notas (Ctrl+1)">
              <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.9">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="8" y1="13" x2="16" y2="13"></line>
                <line x1="8" y1="17" x2="13" y2="17"></line>
              </svg>
              <span>Notas</span>
            </button>

            <button class="rail-btn" id="tab-calendar" data-tab="calendar" title="Calendario y Recordatorios (Ctrl+2)">
              <span class="rail-badge hidden" id="agenda-today-badge">0</span>
              <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.9">
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                <line x1="16" y1="2" x2="16" y2="6"></line>
                <line x1="8" y1="2" x2="8" y2="6"></line>
                <line x1="3" y1="10" x2="21" y2="10"></line>
              </svg>
              <span>Agenda</span>
            </button>
          </div>

          <div class="rail-bottom">
            <button class="rail-icon-btn" id="btn-quick-palette" title="Paleta rápida (Ctrl+K)">🔎</button>
            <button class="rail-icon-btn" id="btn-theme-toggle" title="Cambiar tema claro/oscuro">🌓</button>
            <button class="rail-icon-btn" id="btn-settings" title="Preferencias y copias de seguridad">⚙</button>
          </div>
        </nav>

        <main class="workspace-container">
          <div id="view-notes" class="workspace-view"></div>
          <div id="view-calendar" class="workspace-view hidden"></div>
        </main>
      </div>

      <div id="alert-toast-stack" class="alert-toast-stack" aria-live="polite"></div>
      <div id="settings-overlay" class="modal-overlay hidden"></div>
    `;

    this.notesRoot = document.querySelector("#view-notes")!;
    this.calendarRoot = document.querySelector("#view-calendar")!;
    this.agendaBadgeEl = document.querySelector("#agenda-today-badge")!;
    this.alertStackEl = document.querySelector("#alert-toast-stack")!;
    this.settingsOverlay = document.querySelector("#settings-overlay")!;
  }

  private bindGlobalEvents(): void {
    document.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.switchTab(btn.dataset.tab as ActiveTab);
      });
    });

    document.querySelector("#btn-quick-palette")!.addEventListener("click", () => {
      this.palette.open();
    });

    document.querySelector("#btn-theme-toggle")!.addEventListener("click", async () => {
      const next = this.settings.theme === "dark" ? "light" : "dark";
      this.settings = { ...this.settings, theme: next };
      this.applyTheme(next);
      await api.updateSettings(this.settings);
    });

    document.querySelector("#btn-settings")!.addEventListener("click", () => {
      void this.openSettingsModal();
    });

    this.settingsOverlay.addEventListener("click", (e) => {
      if (e.target === this.settingsOverlay) this.settingsOverlay.classList.add("hidden");
    });

    document.addEventListener("keydown", (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        this.palette.toggle();
      } else if (e.key === "1") {
        e.preventDefault();
        this.switchTab("notes");
      } else if (e.key === "2") {
        e.preventDefault();
        this.switchTab("calendar");
      } else if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        if (this.activeTab === "notes") {
          void this.notesView.createNewNote();
        } else {
          this.calendarView.openCreateModal();
        }
      }
    });
  }

  private async bindTauriListeners(): Promise<void> {
    await api.onReminderTriggered((ev) => {
      this.showReminderAlertToast(ev);
      void this.calendarView.refresh();
    });

    await api.onTrayNewNote(() => {
      this.switchTab("notes");
      void this.notesView.createNewNote();
    });

    await api.onTrayNewReminder(() => {
      this.switchTab("calendar");
      this.calendarView.openCreateModal();
    });
  }

  private switchTab(tab: ActiveTab): void {
    void this.notesView.flushPendingSave();
    this.activeTab = tab;
    this.notesRoot.classList.toggle("hidden", tab !== "notes");
    this.calendarRoot.classList.toggle("hidden", tab !== "calendar");
    document.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tab);
    });
    if (tab === "calendar") {
      void this.calendarView.refresh();
    }
  }

  private applyTheme(theme: "light" | "dark"): void {
    document.documentElement.setAttribute("data-theme", theme);
  }

  private showReminderAlertToast(ev: ReminderEvent): void {
    if (this.settings.soundEnabled) {
      playAlertChime();
    }

    const card = document.createElement("div");
    card.className = "alert-toast";
    card.style.setProperty("--ev-color", ev.color);
    const timeStr = ev.allDay ? "Todo el día" : `${formatTimeHM(ev.startAt)} – ${formatTimeHM(ev.endAt)}`;

    card.innerHTML = `
      <div class="alert-toast-head">
        <span class="alert-bell">🔔 Recordatorio</span>
        <button class="icon-btn-xs" data-dismiss title="Descartar">✕</button>
      </div>
      <div class="alert-toast-title">${escapeHtml(ev.title)}</div>
      <div class="alert-toast-meta">${timeStr} · ${escapeHtml(ev.category)}</div>
      ${ev.description ? `<p class="alert-toast-desc">${escapeHtml(ev.description)}</p>` : ""}
      <div class="alert-toast-actions">
        <button class="btn btn-sm btn-ghost" data-snooze="5">Posponer 5m</button>
        <button class="btn btn-sm btn-ghost" data-snooze="15">Posponer 15m</button>
        ${ev.linkedNoteId ? `<button class="btn btn-sm btn-ghost" data-open-note="${ev.linkedNoteId}">Abrir nota</button>` : ""}
        <button class="btn btn-sm btn-primary" data-complete>Completar</button>
      </div>
    `;

    card.querySelector("[data-dismiss]")!.addEventListener("click", () => card.remove());

    card.querySelectorAll<HTMLButtonElement>("[data-snooze]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const mins = Number(btn.dataset.snooze);
        await api.snoozeEvent(ev.id, mins);
        card.remove();
        await this.calendarView.refresh();
        showStatusToast(`Pospuesto ${mins} minutos`, "info");
      });
    });

    card.querySelector("[data-complete]")!.addEventListener("click", async () => {
      await api.completeEvent(ev.id);
      card.remove();
      await this.calendarView.refresh();
    });

    card.querySelector<HTMLButtonElement>("[data-open-note]")?.addEventListener("click", (e) => {
      const nid = (e.currentTarget as HTMLButtonElement).dataset.openNote!;
      this.switchTab("notes");
      void this.notesView.openNoteById(nid);
      card.remove();
    });

    this.alertStackEl.appendChild(card);
  }

  private async openSettingsModal(): Promise<void> {
    const [dataInfo, autostartEnabled] = await Promise.all([
      api.getDataInfo(),
      api.getAutostartEnabled().catch(() => false),
    ]);

    this.settingsOverlay.innerHTML = `
      <div class="modal-card">
        <div class="modal-header">
          <h3>Preferencias y Respaldo</h3>
          <button class="icon-btn-xs" id="set-close">✕</button>
        </div>
        <div class="modal-body">
          <div class="setting-row">
            <div>
              <div class="setting-title">Tema de la interfaz</div>
              <div class="setting-desc">Elige entre modo claro y modo oscuro</div>
            </div>
            <select id="set-theme" class="select-compact">
              <option value="light" ${this.settings.theme === "light" ? "selected" : ""}>Claro</option>
              <option value="dark" ${this.settings.theme === "dark" ? "selected" : ""}>Oscuro</option>
            </select>
          </div>

          <label class="setting-row clickable">
            <div>
              <div class="setting-title">Iniciar automáticamente con Windows</div>
              <div class="setting-desc">Arranca NotaCal en segundo plano al encender el equipo</div>
            </div>
            <input type="checkbox" id="set-autostart" ${autostartEnabled ? "checked" : ""} />
          </label>

          <label class="setting-row clickable">
            <div>
              <div class="setting-title">Minimizar a la bandeja del sistema</div>
              <div class="setting-desc">Mantiene los recordatorios activos al cerrar la ventana</div>
            </div>
            <input type="checkbox" id="set-tray" ${this.settings.minimizeToTray ? "checked" : ""} />
          </label>

          <label class="setting-row clickable">
            <div>
              <div class="setting-title">Sonido en alertas de recordatorio</div>
              <div class="setting-desc">Reproduce un tono suave al dispararse un aviso</div>
            </div>
            <input type="checkbox" id="set-sound" ${this.settings.soundEnabled ? "checked" : ""} />
          </label>

          <div class="setting-row">
            <div>
              <div class="setting-title">Notificaciones del sistema</div>
              <div class="setting-desc">Comprueba que Windows muestre las alertas de NotaCal</div>
            </div>
            <button class="btn btn-sm btn-ghost" id="set-test-notif">Probar ahora</button>
          </div>

          <div class="backup-box">
            <div class="setting-title">Datos locales y copias de seguridad</div>
            <div class="backup-meta">
              <span>${dataInfo.notesCount} notas activas · ${dataInfo.trashedNotesCount} en papelera · ${dataInfo.eventsCount} recordatorios · ${formatBytes(dataInfo.dbSizeBytes)}</span>
              <code class="db-path-code" title="${escapeHtml(dataInfo.dbPath)}">${escapeHtml(dataInfo.dbPath)}</code>
            </div>
            <div class="backup-actions">
              <button class="btn btn-sm btn-ghost" id="btn-backup-db">💾 Respaldo SQLite (.db)</button>
              <button class="btn btn-sm btn-ghost" id="btn-backup-json">⤓ Exportar JSON</button>
              <button class="btn btn-sm btn-ghost" id="btn-open-data-dir">📂 Abrir carpeta</button>
            </div>
          </div>

          <div class="modal-footer">
            <span></span>
            <button class="btn btn-primary" id="set-save">Guardar cambios</button>
          </div>
        </div>
      </div>
    `;

    this.settingsOverlay.classList.remove("hidden");

    this.settingsOverlay.querySelector("#set-close")!.addEventListener("click", () => {
      this.settingsOverlay.classList.add("hidden");
    });

    this.settingsOverlay.querySelector("#set-test-notif")!.addEventListener("click", async () => {
      try {
        await api.sendTestNotification();
        if (this.settings.soundEnabled) playAlertChime();
        showStatusToast("Notificación de prueba enviada", "success");
      } catch (err) {
        showStatusToast(`Error: ${err}`, "error");
      }
    });

    this.settingsOverlay.querySelector("#btn-backup-db")!.addEventListener("click", async () => {
      try {
        const path = await api.createSqliteBackup();
        showStatusToast(`Respaldo SQLite guardado en backups/`, "success");
        console.info("SQLite backup created:", path);
      } catch (err) {
        showStatusToast(`Error creando respaldo: ${err}`, "error");
      }
    });

    this.settingsOverlay.querySelector("#btn-backup-json")!.addEventListener("click", async () => {
      try {
        const snap = await api.exportBackupJson();
        const blob = new Blob([JSON.stringify(snap, null, 2)], {
          type: "application/json;charset=utf-8",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `notacal-backup-${toDateKey(new Date())}.json`;
        a.click();
        URL.revokeObjectURL(url);
        showStatusToast("Respaldo JSON descargado", "success");
      } catch (err) {
        showStatusToast(`Error exportando JSON: ${err}`, "error");
      }
    });

    this.settingsOverlay.querySelector("#btn-open-data-dir")!.addEventListener("click", async () => {
      try {
        await api.openDataFolder();
      } catch (err) {
        showStatusToast(`No se pudo abrir la carpeta: ${err}`, "error");
      }
    });

    this.settingsOverlay.querySelector("#set-save")!.addEventListener("click", async () => {
      const theme = this.settingsOverlay.querySelector<HTMLSelectElement>("#set-theme")!
        .value as "light" | "dark";
      const autostartWanted =
        this.settingsOverlay.querySelector<HTMLInputElement>("#set-autostart")!.checked;
      const minimizeToTray =
        this.settingsOverlay.querySelector<HTMLInputElement>("#set-tray")!.checked;
      const soundEnabled =
        this.settingsOverlay.querySelector<HTMLInputElement>("#set-sound")!.checked;

      this.settings = await api.updateSettings({ theme, minimizeToTray, soundEnabled });
      this.applyTheme(theme);

      if (autostartWanted !== autostartEnabled) {
        try {
          await api.setAutostartEnabled(autostartWanted);
        } catch (err) {
          showStatusToast(`No se pudo actualizar el inicio automático: ${err}`, "error");
        }
      }

      this.settingsOverlay.classList.add("hidden");
      showStatusToast("Preferencias guardadas", "success");
    });
  }
}

window.addEventListener("DOMContentLoaded", () => {
  const app = new NotaCalApp();
  void app.init();
});
