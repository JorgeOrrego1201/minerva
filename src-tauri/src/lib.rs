mod backup;
mod commands;
mod crypto;
mod db;
mod export;
mod import_doc;
mod quit;
mod scheduler;
mod startup_error;
mod tray;

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindowBuilder, Window, WindowEvent,
};

use crate::commands::AppState;
use crate::db::models::WindowGeometry;
use crate::db::Database;

fn persist_window_geometry(window: &Window, db: &Database) {
    let is_minimized = window.is_minimized().unwrap_or(false);
    if is_minimized {
        return;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    if maximized {
        // Keep last non-maximized size/position if already saved, just update maximized flag
        if let Ok(Some(mut existing)) = db.get_window_geometry() {
            existing.maximized = true;
            let _ = db.save_window_geometry(&existing);
            return;
        }
    }
    if let Ok(size) = window.inner_size() {
        let pos = window.outer_position().ok();
        let (x, y) = match pos {
            Some(p) if p.x > -10_000 && p.y > -10_000 => (Some(p.x), Some(p.y)),
            _ => (None, None),
        };
        let geom = WindowGeometry {
            width: size.width,
            height: size.height,
            x,
            y,
            maximized,
        };
        let _ = db.save_window_geometry(&geom);
    }
}

/// Stores the geometry once the window has been still for a moment: moving or resizing it sends
/// dozens of events per second.
fn persist_window_geometry_later(window: &Window) {
    static LAST_CHANGE: AtomicU64 = AtomicU64::new(0);
    let change = LAST_CHANGE.fetch_add(1, Ordering::SeqCst) + 1;
    let window = window.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(400)).await;
        if LAST_CHANGE.load(Ordering::SeqCst) == change {
            persist_window_geometry(&window, &window.state::<AppState>().db);
        }
    });
}

/// Answers `http://minerva-asset.localhost/<sha256>`.
fn attachment_response(app: &AppHandle, path: &str) -> tauri::http::Response<Vec<u8>> {
    let hash = path.trim_start_matches('/').split('/').next().unwrap_or("");
    app.try_state::<AppState>()
        .and_then(|state| state.db.resolve_attachment_bytes(hash).ok())
        .and_then(|(bytes, mime, _)| {
            tauri::http::Response::builder()
                .header("Content-Type", mime)
                .header("Cache-Control", "public, max-age=31536000, immutable")
                .body(bytes)
                .ok()
        })
        .unwrap_or_else(|| {
            let mut missing = tauri::http::Response::new(Vec::new());
            *missing.status_mut() = tauri::http::StatusCode::NOT_FOUND;
            missing
        })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.unminimize();
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }))
            .plugin(tauri_plugin_autostart::init(
                tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                Some(vec!["--autostart"]),
            ));
    }

    builder
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        // Outside the main thread: a large image must not stop the window
        .register_asynchronous_uri_scheme_protocol("minerva-asset", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(attachment_response(&app, request.uri().path()));
            });
        })
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("No se pudo obtener app_data_dir: {e}"))?;
            let db_path = data_dir.join("minerva.db");

            // Seamless migration from legacy NotaCal database if present
            if !db_path.exists() {
                if let Some(parent) = data_dir.parent() {
                    let legacy_dir = parent.join("com.notacal.desktop");
                    let legacy_db = legacy_dir.join("notacal.db");
                    if legacy_db.exists() {
                        let _ = std::fs::create_dir_all(&data_dir);
                        let _ = std::fs::copy(&legacy_db, &db_path);
                        for suffix in ["-wal", "-shm"] {
                            let src = legacy_dir.join(format!("notacal.db{suffix}"));
                            if src.exists() {
                                let dst = data_dir.join(format!("minerva.db{suffix}"));
                                let _ = std::fs::copy(&src, &dst);
                            }
                        }
                    }
                }
            }

            let opened = backup::open_with_restore(&data_dir, || Database::open(&db_path));
            let (db, restore_outcome) = match opened {
                Ok((db, outcome)) => (Arc::new(db), outcome),
                Err(error) => {
                    startup_error::show(app.handle().clone(), data_dir, error);
                    return Ok(());
                }
            };
            backup::remove_temporary_files(&data_dir);
            if let Err(err) = db.finish_plaintext_cleanup() {
                eprintln!("Advertencia: {err}");
            }
            let was_restored = restore_outcome.is_some();
            app.manage(AppState {
                db: db.clone(),
                restore_outcome: Mutex::new(restore_outcome),
                created_paths: Mutex::default(),
            });

            // `create: false` in tauri.conf.json: the interface needs the database already open
            for config in &app.config().app.windows {
                WebviewWindowBuilder::from_config(app.handle(), config)?.build()?;
            }

            // Restore persisted window geometry safely
            if let Ok(Some(geom)) = db.get_window_geometry() {
                if let Some(win) = app.get_webview_window("main") {
                    if geom.width >= 900 && geom.height >= 600 {
                        let _ = win.set_size(PhysicalSize::new(geom.width, geom.height));
                    }
                    if let (Some(x), Some(y)) = (geom.x, geom.y) {
                        if x > -4000 && y > -4000 && x < 10000 && y < 10000 {
                            let _ = win.set_position(PhysicalPosition::new(x, y));
                        }
                    }
                    if geom.maximized {
                        let _ = win.maximize();
                    }
                }
            }

            if let Err(err) = tray::setup_tray(app.handle()) {
                eprintln!("Advertencia: no se pudo iniciar la bandeja del sistema: {err}");
            }

            scheduler::start_scheduler(app.handle().clone(), db.clone());
            scheduler::start_automatic_backups(app.handle().clone(), db.clone());

            // When launched automatically at Windows startup with --autostart, start silently in tray
            let launched_via_autostart = std::env::args().any(|a| a == "--autostart");
            if launched_via_autostart && !was_restored {
                let minimize = db.get_settings().map(|s| s.minimize_to_tray).unwrap_or(true);
                if minimize {
                    if let Some(win) = app.get_webview_window("main") {
                        let _ = win.hide();
                    }
                }
            }

            Ok(())
        })
        // The PDF export uses a temporary window that must close and not store its geometry
        .on_window_event(|window, event| match event {
            _ if window.label() != "main" => {}
            WindowEvent::Resized(_) | WindowEvent::Moved(_) => persist_window_geometry_later(window),
            WindowEvent::CloseRequested { api, .. } => {
                let state = window.state::<AppState>();
                persist_window_geometry(window, &state.db);
                let minimize = state
                    .db
                    .get_settings()
                    .map(|s| s.minimize_to_tray)
                    .unwrap_or(true);
                api.prevent_close();
                if minimize {
                    let _ = window.hide();
                } else {
                    quit::request_quit(window.app_handle());
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            commands::finish_quit,
            commands::cancel_quit,
            commands::list_folders,
            commands::create_folder,
            commands::update_folder,
            commands::delete_folder,
            commands::list_notes,
            commands::list_trashed_notes,
            commands::list_backlinks,
            commands::get_note,
            commands::create_note,
            commands::update_note,
            commands::move_note_to_folder,
            commands::toggle_pin_note,
            commands::toggle_lock_note,
            commands::delete_note,
            commands::restore_note,
            commands::purge_note,
            commands::empty_trash,
            commands::search_notes_global,
            commands::list_note_comments,
            commands::create_note_comment,
            commands::set_comment_resolved,
            commands::delete_note_comment,
            commands::encrypt_note,
            commands::finish_plaintext_cleanup,
            commands::save_encrypted_comments,
            commands::duplicate_encrypted_note,
            commands::decrypt_note_view,
            commands::update_encrypted_note,
            commands::remove_note_encryption,
            commands::save_attachment_base64,
            commands::attach_file_to_note,
            commands::list_note_attachments,
            commands::remove_note_attachment,
            commands::open_attachment_in_os,
            commands::create_full_backup_zip,
            commands::prepare_restore,
            commands::cancel_restore,
            commands::apply_restore,
            commands::take_restore_outcome,
            commands::list_events,
            commands::create_event,
            commands::update_event,
            commands::delete_event,
            commands::complete_event,
            commands::restore_event,
            commands::snooze_event,
            commands::get_settings,
            commands::update_settings,
            commands::get_data_info,
            commands::export_backup_json,
            commands::create_sqlite_backup,
            commands::open_data_folder,
            commands::get_autostart_enabled,
            commands::set_autostart_enabled,
            commands::open_external_url,
            commands::send_test_notification,
            commands::get_export_dir,
            commands::open_export_folder,
            commands::open_file_in_os,
            commands::reveal_in_folder,
            commands::export_note_to_path,
            commands::quick_export_note,
            commands::export_notes_batch,
            commands::import_document_file,
            commands::list_note_snapshots,
            commands::create_note_snapshot,
            commands::restore_note_snapshot,
            commands::delete_note_snapshot,
            commands::list_templates,
            commands::create_template,
            commands::delete_template,
        ])
        .run(tauri::generate_context!())
        .expect("Error ejecutando la aplicación Minerva");
}
