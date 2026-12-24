//! Backup files: writing, validating and restoring them.
//!
//! A restore has two halves. While the app runs, `prepare_restore` checks the file in a separate
//! folder and `confirm_restore` leaves it pending. On the next start, `open_with_restore` swaps
//! the data before anything opens the database. Each step of the swap is written to a state file
//! first, so an interrupted one is resumed or undone on the following start.

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::{DateTime, Local, NaiveDateTime};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::crypto;
use crate::db::{Database, DATETIME_FMT};

pub const DB_FILE: &str = "minerva.db";
const ATTACHMENTS_DIR: &str = "attachments";
const STAGING_DIR: &str = "restore-staging";
const PENDING_DIR: &str = "restore-pending";
const PREVIOUS_DIR: &str = "restore-previous";
const STATE_FILE: &str = "restore-state.json";
const TMP_PREFIX: &str = ".tmp-minerva-";
const AUTO_PREFIX: &str = "minerva-auto-";
const AUTO_BACKUPS_KEPT: usize = 7;
const ZIP_COMMENT_PREFIX: &str = "minerva-backup ";

/// Same limit as `Database::save_attachment_bytes`.
const MAX_ATTACHMENT_BYTES: u64 = 25 * 1024 * 1024;
const MAX_DB_BYTES: u64 = 4 * 1024 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 20 * 1024 * 1024 * 1024;
const MAX_ENTRIES: usize = 100_000;

/// Contents of a backup that passed every check, shown before restoring it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub file_name: String,
    pub created_at: String,
    pub notes_count: i64,
    pub trashed_notes_count: i64,
    pub events_count: i64,
    pub includes_attachments: bool,
    /// Attachments the notes use whose file will not be available after restoring.
    pub missing_attachments: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "status", content = "detail")]
pub enum RestoreOutcome {
    /// Folder that keeps the data replaced by the backup.
    Restored(String),
    /// The previous data is back in place.
    Failed(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
enum Phase {
    /// Moving the current data to `PREVIOUS_DIR`.
    SavingCurrent,
    /// Moving the backup into place and opening it.
    Placing,
    /// The backup opened: only tidying up is left.
    Finishing,
    /// Undoing: removing what the backup put in place.
    Discarding,
    /// Undoing: moving the previous data back.
    Returning,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
struct State {
    phase: Phase,
    replaces_attachments: bool,
}

// ==================== WRITING ====================

/// Writes `<data_dir>/backups/<prefix><date>.zip` with the database and every attachment.
pub fn create_zip(db: &Database, prefix: &str) -> Result<PathBuf, String> {
    let dir = db
        .data_dir()
        .ok_or("No hay ruta física de base de datos disponible")?;
    let backups_dir = dir.join("backups");
    fs::create_dir_all(&backups_dir)
        .map_err(|e| format!("No se pudo crear la carpeta de respaldos: {e}"))?;

    let id = Uuid::new_v4();
    let tmp_db = backups_dir.join(format!("{TMP_PREFIX}{id}.db"));
    let tmp_zip = backups_dir.join(format!("{TMP_PREFIX}{id}.zip"));
    let now = Local::now();
    let target = backups_dir.join(format!("{prefix}{}.zip", now.format("%Y%m%d-%H%M%S")));

    // The final name only appears once the file is complete
    let result = db
        .copy_to(&tmp_db)
        .and_then(|()| {
            let comment = format!("{ZIP_COMMENT_PREFIX}{}", now.format(DATETIME_FMT));
            write_zip(&tmp_db, &dir.join(ATTACHMENTS_DIR), &tmp_zip, comment)
                .map_err(|e| format!("No se pudo escribir el respaldo: {e}"))
        })
        .and_then(|()| {
            fs::rename(&tmp_zip, &target).map_err(|e| format!("No se pudo guardar el respaldo: {e}"))
        });
    let _ = fs::remove_file(&tmp_db);
    let _ = fs::remove_file(&tmp_zip);
    result.map(|()| target)
}

fn write_zip(db_copy: &Path, attachments: &Path, target: &Path, comment: String) -> io::Result<()> {
    let mut zip = ZipWriter::new(File::create(target)?);
    zip.set_comment(comment);
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let mut db_file = File::open(db_copy)?;
    let large = db_file.metadata()?.len() >= u64::from(u32::MAX);
    zip.start_file(DB_FILE, opts.large_file(large))?;
    io::copy(&mut db_file, &mut zip)?;

    if attachments.is_dir() {
        for entry in fs::read_dir(attachments)? {
            let path = entry?.path();
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if !is_sha256(name) {
                continue;
            }
            let mut file = match File::open(&path) {
                Ok(file) => file,
                // Deleted with its note while the backup was being written
                Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                Err(e) => return Err(e),
            };
            zip.start_file(format!("{ATTACHMENTS_DIR}/{name}"), opts)?;
            io::copy(&mut file, &mut zip)?;
        }
    }
    zip.finish()?.sync_all()
}

/// Creates today's automatic backup unless it exists, then deletes the oldest automatic ones.
pub fn create_automatic_if_due(db: &Database, now: NaiveDateTime) -> Result<bool, String> {
    let Some(dir) = db.data_dir().map(|d| d.join("backups")) else {
        return Ok(false);
    };
    let today = now.format("%Y%m%d-").to_string();
    if automatic_backups(&dir)
        .iter()
        .any(|name| name[AUTO_PREFIX.len()..].starts_with(&today))
    {
        return Ok(false);
    }
    create_zip(db, AUTO_PREFIX)?;
    let names = automatic_backups(&dir);
    for old in names.iter().rev().skip(AUTO_BACKUPS_KEPT) {
        let _ = fs::remove_file(dir.join(old));
    }
    Ok(true)
}

/// Date of the newest automatic backup.
pub fn last_automatic(data_dir: &Path) -> Option<String> {
    let name = automatic_backups(&data_dir.join("backups")).pop()?;
    auto_backup_date(&name).map(|d| d.format(DATETIME_FMT).to_string())
}

/// Names of the automatic backups, oldest first. Anything else in the folder is ignored.
fn automatic_backups(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|name| auto_backup_date(name).is_some())
        .collect();
    names.sort();
    names
}

fn auto_backup_date(name: &str) -> Option<NaiveDateTime> {
    let stamp = name.strip_prefix(AUTO_PREFIX)?.strip_suffix(".zip")?;
    let valid = stamp.len() == 15;
    valid
        .then(|| NaiveDateTime::parse_from_str(stamp, "%Y%m%d-%H%M%S").ok())
        .flatten()
}

/// Deletes what an interrupted backup left behind. Only safe before any backup starts.
pub fn remove_temporary_files(data_dir: &Path) {
    for entry in fs::read_dir(data_dir.join("backups")).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().starts_with(TMP_PREFIX) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

// ==================== VALIDATING ====================

/// Checks a `.zip` or `.db` backup and leaves it ready in `STAGING_DIR`, without touching the data.
pub fn prepare_restore(data_dir: &Path, source: &Path) -> Result<BackupInfo, String> {
    let staging = data_dir.join(STAGING_DIR);
    remove_any(&staging)?;
    fs::create_dir_all(&staging)
        .map_err(|e| format!("No se pudo crear la carpeta de restauración: {e}"))?;
    let result = stage(data_dir, source, &staging);
    if result.is_err() {
        let _ = remove_any(&staging);
    }
    result
}

pub fn cancel_restore(data_dir: &Path) {
    let _ = remove_any(&data_dir.join(STAGING_DIR));
}

/// The staged backup will replace the data on the next start.
pub fn confirm_restore(data_dir: &Path) -> Result<(), String> {
    if data_dir.join(STATE_FILE).exists() {
        return Err("Hay una restauración sin terminar. Cierra Minerva y vuelve a abrirla.".into());
    }
    let staging = data_dir.join(STAGING_DIR);
    if !staging.join(DB_FILE).is_file() {
        return Err("Vuelve a elegir el archivo de respaldo".into());
    }
    let pending = data_dir.join(PENDING_DIR);
    remove_any(&pending)?;
    move_path(&staging, &pending)
}

fn stage(data_dir: &Path, source: &Path, staging: &Path) -> Result<BackupInfo, String> {
    let read_error = |e: io::Error| format!("No se pudo leer el respaldo: {e}");
    let same_as_current = match (source.canonicalize(), data_dir.join(DB_FILE).canonicalize()) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    };
    if same_as_current {
        return Err("Ese archivo es la base de datos que Minerva está usando".into());
    }

    let mut file = File::open(source).map_err(read_error)?;
    let modified: DateTime<Local> = file
        .metadata()
        .and_then(|m| m.modified())
        .map_err(read_error)?
        .into();
    let mut created_at = modified.format(DATETIME_FMT).to_string();

    let mut magic = Vec::new();
    (&mut file).take(16).read_to_end(&mut magic).map_err(read_error)?;
    drop(file);
    let staged_attachments = staging.join(ATTACHMENTS_DIR);
    let includes_attachments = if magic.starts_with(b"PK\x03\x04") {
        if let Some(date) = extract_zip(source, staging)? {
            created_at = date;
        }
        true
    } else if magic == b"SQLite format 3\0" {
        copy_database(source, staging)?
    } else {
        return Err("El archivo no es un respaldo de Minerva (.zip o .db)".into());
    };

    let db_path = staging.join(DB_FILE);
    Database::check_file(&db_path)?;
    // Updating the schema here proves that the backup will open after the restart
    let db = Database::open_without_seed(&db_path)?;
    let hashes = db.prepare_for_this_computer()?;
    let info = db.get_data_info()?;
    db.close_as_single_file()?;
    let _ = remove_any(&staging.join("backups"));

    let files = if includes_attachments {
        staged_attachments
    } else {
        data_dir.join(ATTACHMENTS_DIR)
    };
    Ok(BackupInfo {
        file_name: source
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        created_at,
        notes_count: info.notes_count,
        trashed_notes_count: info.trashed_notes_count,
        events_count: info.events_count,
        includes_attachments,
        missing_attachments: hashes.iter().filter(|h| !files.join(h).is_file()).count(),
    })
}

/// Extracts the only entries a backup can have. Returns its creation date, if it has one.
fn extract_zip(source: &Path, staging: &Path) -> Result<Option<String>, String> {
    let damaged = |e: &dyn std::fmt::Display| format!("El respaldo está dañado o incompleto: {e}");
    let file = File::open(source).map_err(|e| damaged(&e))?;
    let mut archive = ZipArchive::new(io::BufReader::new(file)).map_err(|e| damaged(&e))?;
    if archive.len() > MAX_ENTRIES {
        return Err("El respaldo contiene demasiados archivos".into());
    }
    let attachments = staging.join(ATTACHMENTS_DIR);
    fs::create_dir_all(&attachments).map_err(|e| e.to_string())?;

    let mut total = 0u64;
    let mut names = HashSet::new();
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| damaged(&e))?;
        let name = entry.name().to_string();
        if name == format!("{ATTACHMENTS_DIR}/") {
            continue;
        }
        let hash = name
            .strip_prefix(ATTACHMENTS_DIR)
            .and_then(|n| n.strip_prefix('/'))
            .filter(|n| is_sha256(n));
        if (name != DB_FILE && hash.is_none()) || !names.insert(name.clone()) {
            return Err(format!("El respaldo contiene un archivo no permitido: {name}"));
        }

        if let Some(hash) = hash {
            let mut bytes = Vec::new();
            // The declared size can be false: what counts is what comes out
            (&mut entry)
                .take(MAX_ATTACHMENT_BYTES + 1)
                .read_to_end(&mut bytes)
                .map_err(|e| damaged(&e))?;
            if bytes.len() as u64 > MAX_ATTACHMENT_BYTES {
                return Err("El respaldo contiene un adjunto demasiado grande".into());
            }
            if crypto::sha256_hex(&bytes) != hash {
                return Err("El respaldo contiene un adjunto dañado".into());
            }
            total += bytes.len() as u64;
            fs::write(attachments.join(hash), &bytes)
                .map_err(|e| format!("No se pudo extraer el respaldo: {e}"))?;
        } else {
            let mut out = File::create(staging.join(DB_FILE)).map_err(|e| e.to_string())?;
            let size = io::copy(&mut (&mut entry).take(MAX_DB_BYTES + 1), &mut out)
                .map_err(|e| damaged(&e))?;
            if size > MAX_DB_BYTES {
                return Err("La base de datos del respaldo es demasiado grande".into());
            }
            total += size;
        }
        if total > MAX_TOTAL_BYTES {
            return Err("El respaldo es demasiado grande".into());
        }
    }
    if !names.contains(DB_FILE) {
        return Err("El respaldo está incompleto: no contiene la base de datos".into());
    }

    let comment = String::from_utf8_lossy(archive.comment()).into_owned();
    Ok(comment
        .strip_prefix(ZIP_COMMENT_PREFIX)
        .filter(|date| NaiveDateTime::parse_from_str(date, DATETIME_FMT).is_ok())
        .map(ToString::to_string))
}

/// Copies a loose database. If it comes from a whole data folder, such as the one kept by an
/// earlier restore, also takes its unsaved changes (`-wal`) and its attachments.
fn copy_database(source: &Path, staging: &Path) -> Result<bool, String> {
    let copy_error = |e: io::Error| format!("No se pudo copiar el respaldo: {e}");
    fs::copy(source, staging.join(DB_FILE)).map_err(copy_error)?;
    let wal = with_suffix(source, "-wal");
    if wal.is_file() {
        fs::copy(&wal, staging.join(format!("{DB_FILE}-wal"))).map_err(copy_error)?;
    }

    let attachments = source.with_file_name(ATTACHMENTS_DIR);
    let is_data_folder = source.file_name().is_some_and(|n| n == DB_FILE);
    if !is_data_folder || !attachments.is_dir() {
        return Ok(false);
    }
    let target = staging.join(ATTACHMENTS_DIR);
    fs::create_dir_all(&target).map_err(copy_error)?;
    for entry in fs::read_dir(&attachments).map_err(copy_error)? {
        let entry = entry.map_err(copy_error)?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_sha256(&name) {
            let bytes = fs::read(entry.path()).map_err(copy_error)?;
            if crypto::sha256_hex(&bytes) == name {
                fs::write(target.join(&name), bytes).map_err(copy_error)?;
            }
        }
    }
    Ok(true)
}

// ==================== SWAPPING ON STARTUP ====================

/// Applies the pending restore, if any, and opens the database. If the backup can't be put in
/// place or opened, the previous data returns and is opened instead.
pub fn open_with_restore<T>(
    data_dir: &Path,
    open: impl Fn() -> Result<T, String>,
) -> Result<(T, Option<RestoreOutcome>), String> {
    let _ = remove_any(&data_dir.join(STAGING_DIR));
    let pending = data_dir.join(PENDING_DIR);
    let state = match read_state(data_dir)? {
        Some(state) => state,
        None if pending.join(DB_FILE).is_file() => State {
            phase: Phase::SavingCurrent,
            replaces_attachments: pending.join(ATTACHMENTS_DIR).is_dir(),
        },
        None => return Ok((open()?, None)),
    };

    if state.phase == Phase::Finishing {
        let db = open()?;
        return Ok((db, Some(finish(data_dir, state))));
    }
    let error = if matches!(state.phase, Phase::Discarding | Phase::Returning) {
        roll_back(data_dir, state)?;
        "la restauración se interrumpió".to_string()
    } else {
        match swap(data_dir, state).and_then(|()| open()) {
            Ok(db) => return Ok((db, Some(finish(data_dir, state)))),
            Err(error) => {
                // Before `Placing` nothing from the backup is in place, so nothing is discarded
                let placed = read_state(data_dir)?.is_some_and(|s| s.phase == Phase::Placing);
                let phase = if placed { Phase::Discarding } else { Phase::Returning };
                roll_back(data_dir, State { phase, ..state })?;
                error
            }
        }
    };
    Ok((open()?, Some(RestoreOutcome::Failed(error))))
}

/// Every step can be repeated: what has already been moved is no longer at its origin.
fn swap(data_dir: &Path, state: State) -> Result<(), String> {
    let pending = data_dir.join(PENDING_DIR);
    let previous = data_dir.join(PREVIOUS_DIR);
    if state.phase == Phase::SavingCurrent {
        write_state(data_dir, state)?;
        fs::create_dir_all(&previous).map_err(|e| e.to_string())?;
        for name in data_items(state) {
            move_if_exists(&data_dir.join(name), &previous.join(name))?;
        }
        write_state(data_dir, State { phase: Phase::Placing, ..state })?;
    }
    for name in [ATTACHMENTS_DIR, DB_FILE] {
        move_if_exists(&pending.join(name), &data_dir.join(name))?;
    }
    if data_dir.join(DB_FILE).is_file() {
        Ok(())
    } else {
        Err("falta la base de datos del respaldo".into())
    }
}

fn roll_back(data_dir: &Path, state: State) -> Result<(), String> {
    let previous = data_dir.join(PREVIOUS_DIR);
    if state.phase == Phase::Discarding {
        write_state(data_dir, state)?;
        for name in data_items(state) {
            remove_any(&data_dir.join(name))?;
        }
    }
    write_state(data_dir, State { phase: Phase::Returning, ..state })?;
    for name in data_items(state) {
        move_if_exists(&previous.join(name), &data_dir.join(name))?;
    }
    remove_any(&data_dir.join(PENDING_DIR))?;
    remove_any(&previous)?;
    remove_any(&data_dir.join(STATE_FILE))
}

/// Keeps the replaced data in `backups/`. A failure here only leaves folders to tidy up later.
fn finish(data_dir: &Path, state: State) -> RestoreOutcome {
    let previous = data_dir.join(PREVIOUS_DIR);
    let stamp = Local::now().format("%Y%m%d-%H%M%S");
    let kept = data_dir.join("backups").join(format!("antes-de-restaurar-{stamp}"));
    let tidy = || -> Result<(), String> {
        write_state(data_dir, State { phase: Phase::Finishing, ..state })?;
        fs::create_dir_all(data_dir.join("backups")).map_err(|e| e.to_string())?;
        move_if_exists(&previous, &kept)?;
        remove_any(&data_dir.join(PENDING_DIR))?;
        remove_any(&data_dir.join(STATE_FILE))
    };
    if let Err(err) = tidy() {
        eprintln!("Advertencia: no se pudo terminar de ordenar la restauración: {err}");
    }
    let folder = if previous.exists() { previous } else { kept };
    RestoreOutcome::Restored(folder.to_string_lossy().into_owned())
}

fn data_items(state: State) -> Vec<&'static str> {
    let mut items = vec!["minerva.db-shm", "minerva.db-wal", DB_FILE];
    if state.replaces_attachments {
        items.push(ATTACHMENTS_DIR);
    }
    items
}

fn read_state(data_dir: &Path) -> Result<Option<State>, String> {
    match fs::read(data_dir.join(STATE_FILE)) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|e| format!("No se pudo leer el estado de la restauración: {e}")),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("No se pudo leer el estado de la restauración: {e}")),
    }
}

fn write_state(data_dir: &Path, state: State) -> Result<(), String> {
    let tmp = data_dir.join(format!("{STATE_FILE}.tmp"));
    let write = || -> io::Result<()> {
        let mut file = File::create(&tmp)?;
        file.write_all(&serde_json::to_vec(&state)?)?;
        file.sync_all()?;
        fs::rename(&tmp, data_dir.join(STATE_FILE))
    };
    write().map_err(|e| format!("No se pudo guardar el estado de la restauración: {e}"))
}

// ==================== FILES ====================

fn is_sha256(name: &str) -> bool {
    name.len() == 64 && name.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

/// After a restart, the old process can hold the files for a moment; so can an antivirus.
fn move_path(from: &Path, to: &Path) -> Result<(), String> {
    let mut attempts = 0;
    loop {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(_) if attempts < 25 && !cfg!(test) => {
                attempts += 1;
                std::thread::sleep(Duration::from_millis(200));
            }
            Err(e) => return Err(format!("No se pudo mover {}: {e}", from.display())),
        }
    }
}

fn move_if_exists(from: &Path, to: &Path) -> Result<(), String> {
    if from.exists() {
        move_path(from, to)
    } else {
        Ok(())
    }
}

fn remove_any(path: &Path) -> Result<(), String> {
    let result = if path.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    };
    match result {
        Err(e) if e.kind() != io::ErrorKind::NotFound => {
            Err(format!("No se pudo eliminar {}: {e}", path.display()))
        }
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests;
