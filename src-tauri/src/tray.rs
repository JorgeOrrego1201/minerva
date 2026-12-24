use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

pub fn setup_tray(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let open_item = MenuItem::with_id(app, "open", "Abrir Minerva", true, None::<&str>)?;
    let new_note_item = MenuItem::with_id(app, "new_note", "Nueva nota", true, None::<&str>)?;
    let new_reminder_item =
        MenuItem::with_id(app, "new_reminder", "Nuevo recordatorio", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[&open_item, &new_note_item, &new_reminder_item, &sep, &quit_item],
    )?;

    let mut builder = TrayIconBuilder::with_id("minerva-tray")
        .menu(&menu)
        .tooltip("Minerva — Notas y Recordatorios")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main_window(app),
            "new_note" => {
                show_main_window(app);
                let _ = app.emit("tray-new-note", ());
            }
            "new_reminder" => {
                show_main_window(app);
                let _ = app.emit("tray-new-reminder", ());
            }
            "quit" => {
                crate::quit::request_quit(app);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}
