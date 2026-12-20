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
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { common, createLowlight } from "lowlight";
import { FontSize } from "./fontSizeExtension";
import { LineHeight } from "./lineHeightExtension";
import { ParagraphSpacing } from "./paragraphSpacingExtension";
import { InteractiveImage } from "./interactiveImageExtension";
import { CalendarTaskItem } from "./calendarTaskItemExtension";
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
import { escapeHtml, formatFullDateEs, formatRelativeDateEs, formatTimeHM, parseLocalIso } from "../utils/date";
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
  private sidebarCollapsed = false;
  private outlineOpen = false;
  private spellcheckEnabled = true;
  private editorZoom = 100;
  private editorWidthMode: "standard" | "full" = "standard";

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
  private outlineToggleBtnEl!: HTMLButtonElement;
  private outlinePanelEl!: HTMLElement;
  private outlineListEl!: HTMLElement;
  private editorScrollWrapEl!: HTMLElement;
  private editorPaperEl!: HTMLElement;
  private saveStatusEl!: HTMLElement;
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
    const choice = await batchExportDialog(this.folders, this.selectedFolderId);
    if (!choice) return;
    try {
      const result = await api.exportNotesBatch({
        folderId: choice.folderId,
        format: choice.format,
        asZip: choice.asZip,
      });
      showExportSuccessToast(result, "Exportación en lote completada");
    } catch (err) {
      showStatusToast(`Error en exportación en lote: ${err}`, "error");
    }
  }

  public toggleOutline(force?: boolean): void {
    this.outlineOpen = force !== undefined ? force : !this.outlineOpen;
    this.outlinePanelEl.classList.toggle("hidden", !this.outlineOpen);
    this.outlineToggleBtnEl.classList.toggle("active", this.outlineOpen);
    if (this.outlineOpen) {
      this.refreshOutline();
    }
  }

  public async openNoteById(noteId: string): Promise<void> {
    this.viewingTrash = false;
    this.selectedFolderId = null;
    this.selectedTag = null;
    this.searchQuery = "";
    this.searchInputEl.value = "";
    this.renderFolders();
    await this.refreshNotes();
    await this.selectNote(noteId);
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
            <div class="notes-primary-actions">
              <button class="btn btn-primary btn-grow" id="btn-new-note">
                ${icons.plus(15)} <span>Nueva nota</span>
              </button>
              <button class="icon-btn-bordered" id="btn-open-templates" title="Crear nota desde plantilla">${icons.templates(15)}</button>
              <button class="icon-btn-bordered" id="btn-import-doc" title="Importar documento (.md, .txt, .html, .docx)">${icons.upload(15)}</button>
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
                <button class="icon-btn-xs" id="btn-batch-export" title="Exportar carpeta o todas las notas en lote">${icons.zipBox(13)}</button>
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
                <button class="icon-btn" id="btn-toggle-outline" title="Esquema del documento (Índice)">${icons.outline(15)}</button>
                <button class="icon-btn" id="btn-version-history" title="Historial de versiones">${icons.history(15)}</button>
                <button class="icon-btn" id="btn-pin-note" title="Fijar nota">${icons.pin(15)}</button>
                <button class="icon-btn" id="btn-toggle-find" title="Buscar y reemplazar (Ctrl+F)">${icons.search(15)}</button>
                <div class="dropdown-wrap">
                  <button class="icon-btn" id="btn-export-menu" title="Exportar, Guardar como, Plantilla e Imprimir">${icons.download(15)}</button>
                  <div class="dropdown-menu dropdown-menu-wide hidden" id="export-dropdown">
                    <div class="dd-menu-title">Exportación rápida (Documentos\\Minerva)</div>
                    <div class="quick-export-grid">
                      <button type="button" data-quick-export="docx">.docx</button>
                      <button type="button" data-quick-export="pdf">.pdf</button>
                      <button type="button" data-quick-export="odt">.odt</button>
                      <button type="button" data-quick-export="md">.md</button>
                      <button type="button" data-quick-export="html">.html</button>
                      <button type="button" data-quick-export="txt">.txt</button>
                    </div>
                    <div class="dd-divider"></div>
                    <div class="dd-menu-title">Guardar como...</div>
                    <button type="button" data-save-export="docx">Microsoft Word (.docx)</button>
                    <button type="button" data-save-export="odt">OpenDocument Text (.odt)</button>
                    <button type="button" data-save-export="pdf">PDF directo a archivo (.pdf)</button>
                    <button type="button" data-save-export="md">Markdown (.md)</button>
                    <button type="button" data-save-export="html">HTML autónomo (.html)</button>
                    <button type="button" data-save-export="txt">Texto plano (.txt)</button>
                    <div class="dd-divider"></div>
                    <button type="button" data-export-action="print">Imprimir (diálogo del sistema)</button>
                    <button type="button" data-export-action="save-template">Guardar esta nota como plantilla</button>
                    <button type="button" data-export-action="batch">Exportar varias notas (.zip)</button>
                    <button type="button" data-export-action="open-folder">Abrir carpeta de exportaciones</button>
                  </div>
                </div>
                <button class="icon-btn danger" id="btn-delete-note" title="Mover a la papelera">${icons.trash(15)}</button>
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

              <!-- Inline marks -->
              <div class="tb-group">
                <button class="tb-btn" data-cmd="bold" title="Negrita (Ctrl+B)">${icons.bold(14)}</button>
                <button class="tb-btn" data-cmd="italic" title="Cursiva (Ctrl+I)">${icons.italic(14)}</button>
                <button class="tb-btn" data-cmd="underline" title="Subrayado (Ctrl+U)">${icons.underline(14)}</button>
                <button class="tb-btn" data-cmd="strike" title="Tachado">${icons.strike(14)}</button>
                <button class="tb-btn" data-cmd="superscript" title="Superíndice (x²)">${icons.superscript(14)}</button>
                <button class="tb-btn" data-cmd="subscript" title="Subíndice (H₂O)">${icons.subscript(14)}</button>
                <button class="tb-btn" data-cmd="code" title="Código en línea">${icons.code(14)}</button>

                <!-- Text Case dropdown -->
                <div class="custom-dd-wrap">
                  <button class="tb-btn" id="btn-dd-case" title="Cambiar mayúsculas / minúsculas">${icons.caseChange(14)}</button>
                  <div class="custom-dd-menu hidden" id="menu-dd-case">
                    <div class="dd-menu-title">Mayúsculas y minúsculas</div>
                    <button class="custom-dd-item" data-case-mode="sentence"><span>Tipo oración</span></button>
                    <button class="custom-dd-item" data-case-mode="upper"><span>MAYÚSCULAS</span></button>
                    <button class="custom-dd-item" data-case-mode="lower"><span>minúsculas</span></button>
                    <button class="custom-dd-item" data-case-mode="title"><span>Tipo Título</span></button>
                  </div>
                </div>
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
                <button class="tb-btn" data-cmd="taskList" title="Lista de tareas (puedes agendarlas en el calendario)">${icons.taskList(15)}</button>
                <button class="tb-btn" data-cmd="outdent" title="Disminuir sangría (Shift+Tab)">${icons.outdent(14)}</button>
                <button class="tb-btn" data-cmd="indent" title="Aumentar sangría (Tab)">${icons.indent(14)}</button>
              </div>
              <span class="tb-sep"></span>

              <!-- Insert & Extras -->
              <div class="tb-group">
                <button class="tb-btn" data-cmd="blockquote" title="Cita">${icons.quote(14)}</button>
                <button class="tb-btn" data-cmd="codeBlock" title="Bloque de código con resaltado">${icons.codeBlock(14)}</button>
                <button class="tb-btn" data-cmd="hr" title="Línea divisoria">${icons.hr(14)}</button>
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
                <button class="tb-btn" data-cmd="clearFormat" title="Limpiar formato">${icons.clearFormat(14)}</button>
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
              <input id="replace-input" type="text" placeholder="Reemplazar por..." />
              <span class="find-count" id="find-count">0 coincidencias</span>
              <button class="btn btn-sm btn-ghost" id="btn-replace-one">Reemplazar</button>
              <button class="btn btn-sm btn-ghost" id="btn-replace-all">Reemplazar todo</button>
              <button class="icon-btn-xs" id="btn-close-find" title="Cerrar">${icons.close(14)}</button>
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
                <span class="statusbar-hint">Tip: escribe <code>/</code> para comandos o <code>[[</code> para enlazar notas</span>
              </div>
              <div class="statusbar-right">
                <button type="button" class="status-pill-btn" id="btn-page-width" title="Alternar ancho estándar / completo">
                  ${icons.pageWidth(13)} <span>Estándar</span>
                </button>
                <div class="zoom-control" title="Zoom del documento">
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
    this.outlineToggleBtnEl = this.root.querySelector("#btn-toggle-outline")!;
    this.outlinePanelEl = this.root.querySelector("#outline-panel")!;
    this.outlineListEl = this.root.querySelector("#outline-list")!;
    this.editorScrollWrapEl = this.root.querySelector("#editor-scroll-wrap")!;
    this.editorPaperEl = this.root.querySelector("#editor-paper")!;
    this.saveStatusEl = this.root.querySelector("#save-status")!;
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
        CodeBlockLowlight.configure({
          lowlight,
          defaultLanguage: "plaintext",
        }),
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
            "Comienza a escribir... Usa / para insertar bloques, [[ para enlazar notas o #etiquetas.",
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
                void this.openNoteById(targetId);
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

    // Outline toggle & scroll sync
    this.outlineToggleBtnEl.addEventListener("click", () => this.toggleOutline());
    this.root.querySelector("#btn-close-outline")!.addEventListener("click", () => this.toggleOutline(false));
    this.editorScrollWrapEl.addEventListener("scroll", () => {
      this.bubbleMenu?.hide();
      if (this.outlineOpen) this.highlightVisibleOutlineItem();
    });

    // Version history button
    this.root.querySelector("#btn-version-history")!.addEventListener("click", () => {
      void this.openVersionHistory();
    });

    // Clear tag filter
    this.root.querySelector("#btn-clear-tag")!.addEventListener("click", () => {
      this.selectedTag = null;
      this.renderTags();
      this.renderNotesList();
    });

    // Zoom & Page Width controls
    const setZoom = (next: number) => {
      this.editorZoom = Math.min(200, Math.max(75, next));
      this.syncZoomAndWidthDom();
      this.callbacks.onEditorPrefsChanged?.({ editorZoom: this.editorZoom });
    };
    this.root.querySelector("#btn-zoom-out")!.addEventListener("click", () => setZoom(this.editorZoom - 10));
    this.root.querySelector("#btn-zoom-in")!.addEventListener("click", () => setZoom(this.editorZoom + 10));
    this.root.querySelector("#btn-zoom-reset")!.addEventListener("click", () => setZoom(100));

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
      showStatusToast("Selecciona texto para aplicar el formato copiado (Esc para cancelar)", "info");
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

    this.root.querySelector("#btn-delete-note")!.addEventListener("click", async () => {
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
      this.activeNote = null;
      await api.deleteNote(toDelete);
      await this.refreshNotes();
      if (this.notes.length > 0) {
        await this.selectNote(this.notes[0].id);
      } else {
        this.updateEditorVisibility();
      }
      showStatusToast("Nota movida a la papelera", "info");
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
    const caseMenu = this.root.querySelector<HTMLElement>("#menu-dd-case")!;
    const lhMenu = this.root.querySelector<HTMLElement>("#menu-dd-lineheight")!;
    const textPop = this.root.querySelector<HTMLElement>("#text-color-popover")!;
    const hlPop = this.root.querySelector<HTMLElement>("#highlight-color-popover")!;
    const tablePop = this.root.querySelector<HTMLElement>("#table-popover")!;
    const exportMenu = this.root.querySelector<HTMLElement>("#export-dropdown")!;

    const allPopovers = [
      headingMenu,
      fontMenu,
      sizeMenu,
      caseMenu,
      lhMenu,
      textPop,
      hlPop,
      tablePop,
      exportMenu,
      this.statsPopoverEl,
    ];

    const closeAllPopovers = (except?: HTMLElement) => {
      allPopovers.forEach((p) => {
        if (p !== except) p.classList.add("hidden");
      });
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

    // Export dropdown
    this.root
      .querySelector("#btn-export-menu")!
      .addEventListener("click", (e) => togglePopover(exportMenu, e));
    exportMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      const quickBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-quick-export]");
      if (quickBtn) {
        exportMenu.classList.add("hidden");
        void this.quickExportActiveNote(quickBtn.dataset.quickExport as ExportFormat);
        return;
      }
      const saveBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-save-export]");
      if (saveBtn) {
        exportMenu.classList.add("hidden");
        void this.saveAsExportActiveNote(saveBtn.dataset.saveExport as ExportFormat);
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
      } else if (act === "save-template") {
        void this.saveActiveNoteAsTemplate();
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

    // Text Case menu
    this.root
      .querySelector("#btn-dd-case")!
      .addEventListener("click", (e) => togglePopover(caseMenu, e));
    caseMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.editor || this.activeNote?.deletedAt) return;
      const item = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-case-mode]");
      if (!item) return;
      const ok = applyTextCaseToSelection(this.editor, item.dataset.caseMode as TextCaseMode);
      caseMenu.classList.add("hidden");
      if (!ok) {
        showStatusToast("Selecciona primero el texto al que quieres cambiar mayúsculas/minúsculas", "info");
      }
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

    // Find & Replace
    this.root.querySelector("#btn-toggle-find")!.addEventListener("click", () => this.toggleFindBar());
    this.root.querySelector("#btn-close-find")!.addEventListener("click", () => {
      this.findBarEl.classList.add("hidden");
    });
    this.findInputEl.addEventListener("input", () => this.updateFindCount());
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
      if (!btn) return;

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
        case "hr":
          chain.setHorizontalRule().run();
          break;
        case "link":
          void this.openLinkPrompt();
          break;
        case "clearFormat":
          chain.unsetAllMarks().unsetLineHeight().unsetParagraphSpacing().clearNodes().run();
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

    document.addEventListener("click", () => closeAllPopovers());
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
            <button class="folder-del-btn" data-del-folder="${f.id}" title="Eliminar carpeta">×</button>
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
          <div class="note-card ${active ? "active" : ""} ${n.deletedAt ? "trashed-card" : ""}" data-note-id="${n.id}">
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

    this.notesListEl.querySelectorAll<HTMLElement>("[data-note-id]").forEach((card) => {
      card.addEventListener("click", () => {
        void this.selectNote(card.dataset.noteId!);
      });
    });
  }

  private async selectNote(id: string): Promise<void> {
    await this.flushPendingSave();
    this.disarmFormatPainter();
    this.bubbleMenu?.hide();
    this.triggerMenus?.hide();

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
    if (isTrashed) this.findBarEl.classList.add("hidden");

    this.editor?.setEditable(!isTrashed);
    this.editor?.commands.setContent(note.contentHtml || "<p></p>", false);
    this.isHydrating = false;

    this.syncSpellcheckDom();

    // Subtle paper enter transition
    this.editorPaperEl.classList.remove("paper-enter");
    void this.editorPaperEl.offsetWidth;
    this.editorPaperEl.classList.add("paper-enter");

    this.saveStatusEl.textContent = isTrashed ? "En papelera" : "Guardado";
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

  private async saveActiveNoteNow(): Promise<void> {
    if (!this.activeNote || !this.editor || this.activeNote.deletedAt) return;
    const html = this.editor.getHTML();
    const plain = this.editor.getText({ blockSeparator: " " }).trim();
    const updated = await api.updateNote({
      id: this.activeNote.id,
      folderId: this.activeNote.folderId,
      title: this.titleInputEl.value.trim() || "Sin título",
      contentHtml: html,
      contentPlain: plain,
      isPinned: this.activeNote.isPinned,
    });
    this.activeNote = updated;
    this.saveStatusEl.textContent = "Guardado";
    await this.maybeCreateAutoSnapshot(updated);
    await this.refreshNotes();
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

    setActive('[data-cmd="bold"]', ed.isActive("bold"));
    setActive('[data-cmd="italic"]', ed.isActive("italic"));
    setActive('[data-cmd="underline"]', ed.isActive("underline"));
    setActive('[data-cmd="strike"]', ed.isActive("strike"));
    setActive('[data-cmd="superscript"]', ed.isActive("superscript"));
    setActive('[data-cmd="subscript"]', ed.isActive("subscript"));
    setActive('[data-cmd="code"]', ed.isActive("code"));
    setActive('[data-cmd="codeBlock"]', ed.isActive("codeBlock"));
    setActive('[data-cmd="bulletList"]', ed.isActive("bulletList"));
    setActive('[data-cmd="orderedList"]', ed.isActive("orderedList"));
    setActive('[data-cmd="taskList"]', ed.isActive("taskList"));
    setActive('[data-cmd="blockquote"]', ed.isActive("blockquote"));
    setActive('[data-cmd="link"]', ed.isActive("link"));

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
    if (forceOpen) this.findBarEl.classList.remove("hidden");
    else this.findBarEl.classList.toggle("hidden");

    if (!this.findBarEl.classList.contains("hidden")) {
      this.findInputEl.focus();
      this.findInputEl.select();
      this.updateFindCount();
    }
  }

  private updateFindCount(): void {
    if (!this.editor) return;
    const term = this.findInputEl.value;
    if (!term) {
      this.findCountEl.textContent = "0 coincidencias";
      return;
    }
    const matches = this.findMatchesInDoc(term);
    this.findCountEl.textContent = `${matches.length} ${matches.length === 1 ? "coincidencia" : "coincidencias"}`;
  }

  private findMatchesInDoc(needle: string): Array<{ from: number; to: number }> {
    if (!this.editor || !needle) return [];
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "gi");
    const ranges: Array<{ from: number; to: number }> = [];

    this.editor.state.doc.descendants((node, pos) => {
      if (!node.isText || !node.text) return;
      regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(node.text)) !== null) {
        ranges.push({
          from: pos + match.index,
          to: pos + match.index + match[0].length,
        });
        if (match[0].length === 0) break;
      }
    });
    return ranges;
  }

  private performReplace(all: boolean): void {
    if (!this.editor || this.activeNote?.deletedAt) return;
    const needle = this.findInputEl.value;
    if (!needle) return;
    const replacement = this.replaceInputEl.value;
    const matches = this.findMatchesInDoc(needle);
    if (matches.length === 0) return;

    const tr = this.editor.state.tr;
    const targets = all ? [...matches].reverse() : [matches[0]];
    for (const range of targets) {
      tr.insertText(replacement, range.from, range.to);
    }
    this.editor.view.dispatch(tr);
    this.updateFindCount();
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
    if (!this.activeNote || !this.editor) return;
    await this.flushPendingSave();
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
    }
  }

  private async saveAsExportActiveNote(format: ExportFormat): Promise<void> {
    if (!this.activeNote || !this.editor) return;
    await this.flushPendingSave();
    try {
      const defaultDir = await api.getExportDir();
      const targetPath = await api.pickSaveExportPath(
        defaultDir,
        this.activeNote.title || "Nota",
        format
      );
      if (!targetPath) return;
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
