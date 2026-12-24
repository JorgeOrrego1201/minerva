use std::path::{Path, PathBuf};

use tauri::AppHandle;
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};

use crate::backup;

const RESTORE: &str = "Restaurar una copia";
const OPEN_FOLDER: &str = "Abrir la carpeta";
const CLOSE: &str = "Cerrar Minerva";

/// Explains why the database can't be opened and offers a way out. There is no main window yet,
/// so it uses native dialogs, outside the main thread because they block.
pub fn show(app: AppHandle, data_dir: PathBuf, error: String) {
    std::thread::spawn(move || loop {
        let message = format!(
            "Minerva no pudo abrir tus notas y recordatorios.\n\n{error}\n\nLos datos están en:\n{}",
            data_dir.display()
        );
        let answer = app
            .dialog()
            .message(message)
            .title("Minerva no puede abrir tus datos")
            .kind(MessageDialogKind::Error)
            .buttons(MessageDialogButtons::YesNoCancelCustom(
                RESTORE.into(),
                OPEN_FOLDER.into(),
                CLOSE.into(),
            ))
            .blocking_show_with_result();
        // Depending on the system, a custom button comes back by position or by its text
        let chosen = |by_position: MessageDialogResult, label: &str| {
            answer == by_position || answer == MessageDialogResult::Custom(label.into())
        };
        if chosen(MessageDialogResult::Yes, RESTORE) {
            if restore(&app, &data_dir) {
                app.request_restart();
                return;
            }
        } else if chosen(MessageDialogResult::No, OPEN_FOLDER) {
            let _ = crate::commands::open_path_in_os(&data_dir);
        } else {
            app.exit(1);
            return;
        }
    });
}

/// Returns whether a backup is ready to be applied on the next start.
fn restore(app: &AppHandle, data_dir: &Path) -> bool {
    let backups = data_dir.join("backups");
    let start = if backups.is_dir() { backups } else { data_dir.to_path_buf() };
    let picked = app
        .dialog()
        .file()
        .set_title("Elige una copia de Minerva")
        .set_directory(start)
        .add_filter("Copias de Minerva", &["zip", "db"])
        .blocking_pick_file()
        .and_then(|file| file.into_path().ok());
    let Some(path) = picked else {
        return false;
    };

    let info = match backup::prepare_restore(data_dir, &path) {
        Ok(info) => info,
        Err(error) => {
            show_error(app, &error);
            return false;
        }
    };
    let attachments = if info.missing_attachments > 0 {
        format!("\nFaltarán {} imágenes o archivos adjuntos.", info.missing_attachments)
    } else {
        String::new()
    };
    let accepted = app
        .dialog()
        .message(format!(
            "{}\nCreada: {}\nContiene {} notas y {} recordatorios.{attachments}\n\nLos datos actuales se guardarán en la carpeta backups.",
            info.file_name,
            info.created_at.replace('T', " "),
            info.notes_count,
            info.events_count,
        ))
        .title("¿Restaurar esta copia?")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom("Restaurar".into(), "Cancelar".into()))
        .blocking_show();
    if !accepted {
        backup::cancel_restore(data_dir);
        return false;
    }
    match backup::confirm_restore(data_dir) {
        Ok(()) => true,
        Err(error) => {
            show_error(app, &error);
            false
        }
    }
}

fn show_error(app: &AppHandle, error: &str) {
    app.dialog()
        .message(error)
        .title("No se puede restaurar esta copia")
        .kind(MessageDialogKind::Error)
        .blocking_show();
}
