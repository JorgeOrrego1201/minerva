use std::sync::Arc;
use std::time::Duration;

use chrono::Local;
use tauri::{AppHandle, Emitter, Listener};
use tauri_plugin_notification::NotificationExt;

use crate::backup;
use crate::db::Database;

/// Longest wait for the interface before alerting anyway.
const UI_READY_TIMEOUT: Duration = Duration::from_secs(15);

pub fn start_scheduler(app: AppHandle, db: Arc<Database>) {
    // An alert sent before the interface listens is marked as shown but its card never appears
    let (ready_tx, mut ready_rx) = tauri::async_runtime::channel::<()>(1);
    app.once_any("ui-ready", move |_| {
        let _ = ready_tx.try_send(());
    });

    tauri::async_runtime::spawn(async move {
        let _ = tokio::time::timeout(UI_READY_TIMEOUT, ready_rx.recv()).await;
        let mut interval = tokio::time::interval(Duration::from_secs(10));
        loop {
            interval.tick().await;
            let now = Local::now().naive_local();
            if let Ok(due_events) = db.fetch_and_mark_due_reminders(now) {
                for ev in due_events {
                    let time_label = if ev.all_day {
                        "Todo el día".to_string()
                    } else {
                        ev.start_at
                            .split('T')
                            .nth(1)
                            .map(|t| t.chars().take(5).collect::<String>())
                            .unwrap_or_default()
                    };

                    let body = if ev.description.trim().is_empty() {
                        format!("Programado: {time_label} · {}", ev.category)
                    } else {
                        format!("{time_label} — {}", ev.description.trim())
                    };

                    let _ = app
                        .notification()
                        .builder()
                        .title(format!("Recordatorio: {}", ev.title))
                        .body(body)
                        .show();

                    let _ = app.emit("reminder-triggered", &ev);
                }
            }
        }
    });
}

/// Checks every hour whether today's backup exists: the app can stay open for days.
pub fn start_automatic_backups(app: AppHandle, db: Arc<Database>) {
    tauri::async_runtime::spawn(async move {
        // Leaves the start of the app to the interface
        tokio::time::sleep(Duration::from_secs(20)).await;
        let mut interval = tokio::time::interval(Duration::from_secs(3600));
        let mut warned = false;
        loop {
            interval.tick().await;
            let db = db.clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                backup::create_automatic_if_due(&db, Local::now().naive_local())
            })
            .await;
            let error = match result {
                Ok(Ok(_)) => continue,
                Ok(Err(error)) => error,
                Err(error) => error.to_string(),
            };
            if !warned {
                warned = true;
                let _ = app.emit("auto-backup-failed", error);
            }
        }
    });
}
