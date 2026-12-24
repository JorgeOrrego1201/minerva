export interface NoteSaveQueueOptions<D, R> {
  /** Snapshot of everything the write needs. Must be synchronous; null when nothing can be saved. */
  capture: () => D | null;
  write: (draft: D) => Promise<R>;
  /** Runs after a successful write. `superseded` is true if the note was edited meanwhile. */
  onSaved: (draft: D, result: R, superseded: boolean) => Promise<void> | void;
  onError: (err: unknown) => void;
  delayMs?: number;
}

/**
 * Serializes the autosave of the open note: one write at a time, always with the latest content.
 * The note stays dirty until a write that includes its last edit succeeds.
 */
export class NoteSaveQueue<D, R> {
  private revision = 0;
  private savedRevision = 0;
  /** Changes on reset(), so a late response can't mark another note as saved. */
  private session = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<boolean> | null = null;

  constructor(private readonly opts: NoteSaveQueueOptions<D, R>) {}

  public isDirty(): boolean {
    return this.revision !== this.savedRevision;
  }

  /** Records an edit and schedules its autosave. */
  public markDirty(immediate = false): void {
    this.revision++;
    this.clearTimer();
    if (immediate) {
      void this.flush();
    } else {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.flush();
      }, this.opts.delayMs ?? 450);
    }
  }

  /** Saves pending edits, waiting for any write in progress. Resolves false if they are not safe. */
  public async flush(): Promise<boolean> {
    const session = this.session;
    this.clearTimer();
    for (;;) {
      if (this.running) {
        const ok = await this.running;
        if (session !== this.session) return true;
        if (!ok) return false;
      } else if (this.isDirty()) {
        this.clearTimer();
        this.running = this.runOnce().finally(() => {
          this.running = null;
        });
      } else {
        return true;
      }
    }
  }

  /** Forgets pending edits. Call when the open note is replaced, closed or rewritten elsewhere. */
  public reset(): void {
    this.clearTimer();
    this.session++;
    this.revision = 0;
    this.savedRevision = 0;
  }

  private async runOnce(): Promise<boolean> {
    const session = this.session;
    const revision = this.revision;
    let draft: D | null;
    let result: R;
    try {
      draft = this.opts.capture();
      if (draft === null) return false;
      result = await this.opts.write(draft);
    } catch (err) {
      if (session !== this.session) return true; // the note was closed or discarded meanwhile
      this.opts.onError(err);
      return false;
    }
    const sameNote = session === this.session;
    if (sameNote) this.savedRevision = revision;
    try {
      await this.opts.onSaved(draft, result, sameNote && this.isDirty());
    } catch (err) {
      // The content is already stored; a failed refresh must not be reported as a failed save
      console.error("Error actualizando la vista tras guardar:", err);
    }
    return true;
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
