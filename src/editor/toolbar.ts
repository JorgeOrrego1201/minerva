import type { Editor } from "@tiptap/core";
import { api } from "../api";
import { escapeHtml } from "../utils/date";
import { linkDialog, showStatusToast } from "../utils/dialogs";
import {
  applyFormatStyle,
  applyTextCaseToSelection,
  captureFormatStyle,
  cleanRichWhitespace,
  dedupeRichBlocks,
  duplicateRichBlockOrSelection,
  moveRichBlock,
  sortRichBlocks,
  type CopiedFormatStyle,
  type TextCaseMode,
} from "./editorHelpers";
import { FONT_FAMILIES, HEADING_STYLES } from "./notesShell";
import type { Popovers } from "./popovers";
import { plainTextToRichParagraphsHtml } from "./textOperations";

export interface ToolbarHooks {
  getEditor: () => Editor | null;
  isActiveNotePlain: () => boolean;
  isActiveNoteEditable: () => boolean;
  isActiveNoteTrashed: () => boolean;
  onOpenSymbolsPicker: () => void;
  onOpenNote: (noteId: string) => Promise<void>;
}

/** Formatting toolbar of rich notes, with its menus, the link bar and the format painter. */
export class ToolbarController {
  private root: HTMLElement;
  private popovers: Popovers;
  private hooks: ToolbarHooks;
  private toolbarEl: HTMLElement;
  private headingLabelEl: HTMLElement;
  private fontLabelEl: HTMLElement;
  private fontSizeInputEl: HTMLInputElement;
  private lineHeightLabelEl: HTMLElement;
  private linkBarEl: HTMLElement;
  private linkBarUrlEl: HTMLElement;
  private copiedFormat: CopiedFormatStyle | null = null;
  private formatPainterArmed = false;

  constructor(root: HTMLElement, popovers: Popovers, hooks: ToolbarHooks) {
    this.root = root;
    this.popovers = popovers;
    this.hooks = hooks;
    this.toolbarEl = root.querySelector("#word-toolbar")!;
    this.headingLabelEl = root.querySelector("#dd-heading-label")!;
    this.fontLabelEl = root.querySelector("#dd-font-label")!;
    this.fontSizeInputEl = root.querySelector("#tb-font-size-input")!;
    this.lineHeightLabelEl = root.querySelector("#dd-lh-label")!;
    this.linkBarEl = root.querySelector("#link-context-bar")!;
    this.linkBarUrlEl = root.querySelector("#link-bar-url")!;
    this.bindFormatPainter();
    this.bindMoreFormat();
    this.bindHeadings();
    this.bindFonts();
    this.bindFontSize();
    this.bindLineHeight();
    this.bindColors();
    this.bindTablePicker();
    this.bindCommands();
    this.bindLinkBar();
  }

  private get editor(): Editor | null {
    return this.hooks.getEditor();
  }

  private menu(id: string): HTMLElement {
    return this.root.querySelector<HTMLElement>(`#${id}`)!;
  }

  public sync(): void {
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

    const inLink = ed.isActive("link") && !this.hooks.isActiveNoteTrashed();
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

  /** Copies the format of the selection, to apply it later with `pasteFormat`. */
  public copyFormat(): void {
    if (!this.editor) return;
    this.copiedFormat = captureFormatStyle(this.editor);
    showStatusToast("Formato copiado (Ctrl+Alt+V para aplicar)", "info");
  }

  /** False if there is no copied format. */
  public pasteFormat(): boolean {
    if (!this.editor || !this.copiedFormat) return false;
    applyFormatStyle(this.editor, this.copiedFormat);
    showStatusToast("Formato aplicado", "success");
    return true;
  }

  public isFormatPainterArmed(): boolean {
    return this.formatPainterArmed;
  }

  /** With the painter armed, the next text selected gets the copied format. */
  public selectionChanged(): void {
    if (!this.formatPainterArmed || !this.editor || this.editor.state.selection.empty) return;
    if (this.pasteFormat()) this.disarmFormatPainter();
  }

  public disarmFormatPainter(): void {
    this.formatPainterArmed = false;
    this.root.querySelector("#btn-format-painter")?.classList.remove("active");
    this.root.querySelector("#editor-paper")!.classList.remove("format-painter-cursor");
    this.root.querySelector("#format-painter-pill")!.classList.add("hidden");
  }

  public async pastePlainText(): Promise<void> {
    if (!this.editor || !this.hooks.isActiveNoteEditable() || this.hooks.isActiveNotePlain()) return;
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

  public async openLinkPrompt(): Promise<void> {
    if (!this.editor || this.hooks.isActiveNoteTrashed()) return;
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

  private runRichLineOperation(op: string): void {
    if (!this.editor || !this.hooks.isActiveNoteEditable() || this.hooks.isActiveNotePlain()) return;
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

  private bindFormatPainter(): void {
    this.root.querySelector("#btn-format-painter")!.addEventListener("click", () => {
      if (!this.editor || this.hooks.isActiveNoteTrashed()) return;
      if (this.formatPainterArmed) {
        this.disarmFormatPainter();
        return;
      }
      this.copiedFormat = captureFormatStyle(this.editor);
      this.formatPainterArmed = true;
      this.root.querySelector("#btn-format-painter")!.classList.add("active");
      this.root.querySelector("#editor-paper")!.classList.add("format-painter-cursor");
      this.root.querySelector("#format-painter-pill")!.classList.remove("hidden");
    });
    this.root.querySelector("#btn-cancel-fp")!.addEventListener("click", () => {
      this.disarmFormatPainter();
    });
  }

  private bindMoreFormat(): void {
    const moreFmtMenu = this.menu("menu-more-format");

    this.root
      .querySelector("#btn-more-format")!
      .addEventListener("click", (e) => this.popovers.toggle(moreFmtMenu, e));
    moreFmtMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.editor || !this.hooks.isActiveNoteEditable()) return;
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
        void this.pastePlainText();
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
          this.hooks.onOpenSymbolsPicker();
          break;
        case "clearFormat":
          chain.unsetAllMarks().unsetLineHeight().unsetParagraphSpacing().resetParagraphIndent().clearNodes().run();
          break;
      }
    });
  }

  private bindHeadings(): void {
    const headingMenu = this.menu("menu-dd-heading");

    this.root
      .querySelector("#btn-dd-heading")!
      .addEventListener("click", (e) => this.popovers.toggle(headingMenu, e));
    headingMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.editor || this.hooks.isActiveNoteTrashed()) return;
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
  }

  private bindFonts(): void {
    const fontMenu = this.menu("menu-dd-font");

    this.root
      .querySelector("#btn-dd-font")!
      .addEventListener("click", (e) => this.popovers.toggle(fontMenu, e));
    fontMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.editor || this.hooks.isActiveNoteTrashed()) return;
      const item = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-font-val]");
      if (!item) return;
      const val = item.dataset.fontVal ?? "";
      if (!val) this.editor.chain().focus().unsetFontFamily().run();
      else this.editor.chain().focus().setFontFamily(val).run();
      fontMenu.classList.add("hidden");
    });
  }

  private bindFontSize(): void {
    const sizeMenu = this.menu("menu-dd-size");

    const applyFontSizePx = (px: number) => {
      if (!this.editor || this.hooks.isActiveNoteTrashed()) return;
      const clamped = Math.min(200, Math.max(6, Math.round(px)));
      this.editor.chain().focus().setFontSize(`${clamped}px`).run();
      this.fontSizeInputEl.value = String(clamped);
    };

    this.root
      .querySelector("#btn-dd-size")!
      .addEventListener("click", (e) => this.popovers.toggle(sizeMenu, e));
    sizeMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.editor || this.hooks.isActiveNoteTrashed()) return;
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
        this.sync();
        this.editor?.commands.focus();
      }
    });
    this.fontSizeInputEl.addEventListener("change", () => {
      const parsed = parseFloat(this.fontSizeInputEl.value.replace(",", "."));
      if (!Number.isNaN(parsed)) {
        applyFontSizePx(parsed);
      } else {
        this.sync();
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
  }

  private bindLineHeight(): void {
    const lhMenu = this.menu("menu-dd-lineheight");

    this.root
      .querySelector("#btn-dd-lineheight")!
      .addEventListener("click", (e) => this.popovers.toggle(lhMenu, e));
    lhMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!this.editor || this.hooks.isActiveNoteTrashed()) return;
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
      if (!this.editor || this.hooks.isActiveNoteTrashed()) return;
      const raw = psBeforeSel.value;
      this.editor.chain().focus().setSpaceBefore(raw === "" ? null : Number(raw)).run();
    });
    psAfterSel.addEventListener("change", () => {
      if (!this.editor || this.hooks.isActiveNoteTrashed()) return;
      const raw = psAfterSel.value;
      this.editor.chain().focus().setSpaceAfter(raw === "" ? null : Number(raw)).run();
    });
  }

  private bindColors(): void {
    const textPop = this.menu("text-color-popover");
    const hlPop = this.menu("highlight-color-popover");

    this.root
      .querySelector("#btn-text-color")!
      .addEventListener("click", (e) => this.popovers.toggle(textPop, e));
    this.root
      .querySelector("#btn-highlight-color")!
      .addEventListener("click", (e) => this.popovers.toggle(hlPop, e));

    textPop.addEventListener("click", (e) => {
      e.stopPropagation();
      const sw = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-text-color]");
      if (sw && this.editor && !this.hooks.isActiveNoteTrashed()) {
        const c = sw.dataset.textColor!;
        this.editor.chain().focus().setColor(c).run();
        (this.root.querySelector("#text-color-bar") as HTMLElement).style.background = c;
        textPop.classList.add("hidden");
      }
    });

    this.root.querySelector<HTMLInputElement>("#custom-text-color")!.addEventListener("input", (e) => {
      if (!this.editor || this.hooks.isActiveNoteTrashed()) return;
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
      if (sw && this.editor && !this.hooks.isActiveNoteTrashed()) {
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
  }

  private bindTablePicker(): void {
    const tablePop = this.menu("table-popover");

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
      if (!this.editor || this.hooks.isActiveNoteTrashed()) return;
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
      this.popovers.toggle(tablePop, e);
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
      if (!this.editor || this.hooks.isActiveNoteTrashed()) return;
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
  }

  private bindCommands(): void {
    this.toolbarEl.addEventListener("click", (e) => {
      if (!this.editor || this.hooks.isActiveNoteTrashed()) return;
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
  }

  private bindLinkBar(): void {
    this.root.querySelector("#btn-link-open")!.addEventListener("click", () => {
      const href = this.editor?.getAttributes("link").href as string | undefined;
      if (!href) return;
      if (href.startsWith("minerva-note://")) {
        void this.hooks.onOpenNote(href.slice("minerva-note://".length));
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
  }
}
