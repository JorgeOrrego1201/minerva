import { api } from "../api";
import type { NoteSummary, ReminderEvent } from "../types";
import { escapeHtml, foldText, formatRelativeDateEs, formatTimeHM } from "./date";
import { icons } from "./icons";
import { closeModal, createModal, openModal } from "./modal";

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
  getNotes: () => NoteSummary[];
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
  private overlay = createModal();
  private sources: CommandPaletteSources;
  private inputEl!: HTMLInputElement;
  private listEl!: HTMLElement;
  private allItems: PaletteItem[] = [];
  private filtered: PaletteItem[] = [];
  private selectedIndex = 0;
  /** Notes found by their text, for the query that is written. */
  private contentHits: PaletteItem[] = [];
  private searchTimer = 0;
  private searchSeq = 0;

  constructor(sources: CommandPaletteSources) {
    this.sources = sources;
    this.overlay.innerHTML = `
      <div class="palette-card">
        <div class="palette-search-row">
          <span class="palette-icon">${icons.search(16)}</span>
          <input id="palette-input" class="palette-input" type="text" placeholder="Buscar notas, recordatorios o acciones..." autocomplete="off" role="combobox" aria-label="Buscar notas, recordatorios o acciones" aria-expanded="true" aria-autocomplete="list" aria-controls="palette-list" />
          <kbd class="palette-kbd">Esc</kbd>
        </div>
        <div class="palette-list" id="palette-list" role="listbox" aria-label="Resultados"></div>
        <div class="sr-only" id="palette-status" role="status"></div>
        <div class="palette-footer">
          <span><kbd class="palette-kbd">↑↓</kbd> navegar</span>
          <span><kbd class="palette-kbd">Enter</kbd> abrir</span>
          <span><kbd class="palette-kbd">Ctrl+K</kbd> paleta rápida</span>
        </div>
      </div>
    `;
    this.inputEl = this.overlay.querySelector("#palette-input")!;
    this.listEl = this.overlay.querySelector("#palette-list")!;

    this.inputEl.addEventListener("input", () => {
      this.selectedIndex = 0;
      this.contentHits = [];
      this.filterAndRender();
      this.searchContents();
    });

    this.inputEl.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (this.filtered.length > 0) {
          this.selectedIndex = (this.selectedIndex + 1) % this.filtered.length;
          this.markActive();
          this.scrollActiveIntoView();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (this.filtered.length > 0) {
          this.selectedIndex =
            (this.selectedIndex - 1 + this.filtered.length) % this.filtered.length;
          this.markActive();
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
    return this.overlay.open;
  }

  public open(): void {
    this.buildItems();
    this.inputEl.value = "";
    this.selectedIndex = 0;
    this.filterAndRender();
    openModal(this.overlay, {
      onDismiss: () => this.close(),
      focus: "#palette-input",
      label: "Paleta rápida",
    });
  }

  public close(): void {
    closeModal(this.overlay);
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
        title: "Ocultar / mostrar barra lateral",
        subtitle: "Ampliar espacio para notas o calendario (Ctrl+\\)",
        keywords: "ocultar mostrar barra panel lateral sidebar menu espacio",
        run: () => this.sources.onToggleSidebar(),
      },
      {
        id: "act-focus-mode",
        group: "Acciones",
        icon: icons.maximizeFocus(15),
        title: "Modo enfoque (ocultar todos los menús)",
        subtitle: "Oculta la barra lateral, las pestañas y el formato (Ctrl+Shift+\\)",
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
      subtitle: `${formatRelativeDateEs(n.updatedAt)} · ${(n.isEncrypted ? "Cifrada" : n.excerpt || "Vacía").slice(0, 60)}`,
      keywords: foldText([n.title, n.excerpt, ...n.tags].join(" ")),
      run: () => this.sources.onOpenNote(n.id),
    }));

    const events: PaletteItem[] = this.sources.getEvents().map((ev) => ({
      id: `ev-${ev.id}`,
      group: "Recordatorios",
      icon: ev.status === "COMPLETED" ? icons.checkCircle(14) : icons.bell(14),
      title: ev.title,
      subtitle: `${ev.startAt.slice(0, 10)} · ${ev.allDay ? "Todo el día" : formatTimeHM(ev.startAt)} · ${ev.category}`,
      keywords: foldText(`${ev.title} ${ev.description} ${ev.category} ${ev.startAt}`),
      run: () => this.sources.onOpenEvent(ev.id),
    }));

    this.allItems = [...notes, ...events, ...actions];
  }

  /** The lists only have the start of each note: the rest is searched in the database. */
  private searchContents(): void {
    const seq = ++this.searchSeq;
    window.clearTimeout(this.searchTimer);
    const query = this.inputEl.value.trim();
    if (query.length < 2) return;
    this.searchTimer = window.setTimeout(async () => {
      const hits = await api.searchNotesGlobal(query).catch(() => []);
      if (seq !== this.searchSeq || hits.length === 0) return;
      const selectedId = this.filtered[this.selectedIndex]?.id;
      this.contentHits = hits.slice(0, 10).map((hit) => ({
        id: `note-${hit.noteId}`,
        group: "Notas",
        icon: icons.fileText(14),
        title: hit.title || "Sin título",
        subtitle: hit.snippet.replace(/\[\[\/?H\]\]/g, ""),
        keywords: "",
        run: () => this.sources.onOpenNote(hit.noteId),
      }));
      this.filterAndRender();
      const index = this.filtered.findIndex((item) => item.id === selectedId);
      if (index > 0) {
        this.selectedIndex = index;
        this.markActive();
      }
    }, 120);
  }

  private filterAndRender(): void {
    const q = foldText(this.inputEl.value.trim());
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
          const hay = `${foldText(`${item.title} ${item.subtitle}`)} ${item.keywords}`;
          return terms.every((t) => hay.includes(t));
        })
        .slice(0, 24);
      const shown = new Set(this.filtered.map((item) => item.id));
      const notesEnd = this.filtered.filter((item) => item.group === "Notas").length;
      this.filtered.splice(notesEnd, 0, ...this.contentHits.filter((hit) => !shown.has(hit.id)));
    }
    if (this.selectedIndex >= this.filtered.length) {
      this.selectedIndex = 0;
    }
    this.renderList();
  }

  private renderList(): void {
    const count = this.filtered.length;
    this.overlay.querySelector("#palette-status")!.textContent = this.inputEl.value.trim()
      ? count === 1 ? "1 resultado" : `${count} resultados`
      : "";
    this.markActive();
    if (count === 0) {
      this.listEl.innerHTML = `<div class="palette-empty">Sin resultados para "${escapeHtml(this.inputEl.value)}"</div>`;
      return;
    }

    let lastGroup = "";
    const rows: string[] = [];
    this.filtered.forEach((item, idx) => {
      if (item.group !== lastGroup) {
        lastGroup = item.group;
        rows.push(`<div class="palette-group-label" role="presentation">${item.group}</div>`);
      }
      rows.push(`
        <div class="palette-item" role="option" id="palette-opt-${idx}" data-pidx="${idx}">
          <span class="palette-item-icon">${item.icon}</span>
          <div class="palette-item-text">
            <div class="palette-item-title">${escapeHtml(item.title)}</div>
            <div class="palette-item-sub">${escapeHtml(item.subtitle)}</div>
          </div>
        </div>
      `);
    });

    this.listEl.innerHTML = rows.join("");
    this.markActive();

    this.listEl.querySelectorAll<HTMLElement>("[data-pidx]").forEach((btn) => {
      btn.addEventListener("mouseenter", () => {
        this.selectedIndex = Number(btn.dataset.pidx);
        this.markActive();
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

  private markActive(): void {
    if (this.filtered.length === 0) {
      this.inputEl.removeAttribute("aria-activedescendant");
      return;
    }
    this.inputEl.setAttribute("aria-activedescendant", `palette-opt-${this.selectedIndex}`);
    this.listEl.querySelectorAll(".palette-item").forEach((el, i) => {
      el.classList.toggle("selected", i === this.selectedIndex);
      el.setAttribute("aria-selected", String(i === this.selectedIndex));
    });
  }

  private scrollActiveIntoView(): void {
    const active = this.listEl.querySelector<HTMLElement>(".palette-item.selected");
    active?.scrollIntoView({ block: "nearest" });
  }
}
