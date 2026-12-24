import { Editor } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import TextAlign from "@tiptap/extension-text-align";
import TextStyle from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import Highlight from "@tiptap/extension-highlight";
import FontFamily from "@tiptap/extension-font-family";
import Link from "@tiptap/extension-link";
import Table from "@tiptap/extension-table";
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
import { PaginationExtension, type PaginationInfo } from "./paginationExtension";
import { EditorTriggerMenus } from "./slashCommandMenu";
import { EditorBubbleMenu } from "./bubbleMenu";
import { TableFloatingBar } from "./tableFloatingBar";
import {
  CalloutBlock,
  CommentMark,
  EnhancedTableCell,
  EnhancedTableHeader,
  PageBreakNode,
  ParagraphIndent,
  SmartChipNode,
  TocBlock,
  ToggleBlock,
  TypographyShortcuts,
} from "./richDocumentExtensions";
import { openVersionHistoryModal } from "./historyModal";
import { openTemplatesGalleryModal } from "./templatesModal";
import {
  openGlobalSearchModal,
  openSymbolsPickerModal,
} from "./stage2Modals";
import {
  NoteAttachmentsController,
  promptEncryptPasswordDialog,
  promptPasswordConfirmDialog,
} from "./cryptoAndAttachmentsUi";
import { CommentsPanelController } from "./commentsController";
import { TabsSplitController } from "./tabsSplitController";
import {
  applyFormatStyle,
  applyTextCaseToSelection,
  captureFormatStyle,
  cleanRichWhitespace,
  computeDocumentStats,
  dedupeRichBlocks,
  duplicateRichBlockOrSelection,
  extractDocumentOutline,
  getChecklistProgress,
  manageChecklistItems,
  moveRichBlock,
  sortRichBlocks,
  type CopiedFormatStyle,
  type TextCaseMode,
} from "./editorHelpers";
import { PlainCodeEditor, getPlainLanguageBadge } from "./plainEditor";
import {
  computeSingleReplacement,
  DEFAULT_FIND_OPTIONS,
  plainTextToRichParagraphsHtml,
  plainTextToSafeHtml,
  sanitizeExternalPastedHtml,
  sanitizeNoteHtml,
  type FindOptions,
} from "./textOperations";
import { api } from "../api";
import type {
  AppSettings,
  DefaultNewNoteMode,
  ExportFormat,
  Folder,
  Note,
  NoteComment,
  NoteEditorMode,
  NoteSummary,
  NoteTemplate,
  ReminderEvent,
} from "../types";
import {
  escapeHtml,
  formatFullDateEs,
  formatRelativeDateEs,
  formatEventTimeEs,
  pad2,
  parseLocalIso,
} from "../utils/date";
import { summarizeNote } from "../utils/noteSummary";
import {
  batchExportDialog,
  confirmDialog,
  folderDialog,
  linkDialog,
  newNoteStyleDialog,
  saveTemplateDialog,
  showExportSuccessToast,
  showStatusToast,
  unsavedNoteDialog,
} from "../utils/dialogs";
import { NoteSaveQueue } from "./noteSaveQueue";
import { OverflowBar } from "./overflowBar";
import { icons } from "../utils/icons";

const lowlight = createLowlight(common);

const HEADING_STYLES = [
  { id: "p", label: "Texto normal", previewSize: "13.5px", previewWeight: "400" },
  { id: "h1", label: "Título 1", previewSize: "19px", previewWeight: "700" },
  { id: "h2", label: "Título 2", previewSize: "16px", previewWeight: "700" },
  { id: "h3", label: "Título 3", previewSize: "14px", previewWeight: "600" },
  { id: "h4", label: "Título 4", previewSize: "13px", previewWeight: "600" },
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

const COMPACT_PANE_WIDTH = 700;
// As in styles.css: A4 sheet, and the same sheet with the side margins of a narrow pane
const SHEET_WIDTH = 794;
const NARROW_SHEET_WIDTH = 706;

const TABLE_GRID_ROWS = 8;
const TABLE_GRID_COLS = 8;

export interface NotesViewCallbacks {
  onScheduleTask?: (taskText: string, noteId: string, noteTitle: string) => void;
  onGetEvents?: () => ReminderEvent[];
  onOpenEvent?: (eventId: string) => void;
  onEditorPrefsChanged?: (patch: {
    editorZoom?: number;
    editorWidthMode?: "standard" | "full";
    defaultNewNoteMode?: DefaultNewNoteMode;
  }) => void;
}

/** Everything needed to save a note, captured before the first await. */
interface NoteDraft {
  id: string;
  /** Null for notes that are not encrypted. */
  password: string | null;
  folderId: string | null;
  title: string;
  contentHtml: string;
  contentPlain: string;
  isPinned: boolean;
  editorMode: NoteEditorMode;
  plainLanguage: string;
  isLocked: boolean;
}

export class NotesView {
  private root: HTMLElement;
  private callbacks: NotesViewCallbacks;
  private folders: Folder[] = [];
  private notes: NoteSummary[] = [];
  private allActiveNotesCache: NoteSummary[] = [];
  private trashedNotes: NoteSummary[] = [];
  /** Saves shown so far: a list requested before one of them is out of date. */
  private shownSaves = 0;
  private viewingTrash = false;
  private selectedFolderId: string | null = null;
  private selectedTag: string | null = null;
  private activeNote: Note | null = null;
  private searchQuery = "";
  private editor: Editor | null = null;
  private plainEditor: PlainCodeEditor | null = null;
  private triggerMenus: EditorTriggerMenus | null = null;
  private bubbleMenu: EditorBubbleMenu | null = null;
  private tableBar: TableFloatingBar | null = null;
  private commentsCtrl!: CommentsPanelController;
  private tabsSplitCtrl!: TabsSplitController;
  private attachmentsCtrl!: NoteAttachmentsController;
  private readonly saves = new NoteSaveQueue<NoteDraft, Note>({
    capture: () => this.captureActiveNote(),
    write: (draft) => this.writeNoteDraft(draft),
    onSaved: (draft, updated, superseded) => this.onNoteSaved(draft, updated, superseded),
    onError: (err) => this.onNoteSaveFailed(err),
  });
  private leavePromise: Promise<boolean> | null = null;
  private selectSeq = 0;
  private searchTimer: number | null = null;
  private isHydrating = false;
  private isExporting = false;
  private exportMode: "quick" | "saveAs" = "quick";
  private sidebarCollapsed = false;
  private outlineOpen = false;
  private spellcheckEnabled = true;

  // Organization: sorting & combined filters
  private noteSortBy: "updated" | "created" | "title" | "mode" = "updated";
  private noteQuickFilter: "all" | "rich" | "plain" | "tasks" | "encrypted" = "all";

  // Encryption session state (in-memory only, auto-locks after 5 min inactivity)
  private unlockedPasswords = new Map<string, string>();
  private cryptoAutoLockTimer: number | null = null;
  private editorZoom = 100;
  private editorWidthMode: "standard" | "full" = "standard";
  private defaultNewNoteMode: DefaultNewNoteMode = "ask";

  // Find & replace state
  private findActiveIndex = 0;
  private findOptions: FindOptions = { ...DEFAULT_FIND_OPTIONS };

  // Format Painter state
  private copiedFormat: CopiedFormatStyle | null = null;
  private formatPainterArmed = false;

  private overflowBars: OverflowBar[] = [];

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
  private lockBannerEl!: HTMLElement;
  private encryptedBannerEl!: HTMLElement;
  private encryptedGateEl!: HTMLElement;
  private attachmentsStripEl!: HTMLElement;
  private tabsBarEl!: HTMLElement;
  private titleInputEl!: HTMLInputElement;
  private folderSelectEl!: HTMLSelectElement;
  private pinBtnEl!: HTMLButtonElement;
  private lockBtnEl!: HTMLButtonElement;
  private commentsBtnEl!: HTMLButtonElement;
  private commentsBadgeEl!: HTMLElement;
  private splitBtnEl!: HTMLButtonElement;
  private convertModeLabelEl!: HTMLElement;
  private encryptActionLabelEl!: HTMLElement;
  private exportMenuBtnEl!: HTMLButtonElement;
  private outlinePanelEl!: HTMLElement;
  private outlineListEl!: HTMLElement;
  private commentsPanelEl!: HTMLElement;
  private commentsListEl!: HTMLElement;
  private splitPaneEl!: HTMLElement;
  private splitSelectEl!: HTMLSelectElement;
  private splitBodyEl!: HTMLElement;
  private backlinksSectionEl!: HTMLElement;
  private backlinksListEl!: HTMLElement;
  private checklistPillEl!: HTMLButtonElement;
  private checklistMenuEl!: HTMLElement;
  private sortSelectEl!: HTMLSelectElement;
  private filterSelectEl!: HTMLSelectElement;
  private editorScrollWrapEl!: HTMLElement;
  private editorPaperEl!: HTMLElement;
  private plainHostEl!: HTMLElement;
  private saveStatusEl!: HTMLElement;
  private saveRetryBtnEl!: HTMLButtonElement;
  private formatPainterPillEl!: HTMLElement;
  private cursorPosEl!: HTMLElement;
  private pageIndicatorEl!: HTMLElement;
  private pageInfo: PaginationInfo = { enabled: true, currentPage: 1, totalPages: 1 };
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
  private findCaseBtnEl!: HTMLButtonElement;
  private findWordBtnEl!: HTMLButtonElement;
  private findRegexBtnEl!: HTMLButtonElement;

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
    this.defaultNewNoteMode =
      settings.defaultNewNoteMode === "rich" || settings.defaultNewNoteMode === "plain"
        ? settings.defaultNewNoteMode
        : "ask";
    this.syncSpellcheckDom();
    this.syncZoomAndWidthDom();
  }

  public adjustZoom(deltaOrReset: number | "reset"): void {
    const next = deltaOrReset === "reset" ? 100 : this.editorZoom + deltaOrReset;
    this.editorZoom = Math.min(200, Math.max(75, next));
    this.syncZoomAndWidthDom();
    this.callbacks.onEditorPrefsChanged?.({ editorZoom: this.editorZoom });
  }

  private isActiveNoteUnlocked(): boolean {
    if (!this.activeNote) return false;
    if (!this.activeNote.isEncrypted) return true;
    return this.unlockedPasswords.has(this.activeNote.id);
  }

  private isActiveNoteEditable(): boolean {
    return Boolean(
      this.activeNote &&
        !this.activeNote.deletedAt &&
        !this.activeNote.isLocked &&
        this.isActiveNoteUnlocked()
    );
  }

  private isActiveNotePlain(): boolean {
    return this.activeNote?.editorMode === "plain";
  }

  public async forceSaveWithSnapshot(): Promise<void> {
    if (!this.isActiveNoteEditable()) return;
    this.saves.markDirty(true);
    const ok = await this.saves.flush();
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
        this.closeActiveNote();
        this.updateEditorVisibility();
      }
    }
  }

  /** Saves pending edits and waits for the write in progress. False if they could not be saved. */
  public flushPendingSave(): Promise<boolean> {
    return this.saves.flush();
  }

  /**
   * Must resolve true before the open note is replaced or closed. If its edits can't be saved,
   * the user decides whether to retry, copy the text or discard it. `onBlocked` runs before asking.
   */
  public confirmLeaveActiveNote(onBlocked?: () => void): Promise<boolean> {
    if (this.leavePromise) onBlocked?.();
    this.leavePromise ??= this.runLeaveFlow(onBlocked).finally(() => {
      this.leavePromise = null;
    });
    return this.leavePromise;
  }

  private async runLeaveFlow(onBlocked?: () => void): Promise<boolean> {
    while (!(await this.saves.flush())) {
      onBlocked?.();
      const choice = await unsavedNoteDialog(this.titleInputEl.value.trim() || "Sin título");
      if (choice === "discard") {
        this.saves.reset();
        return true;
      }
      if (choice === "copy") {
        await this.copyActiveNoteText();
        return false;
      }
      if (choice !== "retry") return false;
    }
    return true;
  }

  private async copyActiveNoteText(): Promise<void> {
    const text = this.isActiveNotePlain()
      ? (this.plainEditor?.getText() ?? "")
      : (this.editor?.getText({ blockSeparator: "\n" }) ?? "");
    try {
      await navigator.clipboard.writeText(text);
      showStatusToast("Texto de la nota copiado al portapapeles", "success");
    } catch (err) {
      showStatusToast(`No se pudo copiar el texto: ${err}`, "error");
    }
  }

  private closeActiveNote(): void {
    this.saves.reset();
    this.activeNote = null;
  }

  public async createNewNote(
    template?: NoteTemplate,
    forcedMode?: NoteEditorMode
  ): Promise<void> {
    const isBlank = !template || template.id === "tpl-blank";
    let mode: NoteEditorMode = forcedMode ?? "rich";
    let plainLanguage = "plaintext";

    if (isBlank && !forcedMode) {
      if (this.defaultNewNoteMode === "ask") {
        const choice = await newNoteStyleDialog();
        if (!choice) return;
        mode = choice.mode;
        plainLanguage = choice.plainLanguage;
        if (choice.remember) {
          this.defaultNewNoteMode = choice.mode;
          this.callbacks.onEditorPrefsChanged?.({ defaultNewNoteMode: choice.mode });
          showStatusToast(
            `Preferencia guardada: crear notas en ${mode === "plain" ? "Estilo Básico" : "Estilo Completo"}`,
            "info"
          );
        }
      } else {
        mode = this.defaultNewNoteMode;
      }
    }
    if (!(await this.confirmLeaveActiveNote())) return;

    if (this.viewingTrash) {
      this.viewingTrash = false;
      this.renderFolders();
    }
    this.selectedTag = null;

    const title = isBlank
      ? mode === "plain"
        ? "Nueva nota de texto"
        : "Nueva nota"
      : template!.name;
    const html =
      mode === "plain"
        ? plainTextToSafeHtml("", plainLanguage)
        : isBlank
          ? "<p></p>"
          : template!.contentHtml;
    const plain =
      mode === "plain" || isBlank
        ? ""
        : html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

    const note = await api.createNote({
      folderId: this.selectedFolderId,
      title,
      contentHtml: html,
      contentPlain: plain,
      editorMode: mode,
      plainLanguage,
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
    const timeLabel = formatEventTimeEs(ev);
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
    if (!(await this.flushPendingSave())) return;
    await openVersionHistoryModal(this.activeNote, async (restored) => {
      this.saves.reset();
      await this.refreshNotes();
      await this.selectNote(restored.id);
    });
  }

  public async openImportDocumentDialog(): Promise<void> {
    try {
      const picked = await api.pickImportDocumentPath();
      if (!picked) return;
      const imported = await api.importDocumentFile(picked);
      if (!(await this.confirmLeaveActiveNote())) return;
      if (this.viewingTrash) {
        this.viewingTrash = false;
        this.renderFolders();
      }
      this.selectedTag = null;
      const created = await api.createNote({
        folderId: this.selectedFolderId,
        title: imported.title || "Documento importado",
        contentHtml: sanitizeNoteHtml(imported.contentHtml),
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
    showStatusToast("Exportando las notas. Puedes seguir usando Minerva.", "info");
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
    if (this.isActiveNotePlain() && force !== false) {
      showStatusToast("El esquema está disponible en notas de Estilo Completo", "info");
      return;
    }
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

    if (!(await this.confirmLeaveActiveNote())) return;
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
    if (!(await this.confirmLeaveActiveNote())) return;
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

  public getAllNotes(): NoteSummary[] {
    return this.allActiveNotesCache.length > 0 ? this.allActiveNotesCache : this.notes;
  }

  public getAllFolders(): Folder[] {
    return this.folders;
  }

  public toggleSidebar(forceState?: boolean): void {
    this.sidebarCollapsed =
      forceState !== undefined ? forceState : !this.sidebarCollapsed;
    this.applySidebarState();
    this.initPaneResizers();
    try {
      localStorage.setItem("minerva.notesSidebarCollapsed", String(this.sidebarCollapsed));
    } catch {
      // ignore storage errors
    }
  }

  public isSidebarCollapsed(): boolean {
    return this.sidebarCollapsed;
  }

  private initPaneResizers(): void {
    // 1. Notes Sidebar Resizer
    const sidebarEl = this.root.querySelector<HTMLElement>(".notes-sidebar");
    const sbResizer = this.root.querySelector<HTMLElement>("#notes-sidebar-resizer");
    if (sidebarEl && sbResizer) {
      try {
        const saved = parseInt(localStorage.getItem("minerva.notesSidebarWidth") || "", 10);
        if (!Number.isNaN(saved) && saved >= 240 && saved <= 520) {
          sidebarEl.style.setProperty("--notes-sidebar-width", `${saved}px`);
        }
      } catch {
        // ignore
      }

      sbResizer.addEventListener("dblclick", () => {
        sidebarEl.style.removeProperty("--notes-sidebar-width");
        try {
          localStorage.removeItem("minerva.notesSidebarWidth");
        } catch {
          // ignore
        }
      });

      sbResizer.addEventListener("pointerdown", (e) => {
        if (this.sidebarCollapsed) return;
        e.preventDefault();
        sbResizer.classList.add("is-dragging");
        document.body.classList.add("is-resizing-col");
        const startX = e.clientX;
        const startW = sidebarEl.getBoundingClientRect().width;

        const onMove = (ev: PointerEvent) => {
          const next = Math.round(Math.max(240, Math.min(520, startW + (ev.clientX - startX))));
          sidebarEl.style.setProperty("--notes-sidebar-width", `${next}px`);
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          sbResizer.classList.remove("is-dragging");
          document.body.classList.remove("is-resizing-col");
          const finalW = Math.round(sidebarEl.getBoundingClientRect().width);
          try {
            localStorage.setItem("minerva.notesSidebarWidth", String(finalW));
          } catch {
            // ignore
          }
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });
    }

    // 2. Split View Resizer (ideal for ultrawide 50/50 or custom split)
    const splitResizer = this.root.querySelector<HTMLElement>("#split-pane-resizer");
    if (splitResizer && this.splitPaneEl) {
      try {
        const savedSplit = parseInt(localStorage.getItem("minerva.splitPaneWidth") || "", 10);
        if (!Number.isNaN(savedSplit) && savedSplit >= 300 && savedSplit <= 1600) {
          this.splitPaneEl.style.setProperty("--split-pane-width", `${savedSplit}px`);
        }
      } catch {
        // ignore
      }

      splitResizer.addEventListener("dblclick", () => {
        this.splitPaneEl.style.removeProperty("--split-pane-width");
        try {
          localStorage.removeItem("minerva.splitPaneWidth");
        } catch {
          // ignore
        }
      });

      splitResizer.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        splitResizer.classList.add("is-dragging");
        document.body.classList.add("is-resizing-col");
        const startX = e.clientX;
        const startW = this.splitPaneEl.getBoundingClientRect().width;
        const bodyRowW =
          this.splitPaneEl.parentElement?.getBoundingClientRect().width ?? window.innerWidth;
        const maxW = Math.max(420, Math.round(bodyRowW * 0.65));

        const onMove = (ev: PointerEvent) => {
          const next = Math.round(Math.max(300, Math.min(maxW, startW - (ev.clientX - startX))));
          this.splitPaneEl.style.setProperty("--split-pane-width", `${next}px`);
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          splitResizer.classList.remove("is-dragging");
          document.body.classList.remove("is-resizing-col");
          const finalW = Math.round(this.splitPaneEl.getBoundingClientRect().width);
          try {
            localStorage.setItem("minerva.splitPaneWidth", String(finalW));
          } catch {
            // ignore
          }
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });
    }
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
    this.plainEditor?.setSpellcheck(this.spellcheckEnabled);
  }

  private syncZoomAndWidthDom(): void {
    if (!this.editorPaperEl) return;
    const isFull = this.editorWidthMode === "full";
    const isPaginated = !isFull;
    this.editorPaperEl.classList.toggle("width-full", isFull);
    this.editorPaperEl.classList.toggle("is-paginated", isPaginated);
    this.editorPaperEl.style.setProperty("--editor-zoom", String(this.editorZoom / 100));
    this.editor?.commands.setPaginationEnabled(isPaginated);
    if (this.plainHostEl) {
      this.plainHostEl.style.setProperty("--editor-zoom", String(this.editorZoom / 100));
    }
    if (this.zoomLabelEl) {
      this.zoomLabelEl.textContent = `${this.editorZoom}%`;
    }
    if (this.widthToggleBtnEl) {
      this.widthToggleBtnEl.classList.toggle("active", isFull);
      this.widthToggleBtnEl.title = isFull
        ? "Cambiar a vista paginada (hojas A4)"
        : "Cambiar a vista continua sin páginas (ancho completo)";
      this.widthToggleBtnEl.innerHTML = `${icons.pageWidth(13)} <span>${isFull ? "Sin páginas" : "Paginado A4"}</span>`;
    }
    this.fitPaneWidth();
    this.updateRichPageIndicator();
  }

  /** Adapts the bars and the sheet to a narrow pane: small window, wide sidebar or split view. */
  private fitPaneWidth(): void {
    if (this.editorPaneEl.clientWidth === 0) return;
    const compact = this.editorPaneEl.clientWidth < COMPACT_PANE_WIDTH;
    if (compact !== this.editorPaneEl.classList.contains("is-compact")) {
      this.editorPaneEl.classList.toggle("is-compact", compact);
      this.overflowBars.forEach((bar) => bar.refresh());
    }

    const available = this.editorScrollWrapEl.clientWidth;
    if (available === 0) return;
    const narrow = available < SHEET_WIDTH + 2 * 36;
    const fit = narrow ? Math.min(1, (available - 2 * 12) / NARROW_SHEET_WIDTH) : 1;
    this.editorScrollWrapEl.classList.toggle("is-narrow", narrow);
    this.editorPaperEl.style.setProperty("--sheet-fit", this.editorWidthMode === "full" ? "1" : fit.toFixed(3));
  }

  private updateRichPageIndicator(): void {
    if (!this.pageIndicatorEl) return;
    const isPlain = this.isActiveNotePlain();
    const isLockedEncrypted = Boolean(this.activeNote?.isEncrypted && !this.isActiveNoteUnlocked());
    const show = Boolean(
      this.activeNote &&
        !isPlain &&
        !isLockedEncrypted &&
        this.editorWidthMode !== "full" &&
        this.pageInfo.enabled
    );
    this.pageIndicatorEl.classList.toggle("hidden", !show);
    if (show) {
      this.pageIndicatorEl.textContent = `Pág. ${this.pageInfo.currentPage} / ${this.pageInfo.totalPages}`;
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
            <div class="search-row">
              <div class="search-box">
                <span class="search-icon">${icons.search(15)}</span>
                <input id="notes-search-input" type="search" placeholder="Buscar notas o #etiquetas..." autocomplete="off" />
              </div>
              <button type="button" class="icon-btn search-global-btn" id="btn-global-search" title="Búsqueda global con extractos (Ctrl+Shift+F)" aria-label="Búsqueda global">${icons.searchAll(16)}</button>
            </div>
          </div>

          <div class="folders-section">
            <div class="section-header-row">
              <span class="section-label">Carpetas</span>
              <div class="section-row-actions">
                <button class="icon-btn-xs" id="btn-batch-export" title="Exportar varias notas en lote (.zip)">${icons.zipBox(15)}</button>
                <button class="icon-btn-xs" id="btn-add-folder" title="Crear carpeta">${icons.plus(16)}</button>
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
            <div class="notes-filter-bar" id="notes-filter-bar">
              <select id="notes-sort-select" class="select-compact-xs" title="Ordenar lista de notas" aria-label="Ordenar lista de notas">
                <option value="updated">Recientes</option>
                <option value="created">Creación</option>
                <option value="title">Título A–Z</option>
                <option value="mode">Por estilo</option>
              </select>
              <select id="notes-filter-select" class="select-compact-xs" title="Filtrar notas" aria-label="Filtrar notas">
                <option value="all">Todas</option>
                <option value="rich">Completo</option>
                <option value="plain">Básico</option>
                <option value="tasks">Con tareas</option>
                <option value="encrypted">Cifradas</option>
              </select>
            </div>
            <div class="notes-list" id="notes-list"></div>
          </div>

          <div class="notes-sidebar-footer">
            <button class="trash-toggle-btn" id="btn-toggle-trash">
              <span class="trash-toggle-label">${icons.trash(15)} <span>Papelera</span></span>
              <span class="trash-count" id="trash-count-badge">0</span>
            </button>
          </div>
        </aside>

        <div class="pane-resizer" id="notes-sidebar-resizer" role="separator" aria-orientation="vertical" title="Arrastra para ajustar el ancho del panel de notas (doble clic para restablecer)"></div>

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
            <div class="notes-tabs-bar hidden" id="notes-tabs-bar" role="group" aria-label="Notas abiertas"></div>

            <div class="trash-banner hidden" id="trash-banner">
              <span>Esta nota está en la papelera (solo lectura).</span>
              <div class="trash-banner-actions">
                <button class="btn btn-sm btn-primary" id="btn-restore-note">Restaurar</button>
                <button class="btn btn-sm btn-danger" id="btn-purge-note">Eliminar definitivamente</button>
              </div>
            </div>

            <div class="lock-banner hidden" id="lock-banner">
              <span>${icons.lock(14)} Esta nota está bloqueada en modo solo lectura para evitar ediciones accidentales.</span>
              <button class="btn btn-sm btn-ghost" id="btn-unlock-note">Desbloquear edición</button>
            </div>

            <div class="encrypted-banner hidden" id="encrypted-banner">
              <span>${icons.shieldLock(14)} Nota cifrada desbloqueada en esta sesión (se bloqueará automáticamente tras 5 min de inactividad).</span>
              <div class="trash-banner-actions">
                <button class="btn btn-sm btn-ghost" id="btn-relock-encrypted">Bloquear ahora</button>
                <button class="btn btn-sm btn-danger-ghost" id="btn-remove-encryption">Quitar cifrado</button>
              </div>
            </div>

            <div class="editor-topbar">
              <button class="icon-btn sidebar-toggle-btn" data-toggle-notes-sidebar title="Ocultar panel de notas (Ctrl+\\)">${icons.panelLeft(16)}</button>
              <input id="note-title-input" class="note-title-input" type="text" placeholder="Sin título..." aria-label="Título de la nota" lang="es" />
              <div class="editor-topbar-actions">
                <select id="note-folder-select" class="select-compact" title="Carpeta" aria-label="Carpeta"></select>
                <button class="icon-btn" id="btn-pin-note" title="Fijar nota">${icons.pin(16)}</button>
                <button class="icon-btn" id="btn-lock-note" title="Bloquear en modo solo lectura">${icons.unlock(16)}</button>
                <button class="icon-btn btn-icon-badge" id="btn-toggle-comments" title="Comentarios marginales de la nota">
                  ${icons.messageSquare(16)}
                  <span class="mini-count-badge hidden" id="comments-count-badge">0</span>
                </button>
                <button class="icon-btn" id="btn-toggle-split" title="Vista dividida lado a lado (Split View)">${icons.columns(16)}</button>
                <button class="icon-btn" id="btn-toggle-find" title="Buscar y reemplazar (Ctrl+F)">${icons.search(16)}</button>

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
                    <div class="topbar-overflow is-empty" id="topbar-overflow"></div>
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
                    <button type="button" class="dd-icon-row" data-note-more="attach-file">
                      <span class="dd-row-left">${icons.paperclip(14)} <span>Adjuntar archivo (PDF, ZIP, etc.)</span></span>
                    </button>
                    <button type="button" class="dd-icon-row" data-note-more="encrypt-toggle">
                      <span class="dd-row-left">${icons.shieldLock(14)} <span id="more-encrypt-label">Cifrar con contraseña</span></span>
                    </button>
                    <button type="button" class="dd-icon-row" data-note-more="convert-mode">
                      <span class="dd-row-left">${icons.switchMode(14)} <span id="more-convert-mode-label">Convertir a Estilo Básico</span></span>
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
                <button class="tb-btn" id="btn-format-painter" title="Copiar formato (Ctrl+Alt+C / Ctrl+Alt+V)">${icons.formatPainter(14)}</button>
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

              </div>
              <div class="tb-group">
                <!-- Groups that don't fit in the window -->
                <div class="custom-dd-wrap">
                  <button class="tb-btn hidden" id="btn-toolbar-overflow" title="Mostrar las herramientas que no caben">${icons.chevronsRight(15)}</button>
                  <div class="custom-dd-menu custom-dd-right tb-overflow-panel hidden" id="toolbar-overflow"></div>
                </div>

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
                    <button type="button" class="custom-dd-item" data-more-cmd="callout">
                      <span class="dd-row-left">${icons.info(14)} <span>Bloque de aviso (Callout)</span></span>
                    </button>
                    <button type="button" class="custom-dd-item" data-more-cmd="toggle">
                      <span class="dd-row-left">${icons.chevronRightSm(14)} <span>Sección desplegable (Toggle)</span></span>
                    </button>
                    <button type="button" class="custom-dd-item" data-more-cmd="toc">
                      <span class="dd-row-left">${icons.outline(14)} <span>Tabla de contenidos (TOC)</span></span>
                    </button>
                    <button type="button" class="custom-dd-item" data-more-cmd="pageBreak">
                      <span class="dd-row-left">${icons.pageBreak(14)} <span>Salto de página</span></span>
                    </button>
                    <button type="button" class="custom-dd-item" data-more-cmd="symbol">
                      <span class="dd-row-left"><span style="font-weight:700;width:14px;text-align:center">Ω</span> <span>Insertar símbolo especial</span></span>
                    </button>
                    <div class="dd-divider"></div>
                    <div class="dd-menu-title">Mayúsculas y minúsculas</div>
                    <button type="button" class="custom-dd-item" data-case-mode="sentence"><span>Tipo oración</span></button>
                    <button type="button" class="custom-dd-item" data-case-mode="upper"><span>MAYÚSCULAS</span></button>
                    <button type="button" class="custom-dd-item" data-case-mode="lower"><span>minúsculas</span></button>
                    <button type="button" class="custom-dd-item" data-case-mode="title"><span>Tipo Título</span></button>
                    <div class="dd-divider"></div>
                    <div class="dd-menu-title">Líneas y bloques</div>
                    <button type="button" class="custom-dd-item" data-rich-line-op="moveUp">
                      <span class="dd-row-left">${icons.arrowUp(13)} <span>Mover bloque arriba (Alt+↑)</span></span>
                    </button>
                    <button type="button" class="custom-dd-item" data-rich-line-op="moveDown">
                      <span class="dd-row-left">${icons.arrowDown(13)} <span>Mover bloque abajo (Alt+↓)</span></span>
                    </button>
                    <button type="button" class="custom-dd-item" data-rich-line-op="duplicate">
                      <span class="dd-row-left">${icons.copy(13)} <span>Duplicar bloque (Ctrl+D)</span></span>
                    </button>
                    <button type="button" class="custom-dd-item" data-rich-line-op="sortAsc">
                      <span class="dd-row-left">${icons.sortAsc(13)} <span>Ordenar lista / selección (A → Z)</span></span>
                    </button>
                    <button type="button" class="custom-dd-item" data-rich-line-op="sortDesc">
                      <span class="dd-row-left">${icons.sortAsc(13)} <span>Ordenar lista / selección (Z → A)</span></span>
                    </button>
                    <button type="button" class="custom-dd-item" data-rich-line-op="dedupe">
                      <span class="dd-row-left">${icons.clearFormat(13)} <span>Eliminar bloques duplicados</span></span>
                    </button>
                    <button type="button" class="custom-dd-item" data-rich-line-op="cleanWs">
                      <span class="dd-row-left">${icons.pilcrow(13)} <span>Limpiar saltos vacíos sobrantes</span></span>
                    </button>
                    <div class="dd-divider"></div>
                    <button type="button" class="custom-dd-item" data-more-cmd="pastePlain">
                      <span class="dd-row-left">${icons.clipboardPlain(14)} <span>Pegar sin formato (Ctrl+Shift+V)</span></span>
                    </button>
                    <button type="button" class="custom-dd-item dd-muted-item" data-more-cmd="clearFormat">
                      <span class="dd-row-left">${icons.clearFormat(14)} <span>Limpiar formato</span></span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div class="attachments-strip hidden" id="attachments-strip">
              <span class="attachments-strip-label">${icons.paperclip(12)} Adjuntos:</span>
              <div class="attachments-list" id="attachments-list"></div>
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
              <div class="find-options-group" role="group" aria-label="Opciones de búsqueda">
                <button type="button" class="find-opt-btn" id="btn-find-case" title="Distinguir mayúsculas y minúsculas (Aa)">Aa</button>
                <button type="button" class="find-opt-btn" id="btn-find-word" title="Coincidir palabra completa">\b</button>
                <button type="button" class="find-opt-btn" id="btn-find-regex" title="Usar expresión regular (Regex)">.*</button>
              </div>
              <div class="find-nav-group">
                <button type="button" class="icon-btn-xs" id="btn-find-prev" title="Coincidencia anterior (Shift+Enter)">${icons.chevronUp(15)}</button>
                <button type="button" class="icon-btn-xs" id="btn-find-next" title="Siguiente coincidencia (Enter)">${icons.chevronDown(15)}</button>
              </div>
              <span class="find-count" id="find-count">0 coincidencias</span>
              <input id="replace-input" type="text" placeholder="Reemplazar por..." />
              <button type="button" class="btn btn-sm btn-ghost" id="btn-replace-one">Reemplazar</button>
              <button type="button" class="btn btn-sm btn-ghost" id="btn-replace-all">Todos</button>
              <button type="button" class="icon-btn-xs" id="btn-close-find" title="Cerrar (Esc)" aria-label="Cerrar">${icons.close(16)}</button>
            </div>

            <div class="editor-body-row">
              <aside class="outline-panel hidden" id="outline-panel">
                <div class="outline-header">
                  <span>Esquema</span>
                  <button type="button" class="icon-btn-xs" id="btn-close-outline" title="Cerrar esquema">${icons.close(15)}</button>
                </div>
                <div class="outline-list" id="outline-list"></div>
              </aside>

              <div class="editor-scroll-wrap" id="editor-scroll-wrap">
                <div class="editor-paper" id="editor-paper">
                  <div id="tiptap-editor-mount"></div>
                </div>
                <div class="backlinks-section hidden" id="backlinks-section">
                  <div class="backlinks-head">${icons.link(14)} <span id="backlinks-heading">Enlazado desde</span></div>
                  <div class="backlinks-list" id="backlinks-list"></div>
                </div>
              </div>

              <div class="plain-editor-host hidden" id="plain-editor-host"></div>

              <div class="encrypted-gate hidden" id="encrypted-gate">
                <div class="encrypted-gate-card">
                  <div class="empty-icon-ring">${icons.shieldLock(28)}</div>
                  <h3>Nota protegida con contraseña</h3>
                  <p>Esta nota está cifrada localmente con <strong>Argon2id + AES-256-GCM</strong>. Introduce tu contraseña para verla o editarla.</p>
                  <form class="encrypted-gate-form" id="encrypted-gate-form">
                    <input id="encrypted-gate-input" type="password" required placeholder="Introduce la contraseña..." autocomplete="current-password" />
                    <button type="submit" class="btn btn-primary">Desbloquear</button>
                  </form>
                  <div class="inline-form-error hidden" id="encrypted-gate-error"></div>
                </div>
              </div>

              <div class="pane-resizer hidden" id="split-pane-resizer" role="separator" aria-orientation="vertical" title="Arrastra para redimensionar la vista dividida (doble clic para 50/50)"></div>

              <aside class="split-pane hidden" id="split-pane" aria-label="Vista dividida">
                <div class="split-pane-head">
                  <select id="split-note-select" class="select-compact split-note-select" title="Elegir nota de referencia"></select>
                  <button type="button" class="icon-btn-xs" id="btn-split-swap" title="Abrir esta nota en el editor principal">${icons.switchMode(15)}</button>
                  <button type="button" class="icon-btn-xs" id="btn-split-close" title="Cerrar vista dividida">${icons.close(16)}</button>
                </div>
                <div class="split-pane-body" id="split-pane-body"></div>
              </aside>

              <aside class="comments-panel hidden" id="comments-panel" aria-label="Comentarios marginales">
                <div class="comments-header">
                  <span>Comentarios</span>
                  <div class="comments-header-actions">
                    <button type="button" class="btn-link" id="btn-add-comment-panel">+ Nuevo</button>
                    <button type="button" class="icon-btn-xs" id="btn-close-comments" title="Cerrar comentarios">${icons.close(15)}</button>
                  </div>
                </div>
                <div class="comments-filter-bar">
                  <button type="button" class="cmt-filter-btn active" data-cmt-filter="open">Pendientes</button>
                  <button type="button" class="cmt-filter-btn" data-cmt-filter="all">Todos</button>
                </div>
                <div class="comments-list" id="comments-list"></div>
              </aside>
            </div>

            <div class="editor-statusbar">
              <div class="statusbar-left">
                <span id="save-status" class="save-status">Guardado</span>
                <button type="button" id="btn-save-retry" class="save-retry-btn hidden">Reintentar</button>
                <span id="format-painter-pill" class="format-painter-pill hidden">
                  ${icons.formatPainter(14)} <span>Brocha activa · selecciona texto</span>
                  <button type="button" id="btn-cancel-fp" class="fp-cancel-btn" title="Cancelar (Esc)">${icons.close(13)}</button>
                </span>
                <div class="stats-popover-wrap">
                  <button type="button" id="btn-checklist-progress" class="status-pill-btn checklist-pill hidden" title="Progreso y acciones de checklist">0/0 tareas</button>
                  <div class="stats-popover checklist-popover hidden" id="checklist-popover">
                    <div class="dd-menu-title">Lista de tareas</div>
                    <button type="button" class="custom-dd-item" data-chk-act="moveBottom"><span>Mover completadas al final</span></button>
                    <button type="button" class="custom-dd-item dd-muted-item" data-chk-act="removeCompleted"><span>Eliminar tareas completadas</span></button>
                  </div>
                </div>
              </div>
              <div class="statusbar-right">
                <span id="plain-cursor-pos" class="status-pill-static hidden">Ln 1, Col 1</span>
                <span id="rich-page-indicator" class="status-pill-static hidden" title="Página actual del documento (formato A4)">Pág. 1 / 1</span>
                <button type="button" class="status-pill-btn" id="btn-page-width" title="Alternar vista paginada A4 / sin páginas">
                  ${icons.pageWidth(13)} <span>Paginado A4</span>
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
    this.lockBannerEl = this.root.querySelector("#lock-banner")!;
    this.encryptedBannerEl = this.root.querySelector("#encrypted-banner")!;
    this.encryptedGateEl = this.root.querySelector("#encrypted-gate")!;
    this.attachmentsStripEl = this.root.querySelector("#attachments-strip")!;
    this.tabsBarEl = this.root.querySelector("#notes-tabs-bar")!;
    this.titleInputEl = this.root.querySelector("#note-title-input")!;
    this.folderSelectEl = this.root.querySelector("#note-folder-select")!;
    this.pinBtnEl = this.root.querySelector("#btn-pin-note")!;
    this.lockBtnEl = this.root.querySelector("#btn-lock-note")!;
    this.commentsBtnEl = this.root.querySelector("#btn-toggle-comments")!;
    this.commentsBadgeEl = this.root.querySelector("#comments-count-badge")!;
    this.splitBtnEl = this.root.querySelector("#btn-toggle-split")!;
    this.convertModeLabelEl = this.root.querySelector("#more-convert-mode-label")!;
    this.encryptActionLabelEl = this.root.querySelector("#more-encrypt-label")!;
    this.exportMenuBtnEl = this.root.querySelector("#btn-export-menu")!;
    this.outlinePanelEl = this.root.querySelector("#outline-panel")!;
    this.outlineListEl = this.root.querySelector("#outline-list")!;
    this.commentsPanelEl = this.root.querySelector("#comments-panel")!;
    this.commentsListEl = this.root.querySelector("#comments-list")!;
    this.splitPaneEl = this.root.querySelector("#split-pane")!;
    this.splitSelectEl = this.root.querySelector("#split-note-select")!;
    this.splitBodyEl = this.root.querySelector("#split-pane-body")!;
    this.backlinksSectionEl = this.root.querySelector("#backlinks-section")!;
    this.backlinksListEl = this.root.querySelector("#backlinks-list")!;
    this.checklistPillEl = this.root.querySelector("#btn-checklist-progress")!;
    this.checklistMenuEl = this.root.querySelector("#checklist-popover")!;
    this.sortSelectEl = this.root.querySelector("#notes-sort-select")!;
    this.filterSelectEl = this.root.querySelector("#notes-filter-select")!;
    this.editorScrollWrapEl = this.root.querySelector("#editor-scroll-wrap")!;
    this.editorPaperEl = this.root.querySelector("#editor-paper")!;
    this.plainHostEl = this.root.querySelector("#plain-editor-host")!;
    this.saveStatusEl = this.root.querySelector("#save-status")!;
    this.saveRetryBtnEl = this.root.querySelector("#btn-save-retry")!;
    this.formatPainterPillEl = this.root.querySelector("#format-painter-pill")!;
    this.cursorPosEl = this.root.querySelector("#plain-cursor-pos")!;
    this.pageIndicatorEl = this.root.querySelector("#rich-page-indicator")!;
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
    this.findCaseBtnEl = this.root.querySelector("#btn-find-case")!;
    this.findWordBtnEl = this.root.querySelector("#btn-find-word")!;
    this.findRegexBtnEl = this.root.querySelector("#btn-find-regex")!;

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
          heading: { levels: [1, 2, 3, 4, 5, 6] },
          codeBlock: false,
        }),
        CodeBlockWithLanguage.configure({
          lowlight,
          defaultLanguage: "plaintext",
        }),
        FindHighlight,
        PaginationExtension.configure({
          enabled: this.editorWidthMode !== "full",
          onPaginationChange: (info) => {
            this.pageInfo = info;
            this.updateRichPageIndicator();
          },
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
        ParagraphIndent,
        CalloutBlock,
        ToggleBlock,
        PageBreakNode,
        TocBlock,
        CommentMark,
        SmartChipNode,
        TypographyShortcuts,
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
        EnhancedTableHeader,
        EnhancedTableCell,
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
            "Comienza a escribir... Usa / para bloques, @ para fechas/eventos, [[ para enlazar notas o #etiquetas.",
        }),
      ],
      editorProps: {
        attributes: {
          class: "notacal-prosemirror",
          spellcheck: "true",
          lang: "es",
        },
        handleClick: (_view, _pos, event) => {
          const target = event.target as HTMLElement | null;
          const chip = target?.closest<HTMLElement>("[data-chip-type]");
          if (chip && chip.dataset.chipType === "event" && chip.dataset.chipRef) {
            event.preventDefault();
            this.callbacks.onOpenEvent?.(chip.dataset.chipRef);
            return true;
          }
          const commentSpan = target?.closest<HTMLElement>("[data-comment-id]");
          if (commentSpan && commentSpan.dataset.commentId) {
            this.commentsCtrl?.setOpen(true, commentSpan.dataset.commentId);
          }
          const anchor = target?.closest<HTMLAnchorElement>("a[href]");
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
          if (!this.isActiveNoteEditable()) return false;
          const items = event.clipboardData?.items;
          if (items) {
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
          }
          const html = event.clipboardData?.getData("text/html");
          if (html && this.editor) {
            const cleaned = sanitizeExternalPastedHtml(html);
            if (cleaned !== html) {
              event.preventDefault();
              this.editor.chain().focus().insertContent(cleaned).run();
              return true;
            }
          }
          return false;
        },
        handleDrop: (_view, event) => {
          if (!this.isActiveNoteEditable()) return false;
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
          if (!this.isActiveNoteEditable() || !this.editor) return false;

          // Ctrl+Shift+V: Paste without formatting (plain text)
          if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "v") {
            event.preventDefault();
            void this.pastePlainTextIntoRichEditor();
            return true;
          }

          // Ctrl+Alt+C / Ctrl+Alt+V: Format Painter (Brocha)
          if ((event.ctrlKey || event.metaKey) && event.altKey && !event.shiftKey) {
            const k = event.key.toLowerCase();
            if (k === "c") {
              event.preventDefault();
              this.copiedFormat = captureFormatStyle(this.editor);
              showStatusToast("Formato copiado (Ctrl+Alt+V para aplicar)", "info");
              return true;
            }
            if (k === "v" && this.copiedFormat) {
              event.preventDefault();
              applyFormatStyle(this.editor, this.copiedFormat);
              showStatusToast("Formato aplicado", "success");
              return true;
            }
          }

          // Alt+ArrowUp / Alt+ArrowDown: move block or list item
          if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
            event.preventDefault();
            moveRichBlock(this.editor, event.key === "ArrowUp" ? -1 : 1);
            return true;
          }

          // Ctrl+D: duplicate selection or block
          if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "d") {
            event.preventDefault();
            duplicateRichBlockOrSelection(this.editor);
            return true;
          }

          if (event.key === "Tab") {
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
        if (this.isHydrating || !this.isActiveNoteEditable() || this.isActiveNotePlain()) return;
        this.updateWordCount();
        this.updateChecklistProgress();
        this.refreshOutline();
        this.triggerMenus?.update();
        this.tableBar?.update();
        if (!this.findBarEl.classList.contains("hidden")) {
          this.syncFindHighlights(false);
        }
        this.scheduleAutosave();
      },
      onSelectionUpdate: () => {
        if (this.isActiveNotePlain()) return;
        this.syncToolbarState();
        this.triggerMenus?.update();
        this.bubbleMenu?.update();
        this.tableBar?.update();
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
        if (!this.isActiveNotePlain()) this.syncToolbarState();
      },
      onBlur: () => {
        window.setTimeout(() => {
          this.bubbleMenu?.hide();
          this.triggerMenus?.hide();
        }, 160);
      },
    });

    this.tableBar = new TableFloatingBar(this.editor);

    this.plainEditor = new PlainCodeEditor(this.plainHostEl, {
      onChange: () => {
        if (this.isHydrating || !this.isActiveNoteEditable() || !this.isActiveNotePlain()) return;
        this.updateWordCount();
        if (!this.findBarEl.classList.contains("hidden")) {
          this.syncFindHighlights(false);
        }
        this.scheduleAutosave();
      },
      onLanguageChange: (language) => {
        if (this.isHydrating || !this.activeNote || !this.isActiveNoteEditable()) return;
        this.activeNote.plainLanguage = language;
        this.scheduleAutosave(true);
      },
      onCursorOrStatsChange: () => {
        if (!this.isActiveNotePlain()) return;
        this.updatePlainCursorIndicator();
        this.updateWordCount();
      },
    });

    this.triggerMenus = new EditorTriggerMenus(this.editor, {
      getNotes: () => this.getAllNotes(),
      getTags: () => this.collectAllTags(),
      getEvents: () => this.callbacks.onGetEvents?.() ?? [],
      onTriggerImageUpload: () => {
        this.imageFileInputEl.value = "";
        this.imageFileInputEl.click();
      },
      onCreateOrOpenLinkedNote: (title) => {
        void this.createAndLinkNote(title);
      },
      onOpenSymbolsPicker: () => {
        this.openSymbolsPicker();
      },
    });

    this.bubbleMenu = new EditorBubbleMenu(this.editor, {
      onOpenLink: () => void this.openLinkPrompt(),
      onAddComment: () => void this.commentsCtrl.addForSelection(),
    });

    this.commentsCtrl = new CommentsPanelController(
      this.commentsPanelEl,
      this.commentsListEl,
      this.commentsBtnEl,
      this.commentsBadgeEl,
      {
        getActiveNote: () => this.activeNote,
        getNotePassword: (id) => this.unlockedPasswords.get(id),
        getEditor: () => this.editor,
        getEditorPaperEl: () => this.editorPaperEl,
        isActiveNotePlain: () => this.isActiveNotePlain(),
        isActiveNoteEditable: () => this.isActiveNoteEditable(),
        onNoteMarksChanged: () => this.scheduleAutosave(true),
      }
    );

    this.tabsSplitCtrl = new TabsSplitController(
      this.tabsBarEl,
      this.splitPaneEl,
      this.splitSelectEl,
      this.splitBodyEl,
      this.splitBtnEl,
      {
        getAllActiveNotes: () => this.allActiveNotesCache,
        getActiveNoteId: () => this.activeNote?.id ?? null,
        isViewVisible: () => !this.root.classList.contains("hidden"),
        onSelectNote: (noteId) => this.selectNote(noteId),
      }
    );

    this.attachmentsCtrl = new NoteAttachmentsController(this.attachmentsStripEl);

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
    this.initPaneResizers();

    // Outline close & scroll sync
    this.root.querySelector("#btn-close-outline")!.addEventListener("click", () => this.toggleOutline(false));
    this.editorScrollWrapEl.addEventListener("scroll", () => {
      this.bubbleMenu?.hide();
      this.tableBar?.update();
      if (this.outlineOpen) this.highlightVisibleOutlineItem();
    });

    // Global search button
    this.root.querySelector("#btn-global-search")!.addEventListener("click", () => {
      this.openGlobalSearch();
    });

    // Sort & combined quick filters
    this.sortSelectEl.addEventListener("change", () => {
      this.noteSortBy = this.sortSelectEl.value as "updated" | "created" | "title" | "mode";
      this.renderNotesList();
    });
    this.filterSelectEl.addEventListener("change", () => {
      this.noteQuickFilter = this.filterSelectEl.value as
        | "all"
        | "rich"
        | "plain"
        | "tasks"
        | "encrypted";
      this.renderNotesList();
    });

    // Encrypted gate unlock & session re-lock / remove encryption
    this.root
      .querySelector<HTMLFormElement>("#encrypted-gate-form")!
      .addEventListener("submit", (e) => {
        e.preventDefault();
        void this.unlockActiveEncryptedNote();
      });
    this.root.querySelector("#btn-relock-encrypted")!.addEventListener("click", () => {
      void this.lockEncryptedNoteNow();
    });
    this.root.querySelector("#btn-remove-encryption")!.addEventListener("click", () => {
      void this.handleRemoveEncryption();
    });

    // Checklist progress menu
    this.checklistPillEl.addEventListener("click", (e) => {
      e.stopPropagation();
      this.checklistMenuEl.classList.toggle("hidden");
    });
    this.checklistMenuEl.addEventListener("click", (e) => {
      e.stopPropagation();
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-chk-act]");
      if (!btn || !this.editor || !this.isActiveNoteEditable()) return;
      this.checklistMenuEl.classList.add("hidden");
      const mode = btn.dataset.chkAct as "moveBottom" | "removeCompleted";
      const count = manageChecklistItems(this.editor, mode);
      if (count > 0) {
        showStatusToast(
          mode === "moveBottom"
            ? "Tareas completadas movidas al final"
            : `Se eliminaron ${count} tareas completadas`,
          "success"
        );
      } else {
        showStatusToast("No había tareas completadas por mover o quitar", "info");
      }
      this.updateChecklistProgress();
    });

    // Save retry & Format painter cancel
    this.saveRetryBtnEl.addEventListener("click", () => {
      void this.saves.flush();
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

    // Clicking empty space at the bottom of a paginated sheet focuses the end of the note
    this.editorPaperEl.addEventListener("mousedown", (e) => {
      const target = e.target as HTMLElement | null;
      if (target && (target === this.editorPaperEl || target.closest(".minerva-pg-end"))) {
        if (this.editor && this.isActiveNoteEditable() && !this.isActiveNotePlain()) {
          e.preventDefault();
          this.editor.commands.focus("end");
        }
      }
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

    this.bindNotesList();

    // Trash controls
    this.trashToggleBtnEl.addEventListener("click", async () => {
      if (!(await this.confirmLeaveActiveNote())) return;
      this.viewingTrash = !this.viewingTrash;
      this.renderFolders();
      await this.refreshNotes();
      const pool = this.viewingTrash ? this.trashedNotes : this.notes;
      if (pool.length > 0) {
        await this.selectNote(pool[0].id);
      } else {
        this.closeActiveNote();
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
      this.closeActiveNote();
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
      this.closeActiveNote();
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
      if (this.isHydrating || !this.isActiveNoteEditable() || !this.activeNote) return;
      this.activeNote.title = this.titleInputEl.value;
      this.scheduleAutosave();
    });

    this.folderSelectEl.addEventListener("change", () => {
      if (this.isHydrating || !this.activeNote || this.activeNote.deletedAt) return;
      void this.moveNoteToFolder(this.activeNote.id, this.folderSelectEl.value || null);
    });

    this.pinBtnEl.addEventListener("click", async () => {
      if (!this.activeNote || this.activeNote.deletedAt) return;
      const updated = await api.togglePinNote(this.activeNote.id);
      if (this.activeNote?.id === updated.id) {
        this.activeNote.isPinned = updated.isPinned;
        this.pinBtnEl.classList.toggle("active", updated.isPinned);
      }
      await this.refreshNotes();
    });

    const handleToggleLock = async () => {
      if (!this.activeNote || this.activeNote.deletedAt) return;
      if (!(await this.flushPendingSave())) return;
      const updated = await api.toggleLockNote(this.activeNote.id);
      this.activeNote = updated;
      this.applyActiveNoteModeAndLock();
      await this.refreshNotes();
      showStatusToast(
        updated.isLocked
          ? "Nota bloqueada en modo solo lectura"
          : "Edición desbloqueada",
        "info"
      );
    };
    this.lockBtnEl.addEventListener("click", () => void handleToggleLock());
    this.root.querySelector("#btn-unlock-note")!.addEventListener("click", () => void handleToggleLock());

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

    const overflowPanel = this.root.querySelector<HTMLElement>("#toolbar-overflow")!;

    const allPopovers = [
      overflowPanel,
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
      this.checklistMenuEl,
    ];

    const popoverTriggers = new Map<HTMLElement, HTMLElement>();
    const closeAllPopovers = (except?: HTMLElement) => {
      allPopovers.forEach((p) => {
        // A menu opened from the overflow panel keeps the panel open
        if (p === except || (except && p.contains(except))) return;
        p.classList.add("hidden");
        popoverTriggers.get(p)?.setAttribute("aria-expanded", "false");
      });
      this.root.querySelectorAll(".folder-action-menu").forEach((m) => m.classList.add("hidden"));
    };

    const togglePopover = (menu: HTMLElement, e: Event) => {
      e.stopPropagation();
      const willOpen = menu.classList.contains("hidden");
      closeAllPopovers(menu);
      menu.classList.toggle("hidden", !willOpen);
      const trigger = e.currentTarget as HTMLElement;
      popoverTriggers.set(menu, trigger);
      trigger.setAttribute("aria-expanded", String(willOpen));
    };

    this.root
      .querySelector("#btn-toolbar-overflow")!
      .addEventListener("click", (e) => togglePopover(overflowPanel, e));
    const findIn = (scope: HTMLElement, sel: string) => scope.querySelector<HTMLElement>(sel)!;
    const topbarEl = findIn(this.root, ".editor-topbar");
    this.overflowBars = [
      new OverflowBar(
        this.toolbarEl,
        [
          '[data-align="left"]',
          '[data-cmd="bulletList"]',
          '[data-cmd="undo"]',
          '[data-cmd="blockquote"]',
          "#btn-text-color",
          '[data-cmd="bold"]',
        ].map((sel) => findIn(this.toolbarEl, sel).closest<HTMLElement>(".tb-group")!),
        overflowPanel,
        findIn(this.toolbarEl, "#btn-toolbar-overflow"),
        closeAllPopovers
      ),
      new OverflowBar(
        topbarEl,
        [
          "#btn-toggle-split",
          "#btn-lock-note",
          "#btn-toggle-comments",
          "#btn-pin-note",
          "#btn-toggle-find",
        ].map((sel) => findIn(topbarEl, sel)),
        findIn(topbarEl, "#topbar-overflow"),
        null,
        closeAllPopovers
      ),
    ];
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(() => this.fitPaneWidth());
      observer.observe(this.editorPaneEl);
      observer.observe(this.editorScrollWrapEl);
    }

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
      if ((e.target as HTMLElement).closest("#topbar-overflow button")) closeAllPopovers();
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-note-more]");
      if (!btn) return;
      closeAllPopovers();
      const act = btn.dataset.noteMore!;
      if (act === "outline") this.toggleOutline();
      else if (act === "history") void this.openVersionHistory();
      else if (act === "save-template") void this.saveActiveNoteAsTemplate();
      else if (act === "attach-file") {
        if (this.activeNote && this.isActiveNoteEditable()) {
          void this.attachmentsCtrl.pickAndAttach(this.activeNote.id);
        }
      } else if (act === "encrypt-toggle") {
        if (this.activeNote?.isEncrypted) {
          void this.handleRemoveEncryption();
        } else {
          void this.handleEncryptActiveNote();
        }
      } else if (act === "convert-mode") void this.convertActiveNoteMode();
      else if (act === "duplicate") void this.duplicateActiveNote();
      else if (act === "delete") void this.moveActiveNoteToTrash();
    });

    // More Format menu (secondary inline/block actions)
    this.root
      .querySelector("#btn-more-format")!
      .addEventListener("click", (e) => togglePopover(moreFmtMenu, e));
    moreFmtMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.editor || !this.isActiveNoteEditable()) return;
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
      const lineOpBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-rich-line-op]");
      if (lineOpBtn) {
        moreFmtMenu.classList.add("hidden");
        this.runRichLineOperation(lineOpBtn.dataset.richLineOp!);
        return;
      }
      const cmdBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-more-cmd]");
      if (!cmdBtn) return;
      moreFmtMenu.classList.add("hidden");
      if (cmdBtn.dataset.moreCmd === "pastePlain") {
        void this.pastePlainTextIntoRichEditor();
        return;
      }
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
        case "callout":
          chain.setCallout("info").run();
          break;
        case "toggle":
          chain.insertToggleBlock("Sección desplegable").run();
          break;
        case "toc":
          chain.insertTocBlock().run();
          break;
        case "pageBreak":
          chain.insertPageBreak().run();
          break;
        case "symbol":
          this.openSymbolsPicker();
          break;
        case "clearFormat":
          chain.unsetAllMarks().unsetLineHeight().unsetParagraphSpacing().resetParagraphIndent().clearNodes().run();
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
      else if (val === "h4") chain.setHeading({ level: 4 }).run();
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

    // Find & Replace with Highlight + Aa / \b / Regex + Prev/Next + Escape
    this.root.querySelector("#btn-toggle-find")!.addEventListener("click", () => this.toggleFindBar());
    this.root.querySelector("#btn-close-find")!.addEventListener("click", () => this.closeFindBar());
    this.root.querySelector("#btn-find-prev")!.addEventListener("click", () => this.stepFindMatch(-1));
    this.root.querySelector("#btn-find-next")!.addEventListener("click", () => this.stepFindMatch(1));

    const toggleFindOpt = (key: keyof FindOptions, btn: HTMLButtonElement) => {
      this.findOptions[key] = !this.findOptions[key];
      btn.classList.toggle("active", this.findOptions[key]);
      this.findActiveIndex = 0;
      this.syncFindHighlights(true);
    };
    this.findCaseBtnEl.addEventListener("click", () => toggleFindOpt("caseSensitive", this.findCaseBtnEl));
    this.findWordBtnEl.addEventListener("click", () => toggleFindOpt("wholeWord", this.findWordBtnEl));
    this.findRegexBtnEl.addEventListener("click", () => toggleFindOpt("useRegex", this.findRegexBtnEl));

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
          if (this.editor.isActive("listItem") || this.editor.isActive("taskItem")) {
            const itemType = this.editor.isActive("taskItem") ? "taskItem" : "listItem";
            chain.sinkListItem(itemType).run();
          } else {
            chain.indentParagraph().run();
          }
          break;
        }
        case "outdent": {
          if (this.editor.isActive("listItem") || this.editor.isActive("taskItem")) {
            const itemType = this.editor.isActive("taskItem") ? "taskItem" : "listItem";
            chain.liftListItem(itemType).run();
          } else {
            chain.outdentParagraph().run();
          }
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
      if (e.key !== "Escape") return;
      this.closeNoteContextMenu();
      const focusedIn = [...popoverTriggers].find(([menu]) => menu.contains(document.activeElement));
      closeAllPopovers();
      focusedIn?.[1].focus();
    });
    this.notesListEl.addEventListener("scroll", () => this.closeNoteContextMenu());
  }

  private closeNoteContextMenu(): void {
    document.querySelector("#minerva-note-ctx-menu")?.remove();
  }

  private async moveNoteToFolder(noteId: string, targetFolderId: string | null): Promise<void> {
    const prevFolderId = await this.applyNoteFolder(noteId, targetFolderId);
    if (prevFolderId === undefined) return;
    const title = this.allActiveNotesCache.find((n) => n.id === noteId)?.title || "Sin título";
    const folderName = targetFolderId
      ? this.folders.find((f) => f.id === targetFolderId)?.name ?? "la carpeta"
      : "Sin carpeta";
    showStatusToast(`"${title}" movida a ${folderName}`, "success", {
      actionLabel: "Deshacer",
      onAction: () => {
        void this.applyNoteFolder(noteId, prevFolderId).then((undone) => {
          if (undone !== undefined) showStatusToast("Carpeta restaurada", "info");
        });
      },
    });
  }

  /** Changes only the folder. Returns the previous one, or undefined if nothing was moved. */
  private async applyNoteFolder(
    noteId: string,
    folderId: string | null
  ): Promise<string | null | undefined> {
    const setOpenNoteFolder = (value: string | null) => {
      if (this.activeNote?.id !== noteId) return;
      this.activeNote.folderId = value;
      this.folderSelectEl.value = value ?? "";
    };
    let prevFolderId: string | null | undefined;
    try {
      // An autosave in progress carries the old folder: let it finish before moving
      if (this.activeNote?.id === noteId) await this.flushPendingSave();
      const note = await api.getNote(noteId);
      if (!note || note.deletedAt || note.folderId === folderId) return undefined;
      prevFolderId = note.folderId;
      setOpenNoteFolder(folderId);
      await api.moveNoteToFolder(noteId, folderId);
    } catch (err) {
      if (prevFolderId !== undefined) setOpenNoteFolder(prevFolderId);
      showStatusToast(`No se pudo mover la nota: ${err}`, "error");
      return undefined;
    }
    await this.refreshNotes();
    return prevFolderId;
  }

  private openNoteContextMenu(note: NoteSummary, clientX: number, clientY: number): void {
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
            this.activeNote.isPinned = updated.isPinned;
            this.pinBtnEl.classList.toggle("active", updated.isPinned);
          }
          await this.refreshNotes();
        } else if (act === "duplicate") {
          const src = await api.getNote(note.id);
          if (!src) return;
          if (src.isEncrypted) {
            await this.duplicateEncryptedNote(src.id);
            return;
          }
          const copy = await api.createNote({
            folderId: src.folderId,
            title: `${src.title || "Sin título"} (copia)`,
            contentHtml: src.contentHtml,
            contentPlain: src.contentPlain,
            editorMode: src.editorMode,
            plainLanguage: src.plainLanguage,
          });
          await this.refreshNotes();
          await this.selectNote(copy.id);
          showStatusToast("Nota duplicada", "success");
        } else if (act === "export-docx" || act === "export-pdf") {
          const fmt: ExportFormat = act === "export-docx" ? "docx" : "pdf";
          const src = await api.getNote(note.id);
          if (!src) return;
          try {
            const html = await this.readNoteHtml(src);
            if (html === null) return;
            if (fmt === "pdf") showStatusToast("Generando PDF...", "info");
            const res = await api.quickExportNote({
              title: src.title || "Sin título",
              html,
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
            if (!(await this.confirmLeaveActiveNote())) return;
            this.closeActiveNote();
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
          if (this.activeNote?.id === note.id) this.closeActiveNote();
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

  private async pastePlainTextIntoRichEditor(): Promise<void> {
    if (!this.editor || !this.isActiveNoteEditable() || this.isActiveNotePlain()) return;
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return;
      const lines = text.replace(/\r\n/g, "\n").split("\n");
      if (lines.length === 1) {
        this.editor.chain().focus().insertContent(lines[0]).run();
      } else {
        const html = plainTextToRichParagraphsHtml(text);
        this.editor.chain().focus().insertContent(html).run();
      }
    } catch {
      showStatusToast(
        "No se pudo leer el portapapeles directamente. Usa Ctrl+V (Minerva limpiará el formato externo automáticamente).",
        "info"
      );
    }
  }

  private runRichLineOperation(op: string): void {
    if (!this.editor || !this.isActiveNoteEditable() || this.isActiveNotePlain()) return;
    switch (op) {
      case "moveUp":
        moveRichBlock(this.editor, -1);
        break;
      case "moveDown":
        moveRichBlock(this.editor, 1);
        break;
      case "duplicate":
        duplicateRichBlockOrSelection(this.editor);
        break;
      case "sortAsc":
      case "sortDesc": {
        const res = sortRichBlocks(this.editor, op === "sortAsc" ? "asc" : "desc");
        if (res.changed) {
          showStatusToast(
            op === "sortAsc" ? "Elementos ordenados (A → Z)" : "Elementos ordenados (Z → A)",
            "success"
          );
        } else if (res.reason) {
          showStatusToast(res.reason, "info");
        }
        break;
      }
      case "dedupe": {
        const { removedCount } = dedupeRichBlocks(this.editor);
        if (removedCount > 0) {
          showStatusToast(
            `Se ${removedCount === 1 ? "eliminó 1 bloque duplicado" : `eliminaron ${removedCount} bloques duplicados`}`,
            "success"
          );
        } else {
          showStatusToast("No se encontraron bloques duplicados", "info");
        }
        break;
      }
      case "cleanWs": {
        const changed = cleanRichWhitespace(this.editor);
        showStatusToast(
          changed ? "Saltos vacíos sobrantes limpiados" : "El documento no tiene saltos vacíos redundantes",
          changed ? "success" : "info"
        );
        break;
      }
    }
  }

  private async convertActiveNoteMode(): Promise<void> {
    if (!this.activeNote || this.activeNote.deletedAt) return;
    if (this.activeNote.isLocked) {
      showStatusToast("Desbloquea la nota primero para cambiar su estilo", "info");
      return;
    }
    if (!this.requireUnlockedNote("cambiar su estilo")) return;
    if (!(await this.flushPendingSave())) return;

    const isEncrypted = this.activeNote.isEncrypted;
    const currentlyPlain = this.activeNote.editorMode === "plain";
    if (currentlyPlain) {
      const ok = await confirmDialog({
        title: "Convertir a Estilo Completo",
        message:
          "Esta nota pasará al editor enriquecido (Word / Docs) conservando su texto actual. ¿Deseas continuar?",
        confirmText: "Convertir a Completo",
      });
      if (!ok) return;
      const plain = this.plainEditor?.getText() ?? this.activeNote.contentPlain;
      const html =
        this.activeNote.plainLanguage && this.activeNote.plainLanguage !== "plaintext"
          ? plainTextToSafeHtml(plain, this.activeNote.plainLanguage)
          : plainTextToRichParagraphsHtml(plain);

      if (!(await this.saveConvertedNote("rich", html, plain, this.activeNote.plainLanguage))) return;
      showStatusToast("Nota convertida a Estilo Completo", "success");
    } else {
      const ok = await confirmDialog({
        title: "Convertir a Estilo Básico (Texto / Código)",
        message: `Se conservará únicamente el texto plano (se perderá formato visual, tablas e imágenes). ${
          isEncrypted
            ? "Las notas cifradas no guardan historial, así que no podrás recuperar el formato."
            : "Se guardará una instantánea previa en el Historial por seguridad."
        } ¿Continuar?`,
        confirmText: "Convertir a Básico",
        danger: true,
      });
      if (!ok) return;
      if (!isEncrypted) {
        try {
          await api.createNoteSnapshot(this.activeNote.id, "pre-restore");
        } catch {
          // non-blocking
        }
      }
      const plain = this.editor?.getText({ blockSeparator: "\n" }) ?? this.activeNote.contentPlain;
      const html = plainTextToSafeHtml(plain, "plaintext");
      if (!(await this.saveConvertedNote("plain", html, plain, "plaintext"))) return;
      showStatusToast(
        `Nota convertida a Estilo Básico${isEncrypted ? "" : " (respaldo guardado en Historial)"}`,
        "success"
      );
    }
  }

  private async saveConvertedNote(
    editorMode: NoteEditorMode,
    contentHtml: string,
    contentPlain: string,
    plainLanguage: string
  ): Promise<boolean> {
    // Null if an encrypted note locked itself while the dialog was open
    const draft = this.captureActiveNote();
    if (!draft) {
      this.requireUnlockedNote("cambiar su estilo");
      return false;
    }
    try {
      await this.writeNoteDraft({ ...draft, editorMode, contentHtml, contentPlain, plainLanguage });
    } catch (err) {
      showStatusToast(`No se pudo cambiar el estilo: ${err}`, "error");
      return false;
    }
    this.saves.reset();
    await this.refreshNotes();
    await this.selectNote(draft.id);
    return true;
  }

  private async duplicateActiveNote(): Promise<void> {
    if (!this.activeNote || !(await this.confirmLeaveActiveNote())) return;
    if (this.activeNote.isEncrypted) {
      await this.duplicateEncryptedNote(this.activeNote.id);
      return;
    }
    const isPlain = this.activeNote.editorMode === "plain";
    const plain = isPlain
      ? (this.plainEditor?.getText() ?? this.activeNote.contentPlain)
      : (this.editor?.getText({ blockSeparator: " " }).trim() ?? this.activeNote.contentPlain);
    const html = isPlain
      ? plainTextToSafeHtml(plain, this.plainEditor?.getLanguage() ?? this.activeNote.plainLanguage)
      : (this.editor?.getHTML() ?? this.activeNote.contentHtml);

    const copy = await api.createNote({
      folderId: this.activeNote.folderId,
      title: `${this.activeNote.title || "Sin título"} (copia)`,
      contentHtml: html,
      contentPlain: plain,
      editorMode: this.activeNote.editorMode,
      plainLanguage: this.activeNote.plainLanguage,
    });
    await this.refreshNotes();
    await this.selectNote(copy.id);
    showStatusToast("Nota duplicada", "success");
  }

  private async duplicateEncryptedNote(id: string): Promise<void> {
    if (!(await this.confirmLeaveActiveNote())) return;
    try {
      const copy = await api.duplicateEncryptedNote(id);
      await this.refreshNotes();
      await this.selectNote(copy.id);
      showStatusToast("Nota duplicada. La copia se abre con la misma contraseña.", "success");
    } catch (err) {
      showStatusToast(`No se pudo duplicar la nota: ${err}`, "error");
    }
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
    if (!(await this.confirmLeaveActiveNote())) return;
    const toDelete = this.activeNote.id;
    const deletedTitle = this.activeNote.title || "Sin título";
    this.closeActiveNote();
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

  private buildHierarchicalFolders(): Array<{ folder: Folder; depth: number }> {
    const byParent = new Map<string | null, Folder[]>();
    const validIds = new Set(this.folders.map((f) => f.id));
    for (const f of this.folders) {
      const pid = f.parentId && validIds.has(f.parentId) ? f.parentId : null;
      const list = byParent.get(pid) ?? [];
      list.push(f);
      byParent.set(pid, list);
    }
    const ordered: Array<{ folder: Folder; depth: number }> = [];
    const visited = new Set<string>();
    const walk = (pid: string | null, depth: number) => {
      for (const f of byParent.get(pid) ?? []) {
        if (visited.has(f.id)) continue;
        visited.add(f.id);
        ordered.push({ folder: f, depth });
        walk(f.id, Math.min(2, depth + 1));
      }
    };
    walk(null, 0);
    return ordered;
  }

  private renderFolders(): void {
    this.trashToggleBtnEl.classList.toggle("active", this.viewingTrash);
    const tree = this.buildHierarchicalFolders();
    const chips: string[] = [
      `<button class="folder-chip ${!this.viewingTrash && this.selectedFolderId === null ? "active" : ""}" data-folder="">Todas</button>`,
      ...tree.map(
        ({ folder: f, depth }) => `
          <div class="folder-chip-wrap ${depth > 0 ? `folder-depth-${depth}` : ""}">
            <button class="folder-chip ${!this.viewingTrash && this.selectedFolderId === f.id ? "active" : ""}" data-folder="${f.id}">
              ${depth > 0 ? `<span class="folder-branch-glyph">↳</span>` : ""}
              <span class="dot" style="background:${escapeHtml(f.color)}"></span>
              <span>${escapeHtml(f.name)}</span>
            </button>
            <button type="button" class="folder-more-btn" data-folder-menu="${f.id}" title="Opciones de carpeta">${icons.moreHorizontal(15)}</button>
            <div class="folder-action-menu hidden" data-folder-popover="${f.id}">
              <button type="button" data-edit-folder="${f.id}">${icons.edit(12)} <span>Renombrar / subcarpeta</span></button>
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
        const res = await folderDialog(
          { id: f.id, name: f.name, color: f.color, parentId: f.parentId },
          this.folders
        );
        if (!res) return;
        try {
          await api.updateFolder(id, res.name, res.color, res.parentId);
          this.folders = await api.listFolders();
          this.renderFolders();
          this.renderNotesList();
          showStatusToast(`Carpeta actualizada a "${res.name}"`, "success");
        } catch (err) {
          showStatusToast(String(err), "error");
        }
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
      ...tree.map(
        ({ folder: f, depth }) =>
          `<option value="${f.id}" ${currentFolder === f.id ? "selected" : ""}>${
            depth > 0 ? "— ".repeat(depth) : ""
          }${escapeHtml(f.name)}</option>`
      ),
    ].join("");
  }

  private collectAllTags(): string[] {
    const counts = new Map<string, number>();
    for (const n of this.allActiveNotesCache) {
      for (const t of n.tags) {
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
    const res = await folderDialog(
      { name: "", color: "#2563EB", parentId: this.selectedFolderId },
      this.folders
    );
    if (!res) return;
    try {
      await api.createFolder(res.name, res.color, res.parentId);
      this.folders = await api.listFolders();
      this.renderFolders();
      showStatusToast(`Carpeta "${res.name}" creada`, "success");
    } catch (err) {
      showStatusToast(String(err), "error");
    }
  }

  private async refreshNotes(): Promise<void> {
    const cleanQuery = this.searchQuery.trim();
    const isTagSearch = cleanQuery.startsWith("#") && cleanQuery.length > 1;
    const ftsParam = isTagSearch ? null : cleanQuery || null;

    const savesBefore = this.shownSaves;
    const [activeList, allActive, trashedList] = await Promise.all([
      api.listNotes(this.selectedFolderId, ftsParam),
      this.selectedFolderId || ftsParam ? api.listNotes(null, null) : Promise.resolve(null),
      api.listTrashedNotes(),
    ]);

    if (this.shownSaves !== savesBefore) return this.refreshNotes();

    const tagQuery = cleanQuery.slice(1).toLocaleLowerCase("es-ES");
    this.notes = isTagSearch
      ? activeList.filter((n) => n.tags.some((t) => t.includes(tagQuery)))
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
    this.tabsSplitCtrl?.renderTabs();
    void this.renderBacklinks();
    void this.tabsSplitCtrl?.refreshSplit();
  }

  /** Updates only the saved note: reading and drawing every note again would interrupt typing. */
  private async showSavedNote(saved: Note): Promise<void> {
    const cached = this.allActiveNotesCache.find((n) => n.id === saved.id);
    if (!cached || this.viewingTrash || this.searchQuery.trim()) return this.refreshNotes();
    this.shownSaves++;

    // Folder, pin and lock have their own commands and may have changed during the write
    const { folderId, isPinned, isLocked } = cached;
    const summary = { ...summarizeNote(saved), folderId, isPinned, isLocked };
    const update = (list: NoteSummary[]) => list.map((n) => (n.id === saved.id ? summary : n));
    this.notes = update(this.notes);
    this.allActiveNotesCache = update(this.allActiveNotesCache).sort(
      (a, b) => Number(b.isPinned) - Number(a.isPinned) || b.updatedAt.localeCompare(a.updatedAt)
    );

    if (cached.tags.join() !== summary.tags.join()) this.renderTags();
    this.updateNoteCard(saved.id);
    this.tabsSplitCtrl?.noteSaved(saved.id, cached.title !== summary.title);
  }

  /** Draws one card again, in the position it has now. */
  private updateNoteCard(noteId: string): void {
    const items = this.visibleNotes();
    const index = items.findIndex((n) => n.id === noteId);
    const old = this.findNoteCard(noteId);
    if (index < 0 && !old) return;
    if (index < 0 || !old) return this.renderNotesList();

    const hadFocus = old === document.activeElement;
    const next = this.notesListEl.children[index];
    const holder = document.createElement("template");
    holder.innerHTML = this.noteCardHtml(items[index]).trim();
    const card = holder.content.firstElementChild as HTMLElement;
    if (next === old) {
      old.replaceWith(card);
    } else {
      old.remove();
      this.notesListEl.insertBefore(card, this.notesListEl.children[index] ?? null);
    }
    if (hadFocus) card.focus({ preventScroll: true });
  }

  private findNoteCard(noteId: string): HTMLElement | null {
    return this.notesListEl.querySelector<HTMLElement>(`[data-note-id="${noteId}"]`);
  }

  private markActiveCard(): void {
    this.notesListEl.querySelector(".note-card.active")?.classList.remove("active");
    if (this.activeNote) this.findNoteCard(this.activeNote.id)?.classList.add("active");
  }

  /** Notes of the current view, with its filters and order. */
  private visibleNotes(): NoteSummary[] {
    let items = [...(this.viewingTrash ? this.trashedNotes : this.notes)];
    if (!this.viewingTrash && this.selectedTag) {
      items = items.filter((n) => n.tags.includes(this.selectedTag!));
    }

    if (!this.viewingTrash && this.noteQuickFilter !== "all") {
      items = items.filter((n) => {
        switch (this.noteQuickFilter) {
          case "rich":
            return n.editorMode !== "plain";
          case "plain":
            return n.editorMode === "plain";
          case "tasks":
            return n.hasTasks;
          case "encrypted":
            return n.isEncrypted;
          default:
            return true;
        }
      });
    }

    if (!this.viewingTrash) {
      items.sort((a, b) => {
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        switch (this.noteSortBy) {
          case "created":
            return b.createdAt.localeCompare(a.createdAt);
          case "title":
            return (a.title || "").localeCompare(b.title || "", "es", { sensitivity: "base" });
          case "mode":
            if (a.editorMode !== b.editorMode) return a.editorMode === "plain" ? 1 : -1;
            return b.updatedAt.localeCompare(a.updatedAt);
          default:
            return b.updatedAt.localeCompare(a.updatedAt);
        }
      });
    }

    return items;
  }

  private renderNotesList(): void {
    const items = this.visibleNotes();
    if (items.length === 0) {
      this.notesListEl.innerHTML = `<div class="list-empty">${
        this.viewingTrash
          ? "La papelera está vacía."
          : `No hay notas ${this.searchQuery || this.selectedTag || this.noteQuickFilter !== "all" ? "que coincidan" : "en esta vista"}.`
      }</div>`;
      return;
    }

    this.notesListEl.innerHTML = items.map((n) => this.noteCardHtml(n)).join("");
  }

  private noteCardHtml(n: NoteSummary): string {
    const active = this.activeNote?.id === n.id;
    const folder = n.folderId ? this.folders.find((f) => f.id === n.folderId) : null;
    const snippet = n.isEncrypted
      ? "Contenido cifrado — haz clic para desbloquear"
      : (n.excerpt || "Sin contenido").slice(0, 88);
    const noteTags = n.tags.slice(0, 3);
    const modeBadge = n.isEncrypted
      ? `<span class="note-mode-badge note-enc-badge" title="Nota cifrada (Argon2id + AES-256-GCM)">${icons.shieldLock(10)}</span>`
      : n.editorMode === "plain"
        ? `<span class="note-mode-badge" title="Nota en Estilo Básico (${escapeHtml(n.plainLanguage)})">${escapeHtml(getPlainLanguageBadge(n.plainLanguage))}</span>`
        : "";
    const lockIcon =
      n.isLocked && !n.isEncrypted
        ? `<span class="lock-inline" title="Solo lectura">${icons.lock(11)}</span>`
        : "";
    return `
      <div class="note-card ${active ? "active" : ""} ${n.deletedAt ? "trashed-card" : ""}" data-note-id="${n.id}" draggable="${!n.deletedAt}" tabindex="0" role="button">
        <div class="note-card-top">
          <span class="note-card-title">${n.isPinned ? `<span class="pin-inline">${icons.pin(12)}</span>` : ""}${lockIcon}${escapeHtml(n.title || "Sin título")}</span>
          ${modeBadge}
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
  }

  /** One listener for all the cards, so that a single one can be drawn again. */
  private bindNotesList(): void {
    const list = this.notesListEl;
    const cardOf = (e: Event) => (e.target as Element).closest<HTMLElement>("[data-note-id]");
    list.addEventListener("click", (e) => {
      const card = cardOf(e);
      if (card) void this.selectNote(card.dataset.noteId!);
    });
    list.addEventListener("keydown", (e) => {
      const card = cardOf(e);
      if (!card || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      void this.selectNote(card.dataset.noteId!);
    });
    list.addEventListener("contextmenu", (e) => {
      const card = cardOf(e);
      if (!card) return;
      e.preventDefault();
      const pool = this.viewingTrash ? this.trashedNotes : this.notes;
      const note = pool.find((n) => n.id === card.dataset.noteId);
      if (note) this.openNoteContextMenu(note, e.clientX, e.clientY);
    });
    list.addEventListener("dragstart", (e) => {
      const card = cardOf(e);
      if (!card) return;
      if (card.getAttribute("draggable") !== "true") {
        e.preventDefault();
        return;
      }
      e.dataTransfer?.setData("application/x-minerva-note", card.dataset.noteId!);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      card.classList.add("dragging");
    });
    list.addEventListener("dragend", (e) => cardOf(e)?.classList.remove("dragging"));
  }

  private applyActiveNoteModeAndLock(): void {
    if (!this.activeNote) return;
    const isTrashed = Boolean(this.activeNote.deletedAt);
    const isEncrypted = Boolean(this.activeNote.isEncrypted);
    const isUnlocked = this.isActiveNoteUnlocked();
    const isEncryptedLocked = isEncrypted && !isUnlocked;
    const isLocked = Boolean(this.activeNote.isLocked) && !isTrashed;
    const isReadOnly = isTrashed || isLocked || isEncryptedLocked;
    const isPlain = this.activeNote.editorMode === "plain";

    this.titleInputEl.readOnly = isReadOnly;
    this.folderSelectEl.disabled = isReadOnly;
    this.pinBtnEl.disabled = isTrashed;
    this.pinBtnEl.classList.toggle("active", this.activeNote.isPinned);

    this.lockBtnEl.disabled = isTrashed || isEncryptedLocked;
    this.lockBtnEl.classList.toggle("active", isLocked);
    this.lockBtnEl.innerHTML = isLocked ? icons.lock(15) : icons.unlock(15);
    this.lockBtnEl.title = isLocked
      ? "Desbloquear edición (actualmente solo lectura)"
      : "Bloquear en modo solo lectura";

    this.trashBannerEl.classList.toggle("hidden", !isTrashed);
    this.lockBannerEl.classList.toggle("hidden", !isLocked || isEncryptedLocked);
    this.encryptedBannerEl.classList.toggle("hidden", !(isEncrypted && isUnlocked && !isTrashed));
    this.encryptedGateEl.classList.toggle("hidden", !isEncryptedLocked);

    this.toolbarEl.classList.toggle("hidden", isPlain || isReadOnly || isEncryptedLocked);
    this.editorScrollWrapEl.classList.toggle("hidden", isPlain || isEncryptedLocked);
    this.plainHostEl.classList.toggle("hidden", !isPlain || isEncryptedLocked);
    this.cursorPosEl.classList.toggle("hidden", !isPlain || isEncryptedLocked);
    this.widthToggleBtnEl.classList.toggle("hidden", isPlain || isEncryptedLocked);
    this.updateRichPageIndicator();

    if (isEncryptedLocked) {
      this.outlinePanelEl.classList.add("hidden");
      this.linkBarEl.classList.add("hidden");
      this.bubbleMenu?.hide();
      this.triggerMenus?.hide();
      this.tableBar?.hide();
      this.editor?.setEditable(false);
      this.plainEditor?.setReadOnly(true);
    } else if (isPlain) {
      this.outlinePanelEl.classList.add("hidden");
      this.linkBarEl.classList.add("hidden");
      this.bubbleMenu?.hide();
      this.triggerMenus?.hide();
      this.plainEditor?.setReadOnly(isReadOnly);
      this.plainEditor?.setToolbarVisible(!isTrashed);
      this.editor?.setEditable(false);
    } else {
      this.outlinePanelEl.classList.toggle("hidden", !this.outlineOpen);
      this.editor?.setEditable(!isReadOnly);
      this.plainEditor?.setReadOnly(true);
    }

    this.convertModeLabelEl.textContent = isPlain
      ? "Convertir a Estilo Completo (Documento)"
      : "Convertir a Estilo Básico (Texto / Código)";
    this.encryptActionLabelEl.textContent = isEncrypted
      ? "Quitar cifrado de la nota"
      : "Cifrar con contraseña";

    const replaceInput = this.replaceInputEl;
    const repOne = this.root.querySelector<HTMLButtonElement>("#btn-replace-one");
    const repAll = this.root.querySelector<HTMLButtonElement>("#btn-replace-all");
    if (replaceInput) replaceInput.disabled = isReadOnly;
    if (repOne) repOne.disabled = isReadOnly;
    if (repAll) repAll.disabled = isReadOnly;

    this.saveStatusEl.textContent = isTrashed
      ? "En papelera"
      : isEncryptedLocked
        ? "Cifrada"
        : isLocked
          ? "Solo lectura"
          : "Guardado";
  }

  private resetCryptoAutoLockTimer(): void {
    if (this.cryptoAutoLockTimer !== null) {
      window.clearTimeout(this.cryptoAutoLockTimer);
      this.cryptoAutoLockTimer = null;
    }
    if (this.unlockedPasswords.size === 0) return;
    this.cryptoAutoLockTimer = window.setTimeout(() => {
      this.cryptoAutoLockTimer = null;
      void this.lockAllEncryptedNotes(true);
    }, 5 * 60 * 1000);
  }

  private async lockAllEncryptedNotes(dueToTimeout: boolean): Promise<void> {
    const openId = this.activeNote?.isEncrypted ? this.activeNote.id : null;
    const openPassword = openId ? this.unlockedPasswords.get(openId) : undefined;
    if (openId && openPassword && !(await this.flushPendingSave())) {
      // Locking would erase the only copy of the unsaved text: keep this note open and try later
      this.unlockedPasswords.clear();
      this.unlockedPasswords.set(openId, openPassword);
      this.resetCryptoAutoLockTimer();
      return;
    }
    this.unlockedPasswords.clear();
    if (this.activeNote?.isEncrypted) {
      this.clearLockedNote(this.activeNote);
    }
    if (dueToTimeout) {
      showStatusToast("Notas cifradas bloqueadas automáticamente por inactividad", "info");
    }
  }

  /** Leaves nothing of the note on screen, including what was derived from its text. */
  private clearLockedNote(note: Note): void {
    this.isHydrating = true;
    this.loadEditorContent("<p></p>");
    this.plainEditor?.setContent("", "plaintext");
    this.applyActiveNoteModeAndLock();
    this.isHydrating = false;
    this.closeFindBar();
    this.commentsCtrl.showForNote(note, null);
    void this.attachmentsCtrl.loadForNote(note.id, true, true);
    this.refreshOutline();
    this.updateWordCount();
    this.updateChecklistProgress();
  }

  /** Replaces the whole document and its undo history, which belongs to the previous content. */
  private loadEditorContent(html: string): void {
    if (!this.editor) return;
    this.editor.commands.setContent(html, false);
    const { doc, plugins } = this.editor.state;
    this.editor.view.updateState(EditorState.create({ doc, plugins }));
  }

  private async lockEncryptedNoteNow(): Promise<void> {
    if (!this.activeNote?.isEncrypted) return;
    if (!(await this.flushPendingSave())) return;
    this.unlockedPasswords.delete(this.activeNote.id);
    this.clearLockedNote(this.activeNote);
    showStatusToast("Nota cifrada bloqueada", "info");
  }

  private async unlockActiveEncryptedNote(): Promise<void> {
    if (!this.activeNote?.isEncrypted) return;
    const input = this.root.querySelector<HTMLInputElement>("#encrypted-gate-input")!;
    const errEl = this.root.querySelector<HTMLElement>("#encrypted-gate-error")!;
    const password = input.value;
    if (!password) return;
    errEl.classList.add("hidden");

    try {
      const dec = await api.decryptNoteView(this.activeNote.id, password);
      this.unlockedPasswords.set(this.activeNote.id, password);
      this.resetCryptoAutoLockTimer();
      input.value = "";

      this.isHydrating = true;
      if (this.activeNote.editorMode === "plain") {
        this.plainEditor?.setContent(dec.plain || "", this.activeNote.plainLanguage || "plaintext");
        this.loadEditorContent("<p></p>");
      } else {
        this.loadEditorContent(dec.html || "<p></p>");
      }
      this.applyActiveNoteModeAndLock();
      this.isHydrating = false;

      this.updateWordCount();
      this.updatePlainCursorIndicator();
      this.updateChecklistProgress();
      void this.attachmentsCtrl.loadForNote(
        this.activeNote.id,
        !this.isActiveNoteEditable(),
        false
      );
      if (this.activeNote.editorMode !== "plain") {
        this.refreshOutline();
        this.syncToolbarState();
      }
      this.commentsCtrl.showForNote(this.activeNote, dec.comments);
      showStatusToast("Nota desbloqueada", "success");
    } catch (err) {
      errEl.textContent = String(err).replace(/^Error:\s*/i, "");
      errEl.classList.remove("hidden");
      input.select();
    }
  }

  private async handleEncryptActiveNote(): Promise<void> {
    if (!this.activeNote || this.activeNote.deletedAt || this.activeNote.isEncrypted) return;
    if (!(await this.flushPendingSave())) return;
    const password = await promptEncryptPasswordDialog(this.activeNote.title || "Sin título");
    if (!password) return;
    try {
      showStatusToast("Cifrando la nota y borrando los restos de texto…", "info");
      const updated = await api.encryptNote(this.activeNote.id, password);
      this.unlockedPasswords.delete(updated.id);
      this.saves.reset();
      this.activeNote = updated;
      await this.refreshNotes();
      await this.selectNote(updated.id);
    } catch (err) {
      showStatusToast(`No se pudo cifrar la nota: ${err}`, "error");
      return;
    }
    try {
      await api.finishPlaintextCleanup();
      showStatusToast("Nota cifrada. Las copias de seguridad anteriores conservan su texto.", "success", {
        actionLabel: "Abrir carpeta de datos",
        onAction: () => void api.openDataFolder().catch((err) => showStatusToast(String(err), "error")),
        durationMs: 12000,
      });
    } catch (err) {
      showStatusToast(
        `La nota está cifrada, pero pueden quedar restos de su texto en el disco. Se volverá a intentar al abrir Minerva. ${err}`,
        "error",
        { durationMs: 15000 }
      );
    }
  }

  /** False, with a notice, if the open note is encrypted and has no content on screen. */
  private requireUnlockedNote(action: string): boolean {
    if (this.isActiveNoteUnlocked()) return true;
    showStatusToast(`Desbloquea la nota para ${action}`, "info");
    return false;
  }

  /** Readable HTML of any note, asking for the password if needed. Null if the user gives up. */
  private async readNoteHtml(note: Note): Promise<string | null> {
    if (!note.isEncrypted) return note.contentHtml;
    const password =
      this.unlockedPasswords.get(note.id) ??
      (await promptPasswordConfirmDialog(
        "Exportar nota cifrada",
        "Introduce su contraseña. El archivo exportado no estará cifrado.",
        "Exportar"
      ));
    return password ? (await api.decryptNoteView(note.id, password)).html : null;
  }

  private async handleRemoveEncryption(): Promise<void> {
    if (!this.activeNote || !this.activeNote.isEncrypted) return;
    if (!(await this.flushPendingSave())) return;
    const cached = this.unlockedPasswords.get(this.activeNote.id);
    const password =
      cached ??
      (await promptPasswordConfirmDialog(
        "Quitar cifrado de la nota",
        "Introduce la contraseña para descifrar la nota de forma permanente y volver a indexarla en las búsquedas.",
        "Quitar cifrado"
      ));
    if (!password) return;
    try {
      const updated = await api.removeNoteEncryption(this.activeNote.id, password);
      this.unlockedPasswords.delete(updated.id);
      this.saves.reset();
      this.activeNote = updated;
      await this.refreshNotes();
      await this.selectNote(updated.id);
      showStatusToast("Cifrado eliminado; la nota vuelve a ser editable normalmente", "success");
    } catch (err) {
      showStatusToast(`No se pudo quitar el cifrado: ${err}`, "error");
    }
  }

  private updatePlainCursorIndicator(): void {
    if (!this.plainEditor || !this.isActiveNotePlain()) return;
    const c = this.plainEditor.getCursorInfo();
    this.cursorPosEl.textContent =
      c.selectedChars > 0
        ? `Ln ${c.line}, Col ${c.column} · Sel ${c.selectedChars} (${c.selectedLines} lín)`
        : `Ln ${c.line}, Col ${c.column}`;
  }

  private async selectNote(id: string): Promise<void> {
    const seq = ++this.selectSeq;
    let note: Note;
    let decryptedHtml: string;
    let decryptedPlain: string;
    let decryptedComments: NoteComment[] | null;

    // Edits typed while the note loads must be saved too, and may belong to this same note
    do {
      if (!(await this.confirmLeaveActiveNote()) || seq !== this.selectSeq) return;
      const loaded = await api.getNote(id);
      if (!loaded || seq !== this.selectSeq) return;
      note = loaded;
      decryptedHtml = note.contentHtml || "<p></p>";
      decryptedPlain = note.contentPlain || "";
      decryptedComments = null;

      const pass = note.isEncrypted ? this.unlockedPasswords.get(note.id) : undefined;
      if (pass) {
        try {
          const dec = await api.decryptNoteView(note.id, pass);
          decryptedHtml = dec.html;
          decryptedPlain = dec.plain;
          decryptedComments = dec.comments;
          this.resetCryptoAutoLockTimer();
        } catch {
          this.unlockedPasswords.delete(note.id);
        }
        if (seq !== this.selectSeq) return;
      }
    } while (this.saves.isDirty());

    this.disarmFormatPainter();
    this.bubbleMenu?.hide();
    this.triggerMenus?.hide();
    this.closeFindBar();

    this.saves.reset();
    this.activeNote = note;
    const isPlain = note.editorMode === "plain";
    const isEncrypted = Boolean(note.isEncrypted);
    const isEncryptedLocked = isEncrypted && !this.unlockedPasswords.has(note.id);

    this.isHydrating = true;
    this.titleInputEl.value = note.title;
    this.folderSelectEl.value = note.folderId ?? "";

    if (isEncryptedLocked) {
      this.loadEditorContent("<p></p>");
      this.plainEditor?.setContent("", "plaintext");
      const gateErr = this.root.querySelector<HTMLElement>("#encrypted-gate-error");
      const gateInput = this.root.querySelector<HTMLInputElement>("#encrypted-gate-input");
      gateErr?.classList.add("hidden");
      if (gateInput) gateInput.value = "";
    } else if (isPlain) {
      this.plainEditor?.setContent(decryptedPlain, note.plainLanguage || "plaintext");
      this.loadEditorContent("<p></p>");
    } else {
      this.loadEditorContent(decryptedHtml);
    }
    this.applyActiveNoteModeAndLock();
    this.isHydrating = false;

    this.syncSpellcheckDom();
    this.syncZoomAndWidthDom();

    if (!isPlain && !isEncryptedLocked) {
      this.editorPaperEl.classList.remove("paper-enter");
      void this.editorPaperEl.offsetWidth;
      this.editorPaperEl.classList.add("paper-enter");
      this.editor?.commands.refreshPagination();
    }

    this.saveStatusEl.classList.remove("save-error");
    this.saveRetryBtnEl.classList.add("hidden");
    this.updateEditorVisibility();
    this.updatePlainCursorIndicator();
    this.updateWordCount();
    this.updateChecklistProgress();
    this.tabsSplitCtrl?.trackTab(note.id);
    void this.renderBacklinks();
    void this.commentsCtrl?.loadForNote(note, decryptedComments);
    void this.attachmentsCtrl?.loadForNote(note.id, !this.isActiveNoteEditable(), isEncryptedLocked);
    if (!isPlain && !isEncryptedLocked) {
      this.refreshOutline();
      this.syncToolbarState();
    } else {
      this.refreshOutline(); // drops the headings of the previous note
      this.tableBar?.hide();
    }
    this.markActiveCard();
    if (isEncryptedLocked) {
      this.root.querySelector<HTMLInputElement>("#encrypted-gate-input")?.focus();
    }
  }

  public openGlobalSearch(): void {
    openGlobalSearchModal(this.folders, (noteId, query) => {
      void (async () => {
        await this.openNoteById(noteId);
        if (query) {
          this.findInputEl.value = query;
          this.toggleFindBar(true);
        }
      })();
    });
  }

  private openSymbolsPicker(): void {
    if (!this.isActiveNoteEditable()) return;
    openSymbolsPickerModal((symbol) => {
      if (this.isActiveNotePlain() && this.plainEditor) {
        const cur = this.plainEditor.getText();
        this.plainEditor.setContent(cur + symbol, this.plainEditor.getLanguage());
        this.scheduleAutosave();
      } else {
        this.editor?.chain().focus().insertContent(symbol).run();
      }
    });
  }

  // ==================== BACKLINKS & CHECKLIST PROGRESS ====================

  private async renderBacklinks(): Promise<void> {
    const noteId = this.activeNote?.id;
    if (this.backlinksSectionEl.dataset.noteId !== noteId) {
      this.backlinksSectionEl.classList.add("hidden");
    }
    const incoming =
      noteId && !this.isActiveNotePlain() ? await api.listBacklinks(noteId).catch(() => []) : [];
    if (this.activeNote?.id !== noteId) return;
    this.backlinksSectionEl.dataset.noteId = noteId ?? "";
    if (incoming.length === 0) {
      this.backlinksSectionEl.classList.add("hidden");
      return;
    }
    this.backlinksSectionEl.classList.remove("hidden");
    const heading = this.root.querySelector<HTMLElement>("#backlinks-heading");
    if (heading) {
      heading.textContent = `Enlazado desde (${incoming.length} ${incoming.length === 1 ? "nota" : "notas"})`;
    }
    this.backlinksListEl.innerHTML = incoming
      .map(
        (n) =>
          `<button type="button" class="backlink-chip" data-backlink-id="${n.id}">${icons.notes(12)} <span>${escapeHtml(n.title || "Sin título")}</span></button>`
      )
      .join("");
    this.backlinksListEl.querySelectorAll<HTMLButtonElement>("[data-backlink-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        void this.openNoteById(btn.dataset.backlinkId!);
      });
    });
  }

  private updateChecklistProgress(): void {
    if (!this.editor || this.isActiveNotePlain()) {
      this.checklistPillEl.classList.add("hidden");
      return;
    }
    const { total, done } = getChecklistProgress(this.editor);
    if (total === 0) {
      this.checklistPillEl.classList.add("hidden");
      return;
    }
    this.checklistPillEl.classList.remove("hidden");
    this.checklistPillEl.textContent = `✓ ${done}/${total} tareas`;
    this.checklistPillEl.classList.toggle("is-complete", done === total);
  }

  private updateEditorVisibility(): void {
    const hasNote = Boolean(this.activeNote);
    this.emptyStateEl.classList.toggle("hidden", hasNote);
    this.editorPaneEl.classList.toggle("hidden", !hasNote);
  }

  private scheduleAutosave(immediate = false): void {
    if (!this.isActiveNoteEditable()) return;
    this.saveStatusEl.textContent = "Guardando...";
    this.saveStatusEl.classList.remove("save-error");
    this.saveRetryBtnEl.classList.add("hidden");
    this.saves.markDirty(immediate);
  }

  private captureActiveNote(): NoteDraft | null {
    const note = this.activeNote;
    if (!note || !this.isActiveNoteEditable()) return null;
    const isPlain = note.editorMode === "plain";
    const plainLanguage = isPlain
      ? (this.plainEditor?.getLanguage() || note.plainLanguage || "plaintext")
      : note.plainLanguage;
    const contentPlain = isPlain
      ? (this.plainEditor?.getText() ?? "")
      : (this.editor?.getText({ blockSeparator: " " }).trim() ?? "");
    return {
      id: note.id,
      password: note.isEncrypted ? (this.unlockedPasswords.get(note.id) ?? null) : null,
      folderId: note.folderId,
      title: this.titleInputEl.value.trim() || "Sin título",
      contentHtml: isPlain
        ? plainTextToSafeHtml(contentPlain, plainLanguage)
        : (this.editor?.getHTML() ?? "<p></p>"),
      contentPlain,
      isPinned: note.isPinned,
      editorMode: note.editorMode,
      plainLanguage,
      isLocked: note.isLocked,
    };
  }

  private writeNoteDraft(draft: NoteDraft): Promise<Note> {
    const { password, isLocked, ...content } = draft;
    if (password !== null) {
      this.resetCryptoAutoLockTimer();
      return api.updateEncryptedNote({ ...content, password });
    }
    return api.updateNote({ ...content, isLocked });
  }

  private async onNoteSaved(draft: NoteDraft, updated: Note, superseded: boolean): Promise<void> {
    const open = this.activeNote;
    if (open?.id === draft.id) {
      // Folder, pin and lock have their own commands and may have changed during the write
      this.activeNote = {
        ...updated,
        title: superseded ? open.title : updated.title,
        folderId: open.folderId,
        isPinned: open.isPinned,
        isLocked: open.isLocked,
      };
      if (!superseded) {
        const now = new Date();
        this.saveStatusEl.textContent = `Guardado · ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
        this.saveStatusEl.classList.remove("save-error");
        this.saveRetryBtnEl.classList.add("hidden");
      }
    }
    if (!updated.isEncrypted) {
      await this.maybeCreateAutoSnapshot(updated);
    }
    await this.showSavedNote(updated);
  }

  private onNoteSaveFailed(err: unknown): void {
    this.saveStatusEl.textContent = "Error al guardar";
    this.saveStatusEl.classList.add("save-error");
    this.saveRetryBtnEl.classList.remove("hidden");
    showStatusToast(`No se pudieron guardar los cambios: ${err}`, "error");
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

    // Real disabled states for History & Indentation (lists + paragraphs)
    setDisabled('[data-cmd="undo"]', !ed.can().undo());
    setDisabled('[data-cmd="redo"]', !ed.can().redo());
    const inList = ed.isActive("listItem") || ed.isActive("taskItem");
    const itemType = ed.isActive("taskItem") ? "taskItem" : "listItem";
    const inParaOrHead = ed.isActive("paragraph") || ed.isActive("heading");
    const currentIndent = inParaOrHead
      ? Number(
          (ed.isActive("heading") ? ed.getAttributes("heading") : ed.getAttributes("paragraph"))
            .indent || 0
        )
      : 0;
    setDisabled(
      '[data-cmd="indent"]',
      inList ? !ed.can().sinkListItem(itemType) : !inParaOrHead || currentIndent >= 6
    );
    setDisabled(
      '[data-cmd="outdent"]',
      inList ? !ed.can().liftListItem(itemType) : !inParaOrHead || currentIndent <= 0
    );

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
    else if (ed.isActive("heading", { level: 4 })) activeHeading = "h4";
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
    if (this.isActiveNotePlain() && this.plainEditor) {
      const s = this.plainEditor.getWordStats();
      this.wordCountBtnEl.innerHTML =
        s.selectionChars > 0
          ? `${s.selectionWords}/${s.words} palabras · ${s.lines} líneas`
          : `${s.lines} ${s.lines === 1 ? "línea" : "líneas"}<span class="char-count"> · ${s.charsWithSpaces} caracteres</span>`;
      return;
    }
    if (!this.editor) return;
    const stats = computeDocumentStats(this.editor);
    this.wordCountBtnEl.innerHTML =
      stats.selectionWords > 0
        ? `${stats.selectionWords}/${stats.words} palabras · ~${stats.readingTimeLabel}`
        : `${stats.words} ${stats.words === 1 ? "palabra" : "palabras"}<span class="char-count"> · ${stats.charsWithSpaces} caracteres</span>`;
  }

  private renderStatsPopover(): void {
    if (this.isActiveNotePlain() && this.plainEditor) {
      const s = this.plainEditor.getWordStats();
      const c = this.plainEditor.getCursorInfo();
      this.statsPopoverEl.innerHTML = `
        <div class="dd-menu-title">Estadísticas · Modo Básico</div>
        <div class="stats-grid">
          <span>Líneas</span><strong>${s.lines}</strong>
          <span>Palabras</span><strong>${s.words}</strong>
          <span>Caracteres (con espacios)</span><strong>${s.charsWithSpaces}</strong>
          <span>Caracteres (sin espacios)</span><strong>${s.charsWithoutSpaces}</strong>
          <span>Cursor</span><strong>Ln ${c.line}, Col ${c.column}</strong>
          ${
            s.selectionChars > 0
              ? `<span>Selección</span><strong>${s.selectionChars} car · ${c.selectedLines} lín</strong>`
              : ""
          }
        </div>
      `;
      return;
    }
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
    if (!this.activeNote) return;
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
    this.findCountEl.classList.remove("find-error");
    this.editor?.commands.clearFindHighlight();
    this.plainEditor?.clearFindHighlight();
  }

  private stepFindMatch(delta: -1 | 1): void {
    const term = this.findInputEl.value;
    if (!term) return;
    if (this.isActiveNotePlain() && this.plainEditor) {
      const probe = this.plainEditor.setFindHighlight(term, this.findOptions, this.findActiveIndex, false);
      if (probe.error || probe.total === 0) {
        this.findCountEl.textContent = probe.error ? "Regex inválida" : "0 coincidencias";
        this.findCountEl.classList.toggle("find-error", Boolean(probe.error));
        return;
      }
      this.findActiveIndex = (this.findActiveIndex + delta + probe.total) % probe.total;
      this.syncFindHighlights(true);
      return;
    }
    if (!this.editor) return;
    const { matches, error } = computeFindMatches(this.editor.state.doc, term, this.findOptions);
    if (error || matches.length === 0) {
      this.findCountEl.textContent = error ? "Regex inválida" : "0 coincidencias";
      this.findCountEl.classList.toggle("find-error", Boolean(error));
      return;
    }
    this.findActiveIndex = (this.findActiveIndex + delta + matches.length) % matches.length;
    this.syncFindHighlights(true);
  }

  private syncFindHighlights(scrollIntoView: boolean): void {
    const term = this.findInputEl.value;
    this.findCountEl.classList.remove("find-error");

    if (!term) {
      this.findCountEl.textContent = "0 coincidencias";
      this.editor?.commands.clearFindHighlight();
      this.plainEditor?.clearFindHighlight();
      return;
    }

    if (this.isActiveNotePlain() && this.plainEditor) {
      const res = this.plainEditor.setFindHighlight(
        term,
        this.findOptions,
        this.findActiveIndex,
        scrollIntoView
      );
      if (res.error) {
        this.findCountEl.textContent = "Regex inválida";
        this.findCountEl.classList.add("find-error");
        return;
      }
      if (res.total === 0) {
        this.findActiveIndex = 0;
        this.findCountEl.textContent = "0 coincidencias";
        return;
      }
      this.findActiveIndex = res.activeIndex;
      this.findCountEl.textContent = `${this.findActiveIndex + 1} / ${res.total}`;
      return;
    }

    if (!this.editor) return;
    const { matches, error } = computeFindMatches(this.editor.state.doc, term, this.findOptions);
    if (error) {
      this.findActiveIndex = 0;
      this.findCountEl.textContent = "Regex inválida";
      this.findCountEl.classList.add("find-error");
      this.editor.commands.clearFindHighlight();
      return;
    }
    if (matches.length === 0) {
      this.findActiveIndex = 0;
      this.findCountEl.textContent = "0 coincidencias";
      this.editor.commands.setFindHighlight(term, 0, this.findOptions);
      return;
    }
    this.findActiveIndex = Math.max(0, Math.min(this.findActiveIndex, matches.length - 1));
    this.findCountEl.textContent = `${this.findActiveIndex + 1} / ${matches.length}`;
    this.editor.commands.setFindHighlight(term, this.findActiveIndex, this.findOptions);

    if (scrollIntoView) {
      window.requestAnimationFrame(() => {
        const activeEl = this.editorPaperEl.querySelector<HTMLElement>(".minerva-find-match-active");
        activeEl?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
  }

  private performReplace(all: boolean): void {
    if (!this.isActiveNoteEditable()) return;
    const needle = this.findInputEl.value;
    if (!needle) return;
    const replacement = this.replaceInputEl.value;

    if (this.isActiveNotePlain() && this.plainEditor) {
      const count = this.plainEditor.replaceInPlain(replacement, all);
      if (count > 0) {
        if (all) {
          this.findActiveIndex = 0;
          this.syncFindHighlights(false);
          showStatusToast(`Se reemplazaron ${count} coincidencias`, "success");
        } else {
          this.syncFindHighlights(true);
        }
      }
      return;
    }

    if (!this.editor) return;
    const { matches, error } = computeFindMatches(this.editor.state.doc, needle, this.findOptions);
    if (error || matches.length === 0) return;

    const tr = this.editor.state.tr;
    if (all) {
      for (const range of [...matches].reverse()) {
        const rep = computeSingleReplacement(range.text, needle, replacement, this.findOptions);
        tr.insertText(rep, range.from, range.to);
      }
      this.editor.view.dispatch(tr);
      this.findActiveIndex = 0;
      this.syncFindHighlights(false);
      showStatusToast(`Se reemplazaron ${matches.length} coincidencias`, "success");
    } else {
      const idx = Math.max(0, Math.min(this.findActiveIndex, matches.length - 1));
      const range = matches[idx];
      const rep = computeSingleReplacement(range.text, needle, replacement, this.findOptions);
      tr.insertText(rep, range.from, range.to);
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
    if (!this.editor || !this.activeNote || !this.isActiveNoteEditable()) return;
    try {
      const dataUrl = await compressImageToDataUrl(file, 1400);
      let srcToInsert = dataUrl;

      // For normal (unencrypted) notes, store image deduplicated via SHA-256 outside SQLite
      if (!this.activeNote.isEncrypted) {
        const mimeMatch = dataUrl.match(/^data:([^;]+);base64,/i);
        const mime = mimeMatch ? mimeMatch[1] : file.type || "image/png";
        const att = await api.saveAttachmentBase64({
          noteId: this.activeNote.id,
          originalName: file.name || "imagen.webp",
          mimeType: mime,
          dataBase64: dataUrl,
        });
        srcToInsert = att.assetUrl;
      }

      this.editor.chain().focus().setImage({ src: srcToInsert, alt: file.name || "Imagen" }).run();
      showStatusToast("Imagen insertada en la nota", "success");
    } catch (err) {
      showStatusToast(`No se pudo insertar la imagen: ${err}`, "error");
    }
  }

  private async saveActiveNoteAsTemplate(): Promise<void> {
    if (!this.activeNote || !this.requireUnlockedNote("guardarla como plantilla")) return;
    if (this.activeNote.isEncrypted) {
      const ok = await confirmDialog({
        title: "La plantilla no estará cifrada",
        message: "Cualquiera que abra Minerva podrá leer el contenido de esta nota en la plantilla. ¿Continuar?",
        confirmText: "Guardar sin cifrar",
        danger: true,
      });
      if (!ok || !this.requireUnlockedNote("guardarla como plantilla")) return;
    }
    const res = await saveTemplateDialog(this.activeNote.title || "Mi plantilla");
    if (!res) return;
    const contentHtml = this.isActiveNotePlain()
      ? plainTextToSafeHtml(
          this.plainEditor?.getText() ?? this.activeNote.contentPlain,
          this.plainEditor?.getLanguage() ?? this.activeNote.plainLanguage
        )
      : (this.editor?.getHTML() ?? "<p></p>");
    try {
      await api.createTemplate({
        name: res.name,
        description: res.description,
        category: res.category,
        contentHtml,
      });
      showStatusToast(`Plantilla "${res.name}" guardada`, "success");
    } catch (err) {
      showStatusToast(`Error guardando plantilla: ${err}`, "error");
    }
  }

  private getActiveExportPayload(): { html: string; prosemirrorJson?: unknown } {
    if (this.isActiveNotePlain() && this.plainEditor) {
      const plain = this.plainEditor.getText();
      const lang = this.plainEditor.getLanguage();
      return { html: plainTextToSafeHtml(plain, lang) };
    }
    return {
      html: this.editor?.getHTML() ?? "<p></p>",
      prosemirrorJson: this.editor?.getJSON(),
    };
  }

  public async quickExportActiveNote(format: ExportFormat): Promise<void> {
    if (!this.activeNote || this.isExporting || !this.requireUnlockedNote("exportarla")) return;
    await this.flushPendingSave();
    this.setExportingState(true);
    try {
      if (format === "pdf") {
        showStatusToast("Generando PDF...", "info");
      }
      const payload = this.getActiveExportPayload();
      const result = await api.quickExportNote({
        title: this.activeNote.title || "Sin título",
        html: payload.html,
        prosemirrorJson: payload.prosemirrorJson,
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
    if (!this.activeNote || this.isExporting || !this.requireUnlockedNote("exportarla")) return;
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
      const payload = this.getActiveExportPayload();
      const result = await api.exportNoteToPath({
        title: this.activeNote.title || "Sin título",
        html: payload.html,
        prosemirrorJson: payload.prosemirrorJson,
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
