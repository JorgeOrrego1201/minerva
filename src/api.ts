import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import type {
  AppSettings,
  BackupSnapshot,
  CreateEventInput,
  CreateNoteInput,
  CreateTemplateInput,
  DataInfo,
  ExportFormat,
  ExportResult,
  Folder,
  ImportedDocument,
  Note,
  NoteSnapshot,
  NoteTemplate,
  ReminderEvent,
  UpdateEventInput,
  UpdateNoteInput,
} from "./types";

const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const mockStore = {
  folders: [] as Folder[],
  notes: [] as Note[],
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
  } as AppSettings,
};

export const api = {
  async listFolders(): Promise<Folder[]> {
    if (!isTauri()) return mockStore.folders;
    return invoke<Folder[]>("list_folders");
  },

  async createFolder(name: string, color: string): Promise<Folder> {
    if (!isTauri()) {
      const f: Folder = {
        id: crypto.randomUUID(),
        name,
        color,
        sortOrder: mockStore.folders.length,
        createdAt: new Date().toISOString().slice(0, 19),
      };
      mockStore.folders.push(f);
      return f;
    }
    return invoke<Folder>("create_folder", { name, color });
  },

  async updateFolder(id: string, name: string, color: string): Promise<Folder> {
    if (!isTauri()) {
      const f = mockStore.folders.find((x) => x.id === id);
      if (!f) throw new Error("Carpeta no encontrada");
      f.name = name;
      f.color = color;
      return f;
    }
    return invoke<Folder>("update_folder", { id, name, color });
  },

  async deleteFolder(id: string): Promise<void> {
    if (!isTauri()) {
      mockStore.folders = mockStore.folders.filter((f) => f.id !== id);
      return;
    }
    return invoke("delete_folder", { id });
  },

  async listNotes(folderId?: string | null, searchQuery?: string | null): Promise<Note[]> {
    if (!isTauri()) return mockStore.notes.filter((n) => !n.deletedAt);
    return invoke<Note[]>("list_notes", {
      folderId: folderId ?? null,
      searchQuery: searchQuery ?? null,
    });
  },

  async listTrashedNotes(): Promise<Note[]> {
    if (!isTauri()) return mockStore.notes.filter((n) => Boolean(n.deletedAt));
    return invoke<Note[]>("list_trashed_notes");
  },

  async getNote(id: string): Promise<Note | null> {
    if (!isTauri()) return mockStore.notes.find((n) => n.id === id) ?? null;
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

  async togglePinNote(id: string): Promise<Note> {
    if (!isTauri()) {
      const n = mockStore.notes.find((x) => x.id === id)!;
      n.isPinned = !n.isPinned;
      return n;
    }
    return invoke<Note>("toggle_pin_note", { id });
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
        mockStore.events[idx] = {
          ...mockStore.events[idx],
          ...input,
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

  async completeEvent(id: string): Promise<ReminderEvent> {
    if (!isTauri()) {
      const ev = mockStore.events.find((e) => e.id === id)!;
      ev.status = ev.status === "COMPLETED" ? "PENDING" : "COMPLETED";
      return ev;
    }
    return invoke<ReminderEvent>("complete_event", { id });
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
        notes: mockStore.notes,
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

  async onTrayNewNote(cb: () => void): Promise<UnlistenFn> {
    if (!isTauri()) return () => {};
    return listen("tray-new-note", () => cb());
  },

  async onTrayNewReminder(cb: () => void): Promise<UnlistenFn> {
    if (!isTauri()) return () => {};
    return listen("tray-new-reminder", () => cb());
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
};
