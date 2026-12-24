use super::*;
use crate::db::models::{
    CreateCommentInput, CreateEventInput, CreateNoteInput, CreateTemplateInput,
};

struct Temp(PathBuf);

impl Temp {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("minerva-backup-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn db(&self) -> Database {
        Database::open_without_seed(&self.0.join(DB_FILE)).unwrap()
    }

    fn start(&self) -> (Database, Option<RestoreOutcome>) {
        open_with_restore(&self.0, || Database::open(&self.0.join(DB_FILE))).unwrap()
    }

    fn has(&self, name: &str) -> bool {
        self.0.join(name).exists()
    }

    fn assert_no_leftovers(&self) {
        for name in [STAGING_DIR, PENDING_DIR, PREVIOUS_DIR, STATE_FILE] {
            assert!(!self.has(name), "queda {name}");
        }
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn add_note(db: &Database, title: &str) -> String {
    db.create_note(CreateNoteInput {
        folder_id: None,
        title: Some(title.into()),
        content_html: Some(format!("<p>{title}</p>")),
        content_plain: Some(title.into()),
        editor_mode: None,
        plain_language: None,
    })
    .unwrap()
    .id
}

fn titles(db: &Database) -> Vec<String> {
    let mut titles: Vec<String> =
        db.list_notes(None, None).unwrap().into_iter().map(|n| n.title).collect();
    titles.sort();
    titles
}

/// Restores `source` over `target` as the interface does.
fn restore(target: &Temp, source: &Path) -> (Database, Option<RestoreOutcome>) {
    prepare_restore(&target.0, source).unwrap();
    confirm_restore(&target.0).unwrap();
    target.start()
}

fn zip_with(path: &Path, entries: &[(&str, &[u8])]) {
    let mut zip = ZipWriter::new(File::create(path).unwrap());
    for (name, bytes) in entries {
        zip.start_file(*name, SimpleFileOptions::default()).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap();
}

#[test]
fn test_zip_round_trip_on_another_computer() {
    let (origin, target) = (Temp::new(), Temp::new());
    let db = origin.db();
    let folder = db.create_folder("Clase".into(), "#2563EB".into(), None).unwrap();
    let note = add_note(&db, "Con adjunto");
    db.move_note_to_folder(&note, Some(&folder.id)).unwrap();
    let file = db.save_attachment_bytes(&note, "foto.png", "image/png", b"imagen").unwrap();
    db.create_note_snapshot(&note, Some("manual".into())).unwrap();
    db.create_note_comment(CreateCommentInput {
        note_id: note.clone(),
        anchor_id: "ancla".into(),
        quote: "cita".into(),
        body: "comentario".into(),
    })
    .unwrap();
    let secret = add_note(&db, "Secreta");
    db.encrypt_note(&secret, "contraseña larga").unwrap();
    db.create_template(CreateTemplateInput {
        name: "Mi plantilla".into(),
        description: None,
        category: None,
        content_html: "<p>x</p>".into(),
    })
    .unwrap();
    db.create_event(CreateEventInput {
        title: "Examen".into(),
        description: None,
        start_at: "2026-05-01T10:00:00".into(),
        end_at: "2026-05-01T11:00:00".into(),
        all_day: false,
        color: None,
        category: None,
        recurrence_rule: Some("MONTHLY".into()),
        remind_before_minutes: None,
        linked_note_id: Some(note.clone()),
    })
    .unwrap();
    let mut settings = db.get_settings().unwrap();
    settings.export_dir = Some(origin.0.join("no-existe").to_string_lossy().into_owned());
    db.update_settings(settings).unwrap();
    let zip = create_zip(&db, "minerva-full-backup-").unwrap();

    let other = target.db();
    add_note(&other, "Del otro equipo");
    drop(other);
    let info = prepare_restore(&target.0, &zip).unwrap();
    assert_eq!((info.notes_count, info.events_count), (2, 1));
    assert_eq!((info.includes_attachments, info.missing_attachments), (true, 0));

    let (restored, outcome) = restore(&target, &zip);
    let Some(RestoreOutcome::Restored(kept)) = outcome else {
        panic!("no se restauró: {outcome:?}");
    };
    assert_eq!(titles(&restored), ["Con adjunto", "Secreta"]);
    assert_eq!(restored.get_note(&note).unwrap().unwrap().folder_id, Some(folder.id));
    assert_eq!(restored.resolve_attachment_bytes(&file.hash_sha256).unwrap().0, b"imagen");
    assert_eq!(restored.list_note_snapshots(&note).unwrap().len(), 1);
    assert_eq!(restored.list_note_comments(&note).unwrap()[0].body, "comentario");
    assert_eq!(
        restored.decrypt_note_view(&secret, "contraseña larga").unwrap().plain,
        "Secreta"
    );
    assert!(restored.list_templates().unwrap().iter().any(|t| t.name == "Mi plantilla"));
    let events = restored.list_events(None, None).unwrap();
    assert_eq!(events[0].linked_note_id, Some(note));
    assert_eq!(restored.get_settings().unwrap().export_dir, None);
    target.assert_no_leftovers();

    // The replaced data can be restored too, with its attachments
    drop(restored);
    let (back, _) = restore(&target, &Path::new(&kept).join(DB_FILE));
    assert_eq!(titles(&back), ["Del otro equipo"]);
}

#[test]
fn test_db_backup_keeps_the_attachments_of_this_computer() {
    let dir = Temp::new();
    let db = dir.db();
    let note = add_note(&db, "Nota");
    let file = db.save_attachment_bytes(&note, "a.txt", "", b"texto").unwrap();
    let copy = PathBuf::from(db.create_sqlite_backup().unwrap());
    add_note(&db, "Posterior");
    drop(db);

    let info = prepare_restore(&dir.0, &copy).unwrap();
    assert_eq!((info.includes_attachments, info.missing_attachments), (false, 0));
    let (db, _) = restore(&dir, &copy);
    assert_eq!(titles(&db), ["Nota"]);
    assert_eq!(db.resolve_attachment_bytes(&file.hash_sha256).unwrap().0, b"texto");

    let empty = Temp::new();
    assert_eq!(prepare_restore(&empty.0, &copy).unwrap().missing_attachments, 1);
}

#[test]
fn test_invalid_backups_are_rejected_without_changes() {
    let dir = Temp::new();
    let db = dir.db();
    add_note(&db, "Mía");
    let good = create_zip(&db, "minerva-full-backup-").unwrap();
    let copy = PathBuf::from(db.create_sqlite_backup().unwrap());
    let db_bytes = fs::read(&copy).unwrap();
    let hash = crypto::sha256_hex(b"bien");

    let bad = dir.0.join("malo.zip");
    let attachment = format!("attachments/{hash}");
    type Entries<'a> = Vec<(&'a str, &'a [u8])>;
    let cases: Vec<(&str, Entries)> = vec![
        ("sin base", vec![(&attachment, b"bien")]),
        ("ruta que sale", vec![(DB_FILE, &db_bytes), ("../fuera.txt", b"x")]),
        ("ruta que sale", vec![(DB_FILE, &db_bytes), ("attachments/../../fuera", b"x")]),
        ("archivo extraño", vec![(DB_FILE, &db_bytes), ("minerva.exe", b"x")]),
        ("adjunto alterado", vec![(DB_FILE, &db_bytes), (&attachment, b"mal")]),
        ("base dañada", vec![(DB_FILE, b"esto no es SQLite")]),
    ];
    for (name, entries) in cases {
        zip_with(&bad, &entries);
        assert!(prepare_restore(&dir.0, &bad).is_err(), "{name}");
        assert!(confirm_restore(&dir.0).is_err(), "{name}");
        dir.assert_no_leftovers();
    }
    assert!(!dir.0.parent().unwrap().join("fuera.txt").exists());

    let bytes = fs::read(&good).unwrap();
    fs::write(&bad, &bytes[..bytes.len() / 2]).unwrap();
    assert!(prepare_restore(&dir.0, &bad).is_err());

    let sql = |name: &str, sql: &str| {
        let path = dir.0.join(name);
        fs::copy(&copy, &path).unwrap();
        rusqlite::Connection::open(&path).unwrap().execute_batch(sql).unwrap();
        prepare_restore(&dir.0, &path).unwrap_err()
    };
    assert!(sql("futura.db", "PRAGMA user_version = 999").contains("más reciente"));
    sql("ajena.db", "DROP TABLE settings");
    sql(
        "trampa.db",
        "CREATE TRIGGER t AFTER INSERT ON notes BEGIN DELETE FROM notes; END",
    );
    assert!(prepare_restore(&dir.0, &dir.0.join(DB_FILE)).is_err());

    assert_eq!(titles(&db), ["Mía"]);
    dir.assert_no_leftovers();
}

/// Data with a note in the `-wal`, an attachment, and a different backup ready to be applied.
fn with_pending_restore() -> Temp {
    let (origin, dir) = (Temp::new(), Temp::new());
    let db = origin.db();
    add_note(&db, "Del respaldo");
    let zip = create_zip(&db, "x-").unwrap();
    let mine = dir.db();
    let note = add_note(&mine, "Mía");
    mine.save_attachment_bytes(&note, "a", "", b"mio").unwrap();
    prepare_restore(&dir.0, &zip).unwrap();
    confirm_restore(&dir.0).unwrap();
    // Copies the files while they are open, as after a sudden shutdown
    let crashed = Temp::new();
    copy_tree(&dir.0, &crashed.0);
    assert!(crashed.has("minerva.db-wal"));
    crashed
}

fn copy_tree(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap().flatten() {
        let target = to.join(entry.file_name());
        if entry.path().is_dir() {
            copy_tree(&entry.path(), &target);
        } else {
            fs::copy(entry.path(), target).unwrap();
        }
    }
}

fn assert_mine(dir: &Temp) {
    let db = dir.db();
    assert_eq!(titles(&db), ["Mía"]);
    let hash = crypto::sha256_hex(b"mio");
    assert_eq!(db.resolve_attachment_bytes(&hash).unwrap().0, b"mio");
    dir.assert_no_leftovers();
}

#[test]
fn test_backup_that_does_not_open_is_undone() {
    let dir = with_pending_restore();
    let calls = std::cell::Cell::new(0);
    let ((), outcome) = open_with_restore(&dir.0, || {
        calls.set(calls.get() + 1);
        if calls.get() == 1 {
            // A failed attempt can leave its own files behind
            fs::write(dir.0.join("minerva.db-wal"), b"resto").unwrap();
            return Err("no abre".to_string());
        }
        Ok(())
    })
    .unwrap();
    assert_eq!(outcome, Some(RestoreOutcome::Failed("no abre".into())));
    assert_mine(&dir);
}

#[test]
fn test_failure_while_replacing_is_undone() {
    let dir = with_pending_restore();
    // The database of the backup disappears halfway through
    fs::create_dir_all(dir.0.join(PREVIOUS_DIR)).unwrap();
    let state = State { phase: Phase::SavingCurrent, replaces_attachments: true };
    write_state(&dir.0, state).unwrap();
    fs::remove_file(dir.0.join(PENDING_DIR).join(DB_FILE)).unwrap();
    let (db, outcome) = dir.start();
    assert!(matches!(outcome, Some(RestoreOutcome::Failed(_))));
    drop(db);
    assert_mine(&dir);
}

/// Cuts the power after each file operation and starts again.
#[test]
fn test_interrupted_restore_is_resumed() {
    let items = data_items(State { phase: Phase::Placing, replaces_attachments: true });
    for moved in 0..=items.len() + 2 {
        let dir = with_pending_restore();
        let state = State { phase: Phase::SavingCurrent, replaces_attachments: true };
        write_state(&dir.0, state).unwrap();
        fs::create_dir_all(dir.0.join(PREVIOUS_DIR)).unwrap();
        for name in items.iter().take(moved) {
            move_if_exists(&dir.0.join(name), &dir.0.join(PREVIOUS_DIR).join(name)).unwrap();
        }
        if moved > items.len() {
            write_state(&dir.0, State { phase: Phase::Placing, ..state }).unwrap();
            for name in [ATTACHMENTS_DIR, DB_FILE].iter().take(moved - items.len()) {
                move_if_exists(&dir.0.join(PENDING_DIR).join(name), &dir.0.join(name)).unwrap();
            }
        }
        let (db, outcome) = dir.start();
        assert!(matches!(outcome, Some(RestoreOutcome::Restored(_))), "paso {moved}");
        assert_eq!(titles(&db), ["Del respaldo"], "paso {moved}");
        dir.assert_no_leftovers();
        drop(db);
        // The next start is an ordinary one
        assert_eq!(dir.start().1, None);
    }
}

#[test]
fn test_interrupted_undo_is_resumed() {
    let items = data_items(State { phase: Phase::Placing, replaces_attachments: true });
    for returned in 0..=items.len() {
        let dir = with_pending_restore();
        let state = State { phase: Phase::SavingCurrent, replaces_attachments: true };
        swap(&dir.0, state).unwrap();
        write_state(&dir.0, State { phase: Phase::Discarding, ..state }).unwrap();
        if returned > 0 {
            for name in &items {
                remove_any(&dir.0.join(name)).unwrap();
            }
            write_state(&dir.0, State { phase: Phase::Returning, ..state }).unwrap();
            for name in items.iter().take(returned) {
                move_if_exists(&dir.0.join(PREVIOUS_DIR).join(name), &dir.0.join(name)).unwrap();
            }
        }
        let (db, outcome) = dir.start();
        assert!(matches!(outcome, Some(RestoreOutcome::Failed(_))));
        drop(db);
        assert_mine(&dir);
    }
}

#[test]
fn test_automatic_backups_are_daily_and_never_delete_manual_ones() {
    let dir = Temp::new();
    let db = dir.db();
    let backups = dir.0.join("backups");
    fs::create_dir_all(&backups).unwrap();
    let manual = ["minerva-full-backup-20200101-000000.zip", "minerva-auto-mio.zip"];
    for name in manual {
        fs::write(backups.join(name), b"x").unwrap();
    }
    for day in 1..=8 {
        fs::write(backups.join(format!("minerva-auto-2020010{day}-120000.zip")), b"x").unwrap();
    }
    let now = Local::now().naive_local();
    assert!(create_automatic_if_due(&db, now).unwrap());
    assert!(!create_automatic_if_due(&db, now).unwrap());

    let names = automatic_backups(&backups);
    assert_eq!(names.len(), AUTO_BACKUPS_KEPT);
    assert_eq!(names[0], "minerva-auto-20200103-120000.zip");
    assert!(manual.iter().all(|name| backups.join(name).exists()));
    assert!(prepare_restore(&dir.0, &backups.join(&names[6])).is_ok());
    assert!(db.get_data_info().unwrap().last_auto_backup.is_some());
}
