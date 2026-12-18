export interface Folder {
  id: string;
  name: string;
  color: string;
  sortOrder: number;
  createdAt: string;
}

export interface Note {
  id: string;
  folderId: string | null;
  title: string;
  contentHtml: string;
  contentPlain: string;
  isPinned: boolean;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateNoteInput {
  folderId?: string | null;
  title?: string;
  contentHtml?: string;
  contentPlain?: string;
}

export interface UpdateNoteInput {
  id: string;
  folderId: string | null;
  title: string;
  contentHtml: string;
  contentPlain: string;
  isPinned: boolean;
}

export type RecurrenceRule = "NONE" | "DAILY" | "WEEKLY" | "MONTHLY";
export type EventStatus = "PENDING" | "COMPLETED" | "SNOOZED";

export interface ReminderEvent {
  id: string;
  title: string;
  description: string;
  startAt: string; // YYYY-MM-DDTHH:MM:SS
  endAt: string;   // YYYY-MM-DDTHH:MM:SS
  allDay: boolean;
  color: string;
  category: string;
  recurrenceRule: RecurrenceRule;
  remindBeforeMinutes: number;
  status: EventStatus;
  snoozeUntil: string | null;
  lastNotifiedAt: string | null;
  linkedNoteId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Calendar rendering item (may be a virtual projected occurrence of a recurring series). */
export interface DisplayEvent extends ReminderEvent {
  isProjected?: boolean;
}

export interface CreateEventInput {
  title: string;
  description?: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  color?: string;
  category?: string;
  recurrenceRule?: RecurrenceRule;
  remindBeforeMinutes?: number;
  linkedNoteId?: string | null;
}

export interface UpdateEventInput {
  id: string;
  title: string;
  description: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  color: string;
  category: string;
  recurrenceRule: RecurrenceRule;
  remindBeforeMinutes: number;
  status: EventStatus;
  linkedNoteId: string | null;
}

export interface AppSettings {
  theme: "light" | "dark";
  minimizeToTray: boolean;
  soundEnabled: boolean;
}

export interface DataInfo {
  dbPath: string;
  dataDir: string;
  dbSizeBytes: number;
  notesCount: number;
  trashedNotesCount: number;
  eventsCount: number;
}

export interface BackupSnapshot {
  exportedAt: string;
  appVersion: string;
  folders: Folder[];
  notes: Note[];
  events: ReminderEvent[];
  settings: AppSettings;
}

export type CalendarViewMode = "month" | "week" | "day" | "agenda";

export const CATEGORY_PRESETS: Array<{ name: string; color: string }> = [
  { name: "Trabajo", color: "#2563EB" },
  { name: "Personal", color: "#059669" },
  { name: "Estudio", color: "#D97706" },
  { name: "Urgente", color: "#DC2626" },
  { name: "Salud", color: "#7C3AED" },
  { name: "General", color: "#0891B2" },
];
