use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Emitter};

/// Time the interface has to save before the app exits anyway. Longer than the 5 s SQLite waits
/// for a locked database, so a failed save can still cancel the exit.
const SAVE_TIMEOUT: Duration = Duration::from_secs(10);

/// Identifies the current request, so its timeout is ignored once it has been cancelled.
static REQUEST: AtomicU64 = AtomicU64::new(0);

/// Asks the interface to save pending edits and exit. It answers with `finish_quit` or
/// `cancel_quit`; the timeout covers an interface that is not responding.
pub fn request_quit(app: &AppHandle) {
    let request = REQUEST.fetch_add(1, Ordering::SeqCst) + 1;
    if app.emit("app-quit-requested", ()).is_err() {
        app.exit(0);
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SAVE_TIMEOUT).await;
        if REQUEST.load(Ordering::SeqCst) == request {
            app.exit(0);
        }
    });
}

/// Keeps the app open and shows the window: the user has to decide about unsaved edits.
pub fn cancel_quit(app: &AppHandle) {
    REQUEST.fetch_add(1, Ordering::SeqCst);
    crate::tray::show_main_window(app);
}
