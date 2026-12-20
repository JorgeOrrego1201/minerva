import type { Note, ReminderEvent } from "../types";
import { escapeHtml, formatRelativeDateEs, formatTimeHM } from "./date";
import { icons } from "./icons";

export interface PaletteItem {
  id: string;
  group: "Acciones" | "Notas" | "Recordatorios";
  icon: string;
  title: string;
  subtitle: string;
  keywords: string;
  run: () => void;
}

export interface CommandPaletteSources {
  getNotes: () => Note[];
  getEvents: () => ReminderEvent[];
  onOpenNote: (noteId: string) => void;
  onOpenEvent: (eventId: string) => void;
  onNewNote: () => void;
  onNewReminder: () => void;
  onGoNotes: () => void;
  onGoCalendar: () => void;
  onToggleSidebar: () => void;
  onToggleFocusMode: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onOpenTemplates?: () => void;
  onImportDocument?: () => void;
  onToggleOutline?: () => void;
  onOpenHistory?: () => void;
  onQuickExportDocx?: () => void;
  onQuickExportPdf?: () => void;
  onOpenHelp?: () => void;
}

export class CommandPalette {
  private overlay: HTMLElement;
  private sources: CommandPaletteSources;
  private inputEl!: HTMLInputElement;
  private listEl!: HTMLElement;
  private allItems: PaletteItem[] = [];
  private filtered: PaletteItem[] = [];
  private selectedIndex = 0;

  constructor(sources: CommandPaletteSources) {
    this.sources = sources;
    this.overlay = document.createElement("div");
    this.overlay.className = "modal-overlay hidden";
    this.overlay.innerHTML = `
      <div class="palette-card" role="dialog" aria-modal="true" aria-label="Paleta rápida">
        <div class="palette-search-row">
          <span class="palette-icon">${icons.search(16)}</span>
          <input id="palette-input" class="palette-input" type="text" placeholder="Buscar notas, recordatorios o acciones..." autocomplete="off" />
          <kbd class="palette-kbd">Esc</kbd>
        </div>
        <div class="palette-list" id="palette-list"></div>
        <div class="palette-footer">
          <span><kbd class="palette-kbd">↑↓</kbd> navegar</span>
          <span><kbd class="palette-kbd">Enter</kbd> abrir</span>
          <span><kbd class="palette-kbd">Ctrl+K</kbd> paleta rápida</span>
        </div>
      </div>
    `;
    document.body.appendChild(this.overlay);

    this.inputEl = this.overlay.querySelector("#palette-input")!;
    this.listEl = this.overlay.querySelector("#palette-list")!;

    this.overlay.addEventListener("click", (e) => {
      if (e.target === this.overlay) this.close();
    });

    this.inputEl.addEventListener("input", () => {
      this.selectedIndex = 0;
      this.filterAndRender();
    });

    this.inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        this.close();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        if (this.filtered.length > 0) {
          this.selectedIndex = (this.selectedIndex + 1) % this.filtered.length;
          this.renderList();
          this.scrollActiveIntoView();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (this.filtered.length > 0) {
          this.selectedIndex =
            (this.selectedIndex - 1 + this.filtered.length) % this.filtered.length;
          this.renderList();
          this.scrollActiveIntoView();
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        const item = this.filtered[this.selectedIndex];
        if (item) {
          this.close();
          item.run();
        }
      }
    });
  }

  public isOpen(): boolean {
    return !this.overlay.classList.contains("hidden");
  }

  public open(): void {
    this.buildItems();
    this.inputEl.value = "";
    this.selectedIndex = 0;
    this.overlay.classList.remove("hidden");
    this.filterAndRender();
    this.inputEl.focus();
  }

  public close(): void {
    this.overlay.classList.add("hidden");
  }

  public toggle(): void {
    if (this.isOpen()) this.close();
    else this.open();
  }

  private buildItems(): void {
    const actions: PaletteItem[] = [
      {
        id: "act-new-note",
        group: "Acciones",
        icon: icons.plus(15),
        title: "Crear nueva nota",
        subtitle: "Abrir una nota en blanco (Ctrl+N)",
        keywords: "nueva nota crear escribir documento",
        run: () => this.sources.onNewNote(),
      },
      {
        id: "act-new-event",
        group: "Acciones",
        icon: icons.calendarPlus(15),
        title: "Crear nuevo recordatorio",
        subtitle: "Agendar fecha, hora y alerta",
        keywords: "nuevo recordatorio evento calendario alarma cita",
        run: () => this.sources.onNewReminder(),
      },
      {
        id: "act-go-notes",
        group: "Acciones",
        icon: icons.notes(15),
        title: "Ir a Notas",
        subtitle: "Cambiar al módulo de notas (Ctrl+1)",
        keywords: "notas editor documentos",
        run: () => this.sources.onGoNotes(),
      },
      {
        id: "act-go-cal",
        group: "Acciones",
        icon: icons.calendar(15),
        title: "Ir a Calendario / Agenda",
        subtitle: "Cambiar al calendario (Ctrl+2)",
        keywords: "calendario agenda recordatorios",
        run: () => this.sources.onGoCalendar(),
      },
      {
        id: "act-toggle-sidebar",
        group: "Acciones",
        icon: icons.panelLeft(15),
        title: "Ocultar / mostrar panel lateral",
        subtitle: "Ampliar espacio para notas o calendario (Ctrl+\\)",
        keywords: "ocultar mostrar panel lateral sidebar menu espacio",
        run: () => this.sources.onToggleSidebar(),
      },
      {
        id: "act-focus-mode",
        group: "Acciones",
        icon: icons.maximizeFocus(15),
        title: "Modo enfoque (ocultar todos los menús)",
        subtitle: "Oculta la barra de navegación y el panel lateral (Ctrl+Shift+\\)",
        keywords: "enfoque focus zen pantalla completa ocultar menus barra lateral",
        run: () => this.sources.onToggleFocusMode(),
      },
      {
        id: "act-theme",
        group: "Acciones",
        icon: icons.sunMoon(15),
        title: "Alternar tema claro / oscuro",
        subtitle: "Cambiar apariencia de la interfaz",
        keywords: "tema oscuro claro dark light",
        run: () => this.sources.onToggleTheme(),
      },
      {
        id: "act-settings",
        group: "Acciones",
        icon: icons.settings(15),
        title: "Preferencias, exportaciones y respaldos",
        subtitle: "Abrir configuración de Minerva",
        keywords: "preferencias ajustes configuracion backup respaldo autostart windows exportar",
        run: () => this.sources.onOpenSettings(),
      },
      {
        id: "act-templates",
        group: "Acciones",
        icon: icons.templates(15),
        title: "Crear nota desde plantilla",
        subtitle: "Minuta, Cornell, Tareas semanales, Técnico o propias",
        keywords: "plantillas templates minuta cornell tecnica",
        run: () => this.sources.onOpenTemplates?.(),
      },
      {
        id: "act-import",
        group: "Acciones",
        icon: icons.upload(15),
        title: "Importar documento (.md, .txt, .html, .docx)",
        subtitle: "Convertir un archivo externo en una nota de Minerva",
        keywords: "importar abrir docx markdown html txt",
        run: () => this.sources.onImportDocument?.(),
      },
      {
        id: "act-outline",
        group: "Acciones",
        icon: icons.outline(15),
        title: "Mostrar / ocultar esquema del documento",
        subtitle: "Índice navegable de encabezados (Ctrl+Shift+O)",
        keywords: "esquema outline indice titulos navegacion",
        run: () => this.sources.onToggleOutline?.(),
      },
      {
        id: "act-history",
        group: "Acciones",
        icon: icons.history(15),
        title: "Historial de versiones de la nota",
        subtitle: "Previsualizar y restaurar instantáneas (Ctrl+Shift+H)",
        keywords: "historial versiones snapshots restaurar copias",
        run: () => this.sources.onOpenHistory?.(),
      },
      {
        id: "act-export-docx",
        group: "Acciones",
        icon: icons.download(15),
        title: "Exportación rápida a Word (.docx)",
        subtitle: "Guardar nota actual en Documentos\\Minerva",
        keywords: "exportar word docx rapido documentos",
        run: () => this.sources.onQuickExportDocx?.(),
      },
      {
        id: "act-export-pdf",
        group: "Acciones",
        icon: icons.download(15),
        title: "Exportación rápida a PDF (.pdf)",
        subtitle: "Guardar PDF directo en Documentos\\Minerva",
        keywords: "exportar pdf rapido documentos",
        run: () => this.sources.onQuickExportPdf?.(),
      },
      {
        id: "act-help",
        group: "Acciones",
        icon: icons.helpCircle(15),
        title: "Guía rápida y atajos de teclado",
        subtitle: "Ver lista de atajos y comandos rápidos (F1)",
        keywords: "ayuda atajos shortcuts guia manual f1",
        run: () => this.sources.onOpenHelp?.(),
      },
    ];

    const notes: PaletteItem[] = this.sources.getNotes().map((n) => ({
      id: `note-${n.id}`,
      group: "Notas",
      icon: n.isPinned ? icons.pin(14) : icons.fileText(14),
      title: n.title || "Sin título",
      subtitle: `${formatRelativeDateEs(n.updatedAt)} · ${(n.contentPlain || "Vacía").slice(0, 60)}`,
      keywords: `${n.title} ${n.contentPlain}`.toLowerCase(),
      run: () => this.sources.onOpenNote(n.id),
    }));

    const events: PaletteItem[] = this.sources.getEvents().map((ev) => ({
      id: `ev-${ev.id}`,
      group: "Recordatorios",
      icon: ev.status === "COMPLETED" ? icons.checkCircle(14) : icons.bell(14),
      title: ev.title,
      subtitle: `${ev.startAt.slice(0, 10)} · ${ev.allDay ? "Todo el día" : formatTimeHM(ev.startAt)} · ${ev.category}`,
      keywords: `${ev.title} ${ev.description} ${ev.category} ${ev.startAt}`.toLowerCase(),
      run: () => this.sources.onOpenEvent(ev.id),
    }));

    this.allItems = [...notes, ...events, ...actions];
  }

  private filterAndRender(): void {
    const q = this.inputEl.value.trim().toLowerCase();
    if (!q) {
      // Show quick actions first, plus top recent notes & upcoming reminders
      const actions = this.allItems.filter((i) => i.group === "Acciones");
      const notes = this.allItems.filter((i) => i.group === "Notas").slice(0, 5);
      const events = this.allItems.filter((i) => i.group === "Recordatorios").slice(0, 5);
      this.filtered = [...actions, ...notes, ...events];
    } else {
      const terms = q.split(/\s+/);
      this.filtered = this.allItems
        .filter((item) => {
          const hay = `${item.title} ${item.subtitle} ${item.keywords}`.toLowerCase();
          return terms.every((t) => hay.includes(t));
        })
        .slice(0, 24);
    }
    if (this.selectedIndex >= this.filtered.length) {
      this.selectedIndex = 0;
    }
    this.renderList();
  }

  private renderList(): void {
    if (this.filtered.length === 0) {
      this.listEl.innerHTML = `<div class="palette-empty">Sin resultados para "${escapeHtml(this.inputEl.value)}"</div>`;
      return;
    }

    let lastGroup = "";
    const rows: string[] = [];
    this.filtered.forEach((item, idx) => {
      if (item.group !== lastGroup) {
        lastGroup = item.group;
        rows.push(`<div class="palette-group-label">${item.group}</div>`);
      }
      rows.push(`
        <button class="palette-item ${idx === this.selectedIndex ? "selected" : ""}" data-pidx="${idx}">
          <span class="palette-item-icon">${item.icon}</span>
          <div class="palette-item-text">
            <div class="palette-item-title">${escapeHtml(item.title)}</div>
            <div class="palette-item-sub">${escapeHtml(item.subtitle)}</div>
          </div>
        </button>
      `);
    });

    this.listEl.innerHTML = rows.join("");

    this.listEl.querySelectorAll<HTMLButtonElement>("[data-pidx]").forEach((btn) => {
      btn.addEventListener("mouseenter", () => {
        this.selectedIndex = Number(btn.dataset.pidx);
        this.listEl
          .querySelectorAll(".palette-item")
          .forEach((el, i) => el.classList.toggle("selected", i === this.selectedIndex));
      });
      btn.addEventListener("click", () => {
        const item = this.filtered[Number(btn.dataset.pidx)];
        if (item) {
          this.close();
          item.run();
        }
      });
    });
  }

  private scrollActiveIntoView(): void {
    const active = this.listEl.querySelector<HTMLElement>(".palette-item.selected");
    active?.scrollIntoView({ block: "nearest" });
  }
}
