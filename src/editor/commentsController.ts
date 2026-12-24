import type { Editor } from "@tiptap/core";
import { api } from "../api";
import type { Note, NoteComment } from "../types";
import { escapeHtml, formatRelativeDateEs } from "../utils/date";
import { showStatusToast } from "../utils/dialogs";
import { promptCommentDialog } from "./stage2Modals";

export interface CommentsControllerHooks {
  getActiveNote: () => Note | null;
  getEditor: () => Editor | null;
  getEditorPaperEl: () => HTMLElement;
  isActiveNotePlain: () => boolean;
  isActiveNoteEditable: () => boolean;
  onNoteMarksChanged: () => void;
}

export class CommentsPanelController {
  private panelEl: HTMLElement;
  private listEl: HTMLElement;
  private toggleBtnEl: HTMLButtonElement;
  private badgeEl: HTMLElement;
  private hooks: CommentsControllerHooks;

  private open = false;
  private filter: "open" | "all" = "open";
  private comments: NoteComment[] = [];

  constructor(
    panelEl: HTMLElement,
    listEl: HTMLElement,
    toggleBtnEl: HTMLButtonElement,
    badgeEl: HTMLElement,
    hooks: CommentsControllerHooks
  ) {
    this.panelEl = panelEl;
    this.listEl = listEl;
    this.toggleBtnEl = toggleBtnEl;
    this.badgeEl = badgeEl;
    this.hooks = hooks;

    this.toggleBtnEl.addEventListener("click", () => this.setOpen(!this.open));
    this.panelEl
      .querySelector("#btn-close-comments")
      ?.addEventListener("click", () => this.setOpen(false));
    this.panelEl
      .querySelector("#btn-add-comment-panel")
      ?.addEventListener("click", () => void this.addForSelection());

    this.panelEl.querySelectorAll<HTMLButtonElement>("[data-cmt-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.filter = btn.dataset.cmtFilter as "open" | "all";
        this.panelEl
          .querySelectorAll<HTMLButtonElement>("[data-cmt-filter]")
          .forEach((b) => b.classList.toggle("active", b === btn));
        this.render();
      });
    });
  }

  public setOpen(open: boolean, highlightId?: string): void {
    this.open = open;
    this.panelEl.classList.toggle("hidden", !open);
    this.toggleBtnEl.classList.toggle("active", open);
    if (open) {
      this.render(highlightId);
    }
  }

  public async loadForNote(note: Note | null): Promise<void> {
    if (!note || note.isEncrypted) {
      this.comments = [];
      this.syncBadge();
      if (this.open) this.render();
      return;
    }
    try {
      this.comments = await api.listNoteComments(note.id);
    } catch {
      this.comments = [];
    }
    this.syncBadge();
    if (this.open) this.render();
  }

  public async addForSelection(): Promise<void> {
    const note = this.hooks.getActiveNote();
    if (!note || note.deletedAt || note.isEncrypted) return;
    let quote = "";
    let hasRichSel = false;
    const editor = this.hooks.getEditor();
    if (!this.hooks.isActiveNotePlain() && editor) {
      const { from, to, empty } = editor.state.selection;
      if (!empty) {
        quote = editor.state.doc.textBetween(from, to, " ").trim();
        hasRichSel = true;
      }
    }

    const body = await promptCommentDialog(quote);
    if (!body) return;

    try {
      const created = await api.createNoteComment({
        noteId: note.id,
        anchorId: `cmt-${Date.now().toString(36)}`,
        quote,
        body,
      });
      if (hasRichSel && editor && this.hooks.isActiveNoteEditable()) {
        editor.chain().focus().setCommentMark(created.id).run();
        this.hooks.onNoteMarksChanged();
      }
      this.comments.push(created);
      this.syncBadge();
      this.setOpen(true, created.id);
      showStatusToast("Comentario añadido", "success");
    } catch (err) {
      showStatusToast(`No se pudo guardar el comentario: ${err}`, "error");
    }
  }

  private syncBadge(): void {
    const openCount = this.comments.filter((c) => !c.resolved).length;
    this.badgeEl.textContent = openCount > 99 ? "99+" : String(openCount);
    this.badgeEl.classList.toggle("hidden", openCount === 0);
  }

  private render(highlightId?: string): void {
    const items =
      this.filter === "open" ? this.comments.filter((c) => !c.resolved) : this.comments;

    if (items.length === 0) {
      this.listEl.innerHTML = `<div class="outline-empty">${
        this.filter === "open"
          ? "No hay comentarios pendientes. Selecciona texto y pulsa el icono de comentario para anotar."
          : "Esta nota aún no tiene comentarios."
      }</div>`;
      return;
    }

    this.listEl.innerHTML = items
      .map(
        (c) => `
          <div class="comment-card ${c.resolved ? "is-resolved" : ""} ${c.id === highlightId ? "is-highlighted" : ""}" data-cmt-card="${c.id}">
            ${c.quote ? `<div class="comment-card-quote">“${escapeHtml(c.quote)}”</div>` : ""}
            <div class="comment-card-body">${escapeHtml(c.body)}</div>
            <div class="comment-card-foot">
              <span class="note-date">${escapeHtml(formatRelativeDateEs(c.createdAt))}</span>
              <div class="comment-card-actions">
                <button type="button" class="btn-link" data-cmt-toggle="${c.id}">${c.resolved ? "Reabrir" : "Resolver"}</button>
                <button type="button" class="btn-link danger-link" data-cmt-del="${c.id}">Eliminar</button>
              </div>
            </div>
          </div>`
      )
      .join("");

    this.listEl.querySelectorAll<HTMLElement>("[data-cmt-card]").forEach((card) => {
      card.addEventListener("click", () => {
        const id = card.dataset.cmtCard!;
        const markEl = this.hooks
          .getEditorPaperEl()
          .querySelector<HTMLElement>(`[data-comment-id="${id}"]`);
        if (markEl) {
          markEl.scrollIntoView({ behavior: "smooth", block: "center" });
          markEl.classList.add("comment-pulse");
          window.setTimeout(() => markEl.classList.remove("comment-pulse"), 1200);
        }
      });
    });

    this.listEl.querySelectorAll<HTMLButtonElement>("[data-cmt-toggle]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.dataset.cmtToggle!;
        const cur = this.comments.find((c) => c.id === id);
        if (!cur) return;
        const updated = await api.setCommentResolved(id, !cur.resolved);
        this.comments = this.comments.map((c) => (c.id === id ? updated : c));
        this.syncBadge();
        this.render();
      });
    });

    this.listEl.querySelectorAll<HTMLButtonElement>("[data-cmt-del]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.dataset.cmtDel!;
        await api.deleteNoteComment(id);
        this.comments = this.comments.filter((c) => c.id !== id);
        const editor = this.hooks.getEditor();
        if (editor && !this.hooks.isActiveNotePlain() && this.hooks.isActiveNoteEditable()) {
          editor.commands.unsetCommentMarkById(id);
          this.hooks.onNoteMarksChanged();
        }
        this.syncBadge();
        this.render();
      });
    });
  }
}
