export interface Folder {
  id: string;
  name: string;
  color: string;
  sortOrder: number;
  parentId: string | null;
  createdAt: string;
}

export type NoteEditorMode = "rich" | "plain";
export type DefaultNewNoteMode = "ask" | "rich" | "plain";

export interface Note {
  id: string;
  folderId: string | null;
  title: string;
  contentHtml: string;
  contentPlain: string;
  isPinned: boolean;
  editorMode: NoteEditorMode;
  plainLanguage: string;
  isLocked: boolean;
  isEncrypted: boolean;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What the lists show of a note, without its content. */
export interface NoteSummary extends Omit<Note, "contentHtml" | "contentPlain"> {
  /** Start of the text. Empty for encrypted notes, like `tags` and `hasTasks`. */
  excerpt: string;
  tags: string[];
  hasTasks: boolean;
}

export interface NoteLink {
  id: string;
  title: string;
}

export interface CreateNoteInput {
  folderId?: string | null;
  title?: string;
  contentHtml?: string;
  contentPlain?: string;
  editorMode?: NoteEditorMode;
  plainLanguage?: string;
}

export interface UpdateNoteInput {
  id: string;
  folderId: string | null;
  title: string;
  contentHtml: string;
  contentPlain: string;
  isPinned: boolean;
  editorMode?: NoteEditorMode;
  plainLanguage?: string;
  isLocked?: boolean;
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
  /** Start of the last occurrence that alerted. */
  lastNotifiedOccurrence: string | null;
  /** Day of the month a monthly series was created for (31 stays 31 after February). */
  recurrenceAnchorDay: number | null;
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
  theme: "light" | "dark" | "system";
  minimizeToTray: boolean;
  soundEnabled: boolean;
  exportDir: string | null;
  spellcheckEnabled: boolean;
  editorZoom: number;
  editorWidthMode: "standard" | "full";
  defaultNewNoteMode: DefaultNewNoteMode;
}

export interface NoteSnapshot {
  id: string;
  noteId: string;
  title: string;
  contentHtml: string;
  contentPlain: string;
  wordCount: number;
  reason: string;
  createdAt: string;
}

export interface NoteTemplate {
  id: string;
  name: string;
  description: string;
  category: string;
  contentHtml: string;
  isBuiltin: boolean;
  createdAt: string;
}

export interface CreateTemplateInput {
  name: string;
  description?: string;
  category?: string;
  contentHtml: string;
}

export interface NoteComment {
  id: string;
  noteId: string;
  anchorId: string;
  quote: string;
  body: string;
  resolved: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCommentInput {
  noteId: string;
  anchorId: string;
  quote: string;
  body: string;
}

export interface GlobalSearchHit {
  noteId: string;
  title: string;
  folderId: string | null;
  editorMode: NoteEditorMode;
  plainLanguage: string;
  snippet: string;
  updatedAt: string;
}

export interface AttachmentInfo {
  hashSha256: string;
  mimeType: string;
  originalName: string;
  sizeBytes: number;
  assetUrl: string;
  createdAt: string;
}

export interface DecryptedNoteContent {
  html: string;
  plain: string;
  comments: NoteComment[];
}

export interface UpdateEncryptedNoteInput {
  id: string;
  password: string;
  folderId: string | null;
  title: string;
  contentHtml: string;
  contentPlain: string;
  isPinned: boolean;
  editorMode?: NoteEditorMode;
  plainLanguage?: string;
}

export type ExportFormat = "txt" | "md" | "html" | "docx" | "odt" | "pdf";

export interface ExportResult {
  path: string;
  format: string;
  bytesWritten: number;
}

export interface ImportedDocument {
  title: string;
  contentHtml: string;
  contentPlain: string;
  sourceFormat: string;
}

export interface DataInfo {
  dbPath: string;
  dataDir: string;
  dbSizeBytes: number;
  notesCount: number;
  trashedNotesCount: number;
  eventsCount: number;
  lastAutoBackup: string | null;
}

/** A backup that passed every check, before restoring it. */
export interface BackupInfo {
  fileName: string;
  createdAt: string;
  notesCount: number;
  trashedNotesCount: number;
  eventsCount: number;
  includesAttachments: boolean;
  missingAttachments: number;
}

/** `detail` is the folder with the replaced data, or the error. */
export interface RestoreOutcome {
  status: "restored" | "failed";
  detail: string;
}

export interface BackupSnapshot {
  exportedAt: string;
  appVersion: string;
  folders: Folder[];
  notes: Array<Note & { cryptoSalt: string | null; cryptoNonce: string | null }>;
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
