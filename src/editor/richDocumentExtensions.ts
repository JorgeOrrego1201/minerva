import { Extension, Mark, Node, mergeAttributes, InputRule } from "@tiptap/core";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import { escapeHtml } from "../utils/date";
import { icons } from "../utils/icons";

// ==================== 1. PARAGRAPH INDENTATION ====================

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    paragraphIndent: {
      indentParagraph: () => ReturnType;
      outdentParagraph: () => ReturnType;
      resetParagraphIndent: () => ReturnType;
    };
    callout: {
      setCallout: (variant?: CalloutVariant) => ReturnType;
    };
    toggleBlock: {
      insertToggleBlock: (summary?: string) => ReturnType;
    };
    pageBreak: {
      insertPageBreak: () => ReturnType;
    };
    tocBlock: {
      insertTocBlock: () => ReturnType;
    };
    commentMark: {
      setCommentMark: (commentId: string) => ReturnType;
      unsetCommentMarkById: (commentId: string) => ReturnType;
    };
    smartChip: {
      insertSmartChip: (attrs: {
        chipType: "date" | "event";
        label: string;
        refId?: string;
        meta?: string;
      }) => ReturnType;
    };
  }
}

export const ParagraphIndent = Extension.create({
  name: "paragraphIndent",

  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          indent: {
            default: 0,
            parseHTML: (el) => {
              const raw = el.getAttribute("data-indent");
              if (raw) {
                const n = parseInt(raw, 10);
                return Number.isNaN(n) ? 0 : Math.max(0, Math.min(6, n));
              }
              return 0;
            },
            renderHTML: (attrs) => {
              const lvl = Number(attrs.indent) || 0;
              if (lvl <= 0) return {};
              return {
                "data-indent": String(lvl),
                style: `padding-left: ${lvl * 24}px`,
              };
            },
          },
        },
      },
    ];
  },

  addCommands() {
    const adjust =
      (delta: number) =>
      ({ state, tr, dispatch }: { state: any; tr: any; dispatch?: any }) => {
        const { from, to } = state.selection;
        let changed = false;
        state.doc.nodesBetween(from, to, (node: any, pos: number) => {
          if (node.type.name === "paragraph" || node.type.name === "heading") {
            const cur = Number(node.attrs.indent) || 0;
            const next = Math.max(0, Math.min(6, cur + delta));
            if (next !== cur) {
              tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next });
              changed = true;
            }
          }
        });
        if (changed && dispatch) dispatch(tr);
        return changed;
      };

    return {
      indentParagraph: () => adjust(1),
      outdentParagraph: () => adjust(-1),
      resetParagraphIndent:
        () =>
        ({ state, tr, dispatch }) => {
          const { from, to } = state.selection;
          let changed = false;
          state.doc.nodesBetween(from, to, (node, pos) => {
            if (
              (node.type.name === "paragraph" || node.type.name === "heading") &&
              Number(node.attrs.indent) > 0
            ) {
              tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: 0 });
              changed = true;
            }
          });
          if (changed && dispatch) dispatch(tr);
          return changed;
        },
    };
  },
});

// ==================== 2. ENHANCED TABLE CELLS (BACKGROUND COLOR) ====================

export const EnhancedTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      backgroundColor: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-bg") || el.style.backgroundColor || null,
        renderHTML: (attrs) => {
          if (!attrs.backgroundColor) return {};
          return {
            "data-bg": attrs.backgroundColor,
            style: `background-color: ${attrs.backgroundColor}`,
          };
        },
      },
    };
  },
});

export const EnhancedTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      backgroundColor: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-bg") || el.style.backgroundColor || null,
        renderHTML: (attrs) => {
          if (!attrs.backgroundColor) return {};
          return {
            "data-bg": attrs.backgroundColor,
            style: `background-color: ${attrs.backgroundColor}`,
          };
        },
      },
    };
  },
});

// ==================== 3. CALLOUT BLOCK ====================

export type CalloutVariant = "info" | "tip" | "warning" | "important";

const CALLOUT_META: Record<CalloutVariant, { label: string }> = {
  info: { label: "Información" },
  tip: { label: "Consejo" },
  warning: { label: "Advertencia" },
  important: { label: "Importante" },
};

export const CalloutBlock = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      variant: {
        default: "info",
        parseHTML: (el) => el.getAttribute("data-callout") || "info",
        renderHTML: (attrs) => ({ "data-callout": attrs.variant || "info" }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "aside[data-callout]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["aside", mergeAttributes(HTMLAttributes, { class: "minerva-callout" }), 0];
  },

  addCommands() {
    return {
      setCallout:
        (variant: CalloutVariant = "info") =>
        ({ commands }) => {
          return commands.insertContent({
            type: this.name,
            attrs: { variant },
            content: [{ type: "paragraph" }],
          });
        },
    };
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement("aside");
      dom.className = "minerva-callout";

      const header = document.createElement("div");
      header.className = "minerva-callout-head";
      header.contentEditable = "false";

      const select = document.createElement("select");
      select.className = "minerva-callout-select";
      select.title = "Tipo de bloque de aviso";
      (Object.keys(CALLOUT_META) as CalloutVariant[]).forEach((v) => {
        const opt = document.createElement("option");
        opt.value = v;
        opt.textContent = CALLOUT_META[v].label;
        select.appendChild(opt);
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "minerva-callout-del";
      delBtn.title = "Eliminar bloque";
      delBtn.innerHTML = icons.close(12);

      header.appendChild(select);
      header.appendChild(delBtn);

      const contentDOM = document.createElement("div");
      contentDOM.className = "minerva-callout-body";

      dom.appendChild(header);
      dom.appendChild(contentDOM);

      let currentNode = node;

      const sync = (n: typeof node) => {
        currentNode = n;
        const v = ((n.attrs.variant as string) || "info") as CalloutVariant;
        dom.setAttribute("data-callout", v);
        select.value = CALLOUT_META[v] ? v : "info";
        select.disabled = !editor.isEditable;
        delBtn.style.display = editor.isEditable ? "" : "none";
      };
      sync(node);

      select.addEventListener("change", () => {
        if (!editor.isEditable) return;
        const pos = typeof getPos === "function" ? getPos() : null;
        if (pos === null || pos === undefined) return;
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, {
            ...currentNode.attrs,
            variant: select.value,
          })
        );
      });

      delBtn.addEventListener("mousedown", (e) => e.preventDefault());
      delBtn.addEventListener("click", () => {
        if (!editor.isEditable) return;
        const pos = typeof getPos === "function" ? getPos() : null;
        if (pos === null || pos === undefined) return;
        editor.view.dispatch(editor.state.tr.delete(pos, pos + currentNode.nodeSize));
      });

      return {
        dom,
        contentDOM,
        update: (updated) => {
          if (updated.type !== this.type) return false;
          sync(updated);
          return true;
        },
        stopEvent: (e) => Boolean((e.target as HTMLElement | null)?.closest(".minerva-callout-head")),
      };
    };
  },
});

// ==================== 4. COLLAPSIBLE TOGGLE BLOCK ====================

export const ToggleBlock = Node.create({
  name: "toggleBlock",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      summary: {
        default: "Sección desplegable",
        parseHTML: (el) => el.getAttribute("data-summary") || "Sección desplegable",
        renderHTML: (attrs) => ({ "data-summary": attrs.summary || "Sección desplegable" }),
      },
      open: {
        default: true,
        parseHTML: (el) => el.getAttribute("data-open") !== "false",
        renderHTML: (attrs) => ({
          "data-open": attrs.open === false ? "false" : "true",
          ...(attrs.open === false ? {} : { open: "open" }),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "details.minerva-toggle" }, { tag: "details[data-summary]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["details", mergeAttributes(HTMLAttributes, { class: "minerva-toggle" }), 0];
  },

  addCommands() {
    return {
      insertToggleBlock:
        (summary = "Sección desplegable") =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { summary, open: true },
            content: [{ type: "paragraph" }],
          }),
    };
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement("div");
      dom.className = "minerva-toggle";

      const head = document.createElement("div");
      head.className = "minerva-toggle-head";
      head.contentEditable = "false";

      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "minerva-toggle-arrow";
      toggleBtn.title = "Expandir o contraer sección";
      toggleBtn.innerHTML = icons.chevronRightSm(14);

      const summaryInput = document.createElement("input");
      summaryInput.type = "text";
      summaryInput.className = "minerva-toggle-title";
      summaryInput.placeholder = "Título de la sección desplegable...";

      head.appendChild(toggleBtn);
      head.appendChild(summaryInput);

      const contentDOM = document.createElement("div");
      contentDOM.className = "minerva-toggle-body";

      dom.appendChild(head);
      dom.appendChild(contentDOM);

      let currentNode = node;

      const patchAttrs = (patch: Record<string, unknown>) => {
        const pos = typeof getPos === "function" ? getPos() : null;
        if (pos === null || pos === undefined) return;
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, { ...currentNode.attrs, ...patch })
        );
      };

      const sync = (n: typeof node) => {
        currentNode = n;
        const isOpen = n.attrs.open !== false;
        dom.classList.toggle("is-open", isOpen);
        contentDOM.classList.toggle("hidden", !isOpen);
        if (document.activeElement !== summaryInput) {
          summaryInput.value = (n.attrs.summary as string) || "";
        }
        summaryInput.readOnly = !editor.isEditable;
      };
      sync(node);

      toggleBtn.addEventListener("mousedown", (e) => e.preventDefault());
      toggleBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        patchAttrs({ open: currentNode.attrs.open === false });
      });

      summaryInput.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          summaryInput.blur();
        }
      });
      summaryInput.addEventListener("blur", () => {
        if (!editor.isEditable) return;
        const val = summaryInput.value.trim() || "Sección desplegable";
        if (val !== currentNode.attrs.summary) {
          patchAttrs({ summary: val });
        }
      });

      return {
        dom,
        contentDOM,
        update: (updated) => {
          if (updated.type !== this.type) return false;
          sync(updated);
          return true;
        },
        stopEvent: (e) => Boolean((e.target as HTMLElement | null)?.closest(".minerva-toggle-head")),
      };
    };
  },
});

// ==================== 5. PAGE BREAK NODE ====================

export const PageBreakNode = Node.create({
  name: "pageBreak",
  group: "block",
  atom: true,

  parseHTML() {
    return [{ tag: 'hr[data-type="page-break"]' }];
  },

  renderHTML() {
    return ["hr", { "data-type": "page-break", class: "minerva-page-break" }];
  },

  addCommands() {
    return {
      insertPageBreak:
        () =>
        ({ commands }) =>
          commands.insertContent([{ type: this.name }, { type: "paragraph" }]),
    };
  },

  addNodeView() {
    return () => {
      const dom = document.createElement("div");
      dom.className = "minerva-page-break-view";
      dom.contentEditable = "false";
      dom.innerHTML = `<span class="mpb-line"></span><span class="mpb-label">Salto de página</span><span class="mpb-line"></span>`;
      return { dom };
    };
  },
});

// ==================== 6. INSERTABLE TABLE OF CONTENTS (TOC) ====================

export const TocBlock = Node.create({
  name: "tocBlock",
  group: "block",
  atom: true,

  parseHTML() {
    return [{ tag: 'div[data-type="toc"]' }];
  },

  renderHTML() {
    return ["div", { "data-type": "toc", class: "minerva-toc" }];
  },

  addCommands() {
    return {
      insertTocBlock:
        () =>
        ({ commands }) =>
          commands.insertContent([{ type: this.name }, { type: "paragraph" }]),
    };
  },

  addNodeView() {
    return ({ editor, getPos, node }) => {
      const dom = document.createElement("div");
      dom.className = "minerva-toc";
      dom.contentEditable = "false";

      const renderList = () => {
        const items: Array<{ level: number; text: string; pos: number }> = [];
        editor.state.doc.descendants((n, pos) => {
          if (n.type.name === "heading") {
            const text = n.textContent.trim();
            if (text) {
              items.push({ level: Number(n.attrs.level) || 1, text, pos });
            }
          }
        });

        dom.innerHTML = `
          <div class="minerva-toc-head">
            <span>Tabla de contenidos</span>
            ${editor.isEditable ? `<button type="button" class="minerva-toc-del" title="Quitar tabla de contenidos">${icons.close(12)}</button>` : ""}
          </div>
          ${
            items.length === 0
              ? `<div class="minerva-toc-empty">Añade encabezados (Título 1–4) y se listarán aquí automáticamente.</div>`
              : `<div class="minerva-toc-list">${items
                  .map(
                    (it) =>
                      `<button type="button" class="minerva-toc-item toc-lvl-${Math.min(4, it.level)}" data-toc-pos="${it.pos}">${escapeHtml(it.text)}</button>`
                  )
                  .join("")}</div>`
          }
        `;

        dom.querySelector(".minerva-toc-del")?.addEventListener("click", (e) => {
          e.stopPropagation();
          const pos = typeof getPos === "function" ? getPos() : null;
          if (pos !== null && pos !== undefined) {
            editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize));
          }
        });

        dom.querySelectorAll<HTMLButtonElement>("[data-toc-pos]").forEach((btn) => {
          btn.addEventListener("click", (e) => {
            e.stopPropagation();
            const pos = Number(btn.dataset.tocPos);
            const targetDom = editor.view.nodeDOM(pos) as HTMLElement | null;
            targetDom?.scrollIntoView({ behavior: "smooth", block: "start" });
            editor.chain().focus().setTextSelection(pos + 1).run();
          });
        });
      };

      const onUpdate = () => renderList();
      editor.on("update", onUpdate);
      renderList();

      return {
        dom,
        destroy: () => {
          editor.off("update", onUpdate);
        },
        stopEvent: () => true,
      };
    };
  },
});

// ==================== 7. COMMENT ANCHOR MARK ====================

export const CommentMark = Mark.create({
  name: "commentMark",
  inclusive: false,
  excludes: "",

  addAttributes() {
    return {
      commentId: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-comment-id"),
        renderHTML: (attrs) =>
          attrs.commentId ? { "data-comment-id": attrs.commentId } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-comment-id]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { class: "minerva-comment-mark" }), 0];
  },

  addCommands() {
    return {
      setCommentMark:
        (commentId: string) =>
        ({ commands }) =>
          commands.setMark(this.name, { commentId }),
      unsetCommentMarkById:
        (commentId: string) =>
        ({ state, tr, dispatch }) => {
          const markType = state.schema.marks[this.name];
          if (!markType) return false;
          let changed = false;
          state.doc.descendants((node, pos) => {
            if (!node.isText) return;
            for (const m of node.marks) {
              if (m.type === markType && m.attrs.commentId === commentId) {
                tr.removeMark(pos, pos + node.nodeSize, m);
                changed = true;
              }
            }
          });
          if (changed && dispatch) dispatch(tr);
          return changed;
        },
    };
  },
});

// ==================== 8. SMART CHIPS (@fecha / @evento) ====================

export const SmartChipNode = Node.create({
  name: "smartChip",
  group: "inline",
  inline: true,
  atom: true,

  addAttributes() {
    return {
      chipType: {
        default: "date",
        parseHTML: (el) => el.getAttribute("data-chip-type") || "date",
        renderHTML: (attrs) => ({ "data-chip-type": attrs.chipType || "date" }),
      },
      label: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-chip-label") || el.textContent || "",
        renderHTML: (attrs) => ({ "data-chip-label": attrs.label || "" }),
      },
      refId: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-chip-ref") || "",
        renderHTML: (attrs) => (attrs.refId ? { "data-chip-ref": attrs.refId } : {}),
      },
      meta: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-chip-meta") || "",
        renderHTML: (attrs) => (attrs.meta ? { "data-chip-meta": attrs.meta } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-chip-type]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const label = (node.attrs.label as string) || "";
    const meta = (node.attrs.meta as string) || "";
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        class: `minerva-smart-chip chip-${node.attrs.chipType || "date"}`,
        title: meta || label,
      }),
      label,
    ];
  },

  addCommands() {
    return {
      insertSmartChip:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent([
            { type: this.name, attrs },
            { type: "text", text: " " },
          ]),
    };
  },
});

// ==================== 9. TYPOGRAPHY SHORTCUTS ====================

export const TypographyShortcuts = Extension.create({
  name: "typographyShortcuts",

  addInputRules() {
    return [
      new InputRule({ find: /-- $/, handler: ({ state, range }) => { state.tr.insertText("— ", range.from, range.to); } }),
      new InputRule({ find: /-> $/, handler: ({ state, range }) => { state.tr.insertText("→ ", range.from, range.to); } }),
      new InputRule({ find: /<- $/, handler: ({ state, range }) => { state.tr.insertText("← ", range.from, range.to); } }),
      new InputRule({ find: /\.\.\. $/, handler: ({ state, range }) => { state.tr.insertText("… ", range.from, range.to); } }),
      new InputRule({ find: /\(c\)$/i, handler: ({ state, range }) => { state.tr.insertText("©", range.from, range.to); } }),
    ];
  },
});
