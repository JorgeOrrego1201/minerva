import type { Editor } from "@tiptap/core";
import type { Note } from "../types";
import { escapeHtml, formatFullDateEs } from "../utils/date";
import { icons } from "../utils/icons";

export interface SlashItem {
  id: string;
  label: string;
  description: string;
  icon: string;
  keywords: string;
  run: (editor: Editor) => void;
}

export interface EditorPopupMenuHooks {
  getNotes: () => Note[];
  getTags: () => string[];
  onTriggerImageUpload: () => void;
  onCreateOrOpenLinkedNote: (title: string) => void;
}

type PopupMode = "slash" | "wikilink" | "tag" | null;

export class EditorTriggerMenus {
  private editor: Editor;
  private hooks: EditorPopupMenuHooks;
  private el: HTMLElement;
  private mode: PopupMode = null;
  private triggerFrom = 0;
  private query = "";
  private selectedIdx = 0;
  private currentItems: Array<{ label: string; sub: string; icon: string; run: () => void }> = [];

  constructor(editor: Editor, hooks: EditorPopupMenuHooks) {
    this.editor = editor;
    this.hooks = hooks;
    this.el = document.createElement("div");
    this.el.className = "editor-trigger-menu hidden";
    document.body.appendChild(this.el);

    this.el.addEventListener("mousedown", (e) => {
      e.preventDefault();
    });

    document.addEventListener("click", (e) => {
      if (!this.el.contains(e.target as Node)) {
        this.hide();
      }
    });
  }

  public isOpen(): boolean {
    return this.mode !== null && !this.el.classList.contains("hidden");
  }

  public hide(): void {
    this.mode = null;
    this.el.classList.add("hidden");
  }

  public destroy(): void {
    this.el.remove();
  }

  public handleKeyDown(event: KeyboardEvent): boolean {
    if (!this.isOpen()) return false;

    if (event.key === "Escape") {
      event.preventDefault();
      this.hide();
      return true;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (this.currentItems.length > 0) {
        this.selectedIdx = (this.selectedIdx + 1) % this.currentItems.length;
        this.renderItems();
      }
      return true;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (this.currentItems.length > 0) {
        this.selectedIdx =
          (this.selectedIdx - 1 + this.currentItems.length) % this.currentItems.length;
        this.renderItems();
      }
      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      const item = this.currentItems[this.selectedIdx];
      if (item) {
        event.preventDefault();
        this.hide();
        item.run();
        return true;
      }
    }
    return false;
  }

  public update(): void {
    if (!this.editor.isEditable || !this.editor.isFocused) {
      this.hide();
      return;
    }

    const { state } = this.editor;
    const { selection } = state;
    if (!selection.empty) {
      this.hide();
      return;
    }

    const $from = selection.$from;
    if ($from.parent.type.name === "codeBlock") {
      this.hide();
      return;
    }

    const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");

    // 1. Slash command on empty line (or "/query")
    const slashMatch = textBefore.match(/^\/([^\s/]{0,24})$/);
    if (slashMatch) {
      this.mode = "slash";
      this.query = slashMatch[1].toLocaleLowerCase("es-ES");
      this.triggerFrom = selection.from - slashMatch[0].length;
      this.buildSlashItems();
      this.positionAndShow();
      return;
    }

    // 2. Wiki link [[Note
    const wikiMatch = textBefore.match(/\[\[([^[\]]{0,48})$/);
    if (wikiMatch) {
      this.mode = "wikilink";
      this.query = wikiMatch[1].trim().toLocaleLowerCase("es-ES");
      this.triggerFrom = selection.from - wikiMatch[0].length;
      this.buildWikiItems(wikiMatch[1].trim());
      this.positionAndShow();
      return;
    }

    // 3. Tag autocomplete #tag
    const tagMatch = textBefore.match(/(?:^|\s)#([\p{L}\p{N}_-]{1,28})$/u);
    if (tagMatch) {
      this.mode = "tag";
      this.query = tagMatch[1].toLocaleLowerCase("es-ES");
      this.triggerFrom = selection.from - (tagMatch[1].length + 1);
      this.buildTagItems();
      if (this.currentItems.length > 0) {
        this.positionAndShow();
        return;
      }
    }

    this.hide();
  }

  private deleteTriggerRange(): void {
    const to = this.editor.state.selection.from;
    if (to >= this.triggerFrom) {
      this.editor.chain().focus().deleteRange({ from: this.triggerFrom, to }).run();
    }
  }

  private buildSlashItems(): void {
    const all: SlashItem[] = [
      {
        id: "h1",
        label: "Título 1",
        description: "Encabezado principal de sección",
        icon: "H1",
        keywords: "titulo encabezado heading h1",
        run: (ed) => ed.chain().focus().setHeading({ level: 1 }).run(),
      },
      {
        id: "h2",
        label: "Título 2",
        description: "Subtítulo de sección",
        icon: "H2",
        keywords: "titulo subtitulo heading h2",
        run: (ed) => ed.chain().focus().setHeading({ level: 2 }).run(),
      },
      {
        id: "h3",
        label: "Título 3",
        description: "Encabezado menor",
        icon: "H3",
        keywords: "titulo heading h3",
        run: (ed) => ed.chain().focus().setHeading({ level: 3 }).run(),
      },
      {
        id: "bullet",
        label: "Lista con viñetas",
        description: "Lista desordenada simple",
        icon: icons.bulletList(14),
        keywords: "lista vinetas bullet puntos",
        run: (ed) => ed.chain().focus().toggleBulletList().run(),
      },
      {
        id: "ordered",
        label: "Lista numerada",
        description: "Lista ordenada paso a paso",
        icon: icons.orderedList(14),
        keywords: "lista numerada numeros pasos",
        run: (ed) => ed.chain().focus().toggleOrderedList().run(),
      },
      {
        id: "task",
        label: "Lista de tareas",
        description: "Checklist interactivo con casillas",
        icon: icons.taskList(14),
        keywords: "tareas checklist todo pendiente casilla",
        run: (ed) => ed.chain().focus().toggleTaskList().run(),
      },
      {
        id: "table",
        label: "Tabla 3 × 3",
        description: "Insertar tabla con fila de encabezado",
        icon: icons.table(14),
        keywords: "tabla matriz columnas filas",
        run: (ed) =>
          ed.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
      },
      {
        id: "quote",
        label: "Cita",
        description: "Bloque destacado de cita o nota",
        icon: icons.quote(14),
        keywords: "cita blockquote nota destacado",
        run: (ed) => ed.chain().focus().toggleBlockquote().run(),
      },
      {
        id: "code",
        label: "Bloque de código",
        description: "Código con resaltado de sintaxis",
        icon: icons.codeBlock(14),
        keywords: "codigo code bloque programacion",
        run: (ed) => ed.chain().focus().toggleCodeBlock().run(),
      },
      {
        id: "hr",
        label: "Línea divisoria",
        description: "Separador horizontal sutil",
        icon: icons.hr(14),
        keywords: "divisor linea separador hr",
        run: (ed) => ed.chain().focus().setHorizontalRule().run(),
      },
      {
        id: "image",
        label: "Imagen",
        description: "Insertar imagen desde archivo",
        icon: icons.image(14),
        keywords: "imagen foto captura png jpg",
        run: () => this.hooks.onTriggerImageUpload(),
      },
      {
        id: "date",
        label: "Fecha actual",
        description: formatFullDateEs(new Date()),
        icon: icons.calendar(14),
        keywords: "fecha hoy dia calendario",
        run: (ed) => ed.chain().focus().insertContent(formatFullDateEs(new Date())).run(),
      },
      {
        id: "notelink",
        label: "Enlace a otra nota",
        description: "Inserta [[ para vincular notas",
        icon: icons.link(14),
        keywords: "enlace nota wiki vinculo conectar",
        run: (ed) => ed.chain().focus().insertContent("[[").run(),
      },
    ];

    const filtered = this.query
      ? all.filter((i) =>
          `${i.label} ${i.description} ${i.keywords}`
            .toLocaleLowerCase("es-ES")
            .includes(this.query)
        )
      : all;

    this.currentItems = filtered.map((item) => ({
      label: item.label,
      sub: item.description,
      icon: item.icon,
      run: () => {
        this.deleteTriggerRange();
        item.run(this.editor);
      },
    }));
    if (this.selectedIdx >= this.currentItems.length) this.selectedIdx = 0;
  }

  private buildWikiItems(rawQuery: string): void {
    const notes = this.hooks
      .getNotes()
      .filter((n) => !n.deletedAt)
      .filter((n) =>
        this.query ? (n.title || "").toLocaleLowerCase("es-ES").includes(this.query) : true
      )
      .slice(0, 8);

    this.currentItems = notes.map((n) => ({
      label: n.title || "Sin título",
      sub: "Enlazar a esta nota",
      icon: icons.notes(14),
      run: () => {
        this.deleteTriggerRange();
        const safeTitle = escapeHtml(n.title || "Sin título");
        this.editor
          .chain()
          .focus()
          .insertContent(
            `<a href="minerva-note://${n.id}" class="notacal-link minerva-wiki-link">[[${safeTitle}]]</a> `
          )
          .run();
      },
    }));

    if (
      rawQuery.length >= 2 &&
      !notes.some((n) => n.title.toLocaleLowerCase("es-ES") === this.query)
    ) {
      this.currentItems.push({
        label: `Crear y enlazar «${rawQuery}»`,
        sub: "Crea una nota nueva con este título",
        icon: icons.plus(14),
        run: () => {
          this.deleteTriggerRange();
          this.hooks.onCreateOrOpenLinkedNote(rawQuery);
        },
      });
    }

    if (this.selectedIdx >= this.currentItems.length) this.selectedIdx = 0;
  }

  private buildTagItems(): void {
    const tags = this.hooks
      .getTags()
      .filter((t) => t.includes(this.query) && t !== this.query)
      .slice(0, 8);

    this.currentItems = tags.map((tag) => ({
      label: `#${tag}`,
      sub: "Insertar etiqueta existente",
      icon: icons.tag(13),
      run: () => {
        this.deleteTriggerRange();
        this.editor.chain().focus().insertContent(`#${tag} `).run();
      },
    }));
    if (this.selectedIdx >= this.currentItems.length) this.selectedIdx = 0;
  }

  private positionAndShow(): void {
    if (this.currentItems.length === 0) {
      this.hide();
      return;
    }
    this.renderItems();
    this.el.classList.remove("hidden");

    const coords = this.editor.view.coordsAtPos(this.editor.state.selection.from);
    const menuRect = this.el.getBoundingClientRect();
    const left = Math.min(window.innerWidth - menuRect.width - 14, Math.max(12, coords.left));
    let top = coords.bottom + 6;
    if (top + menuRect.height > window.innerHeight - 16) {
      top = Math.max(12, coords.top - menuRect.height - 6);
    }
    this.el.style.left = `${left}px`;
    this.el.style.top = `${top}px`;
  }

  private renderItems(): void {
    const header =
      this.mode === "slash"
        ? "Insertar bloque"
        : this.mode === "wikilink"
          ? "Enlazar nota ([[Nota]])"
          : "Etiquetas (#tag)";

    this.el.innerHTML = `
      <div class="trigger-menu-head">${header}</div>
      ${this.currentItems
        .map(
          (item, i) => `
          <button type="button" class="trigger-menu-item ${i === this.selectedIdx ? "selected" : ""}" data-tidx="${i}">
            <span class="trigger-menu-icon">${item.icon}</span>
            <span class="trigger-menu-text">
              <span class="trigger-menu-label">${escapeHtml(item.label)}</span>
              <span class="trigger-menu-sub">${escapeHtml(item.sub)}</span>
            </span>
          </button>`
        )
        .join("")}
    `;

    this.el.querySelectorAll<HTMLButtonElement>("[data-tidx]").forEach((btn) => {
      btn.addEventListener("mouseenter", () => {
        this.selectedIdx = Number(btn.dataset.tidx);
        this.el
          .querySelectorAll(".trigger-menu-item")
          .forEach((el, idx) => el.classList.toggle("selected", idx === this.selectedIdx));
      });
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const item = this.currentItems[Number(btn.dataset.tidx)];
        if (item) {
          this.hide();
          item.run();
        }
      });
    });
  }
}
