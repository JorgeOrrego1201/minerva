import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import TextAlign from "@tiptap/extension-text-align";
import TextStyle from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import Highlight from "@tiptap/extension-highlight";
import FontFamily from "@tiptap/extension-font-family";
import Link from "@tiptap/extension-link";
import Table from "@tiptap/extension-table";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import TableRow from "@tiptap/extension-table-row";
import TaskList from "@tiptap/extension-task-list";
import Placeholder from "@tiptap/extension-placeholder";
import Superscript from "@tiptap/extension-superscript";
import Subscript from "@tiptap/extension-subscript";
import { common, createLowlight } from "lowlight";
import { FontSize } from "./fontSizeExtension";
import { LineHeight } from "./lineHeightExtension";
import { ParagraphSpacing } from "./paragraphSpacingExtension";
import { InteractiveImage } from "./interactiveImageExtension";
import { CalendarTaskItem } from "./calendarTaskItemExtension";
import { CodeBlockWithLanguage } from "./codeBlockLanguageExtension";
import { FindHighlight, computeFindMatches } from "./findHighlightExtension";
import { EditorTriggerMenus } from "./slashCommandMenu";
import { EditorBubbleMenu } from "./bubbleMenu";
import { openVersionHistoryModal } from "./historyModal";
import { openTemplatesGalleryModal } from "./templatesModal";
import {
  applyFormatStyle,
  applyTextCaseToSelection,
  captureFormatStyle,
  computeDocumentStats,
  extractDocumentOutline,
  extractTagsFromText,
  type CopiedFormatStyle,
  type TextCaseMode,
} from "./editorHelpers";
import { api } from "../api";
import type { AppSettings, ExportFormat, Folder, Note, NoteTemplate, ReminderEvent } from "../types";
import {
  escapeHtml,
  formatFullDateEs,
  formatRelativeDateEs,
  formatTimeHM,
  pad2,
  parseLocalIso,
} from "../utils/date";
import {
  batchExportDialog,
  confirmDialog,
  folderDialog,
  linkDialog,
  saveTemplateDialog,
  showExportSuccessToast,
  showStatusToast,
} from "../utils/dialogs";
import { icons } from "../utils/icons";

const lowlight = createLowlight(common);

const HEADING_STYLES = [
  { id: "p", label: "Texto normal", previewSize: "13.5px", previewWeight: "400" },
  { id: "h1", label: "Título 1", previewSize: "19px", previewWeight: "700" },
  { id: "h2", label: "Título 2", previewSize: "16px", previewWeight: "700" },
  { id: "h3", label: "Título 3", previewSize: "14px", previewWeight: "600" },
];

const FONT_FAMILIES = [
  { label: "Predeterminada", value: "" },
  { label: "Segoe UI", value: "'Segoe UI', system-ui, sans-serif" },
  { label: "Calibri", value: "Calibri, 'Segoe UI', sans-serif" },
  { label: "Arial", value: "Arial, Helvetica, sans-serif" },
  { label: "Verdana", value: "Verdana, Geneva, sans-serif" },
  { label: "Trebuchet MS", value: "'Trebuchet MS', sans-serif" },
  { label: "Georgia", value: "Georgia, serif" },
  { label: "Times New Roman", value: "'Times New Roman', Times, serif" },
  { label: "Garamond", value: "Garamond, Georgia, serif" },
  { label: "Consolas", value: "Consolas, 'Courier New', monospace" },
  { label: "Courier New", value: "'Courier New', Courier, monospace" },
];

const FONT_SIZE_PRESETS = [8, 9, 10, 11, 12, 14, 15, 16, 18, 20, 22, 24, 26, 28, 32, 36, 48, 72];

const LINE_HEIGHT_PRESETS = [
  { value: "1", label: "1,0 · Sencillo" },
  { value: "1.15", label: "1,15 · Compacto" },
  { value: "1.5", label: "1,5 · Estándar" },
  { value: "1.75", label: "1,75 · Cómodo" },
  { value: "2", label: "2,0 · Doble" },
  { value: "2.5", label: "2,5 · Amplio" },
];

const PARA_SPACE_PRESETS = [0, 4, 6, 8, 12, 16, 24];

const TEXT_COLORS = [
  "#0F172A",
  "#475569",
  "#DC2626",
  "#D97706",
  "#059669",
  "#2563EB",
  "#4F46E5",
  "#BE185D",
];

const HIGHLIGHT_COLORS = [
  "#FEF08A",
  "#BBF7D0",
  "#BFDBFE",
  "#FBCFE8",
  "#FED7AA",
  "#DDD6FE",
];

const EXPORT_FORMAT_ITEMS: Array<{ fmt: ExportFormat; badge: string; label: string }> = [
  { fmt: "docx", badge: ".docx", label: "Word" },
  { fmt: "pdf", badge: ".pdf", label: "PDF" },
  { fmt: "odt", badge: ".odt", label: "LibreOffice" },
  { fmt: "md", badge: ".md", label: "Markdown" },
  { fmt: "html", badge: ".html", label: "HTML" },
  { fmt: "txt", badge: ".txt", label: "Texto" },
];

const TABLE_GRID_ROWS = 8;
const TABLE_GRID_COLS = 8;

export interface NotesViewCallbacks {
  onNotesChanged?: (notes: Note[]) => void;
  onScheduleTask?: (taskText: string, noteId: string, noteTitle: string) => void;
  onEditorPrefsChanged?: (patch: {
    editorZoom?: number;
    editorWidthMode?: "standard" | "full";
  }) => void;
}

export class NotesView {
  private root: HTMLElement;
  private callbacks: NotesViewCallbacks;
  private folders: Folder[] = [];
  private notes: Note[] = [];
  private allActiveNotesCache: Note[] = [];
  private trashedNotes: Note[] = [];
  private viewingTrash = false;
  private selectedFolderId: string | null = null;
  private selectedTag: string | null = null;
  private activeNote: Note | null = null;
  private searchQuery = "";
  private editor: Editor | null = null;
  private triggerMenus: EditorTriggerMenus | null = null;
  private bubbleMenu: EditorBubbleMenu | null = null;
  private saveTimer: number | null = null;
  private searchTimer: number | null = null;
  private isHydrating = false;
  private isExporting = false;
  private exportMode: "quick" | "saveAs" = "quick";
  private sidebarCollapsed = false;
  private outlineOpen = false;
  private spellcheckEnabled = true;
  private editorZoom = 100;
  private editorWidthMode: "standard" | "full" = "standard";

  // Find & replace active match index
  private findActiveIndex = 0;

  // Format Painter state
  private copiedFormat: CopiedFormatStyle | null = null;
  private formatPainterArmed = false;

  // Auto-snapshot tracking
  private lastSnapshotTimeByNote = new Map<string, number>();
  private lastSnapshotWordsByNote = new Map<string, number>();

  // DOM refs
  private layoutEl!: HTMLElement;
  private sidebarToggleBtns: HTMLButtonElement[] = [];
  private folderListEl!: HTMLElement;
  private tagsSectionEl!: HTMLElement;
  private tagListEl!: HTMLElement;
  private notesListEl!: HTMLElement;
  private listHeadingEl!: HTMLElement;
  private emptyTrashBtnEl!: HTMLButtonElement;
  private trashToggleBtnEl!: HTMLButtonElement;
  private searchInputEl!: HTMLInputElement;
  private editorPaneEl!: HTMLElement;
  private emptyStateEl!: HTMLElement;
  private trashBannerEl!: HTMLElement;
  private titleInputEl!: HTMLInputElement;
  private folderSelectEl!: HTMLSelectElement;
  private pinBtnEl!: HTMLButtonElement;
  private exportMenuBtnEl!: HTMLButtonElement;
  private outlinePanelEl!: HTMLElement;
  private outlineListEl!: HTMLElement;
  private editorScrollWrapEl!: HTMLElement;
  private editorPaperEl!: HTMLElement;
  private saveStatusEl!: HTMLElement;
  private saveRetryBtnEl!: HTMLButtonElement;
  private formatPainterPillEl!: HTMLElement;
  private wordCountBtnEl!: HTMLButtonElement;
  private statsPopoverEl!: HTMLElement;
  private zoomLabelEl!: HTMLElement;
  private widthToggleBtnEl!: HTMLButtonElement;
  private toolbarEl!: HTMLElement;
  private linkBarEl!: HTMLElement;
  private linkBarUrlEl!: HTMLElement;
  private imageFileInputEl!: HTMLInputElement;
  private findBarEl!: HTMLElement;
  private findInputEl!: HTMLInputElement;
  private replaceInputEl!: HTMLInputElement;
  private findCountEl!: HTMLElement;

  // Custom typography dropdown refs
  private headingLabelEl!: HTMLElement;
  private fontLabelEl!: HTMLElement;
  private fontSizeInputEl!: HTMLInputElement;
  private lineHeightLabelEl!: HTMLElement;

  constructor(root: HTMLElement, callbacks: NotesViewCallbacks = {}) {
    this.root = root;
    this.callbacks = callbacks;
    this.renderShell();
    this.initEditor();
    this.bindShellEvents();
  }

  public applyEditorSettings(settings: AppSettings): void {
    this.spellcheckEnabled = settings.spellcheckEnabled;
    this.editorZoom = Math.min(200, Math.max(75, settings.editorZoom || 100));
    this.editorWidthMode = settings.editorWidthMode === "full" ? "full" : "standard";
    this.syncSpellcheckDom();
    this.syncZoomAndWidthDom();
  }

  public adjustZoom(deltaOrReset: number | "reset"): void {
    const next = deltaOrReset === "reset" ? 100 : this.editorZoom + deltaOrReset;
    this.editorZoom = Math.min(200, Math.max(75, next));
    this.syncZoomAndWidthDom();
    this.callbacks.onEditorPrefsChanged?.({ editorZoom: this.editorZoom });
  }

  public async forceSaveWithSnapshot(): Promise<void> {
    if (!this.activeNote || this.activeNote.deletedAt) return;
    if (this.saveTimer) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const ok = await this.saveActiveNoteNow();
    if (!ok || !this.activeNote) return;
    try {
      await api.createNoteSnapshot(this.activeNote.id, "manual");
      showStatusToast("Nota guardada con instantánea en el historial", "success");
    } catch {
      showStatusToast("Nota guardada", "success");
    }
  }

  public async load(): Promise<void> {
    this.folders = await api.listFolders();
    this.renderFolders();
    await this.refreshNotes();
    if (!this.activeNote && this.notes.length > 0) {
      await this.selectNote(this.notes[0].id);
    } else if (this.activeNote) {
      const pool = this.viewingTrash ? this.trashedNotes : this.notes;
      const stillExists = pool.find((n) => n.id === this.activeNote!.id);
      if (!stillExists && pool.length > 0) {
        await this.selectNote(pool[0].id);
      } else if (!stillExists) {
        this.activeNote = null;
        this.updateEditorVisibility();
      }
    }
  }

  public async flushPendingSave(): Promise<void> {
    if (this.saveTimer && this.activeNote && !this.activeNote.deletedAt) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
      await this.saveActiveNoteNow();
    }
  }

  public async createNewNote(template?: NoteTemplate): Promise<void> {
    if (this.viewingTrash) {
      this.viewingTrash = false;
      this.renderFolders();
    }
    this.selectedTag = null;
    const isBlank = !template || template.id === "tpl-blank";
    const title = isBlank ? "Nueva nota" : template.name;
    const html = isBlank ? "<p></p>" : template.contentHtml;
    const plain = isBlank ? "" : html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

    const note = await api.createNote({
      folderId: this.selectedFolderId,
      title,
      contentHtml: html,
      contentPlain: plain,
    });
    await this.refreshNotes();
    await this.selectNote(note.id);
    this.titleInputEl.focus();
    this.titleInputEl.select();
  }

  public async createNoteFromMeetingEvent(ev: ReminderEvent): Promise<Note> {
    if (this.viewingTrash) {
      this.viewingTrash = false;
      this.renderFolders();
    }
    this.selectedTag = null;
    const dt = parseLocalIso(ev.startAt);
    const dateLabel = formatFullDateEs(dt);
    const timeLabel = ev.allDay
      ? "Todo el día"
      : `${formatTimeHM(ev.startAt)} – ${formatTimeHM(ev.endAt)}`;
    const safeTitle = escapeHtml(ev.title);
    const safeDesc = ev.description
      ? `<p>${escapeHtml(ev.description).replace(/\n/g, "<br>")}</p>`
      : `<p>Temas principales por tratar en esta reunión.</p>`;

    const contentHtml = `
      <h1>Reunión: ${safeTitle}</h1>
      <p><strong>Fecha:</strong> ${escapeHtml(dateLabel)} &nbsp;·&nbsp; <strong>Horario:</strong> ${escapeHtml(timeLabel)} &nbsp;·&nbsp; <strong>Categoría:</strong> ${escapeHtml(ev.category)}</p>
      <h2>Contexto y agenda</h2>
      ${safeDesc}
      <h2>Acuerdos y notas</h2>
      <ul><li><p></p></li></ul>
      <h2>Tareas y compromisos</h2>
      <ul data-type="taskList">
        <li data-checked="false" data-type="taskItem"><label><input type="checkbox"><span></span></label><div><p>Definir próximos pasos</p></div></li>
      </ul>
    `.trim();

    const contentPlain = `Reunión: ${ev.title}. Fecha: ${dateLabel}. Horario: ${timeLabel}. ${ev.description || ""}`.trim();
    const note = await api.createNote({
      folderId: this.selectedFolderId,
      title: `Reunión: ${ev.title}`,
      contentHtml,
      contentPlain,
    });
    await this.refreshNotes();
    await this.selectNote(note.id);
    return note;
  }

  public async openTemplatesGallery(): Promise<void> {
    await openTemplatesGalleryModal(async (tpl) => {
      await this.createNewNote(tpl);
      showStatusToast(`Nota creada desde "${tpl.name}"`, "success");
    });
  }

  public async openVersionHistory(): Promise<void> {
    if (!this.activeNote) {
      showStatusToast("Abre una nota para ver su historial de versiones", "info");
      return;
    }
    await this.flushPendingSave();
    await openVersionHistoryModal(this.activeNote, async (restored) => {
      await this.refreshNotes();
      await this.selectNote(restored.id);
    });
  }

  public async openImportDocumentDialog(): Promise<void> {
    try {
      const picked = await api.pickImportDocumentPath();
      if (!picked) return;
      const imported = await api.importDocumentFile(picked);
      if (this.viewingTrash) {
        this.viewingTrash = false;
        this.renderFolders();
      }
      this.selectedTag = null;
      const created = await api.createNote({
        folderId: this.selectedFolderId,
        title: imported.title || "Documento importado",
        contentHtml: imported.contentHtml || "<p></p>",
        contentPlain: imported.contentPlain || "",
      });
      await this.refreshNotes();
      await this.selectNote(created.id);
      showStatusToast(
        `Documento .${imported.sourceFormat} importado como "${created.title}"`,
        "success"
      );
    } catch (err) {
      showStatusToast(`No se pudo importar: ${err}`, "error");
    }
  }

  public async openBatchExport(): Promise<void> {
    if (this.isExporting) return;
    const choice = await batchExportDialog(this.folders, this.selectedFolderId);
    if (!choice) return;
    this.setExportingState(true);
    try {
      const result = await api.exportNotesBatch({
        folderId: choice.folderId,
        format: choice.format,
        asZip: choice.asZip,
      });
      showExportSuccessToast(result, "Exportación en lote completada");
    } catch (err) {
      showStatusToast(`Error en exportación en lote: ${err}`, "error");
    } finally {
      this.setExportingState(false);
    }
  }

  public toggleOutline(force?: boolean): void {
    this.outlineOpen = force !== undefined ? force : !this.outlineOpen;
    this.outlinePanelEl.classList.toggle("hidden", !this.outlineOpen);
    const menuCheck = this.root.querySelector<HTMLElement>("#more-outline-check");
    if (menuCheck) menuCheck.classList.toggle("hidden", !this.outlineOpen);
    if (this.outlineOpen) {
      this.refreshOutline();
    }
  }

  public async openNoteById(noteId: string, fallbackTitle?: string): Promise<void> {
    const existing = await api.getNote(noteId);
    if (!existing) {
      const cleanTitle = (fallbackTitle || "Nota sin título").replace(/^\[\[|\]\]$/g, "").trim();
      showStatusToast(
        `La nota enlazada "${cleanTitle}" ya no existe.`,
        "error",
        {
          actionLabel: "Crear nota",
          onAction: () => {
            void this.createNoteWithTitle(cleanTitle);
          },
        }
      );
      return;
    }

    this.viewingTrash = Boolean(existing.deletedAt);
    this.selectedFolderId = null;
    this.selectedTag = null;
    this.searchQuery = "";
    this.searchInputEl.value = "";
    this.renderFolders();
    await this.refreshNotes();
    await this.selectNote(noteId);
  }

  private async createNoteWithTitle(title: string): Promise<void> {
    this.viewingTrash = false;
    this.selectedTag = null;
    const created = await api.createNote({
      folderId: this.selectedFolderId,
      title: title || "Nueva nota",
      contentHtml: "<p></p>",
      contentPlain: "",
    });
    await this.refreshNotes();
    await this.selectNote(created.id);
    showStatusToast(`Nota "${created.title}" creada`, "success");
  }

  public getAllNotes(): Note[] {
    return this.allActiveNotesCache.length > 0 ? this.allActiveNotesCache : this.notes;
  }

  public getAllFolders(): Folder[] {
    return this.folders;
  }

  public toggleSidebar(forceState?: boolean): void {
    this.sidebarCollapsed =
      forceState !== undefined ? forceState : !this.sidebarCollapsed;
    this.applySidebarState();
    try {
      localStorage.setItem("minerva.notesSidebarCollapsed", String(this.sidebarCollapsed));
    } catch {
      // ignore storage errors
    }
  }

  public isSidebarCollapsed(): boolean {
    return this.sidebarCollapsed;
  }

  private applySidebarState(): void {
    this.layoutEl.classList.toggle("sidebar-collapsed", this.sidebarCollapsed);
    const tip = this.sidebarCollapsed
      ? "Mostrar panel de notas (Ctrl+\\)"
      : "Ocultar panel de notas (Ctrl+\\)";
    this.sidebarToggleBtns.forEach((btn) => {
      btn.classList.toggle("active", this.sidebarCollapsed);
      btn.title = tip;
      btn.setAttribute("aria-pressed", String(this.sidebarCollapsed));
    });
  }

  private setExportingState(busy: boolean): void {
    this.isExporting = busy;
    if (this.exportMenuBtnEl) {
      this.exportMenuBtnEl.disabled = busy;
      this.exportMenuBtnEl.classList.toggle("is-busy", busy);
    }
  }

  private syncSpellcheckDom(): void {
    const pm = this.root.querySelector<HTMLElement>(".notacal-prosemirror");
    if (pm) {
      pm.setAttribute("spellcheck", this.spellcheckEnabled ? "true" : "false");
      pm.setAttribute("lang", "es");
    }
    if (this.titleInputEl) {
      this.titleInputEl.spellcheck = this.spellcheckEnabled;
    }
  }

  private syncZoomAndWidthDom(): void {
    if (!this.editorPaperEl) return;
    this.editorPaperEl.classList.toggle("width-full", this.editorWidthMode === "full");
    this.editorPaperEl.style.setProperty("--editor-zoom", String(this.editorZoom / 100));
    if (this.zoomLabelEl) {
      this.zoomLabelEl.textContent = `${this.editorZoom}%`;
    }
    if (this.widthToggleBtnEl) {
      const isFull = this.editorWidthMode === "full";
      this.widthToggleBtnEl.classList.toggle("active", isFull);
      this.widthToggleBtnEl.title = isFull
        ? "Cambiar a ancho estándar (lectura/A4)"
        : "Cambiar a ancho completo";
      this.widthToggleBtnEl.innerHTML = `${icons.pageWidth(13)} <span>${isFull ? "Completo" : "Estándar"}</span>`;
    }
  }

  private renderShell(): void {
    const gridCells: string[] = [];
    for (let r = 1; r <= TABLE_GRID_ROWS; r++) {
      for (let c = 1; c <= TABLE_GRID_COLS; c++) {
        gridCells.push(
          `<div class="tg-picker-cell" data-r="${r}" data-c="${c}" role="button" aria-label="${r} por ${c}"></div>`
        );
      }
    }

    this.root.innerHTML = `
      <div class="notes-layout" id="notes-layout">
        <aside class="notes-sidebar">
          <div class="notes-sidebar-header">
            <button class="btn btn-primary btn-block" id="btn-new-note">
              ${icons.plus(15)} <span>Nueva nota</span>
            </button>
            <div class="notes-secondary-actions">
              <button type="button" class="btn-soft-sm" id="btn-open-templates" title="Crear una nota usando una plantilla">
                ${icons.templates(13)} <span>Plantillas</span>
              </button>
              <button type="button" class="btn-soft-sm" id="btn-import-doc" title="Importar archivo .docx, .md, .html o .txt">
                ${icons.upload(13)} <span>Importar</span>
              </button>
            </div>
            <div class="search-box">
              <span class="search-icon">${icons.search(14)}</span>
              <input id="notes-search-input" type="search" placeholder="Buscar notas o #etiquetas..." autocomplete="off" />
            </div>
          </div>

          <div class="folders-section">
            <div class="section-header-row">
              <span class="section-label">Carpetas</span>
              <div class="section-row-actions">
                <button class="icon-btn-xs" id="btn-batch-export" title="Exportar varias notas en lote (.zip)">${icons.zipBox(13)}</button>
                <button class="icon-btn-xs" id="btn-add-folder" title="Crear carpeta">${icons.plus(14)}</button>
              </div>
            </div>
            <div class="folder-chips" id="folder-list"></div>
          </div>

          <div class="tags-section hidden" id="tags-section">
            <div class="section-header-row">
              <span class="section-label">Etiquetas</span>
              <button class="btn-link hidden" id="btn-clear-tag">Quitar filtro</button>
            </div>
            <div class="tag-chips" id="tag-list"></div>
          </div>

          <div class="notes-list-section">
            <div class="section-header-row">
              <span class="section-label" id="notes-list-heading">Notas</span>
              <button class="btn-link danger-link hidden" id="btn-empty-trash">Vaciar papelera</button>
            </div>
            <div class="notes-list" id="notes-list"></div>
          </div>

          <div class="notes-sidebar-footer">
            <button class="trash-toggle-btn" id="btn-toggle-trash">
              <span class="trash-toggle-label">${icons.trash(14)} <span>Papelera</span></span>
              <span class="trash-count" id="trash-count-badge">0</span>
            </button>
          </div>
        </aside>

        <section class="editor-area">
          <div class="editor-empty-state" id="editor-empty-state">
            <button class="icon-btn empty-sidebar-toggle" data-toggle-notes-sidebar title="Ocultar panel de notas (Ctrl+\\)">${icons.panelLeft(16)}</button>
            <div class="empty-icon-ring">${icons.notes(28)}</div>
            <h3>Tu espacio de escritura</h3>
            <p>Crea una nota en blanco, elige una plantilla o importa documentos .docx, .md, .html o .txt.</p>
            <div class="empty-state-actions">
              <button class="btn btn-primary" id="btn-empty-new-note">${icons.plus(15)} Crear nota</button>
              <button class="btn btn-ghost" id="btn-empty-templates">${icons.templates(15)} Plantillas</button>
              <button class="btn btn-ghost" id="btn-empty-import">${icons.upload(15)} Importar</button>
            </div>
          </div>

          <div class="editor-pane hidden" id="editor-pane">
            <div class="trash-banner hidden" id="trash-banner">
              <span>Esta nota está en la papelera (solo lectura).</span>
              <div class="trash-banner-actions">
                <button class="btn btn-sm btn-primary" id="btn-restore-note">Restaurar</button>
                <button class="btn btn-sm btn-danger" id="btn-purge-note">Eliminar definitivamente</button>
              </div>
            </div>

            <div class="editor-topbar">
              <button class="icon-btn sidebar-toggle-btn" data-toggle-notes-sidebar title="Ocultar panel de notas (Ctrl+\\)">${icons.panelLeft(16)}</button>
              <input id="note-title-input" class="note-title-input" type="text" placeholder="Sin título..." lang="es" />
              <div class="editor-topbar-actions">
                <select id="note-folder-select" class="select-compact" title="Carpeta"></select>
                <button class="icon-btn" id="btn-pin-note" title="Fijar nota">${icons.pin(15)}</button>
                <button class="icon-btn" id="btn-toggle-find" title="Buscar y reemplazar (Ctrl+F)">${icons.search(15)}</button>

                <!-- Compact 2-mode Export Popover -->
                <div class="dropdown-wrap">
                  <button class="btn-topbar-pill" id="btn-export-menu" title="Exportar o imprimir esta nota">
                    ${icons.download(14)} <span>Exportar</span>
                  </button>
                  <div class="dropdown-menu export-popover hidden" id="export-dropdown">
                    <div class="export-mode-tabs" role="tablist">
                      <button type="button" class="exp-tab active" data-export-mode="quick" role="tab">Rápido</button>
                      <button type="button" class="exp-tab" data-export-mode="saveAs" role="tab">Guardar como...</button>
                    </div>
                    <div class="export-mode-hint" id="export-mode-hint">Guarda en 1 clic en Documentos\\Minerva</div>
                    <div class="export-format-grid">
                      ${EXPORT_FORMAT_ITEMS.map(
                        (item) => `
                          <button type="button" class="exp-fmt-btn" data-export-fmt="${item.fmt}">
                            <span class="exp-fmt-ext">${item.badge}</span>
                            <span class="exp-fmt-name">${item.label}</span>
                          </button>`
                      ).join("")}
                    </div>
                    <div class="dd-divider"></div>
                    <button type="button" data-export-action="print">Imprimir (diálogo del sistema)</button>
                    <button type="button" data-export-action="batch">Exportar varias notas (.zip)</button>
                    <button type="button" data-export-action="open-folder">Abrir carpeta de exportaciones</button>
                  </div>
                </div>

                <!-- More Note Actions Menu -->
                <div class="dropdown-wrap">
                  <button class="icon-btn" id="btn-note-more" title="Más acciones de la nota (Esquema, Historial, Plantilla, Papelera)">${icons.moreHorizontal(16)}</button>
                  <div class="dropdown-menu hidden" id="note-more-dropdown">
                    <button type="button" class="dd-icon-row" data-note-more="outline">
                      <span class="dd-row-left">${icons.outline(14)} <span>Esquema del documento</span></span>
                      <span class="dd-check hidden" id="more-outline-check">${icons.check(13)}</span>
                    </button>
                    <button type="button" class="dd-icon-row" data-note-more="history">
                      <span class="dd-row-left">${icons.history(14)} <span>Historial de versiones</span></span>
                    </button>
                    <button type="button" class="dd-icon-row" data-note-more="save-template">
                      <span class="dd-row-left">${icons.templates(14)} <span>Guardar como plantilla</span></span>
                    </button>
                    <button type="button" class="dd-icon-row" data-note-more="duplicate">
                      <span class="dd-row-left">${icons.copy(14)} <span>Duplicar nota</span></span>
                    </button>
                    <div class="dd-divider"></div>
                    <button type="button" class="dd-icon-row danger-link" data-note-more="delete">
                      <span class="dd-row-left">${icons.trash(14)} <span>Mover a la papelera</span></span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div class="word-toolbar" id="word-toolbar">
              <!-- History & Format Painter -->
              <div class="tb-group">
                <button class="tb-btn" data-cmd="undo" title="Deshacer (Ctrl+Z)">${icons.undo(15)}</button>
                <button class="tb-btn" data-cmd="redo" title="Rehacer (Ctrl+Y)">${icons.redo(15)}</button>
                <button class="tb-btn" id="btn-format-painter" title="Copiar formato (Ctrl+Shift+C / Ctrl+Shift+V)">${icons.formatPainter(14)}</button>
              </div>
              <span class="tb-sep"></span>

              <!-- Custom Style, Font Family, Editable Font Size -->
              <div class="tb-group tb-typo-group">
                <div class="custom-dd-wrap">
                  <button class="tb-dd-trigger tb-dd-style" id="btn-dd-heading" title="Estilo de párrafo">
                    <span class="dd-trigger-label" id="dd-heading-label">Texto normal</span>
                    ${icons.chevronDown(12)}
                  </button>
                  <div class="custom-dd-menu hidden" id="menu-dd-heading">
                    ${HEADING_STYLES.map(
                      (s) => `
                        <button class="custom-dd-item" data-heading-val="${s.id}">
                          <span style="font-size:${s.previewSize};font-weight:${s.previewWeight}">${s.label}</span>
                          <span class="dd-check">${icons.check(13)}</span>
                        </button>`
                    ).join("")}
                  </div>
                </div>

                <div class="custom-dd-wrap">
                  <button class="tb-dd-trigger tb-dd-font" id="btn-dd-font" title="Tipo de fuente">
                    <span class="dd-trigger-label" id="dd-font-label">Predeterminada</span>
                    ${icons.chevronDown(12)}
                  </button>
                  <div class="custom-dd-menu custom-dd-scroll hidden" id="menu-dd-font">
                    ${FONT_FAMILIES.map(
                      (f) => `
                        <button class="custom-dd-item" data-font-val="${escapeHtml(f.value)}">
                          <span style="${f.value ? `font-family:${escapeHtml(f.value)}` : ""}">${escapeHtml(f.label)}</span>
                          <span class="dd-check">${icons.check(13)}</span>
                        </button>`
                    ).join("")}
                  </div>
                </div>

                <div class="custom-dd-wrap">
                  <div class="font-size-combo" title="Tamaño de letra (escribe cualquier valor y pulsa Enter)">
                    <button type="button" class="fsc-step" id="btn-size-dec" title="Reducir tamaño">−</button>
                    <input id="tb-font-size-input" class="fsc-input" type="text" inputmode="numeric" value="15" aria-label="Tamaño de letra" />
                    <button type="button" class="fsc-step" id="btn-size-inc" title="Aumentar tamaño">+</button>
                    <button type="button" class="fsc-chevron" id="btn-dd-size" title="Elegir tamaño">${icons.chevronDown(11)}</button>
                  </div>
                  <div class="custom-dd-menu custom-dd-size custom-dd-scroll hidden" id="menu-dd-size">
                    ${FONT_SIZE_PRESETS.map(
                      (sz) => `
                        <button class="custom-dd-item" data-size-val="${sz}px">
                          <span>${sz}</span>
                          <span class="dd-check">${icons.check(12)}</span>
                        </button>`
                    ).join("")}
                    <div class="dd-divider"></div>
                    <button class="custom-dd-item dd-muted-item" data-size-val="">
                      <span>Predeterminado</span>
                    </button>
                  </div>
                </div>
              </div>
              <span class="tb-sep"></span>

              <!-- Primary Inline Marks -->
              <div class="tb-group">
                <button class="tb-btn" data-cmd="bold" title="Negrita (Ctrl+B)">${icons.bold(14)}</button>
                <button class="tb-btn" data-cmd="italic" title="Cursiva (Ctrl+I)">${icons.italic(14)}</button>
                <button class="tb-btn" data-cmd="underline" title="Subrayado (Ctrl+U)">${icons.underline(14)}</button>
                <button class="tb-btn" data-cmd="strike" title="Tachado">${icons.strike(14)}</button>
              </div>
              <span class="tb-sep"></span>

              <!-- Colors -->
              <div class="tb-group">
                <div class="color-picker-wrap">
                  <button class="tb-btn tb-btn-color" id="btn-text-color" title="Color de texto">
                    <span class="color-letter">A</span>
                    <span class="color-bar" id="text-color-bar" style="background:var(--text-primary)"></span>
                  </button>
                  <div class="color-popover hidden" id="text-color-popover">
                    <div class="swatch-grid">
                      ${TEXT_COLORS.map((c) => `<button class="swatch" data-text-color="${c}" style="background:${c}" title="${c}"></button>`).join("")}
                    </div>
                    <div class="popover-footer">
                      <input type="color" id="custom-text-color" value="#0F172A" title="Color personalizado" />
                      <button class="btn-link" id="reset-text-color">Restablecer</button>
                    </div>
                  </div>
                </div>

                <div class="color-picker-wrap">
                  <button class="tb-btn tb-btn-color" id="btn-highlight-color" title="Resaltado">
                    ${icons.highlighter(13)}
                    <span class="color-bar" id="highlight-color-bar" style="background:#FEF08A"></span>
                  </button>
                  <div class="color-popover hidden" id="highlight-color-popover">
                    <div class="swatch-grid">
                      ${HIGHLIGHT_COLORS.map((c) => `<button class="swatch" data-highlight-color="${c}" style="background:${c}" title="${c}"></button>`).join("")}
                    </div>
                    <div class="popover-footer">
                      <button class="btn-link" id="reset-highlight-color">Quitar resaltado</button>
                    </div>
                  </div>
                </div>
              </div>
              <span class="tb-sep"></span>

              <!-- Alignment, Line Height & Paragraph Spacing -->
              <div class="tb-group">
                <button class="tb-btn" data-align="left" title="Alinear a la izquierda">${icons.alignLeft(14)}</button>
                <button class="tb-btn" data-align="center" title="Centrar">${icons.alignCenter(14)}</button>
                <button class="tb-btn" data-align="right" title="Alinear a la derecha">${icons.alignRight(14)}</button>
                <button class="tb-btn" data-align="justify" title="Justificar">${icons.alignJustify(14)}</button>

                <div class="custom-dd-wrap">
                  <button class="tb-btn tb-btn-lh" id="btn-dd-lineheight" title="Interlineado y espaciado de párrafo">
                    ${icons.lineHeight(14)}
                    <span class="lh-mini-label" id="dd-lh-label"></span>
                  </button>
                  <div class="custom-dd-menu custom-dd-spacing hidden" id="menu-dd-lineheight">
                    <div class="dd-menu-title">Interlineado</div>
                    ${LINE_HEIGHT_PRESETS.map(
                      (lh) => `
                        <button class="custom-dd-item" data-lh-val="${lh.value}">
                          <span>${lh.label}</span>
                          <span class="dd-check">${icons.check(13)}</span>
                        </button>`
                    ).join("")}
                    <div class="dd-divider"></div>
                    <div class="dd-menu-title">Espaciado de párrafo (pt)</div>
                    <div class="para-spacing-grid">
                      <label class="ps-field">
                        <span>Antes</span>
                        <select id="ps-before-select" class="select-compact-xs">
                          <option value="">Auto</option>
                          ${PARA_SPACE_PRESETS.map((pt) => `<option value="${pt}">${pt} pt</option>`).join("")}
                        </select>
                      </label>
                      <label class="ps-field">
                        <span>Después</span>
                        <select id="ps-after-select" class="select-compact-xs">
                          <option value="">Auto</option>
                          ${PARA_SPACE_PRESETS.map((pt) => `<option value="${pt}">${pt} pt</option>`).join("")}
                        </select>
                      </label>
                    </div>
                    <div class="dd-divider"></div>
                    <button class="custom-dd-item dd-muted-item" data-lh-val="">
                      <span>Restablecer interlineado y espaciado</span>
                    </button>
                  </div>
                </div>
              </div>
              <span class="tb-sep"></span>

              <!-- Lists & Indentation -->
              <div class="tb-group">
                <button class="tb-btn" data-cmd="bulletList" title="Lista con viñetas">${icons.bulletList(15)}</button>
                <button class="tb-btn" data-cmd="orderedList" title="Lista numerada">${icons.orderedList(15)}</button>
                <button class="tb-btn" data-cmd="taskList" title="Lista de tareas (agendables en calendario)">${icons.taskList(15)}</button>
                <button class="tb-btn" data-cmd="outdent" title="Disminuir sangría (Shift+Tab)">${icons.outdent(14)}</button>
                <button class="tb-btn" data-cmd="indent" title="Aumentar sangría (Tab)">${icons.indent(14)}</button>
              </div>
              <span class="tb-sep"></span>

              <!-- Insert & Overflow More Format -->
              <div class="tb-group">
                <button class="tb-btn" data-cmd="blockquote" title="Cita">${icons.quote(14)}</button>
                <button class="tb-btn" data-cmd="link" title="Insertar / editar enlace">${icons.link(14)}</button>

                <!-- Word-style Table Creator Popover -->
                <div class="custom-dd-wrap">
                  <button class="tb-btn" id="btn-table-menu" title="Insertar / editar tabla">${icons.table(15)}</button>
                  <div class="table-picker-popover hidden" id="table-popover">
                    <div class="tp-header">
                      <span class="tp-title" id="tp-dim-label">Insertar tabla · 3 × 3</span>
                      <span class="tp-hint">Arrastra o haz clic</span>
                    </div>
                    <div class="tp-grid" id="tp-grid" style="grid-template-columns: repeat(${TABLE_GRID_COLS}, 1fr)">
                      ${gridCells.join("")}
                    </div>
                    <form class="tp-custom-form" id="tp-custom-form">
                      <input id="tp-custom-input" type="text" placeholder="Ej. 4x4, 1x2, 5x3" autocomplete="off" />
                      <button type="submit" class="btn btn-sm btn-primary">Insertar</button>
                    </form>
                    <label class="tp-header-toggle">
                      <input type="checkbox" id="tp-with-header" checked />
                      <span>Incluir fila de encabezado</span>
                    </label>
                    <div class="dd-divider"></div>
                    <div class="tp-actions-grid" id="tp-actions-grid">
                      <button type="button" data-table-cmd="addRowAfter">+ Fila debajo</button>
                      <button type="button" data-table-cmd="addColAfter">+ Columna</button>
                      <button type="button" data-table-cmd="delRow">− Fila</button>
                      <button type="button" data-table-cmd="delCol">− Columna</button>
                      <button type="button" data-table-cmd="toggleHeader">Encabezado</button>
                      <button type="button" data-table-cmd="deleteTable" class="danger-link">Eliminar tabla</button>
                    </div>
                  </div>
                </div>

                <button class="tb-btn" id="btn-insert-image" title="Insertar imagen (o pega con Ctrl+V)">${icons.image(15)}</button>
                <input type="file" id="note-image-file-input" accept="image/*" class="hidden" />

                <!-- Secondary Format Popover (keeps toolbar clean on 1 line) -->
                <div class="custom-dd-wrap">
                  <button class="tb-btn" id="btn-more-format" title="Más formato (superíndice, código, mayúsculas, divisor, limpiar)">${icons.moreHorizontal(15)}</button>
                  <div class="custom-dd-menu custom-dd-right hidden" id="menu-more-format">
                    <div class="dd-menu-title">Formato avanzado</div>
                    <button type="button" class="custom-dd-item" data-more-cmd="superscript">
                      <span class="dd-row-left">${icons.superscript(14)} <span>Superíndice (x²)</span></span>
                    </button>
                    <button type="button" class="custom-dd-item" data-more-cmd="subscript">
                      <span class="dd-row-left">${icons.subscript(14)} <span>Subíndice (H₂O)</span></span>
                    </button>
                    <button type="button" class="custom-dd-item" data-more-cmd="code">
                      <span class="dd-row-left">${icons.code(14)} <span>Código en línea</span></span>
                    </button>
                    <button type="button" class="custom-dd-item" data-more-cmd="codeBlock">
                      <span class="dd-row-left">${icons.codeBlock(14)} <span>Bloque de código</span></span>
                    </button>
                    <button type="button" class="custom-dd-item" data-more-cmd="hr">
                      <span class="dd-row-left">${icons.hr(14)} <span>Línea divisoria</span></span>
                    </button>
                    <div class="dd-divider"></div>
                    <div class="dd-menu-title">Mayúsculas y minúsculas</div>
                    <button type="button" class="custom-dd-item" data-case-mode="sentence"><span>Tipo oración</span></button>
                    <button type="button" class="custom-dd-item" data-case-mode="upper"><span>MAYÚSCULAS</span></button>
                    <button type="button" class="custom-dd-item" data-case-mode="lower"><span>minúsculas</span></button>
                    <button type="button" class="custom-dd-item" data-case-mode="title"><span>Tipo Título</span></button>
                    <div class="dd-divider"></div>
                    <button type="button" class="custom-dd-item dd-muted-item" data-more-cmd="clearFormat">
                      <span class="dd-row-left">${icons.clearFormat(14)} <span>Limpiar formato</span></span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div class="link-context-bar hidden" id="link-context-bar">
              <span class="link-bar-label">${icons.link(14)}</span>
              <span class="link-bar-url" id="link-bar-url"></span>
              <div class="link-bar-actions">
                <button class="btn btn-sm btn-primary" id="btn-link-open">Abrir enlace</button>
                <button class="btn btn-sm btn-ghost" id="btn-link-edit">Editar</button>
                <button class="btn btn-sm btn-danger-ghost" id="btn-link-remove">Quitar</button>
              </div>
            </div>

            <div class="find-bar hidden" id="find-bar">
              <input id="find-input" type="text" placeholder="Buscar en esta nota..." />
              <div class="find-nav-group">
                <button type="button" class="icon-btn-xs" id="btn-find-prev" title="Coincidencia anterior (Shift+Enter)">${icons.chevronUp(14)}</button>
                <button type="button" class="icon-btn-xs" id="btn-find-next" title="Siguiente coincidencia (Enter)">${icons.chevronDown(14)}</button>
              </div>
              <span class="find-count" id="find-count">0 coincidencias</span>
              <input id="replace-input" type="text" placeholder="Reemplazar por..." />
              <button type="button" class="btn btn-sm btn-ghost" id="btn-replace-one">Reemplazar</button>
              <button type="button" class="btn btn-sm btn-ghost" id="btn-replace-all">Todos</button>
              <button type="button" class="icon-btn-xs" id="btn-close-find" title="Cerrar (Esc)">${icons.close(14)}</button>
            </div>

            <div class="editor-body-row">
              <aside class="outline-panel hidden" id="outline-panel">
                <div class="outline-header">
                  <span>Esquema</span>
                  <button type="button" class="icon-btn-xs" id="btn-close-outline" title="Cerrar esquema">${icons.close(13)}</button>
                </div>
                <div class="outline-list" id="outline-list"></div>
              </aside>

              <div class="editor-scroll-wrap" id="editor-scroll-wrap">
                <div class="editor-paper" id="editor-paper">
                  <div id="tiptap-editor-mount"></div>
                </div>
              </div>
            </div>

            <div class="editor-statusbar">
              <div class="statusbar-left">
                <span id="save-status" class="save-status">Guardado</span>
                <button type="button" id="btn-save-retry" class="save-retry-btn hidden">Reintentar</button>
                <span id="format-painter-pill" class="format-painter-pill hidden">
                  ${icons.formatPainter(12)} <span>Brocha activa · selecciona texto</span>
                  <button type="button" id="btn-cancel-fp" class="fp-cancel-btn" title="Cancelar (Esc)">${icons.close(11)}</button>
                </span>
              </div>
              <div class="statusbar-right">
                <button type="button" class="status-pill-btn" id="btn-page-width" title="Alternar ancho estándar / completo">
                  ${icons.pageWidth(13)} <span>Estándar</span>
                </button>
                <div class="zoom-control" title="Zoom del documento (Ctrl + / − / 0)">
                  <button type="button" class="zoom-step" id="btn-zoom-out" title="Alejar">−</button>
                  <button type="button" class="zoom-label" id="btn-zoom-reset" title="Restablecer a 100%">100%</button>
                  <button type="button" class="zoom-step" id="btn-zoom-in" title="Acercar">+</button>
                </div>
                <div class="stats-popover-wrap">
                  <button type="button" id="word-count" class="status-pill-btn word-count-btn" title="Ver estadísticas detalladas">
                    0 palabras · 0 caracteres
                  </button>
                  <div class="stats-popover hidden" id="stats-popover"></div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    `;

    this.layoutEl = this.root.querySelector("#notes-layout")!;
    this.sidebarToggleBtns = Array.from(
      this.root.querySelectorAll<HTMLButtonElement>("[data-toggle-notes-sidebar]")
    );
    this.folderListEl = this.root.querySelector("#folder-list")!;
    this.tagsSectionEl = this.root.querySelector("#tags-section")!;
    this.tagListEl = this.root.querySelector("#tag-list")!;
    this.notesListEl = this.root.querySelector("#notes-list")!;
    this.listHeadingEl = this.root.querySelector("#notes-list-heading")!;
    this.emptyTrashBtnEl = this.root.querySelector("#btn-empty-trash")!;
    this.trashToggleBtnEl = this.root.querySelector("#btn-toggle-trash")!;
    this.searchInputEl = this.root.querySelector("#notes-search-input")!;
    this.editorPaneEl = this.root.querySelector("#editor-pane")!;
    this.emptyStateEl = this.root.querySelector("#editor-empty-state")!;
    this.trashBannerEl = this.root.querySelector("#trash-banner")!;
    this.titleInputEl = this.root.querySelector("#note-title-input")!;
    this.folderSelectEl = this.root.querySelector("#note-folder-select")!;
    this.pinBtnEl = this.root.querySelector("#btn-pin-note")!;
    this.exportMenuBtnEl = this.root.querySelector("#btn-export-menu")!;
    this.outlinePanelEl = this.root.querySelector("#outline-panel")!;
    this.outlineListEl = this.root.querySelector("#outline-list")!;
    this.editorScrollWrapEl = this.root.querySelector("#editor-scroll-wrap")!;
    this.editorPaperEl = this.root.querySelector("#editor-paper")!;
    this.saveStatusEl = this.root.querySelector("#save-status")!;
    this.saveRetryBtnEl = this.root.querySelector("#btn-save-retry")!;
    this.formatPainterPillEl = this.root.querySelector("#format-painter-pill")!;
    this.wordCountBtnEl = this.root.querySelector("#word-count")!;
    this.statsPopoverEl = this.root.querySelector("#stats-popover")!;
    this.zoomLabelEl = this.root.querySelector("#btn-zoom-reset")!;
    this.widthToggleBtnEl = this.root.querySelector("#btn-page-width")!;
    this.toolbarEl = this.root.querySelector("#word-toolbar")!;
    this.linkBarEl = this.root.querySelector("#link-context-bar")!;
    this.linkBarUrlEl = this.root.querySelector("#link-bar-url")!;
    this.imageFileInputEl = this.root.querySelector("#note-image-file-input")!;
    this.findBarEl = this.root.querySelector("#find-bar")!;
    this.findInputEl = this.root.querySelector("#find-input")!;
    this.replaceInputEl = this.root.querySelector("#replace-input")!;
    this.findCountEl = this.root.querySelector("#find-count")!;

    this.headingLabelEl = this.root.querySelector("#dd-heading-label")!;
    this.fontLabelEl = this.root.querySelector("#dd-font-label")!;
    this.fontSizeInputEl = this.root.querySelector("#tb-font-size-input")!;
    this.lineHeightLabelEl = this.root.querySelector("#dd-lh-label")!;
  }

  private initEditor(): void {
    const mount = this.root.querySelector<HTMLElement>("#tiptap-editor-mount")!;
    this.editor = new Editor({
      element: mount,
      extensions: [
        StarterKit.configure({
          heading: { levels: [1, 2, 3] },
          codeBlock: false,
        }),
        CodeBlockWithLanguage.configure({
          lowlight,
          defaultLanguage: "plaintext",
        }),
        FindHighlight,
        Underline,
        Superscript,
        Subscript,
        TextStyle,
        Color,
        Highlight.configure({ multicolor: true }),
        FontFamily,
        FontSize,
        LineHeight,
        ParagraphSpacing,
        TextAlign.configure({
          types: ["heading", "paragraph"],
        }),
        Link.configure({
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          protocols: ["http", "https", "mailto", "minerva-note"],
          HTMLAttributes: {
            rel: "noopener noreferrer nofollow",
            class: "notacal-link",
            title: "Clic en enlace de nota o Ctrl+Clic para abrir enlace externo",
          },
        }),
        InteractiveImage.configure({
          inline: false,
          allowBase64: true,
          HTMLAttributes: {
            class: "notacal-image",
          },
        }),
        Table.configure({
          resizable: true,
        }),
        TableRow,
        TableHeader,
        TableCell,
        TaskList,
        CalendarTaskItem.configure({
          nested: true,
          onScheduleTask: (taskText) => {
            if (!this.activeNote) return;
            this.callbacks.onScheduleTask?.(
              taskText,
              this.activeNote.id,
              this.activeNote.title || "Sin título"
            );
          },
        }),
        Placeholder.configure({
          placeholder:
            "Comienza a escribir... Escribe / para insertar bloques, [[ para enlazar notas o #etiquetas.",
        }),
      ],
      editorProps: {
        attributes: {
          class: "notacal-prosemirror",
          spellcheck: "true",
          lang: "es",
        },
        handleClick: (_view, _pos, event) => {
          const anchor = (event.target as HTMLElement)?.closest<HTMLAnchorElement>("a[href]");
          if (anchor) {
            const href = anchor.getAttribute("href") || "";
            if (href.startsWith("minerva-note://")) {
              event.preventDefault();
              const targetId = href.slice("minerva-note://".length);
              if (targetId) {
                void this.openNoteById(targetId, anchor.textContent || undefined);
              }
              return true;
            }
            if (event.ctrlKey || event.metaKey || this.activeNote?.deletedAt) {
              event.preventDefault();
              if (href) {
                void api.openExternalUrl(href).catch((err) => showStatusToast(String(err), "error"));
              }
              return true;
            }
          }
          return false;
        },
        handlePaste: (_view, event) => {
          if (this.activeNote?.deletedAt) return false;
          const items = event.clipboardData?.items;
          if (!items) return false;
          for (const item of Array.from(items)) {
            if (item.type.startsWith("image/")) {
              const file = item.getAsFile();
              if (file) {
                event.preventDefault();
                void this.insertImageFile(file);
                return true;
              }
            }
          }
          return false;
        },
        handleDrop: (_view, event) => {
          if (this.activeNote?.deletedAt) return false;
          const files = event.dataTransfer?.files;
          if (!files || files.length === 0) return false;
          const imageFile = Array.from(files).find((f) => f.type.startsWith("image/"));
          if (imageFile) {
            event.preventDefault();
            void this.insertImageFile(imageFile);
            return true;
          }
          return false;
        },
        handleKeyDown: (_view, event) => {
          if (this.triggerMenus?.handleKeyDown(event)) {
            return true;
          }
          if (event.key === "Escape" && this.formatPainterArmed) {
            this.disarmFormatPainter();
            return true;
          }
          if ((event.ctrlKey || event.metaKey) && event.shiftKey && this.editor) {
            const k = event.key.toLowerCase();
            if (k === "c") {
              event.preventDefault();
              this.copiedFormat = captureFormatStyle(this.editor);
              showStatusToast("Formato copiado (Ctrl+Shift+V para aplicar)", "info");
              return true;
            }
            if (k === "v" && this.copiedFormat) {
              event.preventDefault();
              applyFormatStyle(this.editor, this.copiedFormat);
              showStatusToast("Formato aplicado", "success");
              return true;
            }
          }
          if (event.key === "Tab" && this.editor) {
            if (this.editor.isActive("listItem") || this.editor.isActive("taskItem")) {
              event.preventDefault();
              const itemType = this.editor.isActive("taskItem") ? "taskItem" : "listItem";
              if (event.shiftKey) {
                this.editor.chain().focus().liftListItem(itemType).run();
              } else {
                this.editor.chain().focus().sinkListItem(itemType).run();
              }
              return true;
            }
          }
          return false;
        },
      },
      onUpdate: () => {
        if (this.isHydrating || this.activeNote?.deletedAt) return;
        this.updateWordCount();
        this.refreshOutline();
        this.triggerMenus?.update();
        if (!this.findBarEl.classList.contains("hidden")) {
          this.syncFindHighlights(false);
        }
        this.scheduleAutosave();
      },
      onSelectionUpdate: () => {
        this.syncToolbarState();
        this.triggerMenus?.update();
        this.bubbleMenu?.update();
        if (this.formatPainterArmed && this.copiedFormat && this.editor) {
          const { empty } = this.editor.state.selection;
          if (!empty) {
            applyFormatStyle(this.editor, this.copiedFormat);
            this.disarmFormatPainter();
            showStatusToast("Formato aplicado", "success");
          }
        }
      },
      onTransaction: () => {
        this.syncToolbarState();
      },
      onBlur: () => {
        window.setTimeout(() => {
          this.bubbleMenu?.hide();
          this.triggerMenus?.hide();
        }, 160);
      },
    });

    this.triggerMenus = new EditorTriggerMenus(this.editor, {
      getNotes: () => this.getAllNotes(),
      getTags: () => this.collectAllTags(),
      onTriggerImageUpload: () => {
        this.imageFileInputEl.value = "";
        this.imageFileInputEl.click();
      },
      onCreateOrOpenLinkedNote: (title) => {
        void this.createAndLinkNote(title);
      },
    });

    this.bubbleMenu = new EditorBubbleMenu(this.editor, {
      onOpenLink: () => void this.openLinkPrompt(),
    });

    this.syncSpellcheckDom();
    this.syncZoomAndWidthDom();
  }

  private async createAndLinkNote(title: string): Promise<void> {
    if (!this.editor) return;
    const created = await api.createNote({
      folderId: this.selectedFolderId,
      title,
      contentHtml: "<p></p>",
      contentPlain: "",
    });
    const safeTitle = escapeHtml(created.title);
    this.editor
      .chain()
      .focus()
      .insertContent(
        `<a href="minerva-note://${created.id}" class="notacal-link minerva-wiki-link">[[${safeTitle}]]</a> `
      )
      .run();
    await this.refreshNotes();
    showStatusToast(`Nota "${created.title}" creada y enlazada`, "success");
  }

  private disarmFormatPainter(): void {
    this.formatPainterArmed = false;
    this.root.querySelector("#btn-format-painter")?.classList.remove("active");
    this.editorPaperEl.classList.remove("format-painter-cursor");
    this.formatPainterPillEl.classList.add("hidden");
  }

  private bindShellEvents(): void {
    this.root.querySelector("#btn-new-note")!.addEventListener("click", () => void this.createNewNote());
    this.root
      .querySelector("#btn-empty-new-note")!
      .addEventListener("click", () => void this.createNewNote());
    this.root
      .querySelector("#btn-open-templates")!
      .addEventListener("click", () => void this.openTemplatesGallery());
    this.root
      .querySelector("#btn-empty-templates")!
      .addEventListener("click", () => void this.openTemplatesGallery());
    this.root
      .querySelector("#btn-import-doc")!
      .addEventListener("click", () => void this.openImportDocumentDialog());
    this.root
      .querySelector("#btn-empty-import")!
      .addEventListener("click", () => void this.openImportDocumentDialog());
    this.root
      .querySelector("#btn-batch-export")!
      .addEventListener("click", () => void this.openBatchExport());

    this.sidebarToggleBtns.forEach((btn) => {
      btn.addEventListener("click", () => this.toggleSidebar());
    });
    try {
      this.sidebarCollapsed = localStorage.getItem("minerva.notesSidebarCollapsed") === "true";
    } catch {
      this.sidebarCollapsed = false;
    }
    this.applySidebarState();

    // Outline close & scroll sync
    this.root.querySelector("#btn-close-outline")!.addEventListener("click", () => this.toggleOutline(false));
    this.editorScrollWrapEl.addEventListener("scroll", () => {
      this.bubbleMenu?.hide();
      if (this.outlineOpen) this.highlightVisibleOutlineItem();
    });

    // Save retry & Format painter cancel
    this.saveRetryBtnEl.addEventListener("click", () => {
      void this.saveActiveNoteNow();
    });
    this.root.querySelector("#btn-cancel-fp")!.addEventListener("click", () => {
      this.disarmFormatPainter();
    });

    // Clear tag filter
    this.root.querySelector("#btn-clear-tag")!.addEventListener("click", () => {
      this.selectedTag = null;
      this.renderTags();
      this.renderNotesList();
    });

    // Zoom & Page Width controls
    this.root.querySelector("#btn-zoom-out")!.addEventListener("click", () => this.adjustZoom(-10));
    this.root.querySelector("#btn-zoom-in")!.addEventListener("click", () => this.adjustZoom(10));
    this.root.querySelector("#btn-zoom-reset")!.addEventListener("click", () => this.adjustZoom("reset"));

    this.widthToggleBtnEl.addEventListener("click", () => {
      this.editorWidthMode = this.editorWidthMode === "standard" ? "full" : "standard";
      this.syncZoomAndWidthDom();
      this.callbacks.onEditorPrefsChanged?.({ editorWidthMode: this.editorWidthMode });
    });

    // Format Painter button
    this.root.querySelector("#btn-format-painter")!.addEventListener("click", () => {
      if (!this.editor || this.activeNote?.deletedAt) return;
      if (this.formatPainterArmed) {
        this.disarmFormatPainter();
        return;
      }
      this.copiedFormat = captureFormatStyle(this.editor);
      this.formatPainterArmed = true;
      this.root.querySelector("#btn-format-painter")!.classList.add("active");
      this.editorPaperEl.classList.add("format-painter-cursor");
      this.formatPainterPillEl.classList.remove("hidden");
    });

    this.searchInputEl.addEventListener("input", () => {
      this.searchQuery = this.searchInputEl.value;
      if (this.viewingTrash) {
        this.viewingTrash = false;
        this.renderFolders();
      }
      if (this.searchTimer) window.clearTimeout(this.searchTimer);
      this.searchTimer = window.setTimeout(() => void this.refreshNotes(), 180);
    });

    this.root
      .querySelector("#btn-add-folder")!
      .addEventListener("click", () => void this.promptCreateFolder());

    // Trash controls
    this.trashToggleBtnEl.addEventListener("click", async () => {
      await this.flushPendingSave();
      this.viewingTrash = !this.viewingTrash;
      this.renderFolders();
      await this.refreshNotes();
      const pool = this.viewingTrash ? this.trashedNotes : this.notes;
      if (pool.length > 0) {
        await this.selectNote(pool[0].id);
      } else {
        this.activeNote = null;
        this.updateEditorVisibility();
      }
    });

    this.emptyTrashBtnEl.addEventListener("click", async () => {
      if (this.trashedNotes.length === 0) return;
      const ok = await confirmDialog({
        title: "Vaciar papelera",
        message: `¿Eliminar definitivamente las ${this.trashedNotes.length} notas en la papelera? Esta acción no se puede deshacer.`,
        confirmText: "Vaciar papelera",
        danger: true,
      });
      if (!ok) return;
      await api.emptyTrash();
      this.activeNote = null;
      await this.refreshNotes();
      this.updateEditorVisibility();
      showStatusToast("Papelera vaciada", "info");
    });

    this.root.querySelector("#btn-restore-note")!.addEventListener("click", async () => {
      if (!this.activeNote) return;
      const id = this.activeNote.id;
      await api.restoreNote(id);
      this.viewingTrash = false;
      this.renderFolders();
      await this.refreshNotes();
      await this.selectNote(id);
      showStatusToast("Nota restaurada correctamente", "success");
    });

    this.root.querySelector("#btn-purge-note")!.addEventListener("click", async () => {
      if (!this.activeNote) return;
      const ok = await confirmDialog({
        title: "Eliminar definitivamente",
        message: `¿Borrar para siempre "${this.activeNote.title || "Sin título"}"? No podrás recuperarla.`,
        confirmText: "Eliminar para siempre",
        danger: true,
      });
      if (!ok) return;
      const id = this.activeNote.id;
      this.activeNote = null;
      await api.purgeNote(id);
      await this.refreshNotes();
      if (this.trashedNotes.length > 0) {
        await this.selectNote(this.trashedNotes[0].id);
      } else {
        this.updateEditorVisibility();
      }
      showStatusToast("Nota eliminada definitivamente", "info");
    });

    this.titleInputEl.addEventListener("input", () => {
      if (this.isHydrating || !this.activeNote || this.activeNote.deletedAt) return;
      this.activeNote.title = this.titleInputEl.value;
      this.scheduleAutosave();
    });

    this.folderSelectEl.addEventListener("change", () => {
      if (this.isHydrating || !this.activeNote || this.activeNote.deletedAt) return;
      this.activeNote.folderId = this.folderSelectEl.value || null;
      this.scheduleAutosave(true);
    });

    this.pinBtnEl.addEventListener("click", async () => {
      if (!this.activeNote || this.activeNote.deletedAt) return;
      const updated = await api.togglePinNote(this.activeNote.id);
      this.activeNote = updated;
      this.pinBtnEl.classList.toggle("active", updated.isPinned);
      await this.refreshNotes();
    });

    // Safe autosave flush
    window.addEventListener("beforeunload", () => void this.flushPendingSave());
    window.addEventListener("blur", () => void this.flushPendingSave());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") void this.flushPendingSave();
    });

    // Popover registry
    const headingMenu = this.root.querySelector<HTMLElement>("#menu-dd-heading")!;
    const fontMenu = this.root.querySelector<HTMLElement>("#menu-dd-font")!;
    const sizeMenu = this.root.querySelector<HTMLElement>("#menu-dd-size")!;
    const lhMenu = this.root.querySelector<HTMLElement>("#menu-dd-lineheight")!;
    const moreFmtMenu = this.root.querySelector<HTMLElement>("#menu-more-format")!;
    const textPop = this.root.querySelector<HTMLElement>("#text-color-popover")!;
    const hlPop = this.root.querySelector<HTMLElement>("#highlight-color-popover")!;
    const tablePop = this.root.querySelector<HTMLElement>("#table-popover")!;
    const exportMenu = this.root.querySelector<HTMLElement>("#export-dropdown")!;
    const noteMoreMenu = this.root.querySelector<HTMLElement>("#note-more-dropdown")!;

    const allPopovers = [
      headingMenu,
      fontMenu,
      sizeMenu,
      lhMenu,
      moreFmtMenu,
      textPop,
      hlPop,
      tablePop,
      exportMenu,
      noteMoreMenu,
      this.statsPopoverEl,
    ];

    const closeAllPopovers = (except?: HTMLElement) => {
      allPopovers.forEach((p) => {
        if (p !== except) p.classList.add("hidden");
      });
      this.root.querySelectorAll(".folder-action-menu").forEach((m) => m.classList.add("hidden"));
    };

    const togglePopover = (menu: HTMLElement, e: Event) => {
      e.stopPropagation();
      const willOpen = menu.classList.contains("hidden");
      closeAllPopovers(menu);
      menu.classList.toggle("hidden", !willOpen);
    };

    // Detailed Statistics Popover
    this.wordCountBtnEl.addEventListener("click", (e) => {
      this.renderStatsPopover();
      togglePopover(this.statsPopoverEl, e);
    });
    this.statsPopoverEl.addEventListener("click", (e) => e.stopPropagation());

    // Compact 2-mode Export Popover
    const exportHintEl = this.root.querySelector<HTMLElement>("#export-mode-hint")!;
    this.exportMenuBtnEl.addEventListener("click", (e) => togglePopover(exportMenu, e));
    exportMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      const tabBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-export-mode]");
      if (tabBtn) {
        this.exportMode = tabBtn.dataset.exportMode as "quick" | "saveAs";
        exportMenu.querySelectorAll<HTMLButtonElement>("[data-export-mode]").forEach((t) => {
          t.classList.toggle("active", t === tabBtn);
        });
        exportHintEl.textContent =
          this.exportMode === "quick"
            ? "Guarda en 1 clic en Documentos\\Minerva"
            : "Abre el diálogo del sistema para elegir ubicación";
        return;
      }

      const fmtBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-export-fmt]");
      if (fmtBtn) {
        exportMenu.classList.add("hidden");
        const fmt = fmtBtn.dataset.exportFmt as ExportFormat;
        if (this.exportMode === "quick") {
          void this.quickExportActiveNote(fmt);
        } else {
          void this.saveAsExportActiveNote(fmt);
        }
        return;
      }

      const actBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-export-action]");
      if (!actBtn) return;
      exportMenu.classList.add("hidden");
      const act = actBtn.dataset.exportAction;
      if (act === "print") {
        window.print();
      } else if (act === "open-folder") {
        void api.openExportFolder().catch((err) => showStatusToast(String(err), "error"));
      } else if (act === "batch") {
        void this.openBatchExport();
      }
    });

    // Note More Actions menu
    this.root
      .querySelector("#btn-note-more")!
      .addEventListener("click", (e) => togglePopover(noteMoreMenu, e));
    noteMoreMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-note-more]");
      if (!btn) return;
      noteMoreMenu.classList.add("hidden");
      const act = btn.dataset.noteMore!;
      if (act === "outline") this.toggleOutline();
      else if (act === "history") void this.openVersionHistory();
      else if (act === "save-template") void this.saveActiveNoteAsTemplate();
      else if (act === "duplicate") void this.duplicateActiveNote();
      else if (act === "delete") void this.moveActiveNoteToTrash();
    });

    // More Format menu (secondary inline/block actions)
    this.root
      .querySelector("#btn-more-format")!
      .addEventListener("click", (e) => togglePopover(moreFmtMenu, e));
    moreFmtMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.editor || this.activeNote?.deletedAt) return;
      const caseBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-case-mode]");
      if (caseBtn) {
        const ok = applyTextCaseToSelection(this.editor, caseBtn.dataset.caseMode as TextCaseMode);
        moreFmtMenu.classList.add("hidden");
        if (!ok) {
          showStatusToast(
            "Selecciona primero el texto al que quieres cambiar mayúsculas o minúsculas",
            "info"
          );
        }
        return;
      }
      const cmdBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-more-cmd]");
      if (!cmdBtn) return;
      moreFmtMenu.classList.add("hidden");
      const chain = this.editor.chain().focus();
      switch (cmdBtn.dataset.moreCmd) {
        case "superscript":
          chain.toggleSuperscript().run();
          break;
        case "subscript":
          chain.toggleSubscript().run();
          break;
        case "code":
          chain.toggleCode().run();
          break;
        case "codeBlock":
          chain.toggleCodeBlock().run();
          break;
        case "hr":
          chain.setHorizontalRule().run();
          break;
        case "clearFormat":
          chain.unsetAllMarks().unsetLineHeight().unsetParagraphSpacing().clearNodes().run();
          break;
      }
    });

    // Custom Heading Style menu
    this.root
      .querySelector("#btn-dd-heading")!
      .addEventListener("click", (e) => togglePopover(headingMenu, e));
    headingMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.editor || this.activeNote?.deletedAt) return;
      const item = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-heading-val]");
      if (!item) return;
      const val = item.dataset.headingVal!;
      const chain = this.editor.chain().focus();
      if (val === "p") chain.setParagraph().run();
      else if (val === "h1") chain.setHeading({ level: 1 }).run();
      else if (val === "h2") chain.setHeading({ level: 2 }).run();
      else if (val === "h3") chain.setHeading({ level: 3 }).run();
      headingMenu.classList.add("hidden");
    });

    // Custom Font Family menu
    this.root
      .querySelector("#btn-dd-font")!
      .addEventListener("click", (e) => togglePopover(fontMenu, e));
    fontMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.editor || this.activeNote?.deletedAt) return;
      const item = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-font-val]");
      if (!item) return;
      const val = item.dataset.fontVal ?? "";
      if (!val) this.editor.chain().focus().unsetFontFamily().run();
      else this.editor.chain().focus().setFontFamily(val).run();
      fontMenu.classList.add("hidden");
    });

    // Editable Font Size combobox
    const applyFontSizePx = (px: number) => {
      if (!this.editor || this.activeNote?.deletedAt) return;
      const clamped = Math.min(200, Math.max(6, Math.round(px)));
      this.editor.chain().focus().setFontSize(`${clamped}px`).run();
      this.fontSizeInputEl.value = String(clamped);
    };

    this.root
      .querySelector("#btn-dd-size")!
      .addEventListener("click", (e) => togglePopover(sizeMenu, e));
    sizeMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.editor || this.activeNote?.deletedAt) return;
      const item = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-size-val]");
      if (!item) return;
      const val = item.dataset.sizeVal ?? "";
      if (!val) {
        this.editor.chain().focus().unsetFontSize().run();
        this.fontSizeInputEl.value = "15";
      } else {
        this.editor.chain().focus().setFontSize(val).run();
        this.fontSizeInputEl.value = val.replace("px", "");
      }
      sizeMenu.classList.add("hidden");
    });

    this.fontSizeInputEl.addEventListener("click", (e) => {
      e.stopPropagation();
      this.fontSizeInputEl.select();
    });
    this.fontSizeInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const parsed = parseFloat(this.fontSizeInputEl.value.replace(",", "."));
        if (!Number.isNaN(parsed)) {
          applyFontSizePx(parsed);
        }
        sizeMenu.classList.add("hidden");
      } else if (e.key === "Escape") {
        this.syncToolbarState();
        this.editor?.commands.focus();
      }
    });
    this.fontSizeInputEl.addEventListener("change", () => {
      const parsed = parseFloat(this.fontSizeInputEl.value.replace(",", "."));
      if (!Number.isNaN(parsed)) {
        applyFontSizePx(parsed);
      } else {
        this.syncToolbarState();
      }
    });

    this.root.querySelector("#btn-size-dec")!.addEventListener("click", () => {
      const cur = parseInt(this.fontSizeInputEl.value, 10) || 15;
      applyFontSizePx(cur - 1);
    });
    this.root.querySelector("#btn-size-inc")!.addEventListener("click", () => {
      const cur = parseInt(this.fontSizeInputEl.value, 10) || 15;
      applyFontSizePx(cur + 1);
    });

    // Line Height & Paragraph Spacing menu
    this.root
      .querySelector("#btn-dd-lineheight")!
      .addEventListener("click", (e) => togglePopover(lhMenu, e));
    lhMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.editor || this.activeNote?.deletedAt) return;
      const item = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-lh-val]");
      if (!item) return;
      const val = item.dataset.lhVal ?? "";
      if (!val) {
        this.editor.chain().focus().unsetLineHeight().unsetParagraphSpacing().run();
      } else {
        this.editor.chain().focus().setLineHeight(val).run();
      }
      lhMenu.classList.add("hidden");
    });

    const psBeforeSel = this.root.querySelector<HTMLSelectElement>("#ps-before-select")!;
    const psAfterSel = this.root.querySelector<HTMLSelectElement>("#ps-after-select")!;
    psBeforeSel.addEventListener("change", () => {
      if (!this.editor || this.activeNote?.deletedAt) return;
      const raw = psBeforeSel.value;
      this.editor.chain().focus().setSpaceBefore(raw === "" ? null : Number(raw)).run();
    });
    psAfterSel.addEventListener("change", () => {
      if (!this.editor || this.activeNote?.deletedAt) return;
      const raw = psAfterSel.value;
      this.editor.chain().focus().setSpaceAfter(raw === "" ? null : Number(raw)).run();
    });

    // Color popovers
    this.root
      .querySelector("#btn-text-color")!
      .addEventListener("click", (e) => togglePopover(textPop, e));
    this.root
      .querySelector("#btn-highlight-color")!
      .addEventListener("click", (e) => togglePopover(hlPop, e));

    textPop.addEventListener("click", (e) => {
      e.stopPropagation();
      const sw = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-text-color]");
      if (sw && this.editor && !this.activeNote?.deletedAt) {
        const c = sw.dataset.textColor!;
        this.editor.chain().focus().setColor(c).run();
        (this.root.querySelector("#text-color-bar") as HTMLElement).style.background = c;
        textPop.classList.add("hidden");
      }
    });

    this.root.querySelector<HTMLInputElement>("#custom-text-color")!.addEventListener("input", (e) => {
      if (!this.editor || this.activeNote?.deletedAt) return;
      const c = (e.target as HTMLInputElement).value;
      this.editor.chain().focus().setColor(c).run();
      (this.root.querySelector("#text-color-bar") as HTMLElement).style.background = c;
    });

    this.root.querySelector("#reset-text-color")!.addEventListener("click", () => {
      this.editor?.chain().focus().unsetColor().run();
      textPop.classList.add("hidden");
    });

    hlPop.addEventListener("click", (e) => {
      e.stopPropagation();
      const sw = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-highlight-color]");
      if (sw && this.editor && !this.activeNote?.deletedAt) {
        const c = sw.dataset.highlightColor!;
        this.editor.chain().focus().toggleHighlight({ color: c }).run();
        (this.root.querySelector("#highlight-color-bar") as HTMLElement).style.background = c;
        hlPop.classList.add("hidden");
      }
    });

    this.root.querySelector("#reset-highlight-color")!.addEventListener("click", () => {
      this.editor?.chain().focus().unsetHighlight().run();
      hlPop.classList.add("hidden");
    });

    // Word-style Table Picker
    const tpGrid = this.root.querySelector<HTMLElement>("#tp-grid")!;
    const tpDimLabel = this.root.querySelector<HTMLElement>("#tp-dim-label")!;
    const tpCustomInput = this.root.querySelector<HTMLInputElement>("#tp-custom-input")!;
    const tpWithHeader = this.root.querySelector<HTMLInputElement>("#tp-with-header")!;
    let hoverRows = 3;
    let hoverCols = 3;
    let isGridDragging = false;

    const highlightGrid = (rows: number, cols: number) => {
      hoverRows = rows;
      hoverCols = cols;
      tpDimLabel.textContent = `Insertar tabla · ${rows} × ${cols}`;
      tpGrid.querySelectorAll<HTMLElement>(".tg-picker-cell").forEach((cell) => {
        const r = Number(cell.dataset.r);
        const c = Number(cell.dataset.c);
        cell.classList.toggle("active", r <= rows && c <= cols);
      });
    };

    const insertTableDims = (rows: number, cols: number) => {
      if (!this.editor || this.activeNote?.deletedAt) return;
      const safeRows = Math.min(50, Math.max(1, rows));
      const safeCols = Math.min(20, Math.max(1, cols));
      this.editor
        .chain()
        .focus()
        .insertTable({
          rows: safeRows,
          cols: safeCols,
          withHeaderRow: tpWithHeader.checked,
        })
        .run();
      tablePop.classList.add("hidden");
    };

    this.root.querySelector("#btn-table-menu")!.addEventListener("click", (e) => {
      togglePopover(tablePop, e);
      if (!tablePop.classList.contains("hidden")) {
        highlightGrid(3, 3);
        tpCustomInput.value = "";
      }
    });

    tablePop.addEventListener("click", (e) => e.stopPropagation());

    tpGrid.addEventListener("pointerdown", (e) => {
      const cell = (e.target as HTMLElement).closest<HTMLElement>(".tg-picker-cell");
      if (!cell) return;
      e.preventDefault();
      isGridDragging = true;
      highlightGrid(Number(cell.dataset.r), Number(cell.dataset.c));
    });

    tpGrid.addEventListener("pointermove", (e) => {
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const cell = el?.closest<HTMLElement>(".tg-picker-cell");
      if (cell) {
        highlightGrid(Number(cell.dataset.r), Number(cell.dataset.c));
      }
    });

    window.addEventListener("pointerup", () => {
      if (!isGridDragging) return;
      isGridDragging = false;
      insertTableDims(hoverRows, hoverCols);
    });

    this.root.querySelector<HTMLFormElement>("#tp-custom-form")!.addEventListener("submit", (e) => {
      e.preventDefault();
      const raw = tpCustomInput.value.trim();
      const match = raw.match(/^(\d+)\s*[xX×*,\s]\s*(\d+)$/);
      if (!match) {
        showStatusToast("Usa el formato filas×columnas, por ejemplo: 4x4 o 1x2", "error");
        return;
      }
      const rows = parseInt(match[1], 10);
      const cols = parseInt(match[2], 10);
      if (rows < 1 || cols < 1 || rows > 50 || cols > 20) {
        showStatusToast("Dimensiones permitidas: 1–50 filas y 1–20 columnas", "error");
        return;
      }
      insertTableDims(rows, cols);
    });

    this.root.querySelector("#tp-actions-grid")!.addEventListener("click", (e) => {
      if (!this.editor || this.activeNote?.deletedAt) return;
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-table-cmd]");
      if (!btn || btn.disabled) return;
      tablePop.classList.add("hidden");
      const cmd = btn.dataset.tableCmd;
      const chain = this.editor.chain().focus();
      switch (cmd) {
        case "addRowAfter":
          chain.addRowAfter().run();
          break;
        case "addColAfter":
          chain.addColumnAfter().run();
          break;
        case "delRow":
          chain.deleteRow().run();
          break;
        case "delCol":
          chain.deleteColumn().run();
          break;
        case "toggleHeader":
          chain.toggleHeaderRow().run();
          break;
        case "deleteTable":
          chain.deleteTable().run();
          break;
      }
    });

    // Find & Replace with Highlight + Prev/Next + Escape
    this.root.querySelector("#btn-toggle-find")!.addEventListener("click", () => this.toggleFindBar());
    this.root.querySelector("#btn-close-find")!.addEventListener("click", () => this.closeFindBar());
    this.root.querySelector("#btn-find-prev")!.addEventListener("click", () => this.stepFindMatch(-1));
    this.root.querySelector("#btn-find-next")!.addEventListener("click", () => this.stepFindMatch(1));
    this.findInputEl.addEventListener("input", () => {
      this.findActiveIndex = 0;
      this.syncFindHighlights(true);
    });
    this.findInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        this.closeFindBar();
      } else if (e.key === "Enter") {
        e.preventDefault();
        this.stepFindMatch(e.shiftKey ? -1 : 1);
      }
    });
    this.replaceInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        this.closeFindBar();
      } else if (e.key === "Enter") {
        e.preventDefault();
        this.performReplace(false);
      }
    });
    this.root
      .querySelector("#btn-replace-one")!
      .addEventListener("click", () => this.performReplace(false));
    this.root
      .querySelector("#btn-replace-all")!
      .addEventListener("click", () => this.performReplace(true));

    document.addEventListener("keydown", (e) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "f" &&
        !this.root.classList.contains("hidden") &&
        this.activeNote
      ) {
        e.preventDefault();
        this.toggleFindBar(true);
      }
    });

    // Toolbar direct commands
    this.toolbarEl.addEventListener("click", (e) => {
      if (!this.editor || this.activeNote?.deletedAt) return;
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-cmd], [data-align]");
      if (!btn || btn.disabled) return;

      const align = btn.dataset.align;
      if (align) {
        this.editor.chain().focus().setTextAlign(align).run();
        return;
      }

      const cmd = btn.dataset.cmd;
      const chain = this.editor.chain().focus();
      switch (cmd) {
        case "undo":
          chain.undo().run();
          break;
        case "redo":
          chain.redo().run();
          break;
        case "bold":
          chain.toggleBold().run();
          break;
        case "italic":
          chain.toggleItalic().run();
          break;
        case "underline":
          chain.toggleUnderline().run();
          break;
        case "strike":
          chain.toggleStrike().run();
          break;
        case "bulletList":
          chain.toggleBulletList().run();
          break;
        case "orderedList":
          chain.toggleOrderedList().run();
          break;
        case "taskList":
          chain.toggleTaskList().run();
          break;
        case "indent": {
          const itemType = this.editor.isActive("taskItem") ? "taskItem" : "listItem";
          chain.sinkListItem(itemType).run();
          break;
        }
        case "outdent": {
          const itemType = this.editor.isActive("taskItem") ? "taskItem" : "listItem";
          chain.liftListItem(itemType).run();
          break;
        }
        case "blockquote":
          chain.toggleBlockquote().run();
          break;
        case "link":
          void this.openLinkPrompt();
          break;
      }
    });

    // Image upload
    this.root.querySelector("#btn-insert-image")!.addEventListener("click", () => {
      if (this.activeNote?.deletedAt) return;
      this.imageFileInputEl.value = "";
      this.imageFileInputEl.click();
    });
    this.imageFileInputEl.addEventListener("change", () => {
      const file = this.imageFileInputEl.files?.[0];
      if (file) void this.insertImageFile(file);
    });

    // Link context bar
    this.root.querySelector("#btn-link-open")!.addEventListener("click", () => {
      const href = this.editor?.getAttributes("link").href as string | undefined;
      if (!href) return;
      if (href.startsWith("minerva-note://")) {
        void this.openNoteById(href.slice("minerva-note://".length));
      } else {
        void api.openExternalUrl(href).catch((err) => showStatusToast(String(err), "error"));
      }
    });
    this.root.querySelector("#btn-link-edit")!.addEventListener("click", () => {
      void this.openLinkPrompt();
    });
    this.root.querySelector("#btn-link-remove")!.addEventListener("click", () => {
      this.editor?.chain().focus().extendMarkRange("link").unsetLink().run();
    });

    document.addEventListener("click", () => {
      closeAllPopovers();
      this.closeNoteContextMenu();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.closeNoteContextMenu();
    });
    this.notesListEl.addEventListener("scroll", () => this.closeNoteContextMenu());
  }

  private closeNoteContextMenu(): void {
    document.querySelector("#minerva-note-ctx-menu")?.remove();
  }

  private async moveNoteToFolder(noteId: string, targetFolderId: string | null): Promise<void> {
    if (this.activeNote?.id === noteId) {
      await this.flushPendingSave();
    }
    const note = await api.getNote(noteId);
    if (!note || note.deletedAt || note.folderId === targetFolderId) return;
    const prevFolderId = note.folderId;
    const updated = await api.updateNote({
      id: note.id,
      folderId: targetFolderId,
      title: note.title,
      contentHtml: note.contentHtml,
      contentPlain: note.contentPlain,
      isPinned: note.isPinned,
    });
    if (this.activeNote?.id === noteId) {
      this.activeNote = updated;
      this.folderSelectEl.value = targetFolderId ?? "";
    }
    await this.refreshNotes();
    const folderName = targetFolderId
      ? this.folders.find((f) => f.id === targetFolderId)?.name ?? "la carpeta"
      : "Sin carpeta";
    showStatusToast(`"${updated.title || "Sin título"}" movida a ${folderName}`, "success", {
      actionLabel: "Deshacer",
      onAction: () => {
        void (async () => {
          const latest = await api.getNote(noteId);
          if (!latest || latest.deletedAt) return;
          const reverted = await api.updateNote({
            id: latest.id,
            folderId: prevFolderId,
            title: latest.title,
            contentHtml: latest.contentHtml,
            contentPlain: latest.contentPlain,
            isPinned: latest.isPinned,
          });
          if (this.activeNote?.id === noteId) {
            this.activeNote = reverted;
            this.folderSelectEl.value = prevFolderId ?? "";
          }
          await this.refreshNotes();
          showStatusToast("Carpeta restaurada", "info");
        })();
      },
    });
  }

  private openNoteContextMenu(note: Note, clientX: number, clientY: number): void {
    this.closeNoteContextMenu();
    const menu = document.createElement("div");
    menu.id = "minerva-note-ctx-menu";
    menu.className = "note-context-menu";

    if (note.deletedAt) {
      menu.innerHTML = `
        <button type="button" data-ctx="restore">${icons.undo(13)} <span>Restaurar nota</span></button>
        <div class="dd-divider"></div>
        <button type="button" class="danger-link" data-ctx="purge">${icons.trash(13)} <span>Eliminar definitivamente</span></button>
      `;
    } else {
      const folderTargets = [
        `<button type="button" data-ctx-folder="" class="${note.folderId === null ? "selected" : ""}"><span>Sin carpeta</span>${note.folderId === null ? icons.check(12) : ""}</button>`,
        ...this.folders.map(
          (f) => `
            <button type="button" data-ctx-folder="${f.id}" class="${note.folderId === f.id ? "selected" : ""}">
              <span class="dd-row-left"><span class="dot" style="background:${escapeHtml(f.color)}"></span><span>${escapeHtml(f.name)}</span></span>
              ${note.folderId === f.id ? icons.check(12) : ""}
            </button>`
        ),
      ].join("");

      menu.innerHTML = `
        <button type="button" data-ctx="pin">${icons.pin(13)} <span>${note.isPinned ? "Desfijar nota" : "Fijar nota"}</span></button>
        <button type="button" data-ctx="duplicate">${icons.copy(13)} <span>Duplicar nota</span></button>
        <div class="dd-divider"></div>
        <button type="button" data-ctx="export-docx">${icons.download(13)} <span>Exportar rápido (.docx)</span></button>
        <button type="button" data-ctx="export-pdf">${icons.download(13)} <span>Exportar rápido (.pdf)</span></button>
        <div class="dd-divider"></div>
        <div class="dd-menu-title">Mover a carpeta</div>
        <div class="ctx-folder-list">${folderTargets}</div>
        <div class="dd-divider"></div>
        <button type="button" class="danger-link" data-ctx="trash">${icons.trash(13)} <span>Mover a la papelera</span></button>
      `;
    }

    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    const left = Math.min(window.innerWidth - rect.width - 10, Math.max(8, clientX));
    const top = Math.min(window.innerHeight - rect.height - 10, Math.max(8, clientY));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    menu.addEventListener("click", (e) => {
      e.stopPropagation();
      const folderBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-ctx-folder]");
      if (folderBtn) {
        this.closeNoteContextMenu();
        const fid = folderBtn.dataset.ctxFolder || null;
        void this.moveNoteToFolder(note.id, fid);
        return;
      }

      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-ctx]");
      if (!btn) return;
      this.closeNoteContextMenu();
      const act = btn.dataset.ctx!;

      void (async () => {
        if (act === "pin") {
          const updated = await api.togglePinNote(note.id);
          if (this.activeNote?.id === note.id) {
            this.activeNote = updated;
            this.pinBtnEl.classList.toggle("active", updated.isPinned);
          }
          await this.refreshNotes();
        } else if (act === "duplicate") {
          const src = await api.getNote(note.id);
          if (!src) return;
          const copy = await api.createNote({
            folderId: src.folderId,
            title: `${src.title || "Sin título"} (copia)`,
            contentHtml: src.contentHtml,
            contentPlain: src.contentPlain,
          });
          await this.refreshNotes();
          await this.selectNote(copy.id);
          showStatusToast("Nota duplicada", "success");
        } else if (act === "export-docx" || act === "export-pdf") {
          const fmt: ExportFormat = act === "export-docx" ? "docx" : "pdf";
          const src = await api.getNote(note.id);
          if (!src) return;
          if (fmt === "pdf") showStatusToast("Generando PDF...", "info");
          try {
            const res = await api.quickExportNote({
              title: src.title || "Sin título",
              html: src.contentHtml,
              format: fmt,
            });
            showExportSuccessToast(res, "Exportación rápida");
          } catch (err) {
            showStatusToast(`Error exportando a .${fmt}: ${err}`, "error");
          }
        } else if (act === "trash") {
          const ok = await confirmDialog({
            title: "Mover nota a la papelera",
            message: `¿Enviar "${note.title || "Sin título"}" a la papelera? Podrás restaurarla después.`,
            confirmText: "Mover a papelera",
            danger: true,
          });
          if (!ok) return;
          if (this.activeNote?.id === note.id) {
            await this.flushPendingSave();
            this.activeNote = null;
          }
          await api.deleteNote(note.id);
          await this.refreshNotes();
          if (!this.activeNote && this.notes.length > 0) {
            await this.selectNote(this.notes[0].id);
          } else if (!this.activeNote) {
            this.updateEditorVisibility();
          }
          showStatusToast(`"${note.title || "Sin título"}" movida a la papelera`, "info", {
            actionLabel: "Deshacer",
            onAction: () => {
              void (async () => {
                await api.restoreNote(note.id);
                this.viewingTrash = false;
                this.renderFolders();
                await this.refreshNotes();
                await this.selectNote(note.id);
                showStatusToast("Nota restaurada", "success");
              })();
            },
          });
        } else if (act === "restore") {
          await api.restoreNote(note.id);
          this.viewingTrash = false;
          this.renderFolders();
          await this.refreshNotes();
          await this.selectNote(note.id);
          showStatusToast("Nota restaurada correctamente", "success");
        } else if (act === "purge") {
          const ok = await confirmDialog({
            title: "Eliminar definitivamente",
            message: `¿Borrar para siempre "${note.title || "Sin título"}"? No podrás recuperarla.`,
            confirmText: "Eliminar para siempre",
            danger: true,
          });
          if (!ok) return;
          if (this.activeNote?.id === note.id) this.activeNote = null;
          await api.purgeNote(note.id);
          await this.refreshNotes();
          if (!this.activeNote && this.trashedNotes.length > 0) {
            await this.selectNote(this.trashedNotes[0].id);
          } else if (!this.activeNote) {
            this.updateEditorVisibility();
          }
          showStatusToast("Nota eliminada definitivamente", "info");
        }
      })();
    });
  }

  private async duplicateActiveNote(): Promise<void> {
    if (!this.activeNote || !this.editor) return;
    await this.flushPendingSave();
    const copy = await api.createNote({
      folderId: this.activeNote.folderId,
      title: `${this.activeNote.title || "Sin título"} (copia)`,
      contentHtml: this.editor.getHTML(),
      contentPlain: this.editor.getText({ blockSeparator: " " }).trim(),
    });
    await this.refreshNotes();
    await this.selectNote(copy.id);
    showStatusToast("Nota duplicada", "success");
  }

  private async moveActiveNoteToTrash(): Promise<void> {
    if (!this.activeNote) return;
    if (this.activeNote.deletedAt) {
      this.root.querySelector<HTMLButtonElement>("#btn-purge-note")!.click();
      return;
    }
    const ok = await confirmDialog({
      title: "Mover nota a la papelera",
      message: `¿Enviar "${this.activeNote.title || "Sin título"}" a la papelera? Podrás restaurarla después.`,
      confirmText: "Mover a papelera",
      danger: true,
    });
    if (!ok) return;
    await this.flushPendingSave();
    const toDelete = this.activeNote.id;
    const deletedTitle = this.activeNote.title || "Sin título";
    this.activeNote = null;
    await api.deleteNote(toDelete);
    await this.refreshNotes();
    if (this.notes.length > 0) {
      await this.selectNote(this.notes[0].id);
    } else {
      this.updateEditorVisibility();
    }
    showStatusToast(`"${deletedTitle}" movida a la papelera`, "info", {
      actionLabel: "Deshacer",
      onAction: () => {
        void (async () => {
          await api.restoreNote(toDelete);
          this.viewingTrash = false;
          this.renderFolders();
          await this.refreshNotes();
          await this.selectNote(toDelete);
          showStatusToast("Nota restaurada", "success");
        })();
      },
    });
  }

  private renderFolders(): void {
    this.trashToggleBtnEl.classList.toggle("active", this.viewingTrash);
    const chips: string[] = [
      `<button class="folder-chip ${!this.viewingTrash && this.selectedFolderId === null ? "active" : ""}" data-folder="">Todas</button>`,
      ...this.folders.map(
        (f) => `
          <div class="folder-chip-wrap">
            <button class="folder-chip ${!this.viewingTrash && this.selectedFolderId === f.id ? "active" : ""}" data-folder="${f.id}">
              <span class="dot" style="background:${escapeHtml(f.color)}"></span>
              <span>${escapeHtml(f.name)}</span>
            </button>
            <button type="button" class="folder-more-btn" data-folder-menu="${f.id}" title="Opciones de carpeta">${icons.moreHorizontal(12)}</button>
            <div class="folder-action-menu hidden" data-folder-popover="${f.id}">
              <button type="button" data-edit-folder="${f.id}">${icons.edit(12)} <span>Renombrar / color</span></button>
              <button type="button" class="danger-link" data-del-folder="${f.id}">${icons.trash(12)} <span>Eliminar</span></button>
            </div>
          </div>`
      ),
    ];
    this.folderListEl.innerHTML = chips.join("");

    this.folderListEl.querySelectorAll<HTMLButtonElement>("[data-folder]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        this.viewingTrash = false;
        this.selectedFolderId = btn.dataset.folder || null;
        this.renderFolders();
        await this.refreshNotes();
      });

      btn.addEventListener("dragover", (e) => {
        if (!e.dataTransfer?.types.includes("application/x-minerva-note")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        btn.classList.add("drop-target");
      });
      btn.addEventListener("dragleave", () => {
        btn.classList.remove("drop-target");
      });
      btn.addEventListener("drop", (e) => {
        btn.classList.remove("drop-target");
        const noteId = e.dataTransfer?.getData("application/x-minerva-note");
        if (!noteId) return;
        e.preventDefault();
        const targetFolderId = btn.dataset.folder || null;
        void this.moveNoteToFolder(noteId, targetFolderId);
      });
    });

    this.folderListEl.querySelectorAll<HTMLButtonElement>("[data-folder-menu]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = btn.dataset.folderMenu!;
        const menu = this.folderListEl.querySelector<HTMLElement>(`[data-folder-popover="${id}"]`)!;
        const willOpen = menu.classList.contains("hidden");
        this.folderListEl
          .querySelectorAll(".folder-action-menu")
          .forEach((m) => m.classList.add("hidden"));
        menu.classList.toggle("hidden", !willOpen);
      });
    });

    this.folderListEl.querySelectorAll<HTMLButtonElement>("[data-edit-folder]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.dataset.editFolder!;
        const f = this.folders.find((x) => x.id === id);
        if (!f) return;
        const res = await folderDialog({ name: f.name, color: f.color });
        if (!res) return;
        await api.updateFolder(id, res.name, res.color);
        this.folders = await api.listFolders();
        this.renderFolders();
        this.renderNotesList();
        showStatusToast(`Carpeta actualizada a "${res.name}"`, "success");
      });
    });

    this.folderListEl.querySelectorAll<HTMLButtonElement>("[data-del-folder]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.dataset.delFolder!;
        const f = this.folders.find((x) => x.id === id);
        if (!f) return;
        const ok = await confirmDialog({
          title: "Eliminar carpeta",
          message: `¿Eliminar la carpeta "${f.name}"? Las notas que contiene se conservarán en "Todas".`,
          confirmText: "Eliminar carpeta",
          danger: true,
        });
        if (!ok) return;
        await api.deleteFolder(id);
        if (this.selectedFolderId === id) this.selectedFolderId = null;
        this.folders = await api.listFolders();
        this.renderFolders();
        await this.refreshNotes();
        showStatusToast(`Carpeta "${f.name}" eliminada`, "info");
      });
    });

    const currentFolder = this.activeNote?.folderId ?? "";
    this.folderSelectEl.innerHTML = [
      `<option value="">Sin carpeta</option>`,
      ...this.folders.map(
        (f) =>
          `<option value="${f.id}" ${currentFolder === f.id ? "selected" : ""}>${escapeHtml(f.name)}</option>`
      ),
    ].join("");
  }

  private collectAllTags(): string[] {
    const counts = new Map<string, number>();
    for (const n of this.allActiveNotesCache) {
      for (const t of extractTagsFromText(`${n.title} ${n.contentPlain}`)) {
        counts.set(t, (counts.get(t) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag]) => tag);
  }

  private renderTags(): void {
    const tags = this.collectAllTags();
    this.tagsSectionEl.classList.toggle("hidden", tags.length === 0 || this.viewingTrash);
    this.root
      .querySelector("#btn-clear-tag")!
      .classList.toggle("hidden", !this.selectedTag);

    if (tags.length === 0) {
      this.tagListEl.innerHTML = "";
      return;
    }

    this.tagListEl.innerHTML = tags
      .slice(0, 14)
      .map(
        (t) =>
          `<button type="button" class="tag-chip ${this.selectedTag === t ? "active" : ""}" data-tag-filter="${escapeHtml(t)}">#${escapeHtml(t)}</button>`
      )
      .join("");

    this.tagListEl.querySelectorAll<HTMLButtonElement>("[data-tag-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tag = btn.dataset.tagFilter!;
        this.selectedTag = this.selectedTag === tag ? null : tag;
        this.renderTags();
        this.renderNotesList();
      });
    });
  }

  private async promptCreateFolder(): Promise<void> {
    const res = await folderDialog();
    if (!res) return;
    await api.createFolder(res.name, res.color);
    this.folders = await api.listFolders();
    this.renderFolders();
    showStatusToast(`Carpeta "${res.name}" creada`, "success");
  }

  private async refreshNotes(): Promise<void> {
    const cleanQuery = this.searchQuery.trim();
    const isTagSearch = cleanQuery.startsWith("#") && cleanQuery.length > 1;
    const ftsParam = isTagSearch ? null : cleanQuery || null;

    const [activeList, allActive, trashedList] = await Promise.all([
      api.listNotes(this.selectedFolderId, ftsParam),
      this.selectedFolderId || ftsParam ? api.listNotes(null, null) : Promise.resolve(null),
      api.listTrashedNotes(),
    ]);

    this.notes = isTagSearch
      ? activeList.filter((n) =>
          extractTagsFromText(`${n.title} ${n.contentPlain}`).some((t) =>
            t.includes(cleanQuery.slice(1).toLocaleLowerCase("es-ES"))
          )
        )
      : activeList;
    this.allActiveNotesCache = allActive ?? activeList;
    this.trashedNotes = trashedList;

    const badge = this.root.querySelector("#trash-count-badge");
    if (badge) badge.textContent = String(this.trashedNotes.length);

    this.listHeadingEl.textContent = this.viewingTrash
      ? "Papelera"
      : this.selectedTag
        ? `Notas · #${this.selectedTag}`
        : "Notas";
    this.emptyTrashBtnEl.classList.toggle(
      "hidden",
      !this.viewingTrash || this.trashedNotes.length === 0
    );

    this.renderTags();
    this.renderNotesList();
    this.callbacks.onNotesChanged?.(this.allActiveNotesCache);
  }

  private renderNotesList(): void {
    let items = this.viewingTrash ? this.trashedNotes : this.notes;
    if (!this.viewingTrash && this.selectedTag) {
      items = items.filter((n) =>
        extractTagsFromText(`${n.title} ${n.contentPlain}`).includes(this.selectedTag!)
      );
    }

    if (items.length === 0) {
      this.notesListEl.innerHTML = `<div class="list-empty">${
        this.viewingTrash
          ? "La papelera está vacía."
          : `No hay notas ${this.searchQuery || this.selectedTag ? "que coincidan" : "en esta vista"}.`
      }</div>`;
      return;
    }

    const folderMap = new Map(this.folders.map((f) => [f.id, f]));
    this.notesListEl.innerHTML = items
      .map((n) => {
        const active = this.activeNote?.id === n.id;
        const folder = n.folderId ? folderMap.get(n.folderId) : null;
        const snippet = (n.contentPlain || "Sin contenido").replace(/\s+/g, " ").slice(0, 88);
        const noteTags = extractTagsFromText(`${n.title} ${n.contentPlain}`).slice(0, 3);
        return `
          <div class="note-card ${active ? "active" : ""} ${n.deletedAt ? "trashed-card" : ""}" data-note-id="${n.id}" draggable="${!n.deletedAt}" tabindex="0" role="button">
            <div class="note-card-top">
              <span class="note-card-title">${n.isPinned ? `<span class="pin-inline">${icons.pin(12)}</span>` : ""}${escapeHtml(n.title || "Sin título")}</span>
            </div>
            <p class="note-card-snippet">${escapeHtml(snippet)}</p>
            ${
              noteTags.length > 0
                ? `<div class="note-card-tags">${noteTags.map((t) => `<span class="mini-hash-tag">#${escapeHtml(t)}</span>`).join("")}</div>`
                : ""
            }
            <div class="note-card-meta">
              ${folder ? `<span class="mini-tag"><span class="dot" style="background:${escapeHtml(folder.color)}"></span>${escapeHtml(folder.name)}</span>` : "<span></span>"}
              <span class="note-date">${escapeHtml(formatRelativeDateEs(n.deletedAt ?? n.updatedAt))}</span>
            </div>
          </div>
        `;
      })
      .join("");

    const itemMap = new Map(items.map((n) => [n.id, n]));
    this.notesListEl.querySelectorAll<HTMLElement>("[data-note-id]").forEach((card) => {
      const noteId = card.dataset.noteId!;
      card.addEventListener("click", () => {
        void this.selectNote(noteId);
      });
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          void this.selectNote(noteId);
        }
      });
      card.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        const note = itemMap.get(noteId);
        if (note) this.openNoteContextMenu(note, e.clientX, e.clientY);
      });
      card.addEventListener("dragstart", (e) => {
        if (card.getAttribute("draggable") !== "true") {
          e.preventDefault();
          return;
        }
        e.dataTransfer?.setData("application/x-minerva-note", noteId);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
        card.classList.add("dragging");
      });
      card.addEventListener("dragend", () => {
        card.classList.remove("dragging");
      });
    });
  }

  private async selectNote(id: string): Promise<void> {
    await this.flushPendingSave();
    this.disarmFormatPainter();
    this.bubbleMenu?.hide();
    this.triggerMenus?.hide();
    this.closeFindBar();

    const note = await api.getNote(id);
    if (!note) return;

    this.activeNote = note;
    const isTrashed = Boolean(note.deletedAt);

    this.isHydrating = true;
    this.titleInputEl.value = note.title;
    this.titleInputEl.readOnly = isTrashed;
    this.folderSelectEl.value = note.folderId ?? "";
    this.folderSelectEl.disabled = isTrashed;
    this.pinBtnEl.disabled = isTrashed;
    this.pinBtnEl.classList.toggle("active", note.isPinned);
    this.trashBannerEl.classList.toggle("hidden", !isTrashed);
    this.toolbarEl.classList.toggle("hidden", isTrashed);

    this.editor?.setEditable(!isTrashed);
    this.editor?.commands.setContent(note.contentHtml || "<p></p>", false);
    this.isHydrating = false;

    this.syncSpellcheckDom();

    this.editorPaperEl.classList.remove("paper-enter");
    void this.editorPaperEl.offsetWidth;
    this.editorPaperEl.classList.add("paper-enter");

    this.saveStatusEl.textContent = isTrashed ? "En papelera" : "Guardado";
    this.saveStatusEl.classList.remove("save-error");
    this.saveRetryBtnEl.classList.add("hidden");
    this.updateEditorVisibility();
    this.updateWordCount();
    this.refreshOutline();
    this.syncToolbarState();
    this.renderNotesList();
  }

  private updateEditorVisibility(): void {
    const hasNote = Boolean(this.activeNote);
    this.emptyStateEl.classList.toggle("hidden", hasNote);
    this.editorPaneEl.classList.toggle("hidden", !hasNote);
  }

  private scheduleAutosave(immediate = false): void {
    if (!this.activeNote || this.activeNote.deletedAt) return;
    this.saveStatusEl.textContent = "Guardando...";
    this.saveStatusEl.classList.remove("save-error");
    this.saveRetryBtnEl.classList.add("hidden");
    if (this.saveTimer) window.clearTimeout(this.saveTimer);
    if (immediate) {
      void this.saveActiveNoteNow();
    } else {
      this.saveTimer = window.setTimeout(() => {
        this.saveTimer = null;
        void this.saveActiveNoteNow();
      }, 450);
    }
  }

  private async saveActiveNoteNow(): Promise<boolean> {
    if (!this.activeNote || !this.editor || this.activeNote.deletedAt) return false;
    const html = this.editor.getHTML();
    const plain = this.editor.getText({ blockSeparator: " " }).trim();
    try {
      const updated = await api.updateNote({
        id: this.activeNote.id,
        folderId: this.activeNote.folderId,
        title: this.titleInputEl.value.trim() || "Sin título",
        contentHtml: html,
        contentPlain: plain,
        isPinned: this.activeNote.isPinned,
      });
      this.activeNote = updated;
      const now = new Date();
      this.saveStatusEl.textContent = `Guardado · ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
      this.saveStatusEl.classList.remove("save-error");
      this.saveRetryBtnEl.classList.add("hidden");
      await this.maybeCreateAutoSnapshot(updated);
      await this.refreshNotes();
      return true;
    } catch (err) {
      this.saveStatusEl.textContent = "Error al guardar";
      this.saveStatusEl.classList.add("save-error");
      this.saveRetryBtnEl.classList.remove("hidden");
      showStatusToast(`No se pudieron guardar los cambios: ${err}`, "error");
      return false;
    }
  }

  private async maybeCreateAutoSnapshot(note: Note): Promise<void> {
    const now = Date.now();
    const words = note.contentPlain ? note.contentPlain.split(/\s+/).filter(Boolean).length : 0;
    const lastTime = this.lastSnapshotTimeByNote.get(note.id) ?? 0;
    const lastWords = this.lastSnapshotWordsByNote.get(note.id) ?? -1;

    const elapsedMs = now - lastTime;
    const wordDelta = lastWords < 0 ? words : Math.abs(words - lastWords);
    const shouldSnap =
      (lastTime === 0 && words >= 8) ||
      (elapsedMs >= 180_000 && words >= 4) ||
      (elapsedMs >= 45_000 && wordDelta >= 35);

    if (shouldSnap) {
      this.lastSnapshotTimeByNote.set(note.id, now);
      this.lastSnapshotWordsByNote.set(note.id, words);
      try {
        await api.createNoteSnapshot(note.id, "auto");
      } catch {
        // non-blocking
      }
    }
  }

  private refreshOutline(): void {
    if (!this.editor) return;
    const headings = extractDocumentOutline(this.editor);
    if (headings.length === 0) {
      this.outlineListEl.innerHTML = `<div class="outline-empty">Añade encabezados (Título 1, 2 o 3) para generar el índice automático de la nota.</div>`;
      return;
    }
    this.outlineListEl.innerHTML = headings
      .map(
        (h) => `
          <button type="button" class="outline-item outline-lvl-${h.level}" data-outline-pos="${h.pos}" data-outline-idx="${h.index}" title="${escapeHtml(h.text)}">
            ${escapeHtml(h.text)}
          </button>`
      )
      .join("");

    this.outlineListEl.querySelectorAll<HTMLButtonElement>("[data-outline-pos]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!this.editor) return;
        const pos = Number(btn.dataset.outlinePos);
        const dom = this.editor.view.nodeDOM(pos) as HTMLElement | null;
        if (dom && typeof dom.scrollIntoView === "function") {
          dom.scrollIntoView({ behavior: "smooth", block: "start" });
        }
        this.editor.chain().focus().setTextSelection(pos + 1).run();
        this.outlineListEl
          .querySelectorAll(".outline-item")
          .forEach((el) => el.classList.toggle("active", el === btn));
      });
    });

    this.highlightVisibleOutlineItem();
  }

  private highlightVisibleOutlineItem(): void {
    if (!this.editor) return;
    const scrollTop = this.editorScrollWrapEl.getBoundingClientRect().top + 48;
    const headingEls = Array.from(
      this.editorPaperEl.querySelectorAll<HTMLElement>("h1, h2, h3")
    );
    if (headingEls.length === 0) return;

    let activeIdx = 0;
    headingEls.forEach((el, i) => {
      if (el.getBoundingClientRect().top <= scrollTop) {
        activeIdx = i;
      }
    });

    this.outlineListEl.querySelectorAll<HTMLElement>(".outline-item").forEach((item, i) => {
      item.classList.toggle("active", i === activeIdx);
    });
  }

  private syncToolbarState(): void {
    if (!this.editor) return;
    const ed = this.editor;
    const setActive = (selector: string, active: boolean) => {
      const el = this.toolbarEl.querySelector(selector);
      if (el) el.classList.toggle("active", active);
    };
    const setDisabled = (selector: string, disabled: boolean) => {
      const el = this.toolbarEl.querySelector<HTMLButtonElement>(selector);
      if (el) el.disabled = disabled;
    };

    // Real disabled states for History & List Indentation
    setDisabled('[data-cmd="undo"]', !ed.can().undo());
    setDisabled('[data-cmd="redo"]', !ed.can().redo());
    const inList = ed.isActive("listItem") || ed.isActive("taskItem");
    const itemType = ed.isActive("taskItem") ? "taskItem" : "listItem";
    setDisabled('[data-cmd="indent"]', !inList || !ed.can().sinkListItem(itemType));
    setDisabled('[data-cmd="outdent"]', !inList || !ed.can().liftListItem(itemType));

    setActive('[data-cmd="bold"]', ed.isActive("bold"));
    setActive('[data-cmd="italic"]', ed.isActive("italic"));
    setActive('[data-cmd="underline"]', ed.isActive("underline"));
    setActive('[data-cmd="strike"]', ed.isActive("strike"));
    setActive('[data-cmd="bulletList"]', ed.isActive("bulletList"));
    setActive('[data-cmd="orderedList"]', ed.isActive("orderedList"));
    setActive('[data-cmd="taskList"]', ed.isActive("taskList"));
    setActive('[data-cmd="blockquote"]', ed.isActive("blockquote"));
    setActive('[data-cmd="link"]', ed.isActive("link"));

    // Highlight More Format button if any secondary mark/block is active
    const anyMoreActive =
      ed.isActive("superscript") ||
      ed.isActive("subscript") ||
      ed.isActive("code") ||
      ed.isActive("codeBlock");
    setActive("#btn-more-format", anyMoreActive);
    setActive('[data-more-cmd="superscript"]', ed.isActive("superscript"));
    setActive('[data-more-cmd="subscript"]', ed.isActive("subscript"));
    setActive('[data-more-cmd="code"]', ed.isActive("code"));
    setActive('[data-more-cmd="codeBlock"]', ed.isActive("codeBlock"));

    const inTable = ed.isActive("table");
    setActive("#btn-table-menu", inTable);
    this.toolbarEl
      .querySelectorAll<HTMLButtonElement>("#tp-actions-grid [data-table-cmd]")
      .forEach((b) => {
        b.disabled = !inTable;
      });

    const inLink = ed.isActive("link") && !this.activeNote?.deletedAt;
    this.linkBarEl.classList.toggle("hidden", !inLink);
    if (inLink) {
      const href = (ed.getAttributes("link").href as string) || "";
      this.linkBarUrlEl.textContent = href.startsWith("minerva-note://")
        ? "Enlace interno a nota de Minerva"
        : href;
    }

    setActive('[data-align="left"]', ed.isActive({ textAlign: "left" }));
    setActive('[data-align="center"]', ed.isActive({ textAlign: "center" }));
    setActive('[data-align="right"]', ed.isActive({ textAlign: "right" }));
    setActive('[data-align="justify"]', ed.isActive({ textAlign: "justify" }));

    // Heading dropdown
    let activeHeading = "p";
    if (ed.isActive("heading", { level: 1 })) activeHeading = "h1";
    else if (ed.isActive("heading", { level: 2 })) activeHeading = "h2";
    else if (ed.isActive("heading", { level: 3 })) activeHeading = "h3";
    const hInfo = HEADING_STYLES.find((h) => h.id === activeHeading) ?? HEADING_STYLES[0];
    this.headingLabelEl.textContent = hInfo.label;
    this.toolbarEl
      .querySelectorAll<HTMLElement>("#menu-dd-heading [data-heading-val]")
      .forEach((el) => el.classList.toggle("selected", el.dataset.headingVal === activeHeading));

    // Font family dropdown
    const textAttrs = ed.getAttributes("textStyle");
    const activeFontVal = (textAttrs.fontFamily as string) || "";
    const matchedFont = FONT_FAMILIES.find(
      (f) => f.value && activeFontVal && f.value.toLowerCase() === activeFontVal.toLowerCase()
    );
    this.fontLabelEl.textContent = matchedFont ? matchedFont.label : "Predeterminada";
    this.fontLabelEl.style.fontFamily = matchedFont?.value || "";
    this.toolbarEl
      .querySelectorAll<HTMLElement>("#menu-dd-font [data-font-val]")
      .forEach((el) =>
        el.classList.toggle(
          "selected",
          (el.dataset.fontVal || "").toLowerCase() === (matchedFont?.value || "").toLowerCase()
        )
      );

    // Font size combobox
    const activeSize = (textAttrs.fontSize as string) || "";
    if (document.activeElement !== this.fontSizeInputEl) {
      this.fontSizeInputEl.value = activeSize ? activeSize.replace(/px$/i, "") : "15";
    }
    this.toolbarEl
      .querySelectorAll<HTMLElement>("#menu-dd-size [data-size-val]")
      .forEach((el) => el.classList.toggle("selected", (el.dataset.sizeVal || "") === activeSize));

    // Line height & paragraph spacing
    const blockAttrs = ed.isActive("heading")
      ? ed.getAttributes("heading")
      : ed.getAttributes("paragraph");
    const activeLh = (blockAttrs.lineHeight as string) || "";
    this.lineHeightLabelEl.textContent = activeLh ? activeLh.replace(".", ",") : "";
    setActive(
      "#btn-dd-lineheight",
      Boolean(activeLh || blockAttrs.spaceBefore !== null || blockAttrs.spaceAfter !== null)
    );
    this.toolbarEl
      .querySelectorAll<HTMLElement>("#menu-dd-lineheight [data-lh-val]")
      .forEach((el) => el.classList.toggle("selected", (el.dataset.lhVal || "") === activeLh));

    const psBefore = this.root.querySelector<HTMLSelectElement>("#ps-before-select");
    const psAfter = this.root.querySelector<HTMLSelectElement>("#ps-after-select");
    if (psBefore && document.activeElement !== psBefore) {
      psBefore.value =
        blockAttrs.spaceBefore !== null && blockAttrs.spaceBefore !== undefined
          ? String(blockAttrs.spaceBefore)
          : "";
    }
    if (psAfter && document.activeElement !== psAfter) {
      psAfter.value =
        blockAttrs.spaceAfter !== null && blockAttrs.spaceAfter !== undefined
          ? String(blockAttrs.spaceAfter)
          : "";
    }

    // Color indicators
    const textColorBar = this.toolbarEl.querySelector<HTMLElement>("#text-color-bar");
    if (textColorBar) {
      textColorBar.style.background = textAttrs.color || "var(--text-primary)";
    }
    const hlAttrs = ed.getAttributes("highlight");
    const hlColorBar = this.toolbarEl.querySelector<HTMLElement>("#highlight-color-bar");
    if (hlColorBar) {
      hlColorBar.style.background = hlAttrs.color || "#FEF08A";
    }
    setActive("#btn-highlight-color", ed.isActive("highlight"));
  }

  private updateWordCount(): void {
    if (!this.editor) return;
    const stats = computeDocumentStats(this.editor);
    this.wordCountBtnEl.textContent =
      stats.selectionWords > 0
        ? `${stats.selectionWords}/${stats.words} palabras · ~${stats.readingTimeLabel}`
        : `${stats.words} ${stats.words === 1 ? "palabra" : "palabras"} · ${stats.charsWithSpaces} caracteres`;
  }

  private renderStatsPopover(): void {
    if (!this.editor) return;
    const s = computeDocumentStats(this.editor);
    this.statsPopoverEl.innerHTML = `
      <div class="dd-menu-title">Estadísticas del documento</div>
      <div class="stats-grid">
        <span>Palabras</span><strong>${s.words}</strong>
        <span>Caracteres (con espacios)</span><strong>${s.charsWithSpaces}</strong>
        <span>Caracteres (sin espacios)</span><strong>${s.charsWithoutSpaces}</strong>
        <span>Párrafos</span><strong>${s.paragraphs}</strong>
        <span>Tiempo de lectura</span><strong>${escapeHtml(s.readingTimeLabel)}</strong>
        ${
          s.selectionChars > 0
            ? `<span>Selección actual</span><strong>${s.selectionWords} pal · ${s.selectionChars} car</strong>`
            : ""
        }
      </div>
    `;
  }

  private toggleFindBar(forceOpen = false): void {
    if (this.activeNote?.deletedAt) return;
    const isHidden = this.findBarEl.classList.contains("hidden");
    if (!forceOpen && !isHidden) {
      this.closeFindBar();
      return;
    }
    this.findBarEl.classList.remove("hidden");
    this.findInputEl.focus();
    this.findInputEl.select();
    this.syncFindHighlights(true);
  }

  private closeFindBar(): void {
    this.findBarEl.classList.add("hidden");
    this.findActiveIndex = 0;
    this.editor?.commands.clearFindHighlight();
  }

  private stepFindMatch(delta: -1 | 1): void {
    if (!this.editor) return;
    const term = this.findInputEl.value;
    if (!term) return;
    const matches = computeFindMatches(this.editor.state.doc, term);
    if (matches.length === 0) {
      this.findCountEl.textContent = "0 coincidencias";
      return;
    }
    this.findActiveIndex = (this.findActiveIndex + delta + matches.length) % matches.length;
    this.syncFindHighlights(true);
  }

  private syncFindHighlights(scrollIntoView: boolean): void {
    if (!this.editor) return;
    const term = this.findInputEl.value;
    if (!term) {
      this.findCountEl.textContent = "0 coincidencias";
      this.editor.commands.clearFindHighlight();
      return;
    }
    const matches = computeFindMatches(this.editor.state.doc, term);
    if (matches.length === 0) {
      this.findActiveIndex = 0;
      this.findCountEl.textContent = "0 coincidencias";
      this.editor.commands.setFindHighlight(term, 0);
      return;
    }
    this.findActiveIndex = Math.max(0, Math.min(this.findActiveIndex, matches.length - 1));
    this.findCountEl.textContent = `${this.findActiveIndex + 1} / ${matches.length}`;
    this.editor.commands.setFindHighlight(term, this.findActiveIndex);

    if (scrollIntoView) {
      window.requestAnimationFrame(() => {
        const activeEl = this.editorPaperEl.querySelector<HTMLElement>(".minerva-find-match-active");
        activeEl?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
  }

  private performReplace(all: boolean): void {
    if (!this.editor || this.activeNote?.deletedAt) return;
    const needle = this.findInputEl.value;
    if (!needle) return;
    const replacement = this.replaceInputEl.value;
    const matches = computeFindMatches(this.editor.state.doc, needle);
    if (matches.length === 0) return;

    const tr = this.editor.state.tr;
    if (all) {
      for (const range of [...matches].reverse()) {
        tr.insertText(replacement, range.from, range.to);
      }
      this.editor.view.dispatch(tr);
      this.findActiveIndex = 0;
      this.syncFindHighlights(false);
      showStatusToast(`Se reemplazaron ${matches.length} coincidencias`, "success");
    } else {
      const idx = Math.max(0, Math.min(this.findActiveIndex, matches.length - 1));
      const range = matches[idx];
      tr.insertText(replacement, range.from, range.to);
      this.editor.view.dispatch(tr);
      this.syncFindHighlights(true);
    }
  }

  private async openLinkPrompt(): Promise<void> {
    if (!this.editor || this.activeNote?.deletedAt) return;
    const currentHref = (this.editor.getAttributes("link").href as string) || "";
    const result = await linkDialog(currentHref);
    if (!result) return;
    if (result.remove) {
      this.editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    const { empty } = this.editor.state.selection;
    if (empty && !currentHref) {
      this.editor
        .chain()
        .focus()
        .insertContent(`<a href="${escapeHtml(result.url)}">${escapeHtml(result.url)}</a>`)
        .run();
    } else {
      this.editor.chain().focus().extendMarkRange("link").setLink({ href: result.url }).run();
    }
  }

  private async insertImageFile(file: File): Promise<void> {
    if (!this.editor || this.activeNote?.deletedAt) return;
    try {
      const dataUrl = await compressImageToDataUrl(file, 1400);
      this.editor.chain().focus().setImage({ src: dataUrl, alt: file.name || "Imagen" }).run();
      showStatusToast("Imagen insertada en la nota", "success");
    } catch (err) {
      showStatusToast(`No se pudo insertar la imagen: ${err}`, "error");
    }
  }

  private async saveActiveNoteAsTemplate(): Promise<void> {
    if (!this.activeNote || !this.editor) return;
    const res = await saveTemplateDialog(this.activeNote.title || "Mi plantilla");
    if (!res) return;
    try {
      await api.createTemplate({
        name: res.name,
        description: res.description,
        category: res.category,
        contentHtml: this.editor.getHTML(),
      });
      showStatusToast(`Plantilla "${res.name}" guardada`, "success");
    } catch (err) {
      showStatusToast(`Error guardando plantilla: ${err}`, "error");
    }
  }

  public async quickExportActiveNote(format: ExportFormat): Promise<void> {
    if (!this.activeNote || !this.editor || this.isExporting) return;
    await this.flushPendingSave();
    this.setExportingState(true);
    try {
      if (format === "pdf") {
        showStatusToast("Generando PDF...", "info");
      }
      const result = await api.quickExportNote({
        title: this.activeNote.title || "Sin título",
        html: this.editor.getHTML(),
        prosemirrorJson: this.editor.getJSON(),
        format,
      });
      showExportSuccessToast(result, "Exportación rápida");
    } catch (err) {
      showStatusToast(`Error exportando a .${format}: ${err}`, "error");
    } finally {
      this.setExportingState(false);
    }
  }

  private async saveAsExportActiveNote(format: ExportFormat): Promise<void> {
    if (!this.activeNote || !this.editor || this.isExporting) return;
    await this.flushPendingSave();
    try {
      const defaultDir = await api.getExportDir();
      const targetPath = await api.pickSaveExportPath(
        defaultDir,
        this.activeNote.title || "Nota",
        format
      );
      if (!targetPath) return;
      this.setExportingState(true);
      if (format === "pdf") {
        showStatusToast("Generando PDF...", "info");
      }
      const result = await api.exportNoteToPath({
        title: this.activeNote.title || "Sin título",
        html: this.editor.getHTML(),
        prosemirrorJson: this.editor.getJSON(),
        format,
        targetPath,
      });
      showExportSuccessToast(result, "Guardado");
    } catch (err) {
      showStatusToast(`Error guardando .${format}: ${err}`, "error");
    } finally {
      this.setExportingState(false);
    }
  }
}

function compressImageToDataUrl(file: File, maxWidth: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Error leyendo el archivo de imagen"));
    reader.onload = () => {
      const rawUrl = String(reader.result || "");
      if (file.type === "image/gif" || file.type === "image/svg+xml" || file.size < 150_000) {
        resolve(rawUrl);
        return;
      }
      const img = new window.Image();
      img.onerror = () => resolve(rawUrl);
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(rawUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const out = canvas.toDataURL("image/webp", 0.85);
        resolve(out.length < rawUrl.length ? out : rawUrl);
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}
