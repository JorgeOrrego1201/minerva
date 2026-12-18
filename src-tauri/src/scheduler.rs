use std::sync::Arc;
use std::time::Duration;

use chrono::Local;
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;

use crate::db::Database;

pub fn start_scheduler(app: AppHandle, db: Arc<Database>) {
    tauri::async_runtime::spawn(async move {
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
