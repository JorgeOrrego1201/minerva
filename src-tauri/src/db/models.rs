use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: String,
    pub name: String,
    pub color: String,
    pub sort_order: i64,
    pub parent_id: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    pub folder_id: Option<String>,
    pub title: String,
    pub content_html: String,
    pub content_plain: String,
    pub is_pinned: bool,
    pub editor_mode: String,
    pub plain_language: String,
    pub is_locked: bool,
    pub is_encrypted: bool,
    pub deleted_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// What the lists show of a note, without its content.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSummary {
    pub id: String,
    pub folder_id: Option<String>,
    pub title: String,
    /// Start of the text. Empty for encrypted notes, like `tags` and `has_tasks`.
    pub excerpt: String,
    pub tags: Vec<String>,
    pub has_tasks: bool,
    pub is_pinned: bool,
    pub editor_mode: String,
    pub plain_language: String,
    pub is_locked: bool,
    pub is_encrypted: bool,
    pub deleted_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteLink {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateNoteInput {
    pub folder_id: Option<String>,
    pub title: Option<String>,
    pub content_html: Option<String>,
    pub content_plain: Option<String>,
    #[serde(default)]
    pub editor_mode: Option<String>,
    #[serde(default)]
    pub plain_language: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNoteInput {
    pub id: String,
    pub folder_id: Option<String>,
    pub title: String,
    pub content_html: String,
    pub content_plain: String,
    pub is_pinned: bool,
    #[serde(default)]
    pub editor_mode: Option<String>,
    #[serde(default)]
    pub plain_language: Option<String>,
    #[serde(default)]
    pub is_locked: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderEvent {
    pub id: String,
    pub title: String,
    pub description: String,
    /// Local naive ISO datetime: YYYY-MM-DDTHH:MM:SS
    pub start_at: String,
    /// Local naive ISO datetime: YYYY-MM-DDTHH:MM:SS
    pub end_at: String,
    pub all_day: bool,
    pub color: String,
    pub category: String,
    /// NONE | DAILY | WEEKLY | MONTHLY
    pub recurrence_rule: String,
    /// Minutes before start_at (or 09:00 for all_day) to trigger alert; -1 disables alerts
    pub remind_before_minutes: i64,
    /// PENDING | COMPLETED | SNOOZED
    pub status: String,
    pub snooze_until: Option<String>,
    pub last_notified_at: Option<String>,
    pub linked_note_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    /// Start of the last occurrence that alerted
    pub last_notified_occurrence: Option<String>,
    /// Day of the month a monthly series was created for (31 stays 31 after February)
    pub recurrence_anchor_day: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateEventInput {
    pub title: String,
    pub description: Option<String>,
    pub start_at: String,
    pub end_at: String,
    pub all_day: bool,
    pub color: Option<String>,
    pub category: Option<String>,
    pub recurrence_rule: Option<String>,
    pub remind_before_minutes: Option<i64>,
    pub linked_note_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateEventInput {
    pub id: String,
    pub title: String,
    pub description: String,
    pub start_at: String,
    pub end_at: String,
    pub all_day: bool,
    pub color: String,
    pub category: String,
    pub recurrence_rule: String,
    pub remind_before_minutes: i64,
    pub status: String,
    pub linked_note_id: Option<String>,
}

fn default_true() -> bool {
    true
}

fn default_zoom() -> u32 {
    100
}

fn default_width_mode() -> String {
    "standard".to_string()
}

fn default_new_note_mode() -> String {
    "ask".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub theme: String,
    pub minimize_to_tray: bool,
    pub sound_enabled: bool,
    #[serde(default)]
    pub export_dir: Option<String>,
    #[serde(default = "default_true")]
    pub spellcheck_enabled: bool,
    #[serde(default = "default_zoom")]
    pub editor_zoom: u32,
    #[serde(default = "default_width_mode")]
    pub editor_width_mode: String,
    #[serde(default = "default_new_note_mode")]
    pub default_new_note_mode: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "light".to_string(),
            minimize_to_tray: true,
            sound_enabled: true,
            export_dir: None,
            spellcheck_enabled: true,
            editor_zoom: 100,
            editor_width_mode: "standard".to_string(),
            default_new_note_mode: "ask".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSnapshot {
    pub id: String,
    pub note_id: String,
    pub title: String,
    pub content_html: String,
    pub content_plain: String,
    pub word_count: i64,
    pub reason: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteTemplate {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    pub content_html: String,
    pub is_builtin: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTemplateInput {
    pub name: String,
    pub description: Option<String>,
    pub category: Option<String>,
    pub content_html: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub path: String,
    pub format: String,
    pub bytes_written: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedDocument {
    pub title: String,
    pub content_html: String,
    pub content_plain: String,
    pub source_format: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowGeometry {
    pub width: u32,
    pub height: u32,
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub maximized: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataInfo {
    pub db_path: String,
    pub data_dir: String,
    pub db_size_bytes: u64,
    pub notes_count: i64,
    pub trashed_notes_count: i64,
    pub events_count: i64,
    pub last_auto_backup: Option<String>,
}

/// Without its salt and nonce, an encrypted note could not be read outside the database.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportedNote {
    #[serde(flatten)]
    pub note: Note,
    pub crypto_salt: Option<String>,
    pub crypto_nonce: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSnapshot {
    pub exported_at: String,
    pub app_version: String,
    pub folders: Vec<Folder>,
    pub notes: Vec<ExportedNote>,
    pub events: Vec<ReminderEvent>,
    pub settings: AppSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteComment {
    pub id: String,
    pub note_id: String,
    pub anchor_id: String,
    pub quote: String,
    pub body: String,
    pub resolved: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCommentInput {
    pub note_id: String,
    pub anchor_id: String,
    pub quote: String,
    pub body: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalSearchHit {
    pub note_id: String,
    pub title: String,
    pub folder_id: Option<String>,
    pub editor_mode: String,
    pub plain_language: String,
    pub snippet: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentInfo {
    pub hash_sha256: String,
    pub mime_type: String,
    pub original_name: String,
    pub size_bytes: u64,
    pub asset_url: String,
    pub created_at: String,
}

/// What an encrypted note keeps secret. This is also the format inside its ciphertext, so new
/// fields need `default` to open notes encrypted by earlier versions.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecryptedNoteContent {
    pub html: String,
    pub plain: String,
    #[serde(default)]
    pub comments: Vec<NoteComment>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateEncryptedNoteInput {
    pub id: String,
    pub password: String,
    pub folder_id: Option<String>,
    pub title: String,
    pub content_html: String,
    pub content_plain: String,
    pub is_pinned: bool,
    #[serde(default)]
    pub editor_mode: Option<String>,
    #[serde(default)]
    pub plain_language: Option<String>,
}
