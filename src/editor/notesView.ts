import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import TextAlign from "@tiptap/extension-text-align";
import TextStyle from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import Highlight from "@tiptap/extension-highlight";
import FontFamily from "@tiptap/extension-font-family";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import Table from "@tiptap/extension-table";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import TableRow from "@tiptap/extension-table-row";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Placeholder from "@tiptap/extension-placeholder";
import { FontSize } from "./fontSizeExtension";
import { api } from "../api";
import type { Folder, Note } from "../types";
import { escapeHtml, formatRelativeDateEs } from "../utils/date";
import { confirmDialog, folderDialog, linkDialog, showStatusToast } from "../utils/dialogs";

const FONT_FAMILIES = [
  { label: "Predeterminada", value: "" },
  { label: "Arial", value: "Arial, Helvetica, sans-serif" },
  { label: "Georgia", value: "Georgia, serif" },
  { label: "Times New Roman", value: "'Times New Roman', Times, serif" },
  { label: "Verdana", value: "Verdana, Geneva, sans-serif" },
  { label: "Trebuchet MS", value: "'Trebuchet MS', sans-serif" },
  { label: "Consolas (Mono)", value: "Consolas, 'Courier New', monospace" },
];

const FONT_SIZES = ["12px", "14px", "16px", "18px", "20px", "24px", "28px", "32px"];

const TEXT_COLORS = [
  "#111827",
  "#4B5563",
  "#DC2626",
  "#D97706",
  "#059669",
  "#2563EB",
  "#7C3AED",
  "#DB2777",
];

const HIGHLIGHT_COLORS = [
  "#FEF08A",
  "#BBF7D0",
  "#BFDBFE",
  "#FBCFE8",
  "#FED7AA",
  "#E9D5FF",
];

export class NotesView {
  private root: HTMLElement;
  private folders: Folder[] = [];
  private notes: Note[] = [];
  private trashedNotes: Note[] = [];
  private viewingTrash = false;
  private selectedFolderId: string | null = null;
  private activeNote: Note | null = null;
  private searchQuery = "";
  private editor: Editor | null = null;
  private saveTimer: number | null = null;
  private searchTimer: number | null = null;
  private isHydrating = false;
  private onNotesChanged?: (notes: Note[]) => void;

  // DOM refs
  private folderListEl!: HTMLElement;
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
  private saveStatusEl!: HTMLElement;
  private wordCountEl!: HTMLElement;
  private toolbarEl!: HTMLElement;
  private linkBarEl!: HTMLElement;
  private linkBarUrlEl!: HTMLElement;
  private imageFileInputEl!: HTMLInputElement;
  private findBarEl!: HTMLElement;
  private findInputEl!: HTMLInputElement;
  private replaceInputEl!: HTMLInputElement;
  private findCountEl!: HTMLElement;

  constructor(root: HTMLElement, onNotesChanged?: (notes: Note[]) => void) {
    this.root = root;
    this.onNotesChanged = onNotesChanged;
    this.renderShell();
    this.initEditor();
    this.bindShellEvents();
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

  public async createNewNote(): Promise<void> {
    if (this.viewingTrash) {
      this.viewingTrash = false;
      this.renderFolders();
    }
    const note = await api.createNote({
      folderId: this.selectedFolderId,
      title: "Nueva nota",
      contentHtml: "<p></p>",
      contentPlain: "",
    });
    await this.refreshNotes();
    await this.selectNote(note.id);
    this.titleInputEl.focus();
    this.titleInputEl.select();
  }

  public async openNoteById(noteId: string): Promise<void> {
    this.viewingTrash = false;
    this.selectedFolderId = null;
    this.searchQuery = "";
    this.searchInputEl.value = "";
    this.renderFolders();
    await this.refreshNotes();
    await this.selectNote(noteId);
  }

  public getAllNotes(): Note[] {
    return this.notes;
  }

  private renderShell(): void {
    this.root.innerHTML = `
      <div class="notes-layout">
        <aside class="notes-sidebar">
          <div class="notes-sidebar-header">
            <button class="btn btn-primary btn-block" id="btn-new-note">
              <span class="icon-plus">+</span> Nueva nota
            </button>
            <div class="search-box">
              <svg class="search-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line>
              </svg>
              <input id="notes-search-input" type="search" placeholder="Buscar en notas..." autocomplete="off" />
            </div>
          </div>

          <div class="folders-section">
            <div class="section-header-row">
              <span class="section-label">Carpetas</span>
              <button class="icon-btn-xs" id="btn-add-folder" title="Crear carpeta">+</button>
            </div>
            <div class="folder-chips" id="folder-list"></div>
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
              <span>🗑 Papelera</span>
              <span class="trash-count" id="trash-count-badge">0</span>
            </button>
          </div>
        </aside>

        <section class="editor-area">
          <div class="editor-empty-state" id="editor-empty-state">
            <div class="empty-illustration">📝</div>
            <h3>Selecciona o crea una nota</h3>
            <p>Escribe con formato completo estilo Word, listas con viñetas, listas numeradas y tareas.</p>
            <button class="btn btn-primary" id="btn-empty-new-note">+ Crear mi primera nota</button>
          </div>

          <div class="editor-pane hidden" id="editor-pane">
            <div class="trash-banner hidden" id="trash-banner">
              <span>Esta nota está en la papelera (solo lectura).</span>
              <div class="trash-banner-actions">
                <button class="btn btn-sm btn-primary" id="btn-restore-note">↺ Restaurar nota</button>
                <button class="btn btn-sm btn-danger" id="btn-purge-note">Eliminar definitivamente</button>
              </div>
            </div>

            <div class="editor-topbar">
              <input id="note-title-input" class="note-title-input" type="text" placeholder="Título de la nota..." />
              <div class="editor-topbar-actions">
                <select id="note-folder-select" class="select-compact" title="Carpeta"></select>
                <button class="icon-btn" id="btn-pin-note" title="Fijar nota">📌</button>
                <button class="icon-btn" id="btn-toggle-find" title="Buscar y reemplazar (Ctrl+F)">🔍</button>
                <div class="dropdown-wrap">
                  <button class="icon-btn" id="btn-export-menu" title="Exportar / Imprimir">⤓</button>
                  <div class="dropdown-menu hidden" id="export-dropdown">
                    <button data-export="html">Exportar como HTML (.html)</button>
                    <button data-export="txt">Exportar como texto (.txt)</button>
                    <button data-export="print">Imprimir / Guardar PDF</button>
                  </div>
                </div>
                <button class="icon-btn danger" id="btn-delete-note" title="Mover a la papelera">🗑</button>
              </div>
            </div>

            <div class="word-toolbar" id="word-toolbar">
              <div class="tb-group">
                <button class="tb-btn" data-cmd="undo" title="Deshacer (Ctrl+Z)">↶</button>
                <button class="tb-btn" data-cmd="redo" title="Rehacer (Ctrl+Y)">↷</button>
              </div>
              <span class="tb-sep"></span>

              <div class="tb-group">
                <select class="tb-select" id="tb-heading" title="Estilo de párrafo">
                  <option value="p">Normal</option>
                  <option value="h1">Título 1</option>
                  <option value="h2">Título 2</option>
                  <option value="h3">Título 3</option>
                </select>
                <select class="tb-select" id="tb-font-family" title="Tipo de letra">
                  ${FONT_FAMILIES.map((f) => `<option value="${escapeHtml(f.value)}">${escapeHtml(f.label)}</option>`).join("")}
                </select>
                <select class="tb-select tb-select-sm" id="tb-font-size" title="Tamaño de letra">
                  <option value="">Tamaño</option>
                  ${FONT_SIZES.map((s) => `<option value="${s}">${s.replace("px", "")}</option>`).join("")}
                </select>
              </div>
              <span class="tb-sep"></span>

              <div class="tb-group">
                <button class="tb-btn" data-cmd="bold" title="Negrita (Ctrl+B)"><b>N</b></button>
                <button class="tb-btn" data-cmd="italic" title="Cursiva (Ctrl+I)"><i>K</i></button>
                <button class="tb-btn" data-cmd="underline" title="Subrayado (Ctrl+U)"><u>S</u></button>
                <button class="tb-btn" data-cmd="strike" title="Tachado"><s>T</s></button>
                <button class="tb-btn" data-cmd="code" title="Código en línea">&lt;/&gt;</button>
              </div>
              <span class="tb-sep"></span>

              <div class="tb-group">
                <div class="color-picker-wrap">
                  <button class="tb-btn" id="btn-text-color" title="Color de texto">
                    <span class="color-letter">A</span><span class="color-bar" id="text-color-bar" style="background:#111827"></span>
                  </button>
                  <div class="color-popover hidden" id="text-color-popover">
                    <div class="swatch-grid">
                      ${TEXT_COLORS.map((c) => `<button class="swatch" data-text-color="${c}" style="background:${c}" title="${c}"></button>`).join("")}
                    </div>
                    <div class="popover-footer">
                      <input type="color" id="custom-text-color" value="#111827" title="Color personalizado" />
                      <button class="btn-link" id="reset-text-color">Restablecer</button>
                    </div>
                  </div>
                </div>

                <div class="color-picker-wrap">
                  <button class="tb-btn" id="btn-highlight-color" title="Resaltado">
                    <span class="color-letter">🖍</span><span class="color-bar" id="highlight-color-bar" style="background:#FEF08A"></span>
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

              <div class="tb-group">
                <button class="tb-btn" data-align="left" title="Alinear a la izquierda">⫷</button>
                <button class="tb-btn" data-align="center" title="Centrar">☰</button>
                <button class="tb-btn" data-align="right" title="Alinear a la derecha">⫸</button>
                <button class="tb-btn" data-align="justify" title="Justificar">▤</button>
              </div>
              <span class="tb-sep"></span>

              <div class="tb-group">
                <button class="tb-btn" data-cmd="bulletList" title="Lista con viñetas">•≡</button>
                <button class="tb-btn" data-cmd="orderedList" title="Lista numerada">1.≡</button>
                <button class="tb-btn" data-cmd="taskList" title="Lista de verificación">☑</button>
                <button class="tb-btn" data-cmd="outdent" title="Disminuir sangría (Shift+Tab)">⇤</button>
                <button class="tb-btn" data-cmd="indent" title="Aumentar sangría (Tab)">⇥</button>
              </div>
              <span class="tb-sep"></span>

              <div class="tb-group">
                <button class="tb-btn" data-cmd="blockquote" title="Cita">❝</button>
                <button class="tb-btn" data-cmd="hr" title="Línea divisoria">―</button>
                <button class="tb-btn" data-cmd="link" title="Insertar / editar enlace">🔗</button>
                <div class="color-picker-wrap">
                  <button class="tb-btn" id="btn-table-menu" title="Insertar / editar tabla">⊞</button>
                  <div class="dropdown-menu hidden" id="table-popover">
                    <button data-table-cmd="insert">Insertar tabla (3×3)</button>
                    <button data-table-cmd="addRowAfter">Añadir fila debajo</button>
                    <button data-table-cmd="addColAfter">Añadir columna derecha</button>
                    <button data-table-cmd="delRow">Eliminar fila</button>
                    <button data-table-cmd="delCol">Eliminar columna</button>
                    <button data-table-cmd="toggleHeader">Alternar encabezado</button>
                    <button data-table-cmd="deleteTable" class="danger-link">Eliminar tabla</button>
                  </div>
                </div>
                <button class="tb-btn" id="btn-insert-image" title="Insertar imagen (o pega con Ctrl+V)">🖼</button>
                <input type="file" id="note-image-file-input" accept="image/*" class="hidden" />
                <button class="tb-btn" data-cmd="clearFormat" title="Limpiar formato">Tx</button>
              </div>
            </div>

            <div class="link-context-bar hidden" id="link-context-bar">
              <span class="link-bar-label">🔗</span>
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
              <button class="btn btn-sm" id="btn-replace-one">Reemplazar</button>
              <button class="btn btn-sm" id="btn-replace-all">Reemplazar todo</button>
              <button class="icon-btn-xs" id="btn-close-find" title="Cerrar">✕</button>
            </div>

            <div class="editor-scroll-wrap">
              <div class="editor-paper">
                <div id="tiptap-editor-mount"></div>
              </div>
            </div>

            <div class="editor-statusbar">
              <span id="save-status" class="save-status">Guardado</span>
              <span id="word-count" class="word-count">0 palabras · 0 caracteres</span>
            </div>
          </div>
        </section>
      </div>
    `;

    this.folderListEl = this.root.querySelector("#folder-list")!;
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
    this.saveStatusEl = this.root.querySelector("#save-status")!;
    this.wordCountEl = this.root.querySelector("#word-count")!;
    this.toolbarEl = this.root.querySelector("#word-toolbar")!;
    this.linkBarEl = this.root.querySelector("#link-context-bar")!;
    this.linkBarUrlEl = this.root.querySelector("#link-bar-url")!;
    this.imageFileInputEl = this.root.querySelector("#note-image-file-input")!;
    this.findBarEl = this.root.querySelector("#find-bar")!;
    this.findInputEl = this.root.querySelector("#find-input")!;
    this.replaceInputEl = this.root.querySelector("#replace-input")!;
    this.findCountEl = this.root.querySelector("#find-count")!;
  }

  private initEditor(): void {
    const mount = this.root.querySelector<HTMLElement>("#tiptap-editor-mount")!;
    this.editor = new Editor({
      element: mount,
      extensions: [
        StarterKit.configure({
          heading: { levels: [1, 2, 3] },
        }),
        Underline,
        TextStyle,
        Color,
        Highlight.configure({ multicolor: true }),
        FontFamily,
        FontSize,
        TextAlign.configure({
          types: ["heading", "paragraph"],
        }),
        Link.configure({
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          HTMLAttributes: {
            rel: "noopener noreferrer nofollow",
            class: "notacal-link",
            title: "Ctrl+Clic para abrir enlace",
          },
        }),
        Image.configure({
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
        TaskItem.configure({
          nested: true,
        }),
        Placeholder.configure({
          placeholder:
            "Empieza a escribir tu nota aquí... Usa la barra superior para viñetas, tablas, enlaces, imágenes y formato.",
        }),
      ],
      editorProps: {
        attributes: {
          class: "notacal-prosemirror",
        },
        handleClick: (_view, _pos, event) => {
          const anchor = (event.target as HTMLElement)?.closest<HTMLAnchorElement>("a[href]");
          if (anchor && (event.ctrlKey || event.metaKey || this.activeNote?.deletedAt)) {
            event.preventDefault();
            const href = anchor.getAttribute("href");
            if (href) {
              void api.openExternalUrl(href).catch((err) => showStatusToast(String(err), "error"));
            }
            return true;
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
        this.scheduleAutosave();
      },
      onSelectionUpdate: () => {
        this.syncToolbarState();
      },
      onTransaction: () => {
        this.syncToolbarState();
      },
    });
  }

  private bindShellEvents(): void {
    this.root.querySelector("#btn-new-note")!.addEventListener("click", () => this.createNewNote());
    this.root
      .querySelector("#btn-empty-new-note")!
      .addEventListener("click", () => this.createNewNote());

    this.searchInputEl.addEventListener("input", () => {
      this.searchQuery = this.searchInputEl.value;
      if (this.viewingTrash) {
        this.viewingTrash = false;
        this.renderFolders();
      }
      if (this.searchTimer) window.clearTimeout(this.searchTimer);
      this.searchTimer = window.setTimeout(() => this.refreshNotes(), 180);
    });

    this.root.querySelector("#btn-add-folder")!.addEventListener("click", () => this.promptCreateFolder());

    // Trash toggle & actions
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

    // Safe autosave flush when hiding/closing window
    window.addEventListener("beforeunload", () => {
      void this.flushPendingSave();
    });
    window.addEventListener("blur", () => {
      void this.flushPendingSave();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        void this.flushPendingSave();
      }
    });

    // Export dropdown
    const exportBtn = this.root.querySelector("#btn-export-menu")!;
    const exportMenu = this.root.querySelector("#export-dropdown")!;
    exportBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      exportMenu.classList.toggle("hidden");
    });
    exportMenu.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-export]");
      if (!btn) return;
      exportMenu.classList.add("hidden");
      this.exportActiveNote(btn.dataset.export as "html" | "txt" | "print");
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

    // Word-like Toolbar commands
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
        case "code":
          chain.toggleCode().run();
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
          chain.unsetAllMarks().clearNodes().run();
          break;
      }
    });

    // Table popover menu
    const tableBtn = this.root.querySelector("#btn-table-menu")!;
    const tablePop = this.root.querySelector("#table-popover")!;
    tableBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      tablePop.classList.toggle("hidden");
    });
    tablePop.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.editor || this.activeNote?.deletedAt) return;
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-table-cmd]");
      if (!btn) return;
      tablePop.classList.add("hidden");
      const cmd = btn.dataset.tableCmd;
      const chain = this.editor.chain().focus();
      switch (cmd) {
        case "insert":
          chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
          break;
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

    // Insert image button & file input
    this.root.querySelector("#btn-insert-image")!.addEventListener("click", () => {
      if (this.activeNote?.deletedAt) return;
      this.imageFileInputEl.value = "";
      this.imageFileInputEl.click();
    });
    this.imageFileInputEl.addEventListener("change", () => {
      const file = this.imageFileInputEl.files?.[0];
      if (file) void this.insertImageFile(file);
    });

    // Link context bar actions
    this.root.querySelector("#btn-link-open")!.addEventListener("click", () => {
      const href = this.editor?.getAttributes("link").href as string | undefined;
      if (href) {
        void api.openExternalUrl(href).catch((err) => showStatusToast(String(err), "error"));
      }
    });
    this.root.querySelector("#btn-link-edit")!.addEventListener("click", () => {
      void this.openLinkPrompt();
    });
    this.root.querySelector("#btn-link-remove")!.addEventListener("click", () => {
      this.editor?.chain().focus().extendMarkRange("link").unsetLink().run();
    });

    this.root.querySelector<HTMLSelectElement>("#tb-heading")!.addEventListener("change", (e) => {
      if (!this.editor || this.activeNote?.deletedAt) return;
      const val = (e.target as HTMLSelectElement).value;
      const chain = this.editor.chain().focus();
      if (val === "p") chain.setParagraph().run();
      else if (val === "h1") chain.setHeading({ level: 1 }).run();
      else if (val === "h2") chain.setHeading({ level: 2 }).run();
      else if (val === "h3") chain.setHeading({ level: 3 }).run();
    });

    this.root.querySelector<HTMLSelectElement>("#tb-font-family")!.addEventListener("change", (e) => {
      if (!this.editor || this.activeNote?.deletedAt) return;
      const val = (e.target as HTMLSelectElement).value;
      if (!val) this.editor.chain().focus().unsetFontFamily().run();
      else this.editor.chain().focus().setFontFamily(val).run();
    });

    this.root.querySelector<HTMLSelectElement>("#tb-font-size")!.addEventListener("change", (e) => {
      if (!this.editor || this.activeNote?.deletedAt) return;
      const val = (e.target as HTMLSelectElement).value;
      if (!val) this.editor.chain().focus().unsetFontSize().run();
      else this.editor.chain().focus().setFontSize(val).run();
    });

    const textPop = this.root.querySelector("#text-color-popover")!;
    const hlPop = this.root.querySelector("#highlight-color-popover")!;

    this.root.querySelector("#btn-text-color")!.addEventListener("click", (e) => {
      e.stopPropagation();
      hlPop.classList.add("hidden");
      textPop.classList.toggle("hidden");
    });

    this.root.querySelector("#btn-highlight-color")!.addEventListener("click", (e) => {
      e.stopPropagation();
      textPop.classList.add("hidden");
      hlPop.classList.toggle("hidden");
    });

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

    document.addEventListener("click", () => {
      textPop.classList.add("hidden");
      hlPop.classList.add("hidden");
      exportMenu.classList.add("hidden");
      tablePop.classList.add("hidden");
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

  private async promptCreateFolder(): Promise<void> {
    const res = await folderDialog();
    if (!res) return;
    await api.createFolder(res.name, res.color);
    this.folders = await api.listFolders();
    this.renderFolders();
    showStatusToast(`Carpeta "${res.name}" creada`, "success");
  }

  private async refreshNotes(): Promise<void> {
    const [activeList, trashedList] = await Promise.all([
      api.listNotes(this.selectedFolderId, this.searchQuery || null),
      api.listTrashedNotes(),
    ]);
    this.notes = activeList;
    this.trashedNotes = trashedList;
    const badge = this.root.querySelector("#trash-count-badge");
    if (badge) badge.textContent = String(this.trashedNotes.length);

    this.listHeadingEl.textContent = this.viewingTrash ? "Papelera" : "Notas";
    this.emptyTrashBtnEl.classList.toggle(
      "hidden",
      !this.viewingTrash || this.trashedNotes.length === 0
    );

    this.renderNotesList();
    this.onNotesChanged?.(this.notes);
  }

  private renderNotesList(): void {
    const items = this.viewingTrash ? this.trashedNotes : this.notes;
    if (items.length === 0) {
      this.notesListEl.innerHTML = `<div class="list-empty">${
        this.viewingTrash
          ? "La papelera está vacía."
          : `No hay notas ${this.searchQuery ? "que coincidan" : "en esta vista"}.`
      }</div>`;
      return;
    }

    const folderMap = new Map(this.folders.map((f) => [f.id, f]));
    this.notesListEl.innerHTML = items
      .map((n) => {
        const active = this.activeNote?.id === n.id;
        const folder = n.folderId ? folderMap.get(n.folderId) : null;
        const snippet = (n.contentPlain || "Sin contenido").replace(/\s+/g, " ").slice(0, 88);
        return `
          <div class="note-card ${active ? "active" : ""} ${n.deletedAt ? "trashed-card" : ""}" data-note-id="${n.id}">
            <div class="note-card-top">
              <span class="note-card-title">${n.isPinned ? "📌 " : ""}${escapeHtml(n.title || "Sin título")}</span>
            </div>
            <p class="note-card-snippet">${escapeHtml(snippet)}</p>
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

    this.saveStatusEl.textContent = isTrashed ? "En papelera" : "Guardado";
    this.updateEditorVisibility();
    this.updateWordCount();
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
    await this.refreshNotes();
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
    setActive('[data-cmd="code"]', ed.isActive("code"));
    setActive('[data-cmd="bulletList"]', ed.isActive("bulletList"));
    setActive('[data-cmd="orderedList"]', ed.isActive("orderedList"));
    setActive('[data-cmd="taskList"]', ed.isActive("taskList"));
    setActive('[data-cmd="blockquote"]', ed.isActive("blockquote"));
    setActive('[data-cmd="link"]', ed.isActive("link"));
    setActive("#btn-table-menu", ed.isActive("table"));

    const inLink = ed.isActive("link") && !this.activeNote?.deletedAt;
    this.linkBarEl.classList.toggle("hidden", !inLink);
    if (inLink) {
      this.linkBarUrlEl.textContent = (ed.getAttributes("link").href as string) || "";
    }

    setActive('[data-align="left"]', ed.isActive({ textAlign: "left" }));
    setActive('[data-align="center"]', ed.isActive({ textAlign: "center" }));
    setActive('[data-align="right"]', ed.isActive({ textAlign: "right" }));
    setActive('[data-align="justify"]', ed.isActive({ textAlign: "justify" }));

    const headingSel = this.toolbarEl.querySelector<HTMLSelectElement>("#tb-heading")!;
    if (ed.isActive("heading", { level: 1 })) headingSel.value = "h1";
    else if (ed.isActive("heading", { level: 2 })) headingSel.value = "h2";
    else if (ed.isActive("heading", { level: 3 })) headingSel.value = "h3";
    else headingSel.value = "p";

    const textAttrs = ed.getAttributes("textStyle");
    const fontSel = this.toolbarEl.querySelector<HTMLSelectElement>("#tb-font-family")!;
    fontSel.value = textAttrs.fontFamily || "";

    const sizeSel = this.toolbarEl.querySelector<HTMLSelectElement>("#tb-font-size")!;
    sizeSel.value = textAttrs.fontSize || "";

    // Sync active text color & highlight indicators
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
    const text = this.editor.getText({ blockSeparator: " " }).trim();
    const words = text ? text.split(/\s+/).length : 0;
    const chars = text.length;
    this.wordCountEl.textContent = `${words} ${words === 1 ? "palabra" : "palabras"} · ${chars} caracteres`;
  }

  private toggleFindBar(forceOpen = false): void {
    if (this.activeNote?.deletedAt) return;
    if (forceOpen) {
      this.findBarEl.classList.remove("hidden");
    } else {
      this.findBarEl.classList.toggle("hidden");
    }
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

  /** Uses native ProseMirror transactions to preserve Ctrl+Z undo history and inline marks. */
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

  private exportActiveNote(format: "html" | "txt" | "print"): void {
    if (!this.activeNote || !this.editor) return;
    if (format === "print") {
      window.print();
      return;
    }
    const safeName = (this.activeNote.title || "nota").replace(/[\\/:*?"<>|]/g, "_");
    const content =
      format === "html"
        ? `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${escapeHtml(this.activeNote.title)}</title><style>body{font-family:system-ui,sans-serif;max-width:780px;margin:40px auto;line-height:1.6;color:#111827;padding:0 20px;}table{border-collapse:collapse;width:100%;margin:14px 0;}th,td{border:1px solid #cbd5e1;padding:8px 10px;text-align:left;}th{background:#f1f5f9;}img{max-width:100%;height:auto;border-radius:6px;}</style></head><body><h1>${escapeHtml(this.activeNote.title)}</h1>${this.editor.getHTML()}</body></html>`
        : `${this.activeNote.title}\n${"=".repeat(this.activeNote.title.length)}\n\n${this.editor.getText()}`;

    const blob = new Blob([content], {
      type: format === "html" ? "text/html;charset=utf-8" : "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeName}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
    showStatusToast(`Nota exportada como .${format}`, "success");
  }
}

function compressImageToDataUrl(file: File, maxWidth: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Error leyendo el archivo de imagen"));
    reader.onload = () => {
      const rawUrl = String(reader.result || "");
      // Keep small GIFs/SVGs or images < 150 KB untouched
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
