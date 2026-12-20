use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Manager, State};
#[cfg(desktop)]
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;

use crate::db::models::{
    AppSettings, BackupSnapshot, CreateEventInput, CreateNoteInput, CreateTemplateInput, DataInfo,
    ExportResult, Folder, ImportedDocument, Note, NoteSnapshot, NoteTemplate, ReminderEvent,
    UpdateEventInput, UpdateNoteInput,
};
use crate::db::Database;
use crate::export;
use crate::import_doc;

pub struct AppState {
    pub db: Arc<Database>,
}

#[tauri::command]
pub fn list_folders(state: State<'_, AppState>) -> Result<Vec<Folder>, String> {
    state.db.list_folders()
}

#[tauri::command]
pub fn create_folder(
    state: State<'_, AppState>,
    name: String,
    color: String,
) -> Result<Folder, String> {
    state.db.create_folder(name, color)
}

#[tauri::command]
pub fn update_folder(
    state: State<'_, AppState>,
    id: String,
    name: String,
    color: String,
) -> Result<Folder, String> {
    state.db.update_folder(&id, name, color)
}

#[tauri::command]
pub fn delete_folder(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_folder(&id)
}

#[tauri::command]
pub fn list_notes(
    state: State<'_, AppState>,
    folder_id: Option<String>,
    search_query: Option<String>,
) -> Result<Vec<Note>, String> {
    state
        .db
        .list_notes(folder_id.as_deref(), search_query.as_deref())
}

#[tauri::command]
pub fn list_trashed_notes(state: State<'_, AppState>) -> Result<Vec<Note>, String> {
    state.db.list_trashed_notes()
}

#[tauri::command]
pub fn get_note(state: State<'_, AppState>, id: String) -> Result<Option<Note>, String> {
    state.db.get_note(&id)
}

#[tauri::command]
pub fn create_note(
    state: State<'_, AppState>,
    input: CreateNoteInput,
) -> Result<Note, String> {
    state.db.create_note(input)
}

#[tauri::command]
pub fn update_note(
    state: State<'_, AppState>,
    input: UpdateNoteInput,
) -> Result<Note, String> {
    state.db.update_note(input)
}

#[tauri::command]
pub fn toggle_pin_note(state: State<'_, AppState>, id: String) -> Result<Note, String> {
    state.db.toggle_pin_note(&id)
}

#[tauri::command]
pub fn delete_note(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_note(&id)
}

#[tauri::command]
pub fn restore_note(state: State<'_, AppState>, id: String) -> Result<Note, String> {
    state.db.restore_note(&id)
}

#[tauri::command]
pub fn purge_note(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.purge_note(&id)
}

#[tauri::command]
pub fn empty_trash(state: State<'_, AppState>) -> Result<usize, String> {
    state.db.empty_trash()
}

#[tauri::command]
pub fn list_events(
    state: State<'_, AppState>,
    range_start: Option<String>,
    range_end: Option<String>,
) -> Result<Vec<ReminderEvent>, String> {
    state
        .db
        .list_events(range_start.as_deref(), range_end.as_deref())
}

#[tauri::command]
pub fn create_event(
    state: State<'_, AppState>,
    input: CreateEventInput,
) -> Result<ReminderEvent, String> {
    state.db.create_event(input)
}

#[tauri::command]
pub fn update_event(
    state: State<'_, AppState>,
    input: UpdateEventInput,
) -> Result<ReminderEvent, String> {
    state.db.update_event(input)
}

#[tauri::command]
pub fn delete_event(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_event(&id)
}

#[tauri::command]
pub fn complete_event(state: State<'_, AppState>, id: String) -> Result<ReminderEvent, String> {
    state.db.complete_event(&id)
}

#[tauri::command]
pub fn snooze_event(
    state: State<'_, AppState>,
    id: String,
    minutes: i64,
) -> Result<ReminderEvent, String> {
    state.db.snooze_event(&id, minutes)
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.db.get_settings()
}

#[tauri::command]
pub fn update_settings(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    state.db.update_settings(settings)
}

#[tauri::command]
pub fn get_data_info(state: State<'_, AppState>) -> Result<DataInfo, String> {
    state.db.get_data_info()
}

#[tauri::command]
pub fn export_backup_json(state: State<'_, AppState>) -> Result<BackupSnapshot, String> {
    state.db.export_backup_json()
}

#[tauri::command]
pub fn create_sqlite_backup(state: State<'_, AppState>) -> Result<String, String> {
    state.db.create_sqlite_backup()
}

#[tauri::command]
pub fn open_data_folder(state: State<'_, AppState>) -> Result<(), String> {
    let Some(dir) = state.db.data_dir() else {
        return Err("No se encontró el directorio de datos".into());
    };
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("No se pudo abrir el Explorador: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("No se pudo abrir Finder: {e}"))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("No se pudo abrir el gestor de archivos: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn get_autostart_enabled(app: AppHandle) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        app.autolaunch()
            .is_enabled()
            .map_err(|e| format!("No se pudo consultar el inicio automático: {e}"))
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Ok(false)
    }
}

#[tauri::command]
pub fn set_autostart_enabled(app: AppHandle, enabled: bool) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        let manager = app.autolaunch();
        if enabled {
            manager
                .enable()
                .map_err(|e| format!("No se pudo activar el inicio automático: {e}"))?;
        } else {
            manager
                .disable()
                .map_err(|e| format!("No se pudo desactivar el inicio automático: {e}"))?;
        }
        manager
            .is_enabled()
            .map_err(|e| format!("No se pudo verificar el estado de inicio automático: {e}"))
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, enabled);
        Ok(false)
    }
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    let lower = trimmed.to_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:")) {
        return Err("Solo se permiten enlaces http://, https:// o mailto:".into());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("No se pudo abrir el enlace: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("No se pudo abrir el enlace: {e}"))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("No se pudo abrir el enlace: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn send_test_notification(app: AppHandle) -> Result<(), String> {
    app.notification()
        .builder()
        .title("Minerva — Alerta de prueba")
        .body("Las notificaciones nativas de escritorio están activas y funcionando.")
        .show()
        .map_err(|e| format!("No se pudo enviar la notificación: {e}"))
}

// ==================== EXPORT, IMPORT & FILE SYSTEM HELPERS ====================

fn resolve_export_dir_path(app: &AppHandle, db: &Database) -> Result<PathBuf, String> {
    if let Ok(settings) = db.get_settings() {
        if let Some(custom) = settings.export_dir {
            let p = PathBuf::from(custom);
            std::fs::create_dir_all(&p)
                .map_err(|e| format!("No se pudo crear la carpeta de exportaciones: {e}"))?;
            return Ok(p);
        }
    }
    let docs = app
        .path()
        .document_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| format!("No se pudo resolver la carpeta Documentos: {e}"))?;
    let minerva_dir = docs.join("Minerva");
    std::fs::create_dir_all(&minerva_dir)
        .map_err(|e| format!("No se pudo crear Documentos\\Minerva: {e}"))?;
    Ok(minerva_dir)
}

#[tauri::command]
pub fn get_export_dir(app: AppHandle, state: State<'_, AppState>) -> Result<String, String> {
    let dir = resolve_export_dir_path(&app, &state.db)?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
pub fn open_export_folder(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let dir = resolve_export_dir_path(&app, &state.db)?;
    open_path_in_os(&dir)
}

#[tauri::command]
pub fn open_file_in_os(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("El archivo ya no existe en la ruta indicada".into());
    }
    open_path_in_os(&p)
}

#[tauri::command]
pub fn reveal_in_folder(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(format!("/select,{}", p.to_string_lossy()))
            .spawn()
            .map_err(|e| format!("No se pudo mostrar en el Explorador: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .args(["-R", &p.to_string_lossy()])
            .spawn()
            .map_err(|e| format!("No se pudo mostrar en Finder: {e}"))?;
    }
    #[cfg(target_os = "linux")]
    {
        let target = p.parent().unwrap_or(&p);
        std::process::Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("No se pudo abrir la carpeta: {e}"))?;
    }
    Ok(())
}

fn open_path_in_os(p: &PathBuf) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(p)
            .spawn()
            .map_err(|e| format!("No se pudo abrir en Windows: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(p)
            .spawn()
            .map_err(|e| format!("No se pudo abrir en macOS: {e}"))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(p)
            .spawn()
            .map_err(|e| format!("No se pudo abrir en Linux: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn export_note_to_path(
    app: AppHandle,
    title: String,
    html: String,
    prosemirror_json: Option<serde_json::Value>,
    format: String,
    target_path: String,
) -> Result<ExportResult, String> {
    let path = PathBuf::from(&target_path);
    let fmt = format.trim().trim_start_matches('.').to_ascii_lowercase();
    if fmt == "pdf" {
        return export::export_pdf_direct(&app, &title, &html, &path).await;
    }
    let bytes = export::render_note_bytes(&fmt, &title, &html, prosemirror_json.as_ref())?;
    export::write_bytes_to_file(&path, &bytes, &fmt)
}

#[tauri::command]
pub async fn quick_export_note(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
    html: String,
    prosemirror_json: Option<serde_json::Value>,
    format: String,
) -> Result<ExportResult, String> {
    let dir = resolve_export_dir_path(&app, &state.db)?;
    let fmt = format.trim().trim_start_matches('.').to_ascii_lowercase();
    let stem = export::sanitize_filename(&title);
    let target = export::resolve_unique_path(&dir, &stem, &fmt);

    if fmt == "pdf" {
        return export::export_pdf_direct(&app, &title, &html, &target).await;
    }
    let bytes = export::render_note_bytes(&fmt, &title, &html, prosemirror_json.as_ref())?;
    export::write_bytes_to_file(&target, &bytes, &fmt)
}

#[tauri::command]
pub fn export_notes_batch(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_id: Option<String>,
    format: String,
    target_path: Option<String>,
    as_zip: Option<bool>,
) -> Result<ExportResult, String> {
    let notes = state.db.list_notes(folder_id.as_deref(), None)?;
    if notes.is_empty() {
        return Err("No hay notas activas para exportar en la selección".into());
    }
    let dir = resolve_export_dir_path(&app, &state.db)?;
    let fmt = format.trim().trim_start_matches('.').to_ascii_lowercase();
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();

    if as_zip.unwrap_or(true) {
        let zip_path = match target_path.filter(|s| !s.trim().is_empty()) {
            Some(p) => PathBuf::from(p),
            None => export::resolve_unique_path(&dir, &format!("Minerva-notas-{stamp}"), "zip"),
        };
        export::export_batch_zip(&notes, &fmt, &zip_path)
    } else {
        let folder_target = match target_path.filter(|s| !s.trim().is_empty()) {
            Some(p) => PathBuf::from(p),
            None => dir.join(format!("Minerva-export-{stamp}")),
        };
        std::fs::create_dir_all(&folder_target)
            .map_err(|e| format!("No se pudo crear la subcarpeta de exportación: {e}"))?;
        let mut total_bytes = 0u64;
        for note in &notes {
            let stem = export::sanitize_filename(&note.title);
            let out_file = export::resolve_unique_path(&folder_target, &stem, &fmt);
            let bytes = export::render_note_bytes(&fmt, &note.title, &note.content_html, None)?;
            let res = export::write_bytes_to_file(&out_file, &bytes, &fmt)?;
            total_bytes += res.bytes_written;
        }
        Ok(ExportResult {
            path: folder_target.to_string_lossy().to_string(),
            format: fmt,
            bytes_written: total_bytes,
        })
    }
}

#[tauri::command]
pub fn import_document_file(path: String) -> Result<ImportedDocument, String> {
    import_doc::import_document_from_path(&PathBuf::from(path))
}

// ==================== SNAPSHOTS & TEMPLATES ====================

#[tauri::command]
pub fn list_note_snapshots(
    state: State<'_, AppState>,
    note_id: String,
) -> Result<Vec<NoteSnapshot>, String> {
    state.db.list_note_snapshots(&note_id)
}

#[tauri::command]
pub fn create_note_snapshot(
    state: State<'_, AppState>,
    note_id: String,
    reason: Option<String>,
) -> Result<NoteSnapshot, String> {
    state.db.create_note_snapshot(&note_id, reason)
}

#[tauri::command]
pub fn restore_note_snapshot(
    state: State<'_, AppState>,
    snapshot_id: String,
) -> Result<Note, String> {
    state.db.restore_note_snapshot(&snapshot_id)
}

#[tauri::command]
pub fn delete_note_snapshot(
    state: State<'_, AppState>,
    snapshot_id: String,
) -> Result<(), String> {
    state.db.delete_note_snapshot(&snapshot_id)
}

#[tauri::command]
pub fn list_templates(state: State<'_, AppState>) -> Result<Vec<NoteTemplate>, String> {
    state.db.list_templates()
}

#[tauri::command]
pub fn create_template(
    state: State<'_, AppState>,
    input: CreateTemplateInput,
) -> Result<NoteTemplate, String> {
    state.db.create_template(input)
}

#[tauri::command]
pub fn delete_template(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.delete_template(&id)
}
