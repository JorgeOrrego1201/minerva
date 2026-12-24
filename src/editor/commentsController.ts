import type { Editor } from "@tiptap/core";
import { api } from "../api";
import type { Note, NoteComment } from "../types";
import { escapeHtml, formatRelativeDateEs, toLocalIso } from "../utils/date";
import { showStatusToast } from "../utils/dialogs";
import { promptCommentDialog } from "./stage2Modals";

export interface CommentsControllerHooks {
  getActiveNote: () => Note | null;
  /** Password of an unlocked encrypted note. */
  getNotePassword: (noteId: string) => string | undefined;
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
  private isLocked = false;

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

  /** `decrypted` holds the comments of an unlocked encrypted note. */
  public async loadForNote(note: Note, decrypted: NoteComment[] | null): Promise<void> {
    if (note.isEncrypted) {
      this.showForNote(note, decrypted);
      return;
    }
    const comments = await api.listNoteComments(note.id).catch(() => []);
    // Another note may have been opened meanwhile
    if (this.hooks.getActiveNote()?.id === note.id) this.showForNote(note, comments);
  }

  /** Null comments mean that the note is locked. */
  public showForNote(note: Note, comments: NoteComment[] | null): void {
    this.isLocked = note.isEncrypted && comments === null;
    this.comments = comments ?? [];
    this.syncBadge();
    this.render();
  }

  /** Stores the new list: in the encrypted content, or with `savePlain`, which returns it. */
  private async store(
    note: Note,
    next: NoteComment[],
    savePlain: () => Promise<NoteComment[]>
  ): Promise<void> {
    if (note.isEncrypted) {
      const password = this.hooks.getNotePassword(note.id);
      if (!password) throw new Error("La nota se ha bloqueado");
      await api.saveEncryptedComments(note.id, password, next);
    } else {
      next = await savePlain();
    }
    if (this.hooks.getActiveNote()?.id !== note.id || this.isLocked) return;
    this.comments = next;
    this.syncBadge();
    this.render();
  }

  public async addForSelection(): Promise<void> {
    const note = this.hooks.getActiveNote();
    if (!note || note.deletedAt) return;
    if (this.isLocked) {
      showStatusToast("Desbloquea la nota para comentar", "info");
      return;
    }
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
      const input = { noteId: note.id, anchorId: `cmt-${Date.now().toString(36)}`, quote, body };
      const now = toLocalIso(new Date());
      let created: NoteComment = {
        ...input,
        id: crypto.randomUUID(),
        quote: quote.slice(0, 180),
        resolved: false,
        createdAt: now,
        updatedAt: now,
      };
      await this.store(note, [...this.comments, created], async () => {
        created = await api.createNoteComment(input);
        return [...this.comments, created];
      });
      if (this.hooks.getActiveNote()?.id !== note.id) return;
      if (hasRichSel && editor && this.hooks.isActiveNoteEditable()) {
        editor.chain().focus().setCommentMark(created.id).run();
        this.hooks.onNoteMarksChanged();
      }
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
    if (this.isLocked) {
      this.listEl.innerHTML = `<div class="outline-empty">Desbloquea la nota para ver sus comentarios.</div>`;
      return;
    }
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
        const note = this.hooks.getActiveNote();
        if (!cur || !note) return;
        const replaceWith = (next: NoteComment) => this.comments.map((c) => (c.id === id ? next : c));
        const changed = { ...cur, resolved: !cur.resolved, updatedAt: toLocalIso(new Date()) };
        try {
          await this.store(note, replaceWith(changed), async () =>
            replaceWith(await api.setCommentResolved(id, changed.resolved))
          );
        } catch (err) {
          showStatusToast(`No se pudo actualizar el comentario: ${err}`, "error");
        }
      });
    });

    this.listEl.querySelectorAll<HTMLButtonElement>("[data-cmt-del]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.dataset.cmtDel!;
        const note = this.hooks.getActiveNote();
        if (!note) return;
        const rest = this.comments.filter((c) => c.id !== id);
        try {
          await this.store(note, rest, async () => {
            await api.deleteNoteComment(id);
            return rest;
          });
        } catch (err) {
          showStatusToast(`No se pudo eliminar el comentario: ${err}`, "error");
          return;
        }
        if (this.hooks.getActiveNote()?.id !== note.id) return;
        const editor = this.hooks.getEditor();
        if (editor && !this.hooks.isActiveNotePlain() && this.hooks.isActiveNoteEditable()) {
          editor.commands.unsetCommentMarkById(id);
          this.hooks.onNoteMarksChanged();
        }
      });
    });
  }
}
