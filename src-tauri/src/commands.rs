use std::sync::Arc;

use tauri::{AppHandle, State};
#[cfg(desktop)]
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;

use crate::db::models::{
    AppSettings, BackupSnapshot, CreateEventInput, CreateNoteInput, DataInfo, Folder, Note,
    ReminderEvent, UpdateEventInput, UpdateNoteInput,
};
use crate::db::Database;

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
        .title("NotaCal — Alerta de prueba")
        .body("Las notificaciones nativas de escritorio están activas y funcionando.")
        .show()
        .map_err(|e| format!("No se pudo enviar la notificación: {e}"))
}
