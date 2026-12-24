import "./styles.css";
import { api } from "./api";
import { CalendarView } from "./calendar/calendarView";
import { NotesView } from "./editor/notesView";
import type { AppSettings, ReminderEvent } from "./types";
import { CommandPalette } from "./utils/commandPalette";
import { escapeHtml, formatBytes, formatEventTimeEs, formatFullDateEs, formatTimeHM, parseLocalIso, toDateKey } from "./utils/date";
import { confirmDialog, openShortcutsHelpModal, showStatusToast } from "./utils/dialogs";
import { icons } from "./utils/icons";
import { closeModal, createModal, isModalOpen, openModal } from "./utils/modal";
import { playAlertChime } from "./utils/sound";

type ActiveTab = "notes" | "calendar";

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

function resolveTheme(setting: AppSettings["theme"]): "light" | "dark" {
  if (setting === "system") return systemDark.matches ? "dark" : "light";
  return setting === "dark" ? "dark" : "light";
}

class MinervaApp {
  private activeTab: ActiveTab = "notes";
  private settings: AppSettings = {
    theme: "light",
    minimizeToTray: true,
    soundEnabled: true,
    exportDir: null,
    spellcheckEnabled: true,
    editorZoom: 100,
    editorWidthMode: "standard",
    defaultNewNoteMode: "ask",
  };

  private notesView!: NotesView;
  private calendarView!: CalendarView;
  private palette!: CommandPalette;
  private appShellEl!: HTMLElement;
  private focusExitBtnEl!: HTMLButtonElement;
  private themeToggleBtnEl!: HTMLButtonElement;
  private focusMode = false;
  private prevSidebarState: { notes: boolean; calendar: boolean } = { notes: false, calendar: false };
  private settingsDirty = false;
  private notesRoot!: HTMLElement;
  private calendarRoot!: HTMLElement;
  private agendaBadgeEl!: HTMLElement;
  private alertStackEl!: HTMLElement;
  private settingsOverlay = createModal();

  public async init(): Promise<void> {
    this.renderAppShell();

    this.settings = await api.getSettings();
    this.applyTheme(this.settings.theme);

    this.notesView = new NotesView(this.notesRoot, {
      onScheduleTask: (taskText, noteId, noteTitle) => {
        this.calendarView.openCreateModal({
          date: new Date(),
          prefillTitle: taskText,
          prefillDescription: `Origen: nota "${noteTitle}"`,
          linkedNoteId: noteId,
        });
      },
      onGetEvents: () => this.calendarView?.getAllEvents() ?? [],
      onOpenEvent: (eventId) => {
        this.switchTab("calendar");
        this.calendarView.openEventById(eventId);
      },
      onEditorPrefsChanged: (patch) => {
        this.settings = { ...this.settings, ...patch };
        void api.updateSettings(this.settings);
      },
    });
    this.notesView.applyEditorSettings(this.settings);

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
      },
      async (ev) => {
        return this.notesView.createNoteFromMeetingEvent(ev);
      }
    );

    this.mountNav();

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
      onToggleSidebar: () => this.toggleActiveSidebar(),
      onToggleFocusMode: () => this.toggleFocusMode(),
      onToggleTheme: () => {
        document.querySelector<HTMLButtonElement>("#btn-theme-toggle")?.click();
      },
      onOpenSettings: () => {
        void this.openSettingsModal();
      },
      onOpenTemplates: () => {
        this.switchTab("notes");
        void this.notesView.openTemplatesGallery();
      },
      onImportDocument: () => {
        this.switchTab("notes");
        void this.notesView.openImportDocumentDialog();
      },
      onToggleOutline: () => {
        this.switchTab("notes");
        this.notesView.toggleOutline();
      },
      onOpenHistory: () => {
        this.switchTab("notes");
        void this.notesView.openVersionHistory();
      },
      onQuickExportDocx: () => {
        this.switchTab("notes");
        void this.notesView.quickExportActiveNote("docx");
      },
      onQuickExportPdf: () => {
        this.switchTab("notes");
        void this.notesView.quickExportActiveNote("pdf");
      },
      onOpenHelp: () => {
        openShortcutsHelpModal();
      },
    });

    this.bindGlobalEvents();
    await this.bindTauriListeners();
    await this.reportRestoreOutcome();
  }

  private renderAppShell(): void {
    const app = document.querySelector<HTMLElement>("#app")!;
    app.innerHTML = `
      <div class="app-shell" id="app-shell">
        <div class="hidden">
          <nav class="app-nav" id="app-nav" aria-label="Navegación principal">
            <div class="app-brand">${icons.minervaMark(24)} Minerva</div>
            <button class="side-row" id="btn-quick-palette" title="Buscar notas, recordatorios y acciones (Ctrl+K)">
              ${icons.search(16)} <span class="side-row-label">Buscar</span> <span class="side-row-hint">Ctrl K</span>
            </button>
            <button class="side-row active" id="tab-notes" data-tab="notes" aria-current="page" title="Notas (Ctrl+1)">
              ${icons.notes(16)} <span class="side-row-label">Notas</span>
            </button>
            <button class="side-row" id="tab-calendar" data-tab="calendar" title="Calendario y recordatorios (Ctrl+2)">
              ${icons.calendar(16)} <span class="side-row-label">Agenda</span>
              <span class="side-badge hidden" id="agenda-today-badge" title="Pendientes para hoy">0</span>
            </button>
          </nav>

          <div class="app-nav-footer" id="app-nav-footer" role="group" aria-label="Opciones de Minerva">
            <button class="icon-btn" id="btn-settings" title="Preferencias y copias de seguridad" aria-label="Preferencias">${icons.settings(16)}</button>
            <button class="icon-btn" id="btn-theme-toggle" title="Cambiar a tema oscuro">${icons.moon(16)}</button>
            <button class="icon-btn" id="btn-focus-mode" title="Modo enfoque: ocultar los menús (Ctrl+Shift+\\)" aria-label="Modo enfoque">${icons.maximizeFocus(16)}</button>
            <button class="icon-btn" id="btn-help-shortcuts" title="Guía rápida y atajos de teclado (F1)" aria-label="Ayuda y atajos">${icons.helpCircle(16)}</button>
          </div>
        </div>

        <main class="workspace-container">
          <div id="view-notes" class="workspace-view is-active"></div>
          <div id="view-calendar" class="workspace-view hidden"></div>
        </main>
      </div>

      <button class="focus-exit-pill hidden" id="btn-exit-focus" title="Salir del modo enfoque (Ctrl+Shift+\\)">
        ${icons.panelLeft(14)} <span>Mostrar menús</span>
      </button>
      <div id="alert-toast-stack" class="alert-toast-stack" aria-live="polite"></div>
    `;

    this.appShellEl = document.querySelector("#app-shell")!;
    this.focusExitBtnEl = document.querySelector("#btn-exit-focus")!;
    this.themeToggleBtnEl = document.querySelector("#btn-theme-toggle")!;
    this.notesRoot = document.querySelector("#view-notes")!;
    this.calendarRoot = document.querySelector("#view-calendar")!;
    this.agendaBadgeEl = document.querySelector("#agenda-today-badge")!;
    this.alertStackEl = document.querySelector("#alert-toast-stack")!;
  }

  /** The navigation is part of the sidebar of the view on screen: it moves with it. */
  private mountNav(): void {
    const view = this.activeTab === "notes" ? this.notesRoot : this.calendarRoot;
    const focused = document.activeElement as HTMLElement | null;
    const slots = [
      ["top", document.querySelector("#app-nav")!],
      ["bottom", document.querySelector("#app-nav-footer")!],
    ] as const;
    slots.forEach(([place, nav]) => {
      view.querySelector(`[data-nav-slot="${place}"]`)!.appendChild(nav);
      if (focused && nav.contains(focused)) focused.focus({ preventScroll: true });
    });
  }

  private bindGlobalEvents(): void {
    document.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.switchTab(btn.dataset.tab as ActiveTab);
      });
    });

    document.querySelector("#btn-focus-mode")!.addEventListener("click", () => {
      this.toggleFocusMode();
    });

    this.focusExitBtnEl.addEventListener("click", () => {
      this.toggleFocusMode(false);
    });

    document.querySelector("#btn-quick-palette")!.addEventListener("click", () => {
      this.palette.open();
    });

    document.querySelector("#btn-theme-toggle")!.addEventListener("click", async () => {
      const next = resolveTheme(this.settings.theme) === "dark" ? "light" : "dark";
      this.settings = { ...this.settings, theme: next };
      this.applyTheme(next);
      await api.updateSettings(this.settings);
    });

    document.querySelector("#btn-help-shortcuts")!.addEventListener("click", () => {
      openShortcutsHelpModal();
    });

    document.querySelector("#btn-settings")!.addEventListener("click", () => {
      void this.openSettingsModal();
    });

    systemDark.addEventListener("change", () => this.applyTheme(this.settings.theme));

    document.addEventListener("keydown", (e) => {
      if (isModalOpen()) {
        this.handleKeyWithModal(e);
        return;
      }
      if (e.key === "F1") {
        e.preventDefault();
        openShortcutsHelpModal();
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      const isBackslash = e.key === "\\" || e.key === "|" || e.code === "Backslash";
      const low = e.key.toLowerCase();
      if (isBackslash) {
        e.preventDefault();
        if (e.shiftKey) {
          this.toggleFocusMode();
        } else {
          this.toggleActiveSidebar();
        }
      } else if (low === "k") {
        e.preventDefault();
        this.palette.toggle();
      } else if (e.key === "1") {
        e.preventDefault();
        this.switchTab("notes");
      } else if (e.key === "2") {
        e.preventDefault();
        this.switchTab("calendar");
      } else if (low === "n") {
        e.preventDefault();
        if (this.activeTab === "notes") {
          void this.notesView.createNewNote();
        } else {
          this.calendarView.openCreateModal();
        }
      } else if (low === "s" && this.activeTab === "notes") {
        e.preventDefault();
        void this.notesView.forceSaveWithSnapshot();
      } else if (e.shiftKey && low === "f") {
        e.preventDefault();
        this.switchTab("notes");
        this.notesView.openGlobalSearch();
      } else if (e.shiftKey && low === "o" && this.activeTab === "notes") {
        e.preventDefault();
        this.notesView.toggleOutline();
      } else if (e.shiftKey && low === "h" && this.activeTab === "notes") {
        e.preventDefault();
        void this.notesView.openVersionHistory();
      } else if (this.activeTab === "notes" && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        this.notesView.adjustZoom(10);
      } else if (this.activeTab === "notes" && e.key === "-") {
        e.preventDefault();
        this.notesView.adjustZoom(-10);
      } else if (this.activeTab === "notes" && e.key === "0") {
        e.preventDefault();
        this.notesView.adjustZoom("reset");
      }
    });
  }

  /** Shortcuts would act behind the modal. Only the ones that close their own keep working. */
  private handleKeyWithModal(e: KeyboardEvent): void {
    const key = e.key.toLowerCase();
    if (e.key === "F1") {
      e.preventDefault();
      if (document.querySelector("#minerva-help-overlay")) openShortcutsHelpModal();
    } else if ((e.ctrlKey || e.metaKey) && (e.code === "Backslash" || "kns12foh=+-0\\".includes(key))) {
      // The WebView has its own actions for some of these (search, save, zoom)
      e.preventDefault();
      if (key === "k" && this.palette.isOpen()) this.palette.close();
    }
  }

  private async bindTauriListeners(): Promise<void> {
    await api.onReminderTriggered((ev) => {
      this.showReminderAlertToast(ev);
      void this.calendarView.refresh();
    });
    await api.notifyUiReady();

    await api.onTrayNewNote(() => {
      this.switchTab("notes");
      void this.notesView.createNewNote();
    });

    await api.onTrayNewReminder(() => {
      this.switchTab("calendar");
      this.calendarView.openCreateModal();
    });

    await api.onAutoBackupFailed((error) => {
      showStatusToast(`No se pudo crear la copia automática: ${error}`, "error");
    });

    await api.onQuitRequested(() => void this.handleQuitRequest());
  }

  private async handleQuitRequest(): Promise<void> {
    const canQuit = await this.notesView.confirmLeaveActiveNote(() => {
      // Stops the backend's exit timeout and shows the window while the user decides
      void api.cancelQuit();
      this.switchTab("notes");
    });
    if (canQuit) await api.finishQuit();
  }

  private async reportRestoreOutcome(): Promise<void> {
    const outcome = await api.takeRestoreOutcome().catch(() => null);
    if (outcome?.status === "restored") {
      showStatusToast("Respaldo restaurado. Los datos anteriores están en la carpeta backups.", "success", {
        actionLabel: "Mostrar",
        onAction: () => this.showInFolder(outcome.detail),
        durationMs: 15000,
      });
    } else if (outcome) {
      showStatusToast(`No se restauró el respaldo y tus datos siguen como estaban: ${outcome.detail}`, "error", {
        durationMs: 15000,
      });
    }
  }

  private showInFolder(path: string): void {
    void api.revealInFolder(path).catch((err) => showStatusToast(String(err), "error"));
  }

  private async restoreBackup(): Promise<void> {
    const path = await api.pickBackupPath();
    if (!path) return;
    showStatusToast("Comprobando el respaldo…", "info");
    const info = await api.prepareRestore(path);

    const lines = [
      info.fileName,
      `Creado el ${formatFullDateEs(parseLocalIso(info.createdAt)).toLowerCase()} a las ${formatTimeHM(info.createdAt)}`,
      `Contiene ${info.notesCount} notas, ${info.trashedNotesCount} en papelera y ${info.eventsCount} recordatorios.`,
      "",
    ];
    if (!info.includesAttachments) {
      lines.push("Este archivo no incluye imágenes ni adjuntos: se usarán los que ya hay en este equipo.");
    }
    if (info.missingAttachments > 0) {
      lines.push(`Faltarán ${info.missingAttachments} imágenes o adjuntos que no se encuentran.`);
    }
    lines.push(
      "Reemplazará todas tus notas y recordatorios actuales, que se guardarán en la carpeta backups. Minerva se reiniciará."
    );
    const accepted = await confirmDialog({
      title: "¿Restaurar este respaldo?",
      message: lines.join("\n"),
      confirmText: "Restaurar y reiniciar",
      danger: true,
    });
    // Unsaved edits must reach the data that is kept
    if (!accepted || !(await this.notesView.confirmLeaveActiveNote())) {
      await api.cancelRestore();
      return;
    }
    await api.applyRestore();
  }

  private toggleActiveSidebar(): void {
    if (this.activeTab === "notes") {
      this.notesView.toggleSidebar();
    } else {
      this.calendarView.toggleSidebar();
    }
  }

  private toggleFocusMode(forceState?: boolean): void {
    const next = forceState !== undefined ? forceState : !this.focusMode;
    if (next === this.focusMode) return;
    this.focusMode = next;
    this.appShellEl.classList.toggle("focus-mode", this.focusMode);
    this.focusExitBtnEl.classList.toggle("hidden", !this.focusMode);
    if (this.focusMode) {
      this.prevSidebarState = {
        notes: this.notesView.isSidebarCollapsed(),
        calendar: this.calendarView.isSidebarCollapsed(),
      };
      this.notesView.toggleSidebar(true);
      this.calendarView.toggleSidebar(true);
    } else {
      this.notesView.toggleSidebar(this.prevSidebarState.notes);
      this.calendarView.toggleSidebar(this.prevSidebarState.calendar);
    }
  }

  private switchTab(tab: ActiveTab): void {
    if (this.activeTab === tab) return;
    void this.notesView.flushPendingSave();
    this.activeTab = tab;

    const incoming = tab === "notes" ? this.notesRoot : this.calendarRoot;
    const outgoing = tab === "notes" ? this.calendarRoot : this.notesRoot;

    outgoing.classList.remove("is-active");
    outgoing.classList.add("hidden");

    incoming.classList.remove("hidden", "is-active");
    this.notesView.hideFloatingBars();
    // One sidebar for the user: both views show it or hide it together
    if (tab === "notes") this.notesView.toggleSidebar(this.calendarView.isSidebarCollapsed());
    else this.calendarView.toggleSidebar(this.notesView.isSidebarCollapsed());
    // After showing the sidebar: a hidden one can't take the focus
    this.mountNav();
    void incoming.offsetWidth;
    incoming.classList.add("is-active");

    document.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tab);
      if (b.dataset.tab === tab) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    if (tab === "calendar") {
      void this.calendarView.refresh();
    }
  }

  private applyTheme(setting: AppSettings["theme"]): void {
    const theme = resolveTheme(setting);
    document.documentElement.setAttribute("data-theme", theme);
    if (this.themeToggleBtnEl) {
      this.themeToggleBtnEl.innerHTML = theme === "dark" ? icons.sunMoon(16) : icons.moon(16);
      this.themeToggleBtnEl.title =
        theme === "dark" ? "Cambiar a tema claro" : "Cambiar a tema oscuro";
    }
  }

  private async requestCloseSettings(): Promise<void> {
    if (this.settingsDirty) {
      const ok = await confirmDialog({
        title: "Descartar cambios",
        message: "Tienes preferencias modificadas sin guardar. ¿Deseas cerrar sin guardar?",
        confirmText: "Descartar",
        cancelText: "Seguir editando",
        danger: true,
      });
      if (!ok) return;
    }
    this.settingsDirty = false;
    closeModal(this.settingsOverlay);
  }

  private showReminderAlertToast(ev: ReminderEvent): void {
    if (this.settings.soundEnabled) {
      playAlertChime();
    }

    const card = document.createElement("div");
    card.className = "alert-toast";
    card.style.setProperty("--ev-color", ev.color);
    const timeStr = formatEventTimeEs(ev);

    card.innerHTML = `
      <div class="alert-toast-head">
        <span class="alert-bell">${icons.bell(13)} Recordatorio</span>
        <button class="icon-btn-xs" data-dismiss title="Descartar" aria-label="Descartar">${icons.close(13)}</button>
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
      card.remove();
      await this.calendarView.completeFromAlert(ev);
    });

    card.querySelector<HTMLButtonElement>("[data-open-note]")?.addEventListener("click", (e) => {
      const nid = (e.currentTarget as HTMLButtonElement).dataset.openNote!;
      this.switchTab("notes");
      void this.notesView.openNoteById(nid);
      card.remove();
    });

    this.alertStackEl.appendChild(card);
  }

  private bindSettingsTabs(): void {
    const tabs = [...this.settingsOverlay.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const select = (tab: HTMLButtonElement) => {
      tabs.forEach((t) => {
        t.setAttribute("aria-selected", String(t === tab));
        t.tabIndex = t === tab ? 0 : -1;
        this.settingsOverlay
          .querySelector(`#${t.getAttribute("aria-controls")}`)!
          .classList.toggle("is-active", t === tab);
      });
      this.settingsOverlay.querySelector(".settings-panels")!.scrollTop = 0;
      tab.focus();
    };
    tabs.forEach((tab, i) => {
      tab.addEventListener("click", () => select(tab));
      tab.addEventListener("keydown", (e) => {
        const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        if (step) e.preventDefault();
        if (step) select(tabs[(i + step + tabs.length) % tabs.length]);
      });
    });
  }

  private async openSettingsModal(): Promise<void> {
    const [dataInfo, autostartEnabled, resolvedExportDir] = await Promise.all([
      api.getDataInfo(),
      api.getAutostartEnabled().catch(() => false),
      api.getExportDir().catch(() => "Documentos\\Minerva"),
    ]);

    const lastBackup = dataInfo.lastAutoBackup
      ? `${formatFullDateEs(parseLocalIso(dataInfo.lastAutoBackup)).toLowerCase()}, ${formatTimeHM(dataInfo.lastAutoBackup)}`
      : "todavía ninguna";
    let pendingExportDir: string | null = this.settings.exportDir;
    this.settingsDirty = false;

    this.settingsOverlay.innerHTML = `
      <div class="modal-card modal-card-md settings-card">
        <div class="modal-header">
          <h3>Preferencias</h3>
          <button class="icon-btn-xs" id="set-close" title="Cerrar (Esc)" aria-label="Cerrar">${icons.close(15)}</button>
        </div>
        <div class="settings-layout">
        <div class="settings-tabs" role="tablist" aria-orientation="vertical" aria-label="Secciones de preferencias">
          <button type="button" class="settings-tab" role="tab" id="set-tab-general" aria-controls="set-panel-general" aria-selected="true">${icons.settings(15)} General</button>
          <button type="button" class="settings-tab" role="tab" id="set-tab-editor" aria-controls="set-panel-editor" aria-selected="false" tabindex="-1">${icons.edit(15)} Editor</button>
          <button type="button" class="settings-tab" role="tab" id="set-tab-reminders" aria-controls="set-panel-reminders" aria-selected="false" tabindex="-1">${icons.bell(15)} Recordatorios</button>
          <button type="button" class="settings-tab" role="tab" id="set-tab-data" aria-controls="set-panel-data" aria-selected="false" tabindex="-1">${icons.zipBox(15)} Datos</button>
        </div>
        <div class="settings-panels">
          <div class="modal-body is-active" role="tabpanel" id="set-panel-general" aria-labelledby="set-tab-general">
          <div class="setting-row">
            <div>
              <div class="setting-title">Tema de la interfaz</div>
              <div class="setting-desc">Claro, oscuro o el mismo que uses en Windows</div>
            </div>
            <select id="set-theme" aria-label="Tema de la interfaz" class="select-compact">
              <option value="light" ${this.settings.theme === "light" ? "selected" : ""}>Claro</option>
              <option value="dark" ${this.settings.theme === "dark" ? "selected" : ""}>Oscuro</option>
              <option value="system" ${this.settings.theme === "system" ? "selected" : ""}>Según el sistema</option>
            </select>
          </div>

          <label class="setting-row clickable">
            <div>
              <div class="setting-title">Iniciar automáticamente con Windows</div>
              <div class="setting-desc">Arranca Minerva en segundo plano al encender el equipo</div>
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
          </div>
          <div class="modal-body" role="tabpanel" id="set-panel-editor" aria-labelledby="set-tab-editor">
          <div class="setting-row">
            <div>
              <div class="setting-title">Estilo al crear una nota en blanco</div>
              <div class="setting-desc">Elige si preguntar siempre entre Estilo Básico (Notepad++) y Completo (Word/Docs)</div>
            </div>
            <select id="set-default-note-mode" aria-label="Estilo al crear una nota en blanco" class="select-compact">
              <option value="ask" ${this.settings.defaultNewNoteMode === "ask" ? "selected" : ""}>Preguntar siempre</option>
              <option value="rich" ${this.settings.defaultNewNoteMode === "rich" ? "selected" : ""}>Estilo Completo</option>
              <option value="plain" ${this.settings.defaultNewNoteMode === "plain" ? "selected" : ""}>Estilo Básico</option>
            </select>
          </div>

          <label class="setting-row clickable">
            <div>
              <div class="setting-title">Corrector ortográfico en español</div>
              <div class="setting-desc">Subraya errores ortográficos usando el corrector nativo del sistema</div>
            </div>
            <input type="checkbox" id="set-spellcheck" ${this.settings.spellcheckEnabled ? "checked" : ""} />
          </label>

          <div class="backup-box">
            <div class="setting-title">Carpeta de exportaciones</div>
            <div class="backup-meta">
              <span>Destino predeterminado para exportaciones rápidas y Guardar como</span>
              <code class="db-path-code" id="set-export-dir-code" title="${escapeHtml(pendingExportDir || resolvedExportDir)}">${escapeHtml(pendingExportDir || resolvedExportDir)}</code>
            </div>
            <div class="backup-actions">
              <button class="btn btn-sm btn-ghost" id="btn-pick-export-dir">Cambiar carpeta</button>
              <button class="btn btn-sm btn-ghost" id="btn-reset-export-dir">Predeterminada</button>
              <button class="btn btn-sm btn-ghost" id="btn-open-export-dir">Abrir carpeta de exportaciones</button>
              <button class="btn btn-sm btn-ghost" id="btn-settings-batch-export">Exportar en lote</button>
            </div>
          </div>
          </div>
          <div class="modal-body" role="tabpanel" id="set-panel-reminders" aria-labelledby="set-tab-reminders">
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
              <div class="setting-desc">Comprueba que Windows muestre las alertas de Minerva</div>
            </div>
            <button class="btn btn-sm btn-ghost" id="set-test-notif">Probar ahora</button>
          </div>
          </div>
          <div class="modal-body" role="tabpanel" id="set-panel-data" aria-labelledby="set-tab-data">
          <div class="backup-box">
            <div class="setting-title">Datos locales y copias de seguridad</div>
            <div class="backup-meta">
              <span>${dataInfo.notesCount} notas activas · ${dataInfo.trashedNotesCount} en papelera · ${dataInfo.eventsCount} recordatorios · ${formatBytes(dataInfo.dbSizeBytes)}</span>
              <span>Copia automática diaria (se conservan 7). Última: ${lastBackup}</span>
              <code class="db-path-code" title="${escapeHtml(dataInfo.dbPath)}">${escapeHtml(dataInfo.dbPath)}</code>
            </div>
            <div class="backup-actions">
              <button class="btn btn-sm btn-ghost" id="btn-backup-zip">Crear respaldo completo (.zip)</button>
              <button class="btn btn-sm btn-ghost" id="btn-backup-db">Solo base de datos (.db)</button>
              <button class="btn btn-sm btn-ghost" id="btn-restore">Restaurar respaldo…</button>
              <button class="btn btn-sm btn-ghost" id="btn-open-data-dir">Abrir carpeta de datos</button>
            </div>
          </div>

          <div class="backup-box">
            <div class="setting-title">Exportación de datos</div>
            <div class="backup-meta">
              <span>Carpetas, notas, recordatorios y ajustes en JSON, para usarlos en otros programas. No sirve para restaurar.</span>
            </div>
            <div class="backup-actions">
              <button class="btn btn-sm btn-ghost" id="btn-backup-json">Exportar datos (.json)</button>
            </div>
          </div>
          </div>
        </div>
        </div>
        <div class="modal-footer">
          <span></span>
          <button class="btn btn-primary" id="set-save">Guardar cambios</button>
        </div>
      </div>
    `;

    openModal(this.settingsOverlay, {
      onDismiss: () => void this.requestCloseSettings(),
      focus: "#set-theme",
    });

    this.bindSettingsTabs();

    const exportDirCode = this.settingsOverlay.querySelector<HTMLElement>("#set-export-dir-code")!;

    this.settingsOverlay.querySelectorAll("input, select").forEach((el) => {
      el.addEventListener("change", () => {
        this.settingsDirty = true;
      });
    });

    this.settingsOverlay.querySelector("#set-close")!.addEventListener("click", () => {
      void this.requestCloseSettings();
    });

    this.settingsOverlay.querySelector("#btn-pick-export-dir")!.addEventListener("click", async () => {
      try {
        const picked = await api.pickExportDirectory(pendingExportDir || resolvedExportDir);
        if (picked) {
          pendingExportDir = picked;
          this.settingsDirty = true;
          exportDirCode.textContent = picked;
          exportDirCode.title = picked;
        }
      } catch (err) {
        showStatusToast(`No se pudo seleccionar la carpeta: ${err}`, "error");
      }
    });

    this.settingsOverlay.querySelector("#btn-reset-export-dir")!.addEventListener("click", () => {
      pendingExportDir = null;
      this.settingsDirty = true;
      exportDirCode.textContent = "Documentos\\Minerva (predeterminada)";
      exportDirCode.title = "Documentos\\Minerva";
    });

    this.settingsOverlay.querySelector("#btn-open-export-dir")!.addEventListener("click", async () => {
      try {
        await api.openExportFolder();
      } catch (err) {
        showStatusToast(`No se pudo abrir la carpeta de exportaciones: ${err}`, "error");
      }
    });

    this.settingsOverlay.querySelector("#btn-settings-batch-export")!.addEventListener("click", () => {
      closeModal(this.settingsOverlay);
      void this.notesView.openBatchExport();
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

    // Each action can take a while: the button stays disabled so it isn't started twice
    const bindBackupButton = (selector: string, action: () => Promise<void>, errorText: string) => {
      const btn = this.settingsOverlay.querySelector<HTMLButtonElement>(selector)!;
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await action();
        } catch (err) {
          showStatusToast(`${errorText}: ${err}`, "error");
        } finally {
          btn.disabled = false;
        }
      });
    };
    const announceBackup = (path: string) =>
      showStatusToast("Respaldo guardado en la carpeta backups", "success", {
        actionLabel: "Mostrar",
        onAction: () => this.showInFolder(path),
      });
    bindBackupButton(
      "#btn-backup-zip",
      async () => {
        showStatusToast("Creando el respaldo. Puedes seguir usando Minerva.", "info");
        announceBackup(await api.createFullBackupZip());
      },
      "No se pudo crear el respaldo"
    );
    bindBackupButton(
      "#btn-backup-db",
      async () => announceBackup(await api.createSqliteBackup()),
      "No se pudo crear el respaldo"
    );
    bindBackupButton("#btn-restore", () => this.restoreBackup(), "No se restauró el respaldo");

    this.settingsOverlay.querySelector("#btn-backup-json")!.addEventListener("click", async () => {
      try {
        const snap = await api.exportBackupJson();
        const blob = new Blob([JSON.stringify(snap, null, 2)], {
          type: "application/json;charset=utf-8",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `minerva-datos-${toDateKey(new Date())}.json`;
        a.click();
        URL.revokeObjectURL(url);
        showStatusToast("Datos exportados", "success");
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
        .value as AppSettings["theme"];
      const defaultNewNoteMode = this.settingsOverlay.querySelector<HTMLSelectElement>(
        "#set-default-note-mode"
      )!.value as "ask" | "rich" | "plain";
      const spellcheckEnabled =
        this.settingsOverlay.querySelector<HTMLInputElement>("#set-spellcheck")!.checked;
      const autostartWanted =
        this.settingsOverlay.querySelector<HTMLInputElement>("#set-autostart")!.checked;
      const minimizeToTray =
        this.settingsOverlay.querySelector<HTMLInputElement>("#set-tray")!.checked;
      const soundEnabled =
        this.settingsOverlay.querySelector<HTMLInputElement>("#set-sound")!.checked;

      this.settings = await api.updateSettings({
        ...this.settings,
        theme,
        minimizeToTray,
        soundEnabled,
        exportDir: pendingExportDir,
        spellcheckEnabled,
        defaultNewNoteMode,
      });
      this.applyTheme(theme);
      this.notesView.applyEditorSettings(this.settings);

      if (autostartWanted !== autostartEnabled) {
        try {
          await api.setAutostartEnabled(autostartWanted);
        } catch (err) {
          showStatusToast(`No se pudo actualizar el inicio automático: ${err}`, "error");
        }
      }

      this.settingsDirty = false;
      closeModal(this.settingsOverlay);
      showStatusToast("Preferencias guardadas", "success");
    });
  }
}

window.addEventListener("DOMContentLoaded", () => {
  const app = new MinervaApp();
  void app.init();
});
