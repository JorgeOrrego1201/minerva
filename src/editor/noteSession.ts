import type { Editor } from "@tiptap/core";
import { api } from "../api";
import type { Note, NoteEditorMode } from "../types";
import { pad2 } from "../utils/date";
import { showStatusToast, unsavedNoteDialog } from "../utils/dialogs";
import { NoteSaveQueue } from "./noteSaveQueue";
import type { PlainCodeEditor } from "./plainEditor";
import { plainTextToSafeHtml } from "./textOperations";

/** Everything needed to save a note, captured before the first await. */
export interface NoteDraft {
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

export interface NoteSessionHooks {
  getEditor: () => Editor | null;
  getPlainEditor: () => PlainCodeEditor | null;
  onSaved: (note: Note) => Promise<void>;
  /** The open note was locked: its text must leave the screen. */
  onLocked: (note: Note) => void;
}

/** The open note while it is edited: autosave, leaving it, passwords and automatic versions. */
export class NoteSession {
  public note: Note | null = null;
  /** Passwords of the unlocked notes. Only in memory, and for 5 minutes without activity. */
  public readonly passwords = new Map<string, string>();
  public readonly saves = new NoteSaveQueue<NoteDraft, Note>({
    capture: () => this.capture(),
    write: (draft) => this.write(draft),
    onSaved: (draft, updated, superseded) => this.onSaved(draft, updated, superseded),
    onError: (err) => this.onSaveFailed(err),
  });
  private hooks: NoteSessionHooks;
  private titleInputEl: HTMLInputElement;
  private saveStatusEl: HTMLElement;
  private saveRetryBtnEl: HTMLButtonElement;
  private leavePromise: Promise<boolean> | null = null;
  private autoLockTimer: number | null = null;
  private lastSnapshotTimeByNote = new Map<string, number>();
  private lastSnapshotWordsByNote = new Map<string, number>();

  constructor(root: HTMLElement, hooks: NoteSessionHooks) {
    this.hooks = hooks;
    this.titleInputEl = root.querySelector("#note-title-input")!;
    this.saveStatusEl = root.querySelector("#save-status")!;
    this.saveRetryBtnEl = root.querySelector("#btn-save-retry")!;
    this.saveRetryBtnEl.addEventListener("click", () => {
      void this.saves.flush();
    });
  }

  public clearSaveError(): void {
    this.saveStatusEl.classList.remove("save-error");
    this.saveRetryBtnEl.classList.add("hidden");
  }

  public isUnlocked(): boolean {
    if (!this.note) return false;
    if (!this.note.isEncrypted) return true;
    return this.passwords.has(this.note.id);
  }

  public isEditable(): boolean {
    return Boolean(
      this.note &&
        !this.note.deletedAt &&
        !this.note.isLocked &&
        this.isUnlocked()
    );
  }

  public isPlain(): boolean {
    return this.note?.editorMode === "plain";
  }

  public async forceSaveWithSnapshot(): Promise<void> {
    if (!this.isEditable()) return;
    this.saves.markDirty(true);
    const ok = await this.saves.flush();
    if (!ok || !this.note) return;
    try {
      await api.createNoteSnapshot(this.note.id, "manual");
      showStatusToast("Nota guardada con instantánea en el historial", "success");
    } catch {
      showStatusToast("Nota guardada", "success");
    }
  }

  /** Saves pending edits and waits for the write in progress. False if they could not be saved. */
  public flush(): Promise<boolean> {
    return this.saves.flush();
  }

  /**
   * Must resolve true before the open note is replaced or closed. If its edits can't be saved,
   * the user decides whether to retry, copy the text or discard it. `onBlocked` runs before asking.
   */
  public confirmLeave(onBlocked?: () => void): Promise<boolean> {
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
    const text = this.isPlain()
      ? (this.hooks.getPlainEditor()?.getText() ?? "")
      : (this.hooks.getEditor()?.getText({ blockSeparator: "\n" }) ?? "");
    try {
      await navigator.clipboard.writeText(text);
      showStatusToast("Texto de la nota copiado al portapapeles", "success");
    } catch (err) {
      showStatusToast(`No se pudo copiar el texto: ${err}`, "error");
    }
  }

  public close(): void {
    this.saves.reset();
    this.note = null;
  }

  public scheduleAutosave(immediate = false): void {
    if (!this.isEditable()) return;
    this.saveStatusEl.textContent = "Guardando...";
    this.saveStatusEl.classList.remove("save-error");
    this.saveRetryBtnEl.classList.add("hidden");
    this.saves.markDirty(immediate);
  }

  public capture(): NoteDraft | null {
    const note = this.note;
    if (!note || !this.isEditable()) return null;
    const isPlain = note.editorMode === "plain";
    const plainLanguage = isPlain
      ? (this.hooks.getPlainEditor()?.getLanguage() || note.plainLanguage || "plaintext")
      : note.plainLanguage;
    const contentPlain = isPlain
      ? (this.hooks.getPlainEditor()?.getText() ?? "")
      : (this.hooks.getEditor()?.getText({ blockSeparator: " " }).trim() ?? "");
    return {
      id: note.id,
      password: note.isEncrypted ? (this.passwords.get(note.id) ?? null) : null,
      folderId: note.folderId,
      title: this.titleInputEl.value.trim() || "Sin título",
      contentHtml: isPlain
        ? plainTextToSafeHtml(contentPlain, plainLanguage)
        : (this.hooks.getEditor()?.getHTML() ?? "<p></p>"),
      contentPlain,
      isPinned: note.isPinned,
      editorMode: note.editorMode,
      plainLanguage,
      isLocked: note.isLocked,
    };
  }

  public write(draft: NoteDraft): Promise<Note> {
    const { password, isLocked, ...content } = draft;
    if (password !== null) {
      this.resetAutoLockTimer();
      return api.updateEncryptedNote({ ...content, password });
    }
    return api.updateNote({ ...content, isLocked });
  }

  private async onSaved(draft: NoteDraft, updated: Note, superseded: boolean): Promise<void> {
    const open = this.note;
    if (open?.id === draft.id) {
      // Folder, pin and lock have their own commands and may have changed during the write
      this.note = {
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
    await this.hooks.onSaved(updated);
  }

  private onSaveFailed(err: unknown): void {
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

  public resetAutoLockTimer(): void {
    if (this.autoLockTimer !== null) {
      window.clearTimeout(this.autoLockTimer);
      this.autoLockTimer = null;
    }
    if (this.passwords.size === 0) return;
    this.autoLockTimer = window.setTimeout(() => {
      this.autoLockTimer = null;
      void this.lockAll(true);
    }, 5 * 60 * 1000);
  }

  private async lockAll(dueToTimeout: boolean): Promise<void> {
    const openId = this.note?.isEncrypted ? this.note.id : null;
    const openPassword = openId ? this.passwords.get(openId) : undefined;
    if (openId && openPassword && !(await this.flush())) {
      // Locking would erase the only copy of the unsaved text: keep this note open and try later
      this.passwords.clear();
      this.passwords.set(openId, openPassword);
      this.resetAutoLockTimer();
      return;
    }
    this.passwords.clear();
    if (this.note?.isEncrypted) {
      this.hooks.onLocked(this.note);
    }
    if (dueToTimeout) {
      showStatusToast("Notas cifradas bloqueadas automáticamente por inactividad", "info");
    }
  }

  public async lockNow(): Promise<void> {
    if (!this.note?.isEncrypted) return;
    if (!(await this.flush())) return;
    this.passwords.delete(this.note.id);
    this.hooks.onLocked(this.note);
    showStatusToast("Nota cifrada bloqueada", "info");
  }
}
