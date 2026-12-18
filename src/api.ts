import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AppSettings,
  BackupSnapshot,
  CreateEventInput,
  CreateNoteInput,
  DataInfo,
  Folder,
  Note,
  ReminderEvent,
  UpdateEventInput,
  UpdateNoteInput,
} from "./types";

const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const mockStore = {
  folders: [] as Folder[],
  notes: [] as Note[],
  events: [] as ReminderEvent[],
  settings: { theme: "light", minimizeToTray: true, soundEnabled: true } as AppSettings,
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
};
