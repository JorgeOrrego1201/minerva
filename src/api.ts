import { invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import type {
  AppSettings,
  AttachmentInfo,
  BackupInfo,
  BackupSnapshot,
  CreateCommentInput,
  CreateEventInput,
  CreateNoteInput,
  CreateTemplateInput,
  DataInfo,
  DecryptedNoteContent,
  ExportFormat,
  ExportResult,
  Folder,
  GlobalSearchHit,
  ImportedDocument,
  Note,
  NoteComment,
  NoteLink,
  NoteSnapshot,
  NoteSummary,
  NoteTemplate,
  ReminderEvent,
  RestoreOutcome,
  UpdateEncryptedNoteInput,
  UpdateEventInput,
  UpdateNoteInput,
} from "./types";
import { summarizeNote } from "./utils/noteSummary";
import { addMinutesIso, firstOccurrenceAfter, minutesBetween, occurrenceStart } from "./utils/date";

const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const mockStore = {
  folders: [] as Folder[],
  notes: [] as Note[],
  comments: [] as NoteComment[],
  encrypted: new Map<string, { password: string; content: DecryptedNoteContent }>(),
  events: [] as ReminderEvent[],
  snapshots: [] as NoteSnapshot[],
  templates: [
    {
      id: "tpl-blank",
      name: "En blanco",
      description: "Comienza con una página limpia.",
      category: "General",
      contentHtml: "<p></p>",
      isBuiltin: true,
      createdAt: new Date().toISOString().slice(0, 19),
    },
  ] as NoteTemplate[],
  settings: {
    theme: "light",
    minimizeToTray: true,
    soundEnabled: true,
    exportDir: null,
    spellcheckEnabled: true,
    editorZoom: 100,
    editorWidthMode: "standard",
    defaultNewNoteMode: "ask",
  } as AppSettings,
};

function mockDecrypt(id: string, password: string): DecryptedNoteContent {
  const secret = mockStore.encrypted.get(id);
  if (secret?.password !== password) throw new Error("Contraseña incorrecta o contenido dañado");
  return secret.content;
}

export const api = {
  async listFolders(): Promise<Folder[]> {
    if (!isTauri()) return mockStore.folders;
    return invoke<Folder[]>("list_folders");
  },

  async createFolder(
    name: string,
    color: string,
    parentId?: string | null
  ): Promise<Folder> {
    if (!isTauri()) {
      const f: Folder = {
        id: crypto.randomUUID(),
        name,
        color,
        sortOrder: mockStore.folders.length,
        parentId: parentId ?? null,
        createdAt: new Date().toISOString().slice(0, 19),
      };
      mockStore.folders.push(f);
      return f;
    }
    return invoke<Folder>("create_folder", { name, color, parentId: parentId ?? null });
  },

  async updateFolder(
    id: string,
    name: string,
    color: string,
    parentId?: string | null
  ): Promise<Folder> {
    if (!isTauri()) {
      const f = mockStore.folders.find((x) => x.id === id);
      if (!f) throw new Error("Carpeta no encontrada");
      f.name = name;
      f.color = color;
      f.parentId = parentId ?? null;
      return f;
    }
    return invoke<Folder>("update_folder", { id, name, color, parentId: parentId ?? null });
  },

  async deleteFolder(id: string): Promise<void> {
    if (!isTauri()) {
      mockStore.folders = mockStore.folders.filter((f) => f.id !== id);
      return;
    }
    return invoke("delete_folder", { id });
  },

  async listNotes(folderId?: string | null, searchQuery?: string | null): Promise<NoteSummary[]> {
    if (!isTauri()) return mockStore.notes.filter((n) => !n.deletedAt).map(summarizeNote);
    return invoke<NoteSummary[]>("list_notes", {
      folderId: folderId ?? null,
      searchQuery: searchQuery ?? null,
    });
  },

  async listTrashedNotes(): Promise<NoteSummary[]> {
    if (!isTauri()) return mockStore.notes.filter((n) => Boolean(n.deletedAt)).map(summarizeNote);
    return invoke<NoteSummary[]>("list_trashed_notes");
  },

  /** Active notes that link to this one. */
  async listBacklinks(id: string): Promise<NoteLink[]> {
    if (!isTauri()) {
      return mockStore.notes
        .filter((n) => !n.deletedAt && n.id !== id && n.contentHtml.includes(`minerva-note://${id}`))
        .map(({ id, title }) => ({ id, title }));
    }
    return invoke<NoteLink[]>("list_backlinks", { id });
  },

  async getNote(id: string): Promise<Note | null> {
    if (!isTauri()) {
      const n = mockStore.notes.find((x) => x.id === id);
      return n ? { ...n } : null; // a copy, as IPC does: the view edits the open note
    }
    return invoke<Note | null>("get_note", { id });
  },

  async createNote(input: CreateNoteInput): Promise<Note> {
    if (!isTauri()) {
      const now = new Date().toISOString().slice(0, 19);
      const n: Note = {
        id: crypto.randomUUID(),
        folderId: input.folderId ?? null,
        title: input.title ?? "Sin título",
        contentHtml: input.contentHtml ?? "<p></p>",
        contentPlain: input.contentPlain ?? "",
        isPinned: false,
        editorMode: input.editorMode ?? "rich",
        plainLanguage: input.plainLanguage ?? "plaintext",
        isLocked: false,
        isEncrypted: false,
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      mockStore.notes.unshift(n);
      return n;
    }
    return invoke<Note>("create_note", { input });
  },

  async updateNote(input: UpdateNoteInput): Promise<Note> {
    if (!isTauri()) {
      if (mockStore.encrypted.has(input.id)) {
        throw new Error("Esta nota está cifrada; usa el flujo de guardado cifrado");
      }
      const idx = mockStore.notes.findIndex((n) => n.id === input.id);
      const now = new Date().toISOString().slice(0, 19);
      if (idx >= 0) {
        mockStore.notes[idx] = { ...mockStore.notes[idx], ...input, updatedAt: now };
        return mockStore.notes[idx];
      }
      throw new Error("Note not found");
    }
    return invoke<Note>("update_note", { input });
  },

  async moveNoteToFolder(id: string, folderId: string | null): Promise<Note> {
    if (!isTauri()) {
      const n = mockStore.notes.find((x) => x.id === id);
      if (!n) throw new Error("La nota no existe");
      n.folderId = folderId;
      return n;
    }
    return invoke<Note>("move_note_to_folder", { id, folderId });
  },

  async togglePinNote(id: string): Promise<Note> {
    if (!isTauri()) {
      const n = mockStore.notes.find((x) => x.id === id)!;
      n.isPinned = !n.isPinned;
      return n;
    }
    return invoke<Note>("toggle_pin_note", { id });
  },

  async toggleLockNote(id: string): Promise<Note> {
    if (!isTauri()) {
      const n = mockStore.notes.find((x) => x.id === id)!;
      n.isLocked = !n.isLocked;
      return n;
    }
    return invoke<Note>("toggle_lock_note", { id });
  },

  async deleteNote(id: string): Promise<void> {
    if (!isTauri()) {
      const n = mockStore.notes.find((x) => x.id === id);
      if (n) n.deletedAt = new Date().toISOString().slice(0, 19);
      return;
    }
    return invoke("delete_note", { id });
  },

  async restoreNote(id: string): Promise<Note> {
    if (!isTauri()) {
      const n = mockStore.notes.find((x) => x.id === id)!;
      n.deletedAt = null;
      return n;
    }
    return invoke<Note>("restore_note", { id });
  },

  async purgeNote(id: string): Promise<void> {
    if (!isTauri()) {
      mockStore.notes = mockStore.notes.filter((n) => n.id !== id);
      return;
    }
    return invoke("purge_note", { id });
  },

  async emptyTrash(): Promise<number> {
    if (!isTauri()) {
      const before = mockStore.notes.length;
      mockStore.notes = mockStore.notes.filter((n) => !n.deletedAt);
      return before - mockStore.notes.length;
    }
    return invoke<number>("empty_trash");
  },

  async listEvents(rangeStart?: string, rangeEnd?: string): Promise<ReminderEvent[]> {
    if (!isTauri()) return mockStore.events;
    return invoke<ReminderEvent[]>("list_events", {
      rangeStart: rangeStart ?? null,
      rangeEnd: rangeEnd ?? null,
    });
  },

  async createEvent(input: CreateEventInput): Promise<ReminderEvent> {
    if (!isTauri()) {
      const now = new Date().toISOString().slice(0, 19);
      const ev: ReminderEvent = {
        id: crypto.randomUUID(),
        title: input.title,
        description: input.description ?? "",
        startAt: input.startAt,
        endAt: input.endAt,
        allDay: input.allDay,
        color: input.color ?? "#2563EB",
        category: input.category ?? "General",
        recurrenceRule: input.recurrenceRule ?? "NONE",
        remindBeforeMinutes: input.remindBeforeMinutes ?? 15,
        status: "PENDING",
        snoozeUntil: null,
        lastNotifiedAt: null,
        linkedNoteId: input.linkedNoteId ?? null,
        createdAt: now,
        updatedAt: now,
        lastNotifiedOccurrence: null,
        recurrenceAnchorDay: Number(input.startAt.slice(8, 10)),
      };
      mockStore.events.push(ev);
      return ev;
    }
    return invoke<ReminderEvent>("create_event", { input });
  },

  async updateEvent(input: UpdateEventInput): Promise<ReminderEvent> {
    if (!isTauri()) {
      const idx = mockStore.events.findIndex((e) => e.id === input.id);
      if (idx >= 0) {
        const prev = mockStore.events[idx];
        const sameSeries =
          prev.recurrenceRule === input.recurrenceRule &&
          prev.startAt.slice(0, 10) === input.startAt.slice(0, 10);
        mockStore.events[idx] = {
          ...prev,
          ...input,
          recurrenceAnchorDay: sameSeries
            ? prev.recurrenceAnchorDay
            : Number(input.startAt.slice(8, 10)),
          updatedAt: new Date().toISOString().slice(0, 19),
        };
        return mockStore.events[idx];
      }
      throw new Error("Event not found");
    }
    return invoke<ReminderEvent>("update_event", { input });
  },

  async deleteEvent(id: string): Promise<void> {
    if (!isTauri()) {
      mockStore.events = mockStore.events.filter((e) => e.id !== id);
      return;
    }
    return invoke("delete_event", { id });
  },

  /** A series moves on to the first occurrence after `occurrenceStartAt`. */
  async completeEvent(id: string, occurrenceStartAt?: string): Promise<ReminderEvent> {
    if (!isTauri()) {
      const ev = mockStore.events.find((e) => e.id === id)!;
      if (ev.recurrenceRule !== "NONE" && ev.status !== "COMPLETED") {
        const next = occurrenceStart(ev, firstOccurrenceAfter(ev, occurrenceStartAt ?? ev.startAt))!;
        ev.endAt = addMinutesIso(next, minutesBetween(ev.startAt, ev.endAt));
        ev.startAt = next;
        ev.status = "PENDING";
      } else {
        ev.status = ev.status === "COMPLETED" ? "PENDING" : "COMPLETED";
      }
      return ev;
    }
    return invoke<ReminderEvent>("complete_event", { id, occurrenceStart: occurrenceStartAt ?? null });
  },

  /** Puts back an event exactly as it was, including its alert state. */
  async restoreEvent(event: ReminderEvent): Promise<ReminderEvent> {
    if (!isTauri()) {
      const idx = mockStore.events.findIndex((e) => e.id === event.id);
      if (idx < 0) throw new Error("El recordatorio ya no existe");
      mockStore.events[idx] = { ...event };
      return event;
    }
    return invoke<ReminderEvent>("restore_event", { event });
  },

  async snoozeEvent(id: string, minutes: number): Promise<ReminderEvent> {
    if (!isTauri()) {
      const ev = mockStore.events.find((e) => e.id === id)!;
      ev.status = "SNOOZED";
      return ev;
    }
    return invoke<ReminderEvent>("snooze_event", { id, minutes });
  },

  async getSettings(): Promise<AppSettings> {
    if (!isTauri()) return mockStore.settings;
    return invoke<AppSettings>("get_settings");
  },

  async updateSettings(settings: AppSettings): Promise<AppSettings> {
    if (!isTauri()) {
      mockStore.settings = settings;
      return settings;
    }
    return invoke<AppSettings>("update_settings", { settings });
  },

  async getDataInfo(): Promise<DataInfo> {
    if (!isTauri()) {
      return {
        dbPath: "memoria (navegador)",
        dataDir: "",
        dbSizeBytes: 0,
        notesCount: mockStore.notes.filter((n) => !n.deletedAt).length,
        trashedNotesCount: mockStore.notes.filter((n) => Boolean(n.deletedAt)).length,
        eventsCount: mockStore.events.length,
        lastAutoBackup: null,
      };
    }
    return invoke<DataInfo>("get_data_info");
  },

  async exportBackupJson(): Promise<BackupSnapshot> {
    if (!isTauri()) {
      return {
        exportedAt: new Date().toISOString().slice(0, 19),
        appVersion: "0.1.0",
        folders: mockStore.folders,
        notes: mockStore.notes.map((n) => ({ ...n, cryptoSalt: null, cryptoNonce: null })),
        events: mockStore.events,
        settings: mockStore.settings,
      };
    }
    return invoke<BackupSnapshot>("export_backup_json");
  },

  async createSqliteBackup(): Promise<string> {
    if (!isTauri()) return "backup-mock.db";
    return invoke<string>("create_sqlite_backup");
  },

  async openDataFolder(): Promise<void> {
    if (!isTauri()) return;
    return invoke("open_data_folder");
  },

  async getAutostartEnabled(): Promise<boolean> {
    if (!isTauri()) return false;
    return invoke<boolean>("get_autostart_enabled");
  },

  async setAutostartEnabled(enabled: boolean): Promise<boolean> {
    if (!isTauri()) return enabled;
    return invoke<boolean>("set_autostart_enabled", { enabled });
  },

  async openExternalUrl(url: string): Promise<void> {
    if (!isTauri()) {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    return invoke("open_external_url", { url });
  },

  async sendTestNotification(): Promise<void> {
    if (!isTauri()) return;
    return invoke("send_test_notification");
  },

  async onReminderTriggered(cb: (ev: ReminderEvent) => void): Promise<UnlistenFn> {
    if (!isTauri()) return () => {};
    return listen<ReminderEvent>("reminder-triggered", (event) => cb(event.payload));
  },

  /** Tells the backend that alerts can be shown. */
  async notifyUiReady(): Promise<void> {
    if (isTauri()) await emit("ui-ready");
  },

  async onTrayNewNote(cb: () => void): Promise<UnlistenFn> {
    if (!isTauri()) return () => {};
    return listen("tray-new-note", () => cb());
  },

  async onTrayNewReminder(cb: () => void): Promise<UnlistenFn> {
    if (!isTauri()) return () => {};
    return listen("tray-new-reminder", () => cb());
  },

  /** The app wants to exit: save, then answer with finishQuit() or cancelQuit(). */
  async onQuitRequested(cb: () => void): Promise<UnlistenFn> {
    if (!isTauri()) return () => {};
    return listen("app-quit-requested", () => cb());
  },

  async finishQuit(): Promise<void> {
    if (!isTauri()) return;
    return invoke("finish_quit");
  },

  async cancelQuit(): Promise<void> {
    if (!isTauri()) return;
    return invoke("cancel_quit");
  },

  // ==================== EXPORT, IMPORT & NATIVE DIALOGS ====================

  async getExportDir(): Promise<string> {
    if (!isTauri()) return "Documentos\\Minerva";
    return invoke<string>("get_export_dir");
  },

  async openExportFolder(): Promise<void> {
    if (!isTauri()) return;
    return invoke("open_export_folder");
  },

  async openFileInOs(path: string): Promise<void> {
    if (!isTauri()) return;
    return invoke("open_file_in_os", { path });
  },

  async revealInFolder(path: string): Promise<void> {
    if (!isTauri()) return;
    return invoke("reveal_in_folder", { path });
  },

  async pickExportDirectory(defaultPath?: string): Promise<string | null> {
    if (!isTauri()) return null;
    const picked = await openDialog({
      directory: true,
      multiple: false,
      defaultPath: defaultPath || undefined,
      title: "Seleccionar carpeta predeterminada de exportaciones",
    });
    return typeof picked === "string" ? picked : null;
  },

  async pickSaveExportPath(
    defaultDir: string,
    suggestedName: string,
    format: ExportFormat
  ): Promise<string | null> {
    if (!isTauri()) return null;
    const filterMap: Record<ExportFormat, { name: string; extensions: string[] }> = {
      txt: { name: "Texto plano", extensions: ["txt"] },
      md: { name: "Markdown", extensions: ["md"] },
      html: { name: "Documento HTML", extensions: ["html"] },
      docx: { name: "Microsoft Word", extensions: ["docx"] },
      odt: { name: "OpenDocument Text", extensions: ["odt"] },
      pdf: { name: "Documento PDF", extensions: ["pdf"] },
    };
    const sep = defaultDir.includes("\\") ? "\\" : "/";
    const base = defaultDir.replace(/[\\/]+$/, "");
    const safeName = (suggestedName || "Nota").replace(/[\\/:*?"<>|]/g, "_").slice(0, 80);
    const defaultPath = `${base}${sep}${safeName}.${format}`;

    const picked = await saveDialog({
      title: `Guardar nota como .${format}`,
      defaultPath,
      filters: [filterMap[format]],
    });
    return typeof picked === "string" ? picked : null;
  },

  async pickImportDocumentPath(): Promise<string | null> {
    if (!isTauri()) return null;
    const picked = await openDialog({
      multiple: false,
      title: "Importar documento a Minerva",
      filters: [
        {
          name: "Documentos soportados",
          extensions: ["md", "markdown", "txt", "html", "htm", "docx"],
        },
      ],
    });
    return typeof picked === "string" ? picked : null;
  },

  async exportNoteToPath(params: {
    title: string;
    html: string;
    prosemirrorJson?: unknown;
    format: ExportFormat;
    targetPath: string;
  }): Promise<ExportResult> {
    if (!isTauri()) {
      return { path: params.targetPath, format: params.format, bytesWritten: params.html.length };
    }
    return invoke<ExportResult>("export_note_to_path", {
      title: params.title,
      html: params.html,
      prosemirrorJson: params.prosemirrorJson ?? null,
      format: params.format,
      targetPath: params.targetPath,
    });
  },

  async quickExportNote(params: {
    title: string;
    html: string;
    prosemirrorJson?: unknown;
    format: ExportFormat;
  }): Promise<ExportResult> {
    if (!isTauri()) {
      return {
        path: `Documentos/Minerva/${params.title || "Nota"}.${params.format}`,
        format: params.format,
        bytesWritten: params.html.length,
      };
    }
    return invoke<ExportResult>("quick_export_note", {
      title: params.title,
      html: params.html,
      prosemirrorJson: params.prosemirrorJson ?? null,
      format: params.format,
    });
  },

  async exportNotesBatch(params: {
    folderId?: string | null;
    format: Exclude<ExportFormat, "pdf">;
    asZip?: boolean;
    targetPath?: string | null;
  }): Promise<ExportResult> {
    if (!isTauri()) {
      return { path: "Documentos/Minerva/export.zip", format: "zip", bytesWritten: 0 };
    }
    return invoke<ExportResult>("export_notes_batch", {
      folderId: params.folderId ?? null,
      format: params.format,
      targetPath: params.targetPath ?? null,
      asZip: params.asZip ?? true,
    });
  },

  async importDocumentFile(path: string): Promise<ImportedDocument> {
    if (!isTauri()) {
      throw new Error("La importación nativa requiere la aplicación de escritorio Minerva");
    }
    return invoke<ImportedDocument>("import_document_file", { path });
  },

  // ==================== SNAPSHOTS & TEMPLATES ====================

  async listNoteSnapshots(noteId: string): Promise<NoteSnapshot[]> {
    if (!isTauri()) return mockStore.snapshots.filter((s) => s.noteId === noteId);
    return invoke<NoteSnapshot[]>("list_note_snapshots", { noteId });
  },

  async createNoteSnapshot(noteId: string, reason = "auto"): Promise<NoteSnapshot> {
    if (!isTauri()) {
      const n = mockStore.notes.find((x) => x.id === noteId)!;
      const s: NoteSnapshot = {
        id: crypto.randomUUID(),
        noteId,
        title: n.title,
        contentHtml: n.contentHtml,
        contentPlain: n.contentPlain,
        wordCount: n.contentPlain.split(/\s+/).filter(Boolean).length,
        reason,
        createdAt: new Date().toISOString().slice(0, 19),
      };
      mockStore.snapshots.unshift(s);
      return s;
    }
    return invoke<NoteSnapshot>("create_note_snapshot", { noteId, reason });
  },

  async restoreNoteSnapshot(snapshotId: string): Promise<Note> {
    if (!isTauri()) {
      const s = mockStore.snapshots.find((x) => x.id === snapshotId)!;
      const n = mockStore.notes.find((x) => x.id === s.noteId)!;
      n.title = s.title;
      n.contentHtml = s.contentHtml;
      n.contentPlain = s.contentPlain;
      return n;
    }
    return invoke<Note>("restore_note_snapshot", { snapshotId });
  },

  async deleteNoteSnapshot(snapshotId: string): Promise<void> {
    if (!isTauri()) {
      mockStore.snapshots = mockStore.snapshots.filter((s) => s.id !== snapshotId);
      return;
    }
    return invoke("delete_note_snapshot", { snapshotId });
  },

  async listTemplates(): Promise<NoteTemplate[]> {
    if (!isTauri()) return mockStore.templates;
    return invoke<NoteTemplate[]>("list_templates");
  },

  async createTemplate(input: CreateTemplateInput): Promise<NoteTemplate> {
    if (!isTauri()) {
      const t: NoteTemplate = {
        id: crypto.randomUUID(),
        name: input.name,
        description: input.description ?? "",
        category: input.category ?? "Personalizada",
        contentHtml: input.contentHtml,
        isBuiltin: false,
        createdAt: new Date().toISOString().slice(0, 19),
      };
      mockStore.templates.push(t);
      return t;
    }
    return invoke<NoteTemplate>("create_template", { input });
  },

  async deleteTemplate(id: string): Promise<void> {
    if (!isTauri()) {
      mockStore.templates = mockStore.templates.filter((t) => t.id !== id);
      return;
    }
    return invoke("delete_template", { id });
  },

  // ==================== GLOBAL SEARCH & COMMENTS ====================

  async searchNotesGlobal(query: string): Promise<GlobalSearchHit[]> {
    if (!isTauri()) {
      const q = query.trim().toLowerCase();
      if (!q) return [];
      return mockStore.notes
        .filter(
          (n) =>
            !n.deletedAt &&
            (n.title.toLowerCase().includes(q) || n.contentPlain.toLowerCase().includes(q))
        )
        .map((n) => ({
          noteId: n.id,
          title: n.title,
          folderId: n.folderId,
          editorMode: n.editorMode,
          plainLanguage: n.plainLanguage,
          snippet: n.contentPlain.slice(0, 140),
          updatedAt: n.updatedAt,
        }));
    }
    return invoke<GlobalSearchHit[]>("search_notes_global", { query });
  },

  async listNoteComments(noteId: string): Promise<NoteComment[]> {
    if (!isTauri()) return mockStore.comments.filter((c) => c.noteId === noteId);
    return invoke<NoteComment[]>("list_note_comments", { noteId });
  },

  async createNoteComment(input: CreateCommentInput): Promise<NoteComment> {
    if (!isTauri()) {
      const now = new Date().toISOString().slice(0, 19);
      const c: NoteComment = {
        id: crypto.randomUUID(),
        noteId: input.noteId,
        anchorId: input.anchorId,
        quote: input.quote,
        body: input.body,
        resolved: false,
        createdAt: now,
        updatedAt: now,
      };
      mockStore.comments.push(c);
      return c;
    }
    return invoke<NoteComment>("create_note_comment", { input });
  },

  async setCommentResolved(id: string, resolved: boolean): Promise<NoteComment> {
    if (!isTauri()) {
      const c = mockStore.comments.find((x) => x.id === id)!;
      c.resolved = resolved;
      return c;
    }
    return invoke<NoteComment>("set_comment_resolved", { id, resolved });
  },

  async deleteNoteComment(id: string): Promise<void> {
    if (!isTauri()) {
      mockStore.comments = mockStore.comments.filter((c) => c.id !== id);
      return;
    }
    return invoke("delete_note_comment", { id });
  },

  // ==================== ENCRYPTION & DEDUPLICATED ATTACHMENTS ====================

  /** Follow with finishPlaintextCleanup, which erases the readable text left in the files. */
  async encryptNote(id: string, password: string): Promise<Note> {
    if (!isTauri()) {
      const n = mockStore.notes.find((x) => x.id === id)!;
      mockStore.encrypted.set(id, {
        password,
        content: {
          html: n.contentHtml,
          plain: n.contentPlain,
          comments: mockStore.comments.filter((c) => c.noteId === id),
        },
      });
      mockStore.comments = mockStore.comments.filter((c) => c.noteId !== id);
      Object.assign(n, { isEncrypted: true, contentHtml: "Y2lmcmFkbw==", contentPlain: "" });
      return { ...n };
    }
    return invoke<Note>("encrypt_note", { id, password });
  },

  /** Can take a while. If it fails, it is tried again the next time the app starts. */
  async finishPlaintextCleanup(): Promise<void> {
    if (isTauri()) await invoke("finish_plaintext_cleanup");
  },

  async decryptNoteView(id: string, password: string): Promise<DecryptedNoteContent> {
    if (!isTauri()) return { ...mockDecrypt(id, password) };
    return invoke<DecryptedNoteContent>("decrypt_note_view", { id, password });
  },

  /** Keeps the comments as they are: they have their own method. */
  async updateEncryptedNote(input: UpdateEncryptedNoteInput): Promise<Note> {
    if (!isTauri()) {
      const content = mockDecrypt(input.id, input.password);
      content.html = input.contentHtml;
      content.plain = input.contentPlain;
      const n = mockStore.notes.find((x) => x.id === input.id)!;
      Object.assign(n, {
        title: input.title,
        folderId: input.folderId,
        editorMode: input.editorMode ?? n.editorMode,
        plainLanguage: input.plainLanguage ?? n.plainLanguage,
      });
      return { ...n };
    }
    return invoke<Note>("update_encrypted_note", { input });
  },

  /** Replaces the whole list. */
  async saveEncryptedComments(id: string, password: string, comments: NoteComment[]): Promise<void> {
    if (!isTauri()) {
      mockDecrypt(id, password).comments = comments;
      return;
    }
    return invoke("save_encrypted_comments", { id, password, comments });
  },

  /** The copy stays encrypted, with the same password. */
  async duplicateEncryptedNote(id: string): Promise<Note> {
    if (!isTauri()) {
      const n = mockStore.notes.find((x) => x.id === id)!;
      const copy = { ...n, id: crypto.randomUUID(), title: `${n.title} (copia)`, isPinned: false, isLocked: false };
      const secret = mockStore.encrypted.get(id)!;
      mockStore.notes.unshift(copy);
      mockStore.encrypted.set(copy.id, { ...secret, content: { ...secret.content } });
      return { ...copy };
    }
    return invoke<Note>("duplicate_encrypted_note", { id });
  },

  async removeNoteEncryption(id: string, password: string): Promise<Note> {
    if (!isTauri()) {
      const { html, plain, comments } = mockDecrypt(id, password);
      const n = mockStore.notes.find((x) => x.id === id)!;
      Object.assign(n, { isEncrypted: false, contentHtml: html, contentPlain: plain });
      mockStore.comments.push(...comments);
      mockStore.encrypted.delete(id);
      return { ...n };
    }
    return invoke<Note>("remove_note_encryption", { id, password });
  },

  async saveAttachmentBase64(params: {
    noteId: string;
    originalName: string;
    mimeType: string;
    dataBase64: string;
  }): Promise<AttachmentInfo> {
    if (!isTauri()) {
      return {
        hashSha256: crypto.randomUUID().replace(/-/g, "").padEnd(64, "0"),
        mimeType: params.mimeType,
        originalName: params.originalName,
        sizeBytes: params.dataBase64.length,
        assetUrl: params.dataBase64,
        createdAt: new Date().toISOString().slice(0, 19),
      };
    }
    return invoke<AttachmentInfo>("save_attachment_base64", params);
  },

  async pickAttachmentFilePath(): Promise<string | null> {
    if (!isTauri()) return null;
    const picked = await openDialog({
      multiple: false,
      title: "Adjuntar archivo a esta nota (máx. 25 MB)",
    });
    return typeof picked === "string" ? picked : null;
  },

  async attachFileToNote(noteId: string, filePath: string): Promise<AttachmentInfo> {
    if (!isTauri()) {
      throw new Error("Los archivos adjuntos requieren la aplicación de escritorio Minerva");
    }
    return invoke<AttachmentInfo>("attach_file_to_note", { noteId, filePath });
  },

  async listNoteAttachments(noteId: string): Promise<AttachmentInfo[]> {
    if (!isTauri()) return [];
    return invoke<AttachmentInfo[]>("list_note_attachments", { noteId });
  },

  async removeNoteAttachment(noteId: string, hashSha256: string): Promise<void> {
    if (!isTauri()) return;
    return invoke("remove_note_attachment", { noteId, hashSha256 });
  },

  async openAttachmentInOs(hashSha256: string): Promise<void> {
    if (!isTauri()) return;
    return invoke("open_attachment_in_os", { hashSha256 });
  },

  async pickBackupPath(): Promise<string | null> {
    if (!isTauri()) return "minerva-full-backup.zip";
    const picked = await openDialog({
      multiple: false,
      title: "Elige un respaldo de Minerva",
      filters: [{ name: "Respaldos de Minerva", extensions: ["zip", "db"] }],
    });
    return typeof picked === "string" ? picked : null;
  },

  /** Checks the file without changing the data. Follow with applyRestore or cancelRestore. */
  async prepareRestore(path: string): Promise<BackupInfo> {
    if (!isTauri()) {
      return {
        fileName: path,
        createdAt: "2026-01-15T18:30:00",
        notesCount: 12,
        trashedNotesCount: 1,
        eventsCount: 4,
        includesAttachments: true,
        missingAttachments: 0,
      };
    }
    return invoke<BackupInfo>("prepare_restore", { path });
  },

  async cancelRestore(): Promise<void> {
    if (isTauri()) await invoke("cancel_restore");
  },

  /** Replaces the data by restarting the app. */
  async applyRestore(): Promise<void> {
    if (!isTauri()) throw new Error("Solo disponible en la aplicación de escritorio");
    await invoke("apply_restore");
  },

  async takeRestoreOutcome(): Promise<RestoreOutcome | null> {
    if (!isTauri()) return null;
    return invoke<RestoreOutcome | null>("take_restore_outcome");
  },

  async onAutoBackupFailed(cb: (error: string) => void): Promise<UnlistenFn> {
    if (!isTauri()) return () => {};
    return listen<string>("auto-backup-failed", (event) => cb(event.payload));
  },

  async createFullBackupZip(): Promise<string> {
    if (!isTauri()) return "minerva-full-backup.zip";
    return invoke<string>("create_full_backup_zip");
  },
};
