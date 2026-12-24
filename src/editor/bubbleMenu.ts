import type { Editor } from "@tiptap/core";
import { icons } from "../utils/icons";
import { applyTextCaseToSelection } from "./editorHelpers";

export interface BubbleMenuHooks {
  onOpenLink: () => void;
  onAddComment?: () => void;
}

export class EditorBubbleMenu {
  private editor: Editor;
  private hooks: BubbleMenuHooks;
  private el: HTMLElement;
  private isPointerDown = false;
  private showTimer: number | null = null;
  private onPointerDownBound: (e: PointerEvent) => void;
  private onPointerUpBound: () => void;
  private onWindowBlurBound: () => void;

  constructor(editor: Editor, hooks: BubbleMenuHooks) {
    this.editor = editor;
    this.hooks = hooks;
    this.el = document.createElement("div");
    this.el.className = "editor-bubble-menu hidden";
    this.el.innerHTML = `
      <button type="button" class="bm-btn" data-bm="bold" title="Negrita (Ctrl+B)">${icons.bold(15)}</button>
      <button type="button" class="bm-btn" data-bm="italic" title="Cursiva (Ctrl+I)">${icons.italic(15)}</button>
      <button type="button" class="bm-btn" data-bm="underline" title="Subrayado (Ctrl+U)">${icons.underline(15)}</button>
      <button type="button" class="bm-btn" data-bm="strike" title="Tachado">${icons.strike(15)}</button>
      <span class="bm-sep"></span>
      <button type="button" class="bm-btn" data-bm="highlight" title="Resaltar">${icons.highlighter(15)}</button>
      <button type="button" class="bm-btn" data-bm="code" title="Código en línea">${icons.code(15)}</button>
      <button type="button" class="bm-btn" data-bm="link" title="Enlace">${icons.link(15)}</button>
      <button type="button" class="bm-btn" data-bm="comment" title="Añadir comentario marginal">${icons.messageSquare(15)}</button>
      <button type="button" class="bm-btn" data-bm="blockquote" title="Cita">${icons.quote(15)}</button>
      <span class="bm-sep"></span>
      <button type="button" class="bm-btn" data-bm="upper" title="MAYÚSCULAS">AA</button>
      <button type="button" class="bm-btn" data-bm="lower" title="minúsculas">aa</button>
    `;
    document.body.appendChild(this.el);

    this.el.addEventListener("mousedown", (e) => {
      e.preventDefault();
    });

    this.onPointerDownBound = (e: PointerEvent) => {
      if (this.el.contains(e.target as Node)) return;
      this.isPointerDown = true;
      if (this.showTimer !== null) {
        window.clearTimeout(this.showTimer);
        this.showTimer = null;
      }
      this.hide();
    };

    this.onPointerUpBound = () => {
      if (!this.isPointerDown) return;
      this.isPointerDown = false;
      if (this.showTimer !== null) {
        window.clearTimeout(this.showTimer);
      }
      this.showTimer = window.setTimeout(() => {
        this.showTimer = null;
        this.update();
      }, 30);
    };

    this.onWindowBlurBound = () => {
      this.isPointerDown = false;
      if (this.showTimer !== null) {
        window.clearTimeout(this.showTimer);
        this.showTimer = null;
      }
      this.hide();
    };

    window.addEventListener("pointerdown", this.onPointerDownBound, true);
    window.addEventListener("pointerup", this.onPointerUpBound, true);
    window.addEventListener("pointercancel", this.onPointerUpBound, true);
    window.addEventListener("blur", this.onWindowBlurBound);

    this.el.addEventListener("click", (e) => {
      e.stopPropagation();
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-bm]");
      if (!btn || !this.editor.isEditable) return;
      const cmd = btn.dataset.bm!;
      const chain = this.editor.chain().focus();
      switch (cmd) {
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
        case "highlight":
          chain.toggleHighlight({ color: "#FEF08A" }).run();
          break;
        case "code":
          chain.toggleCode().run();
          break;
        case "link":
          this.hide();
          this.hooks.onOpenLink();
          return;
        case "comment":
          this.hide();
          this.hooks.onAddComment?.();
          return;
        case "blockquote":
          chain.toggleBlockquote().run();
          break;
        case "upper":
          applyTextCaseToSelection(this.editor, "upper");
          break;
        case "lower":
          applyTextCaseToSelection(this.editor, "lower");
          break;
      }
      this.syncActiveStates();
    });
  }

  public hide(): void {
    this.el.classList.add("hidden");
  }

  public destroy(): void {
    if (this.showTimer !== null) {
      window.clearTimeout(this.showTimer);
      this.showTimer = null;
    }
    window.removeEventListener("pointerdown", this.onPointerDownBound, true);
    window.removeEventListener("pointerup", this.onPointerUpBound, true);
    window.removeEventListener("pointercancel", this.onPointerUpBound, true);
    window.removeEventListener("blur", this.onWindowBlurBound);
    this.el.remove();
  }

  public update(): void {
    if (!this.editor.isEditable || this.isPointerDown || !this.editor.isFocused) {
      this.hide();
      return;
    }
    const { selection } = this.editor.state;
    if (selection.empty || this.editor.isActive("image") || this.editor.isActive("codeBlock")) {
      this.hide();
      return;
    }

    const selectedText = this.editor.state.doc.textBetween(selection.from, selection.to).trim();
    if (!selectedText) {
      this.hide();
      return;
    }

    this.syncActiveStates();
    this.el.classList.remove("hidden");

    const start = this.editor.view.coordsAtPos(selection.from);
    const end = this.editor.view.coordsAtPos(selection.to);
    const rect = this.el.getBoundingClientRect();

    const centerX = (start.left + end.right) / 2;
    const left = Math.min(
      window.innerWidth - rect.width - 12,
      Math.max(12, centerX - rect.width / 2)
    );
    let top = Math.min(start.top, end.top) - rect.height - 10;
    if (top < 12) {
      top = Math.max(start.bottom, end.bottom) + 10;
    }

    this.el.style.left = `${left}px`;
    this.el.style.top = `${top}px`;
  }

  private syncActiveStates(): void {
    const ed = this.editor;
    const map: Record<string, boolean> = {
      bold: ed.isActive("bold"),
      italic: ed.isActive("italic"),
      underline: ed.isActive("underline"),
      strike: ed.isActive("strike"),
      highlight: ed.isActive("highlight"),
      code: ed.isActive("code"),
      link: ed.isActive("link"),
      blockquote: ed.isActive("blockquote"),
    };
    Object.entries(map).forEach(([key, active]) => {
      this.el.querySelector(`[data-bm="${key}"]`)?.classList.toggle("active", active);
    });
  }
}
