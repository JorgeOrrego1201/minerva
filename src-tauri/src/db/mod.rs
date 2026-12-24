pub mod models;
mod recurrence;
mod tags;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use base64::Engine;
use chrono::{Datelike, Duration, Local, NaiveDateTime};
use rusqlite::{params, Connection, ErrorCode, OpenFlags, OptionalExtension, Transaction};
use uuid::Uuid;

use crate::crypto;

use self::recurrence::Series;
use self::models::{
    AppSettings, AttachmentInfo, BackupSnapshot, CreateCommentInput, CreateEventInput,
    CreateNoteInput, CreateTemplateInput, DataInfo, DecryptedNoteContent, Folder, GlobalSearchHit,
    ExportedNote, Note, NoteComment, NoteLink, NoteSnapshot, NoteSummary, NoteTemplate, ReminderEvent, UpdateEncryptedNoteInput,
    UpdateEventInput, UpdateNoteInput, WindowGeometry,
};

pub const DATETIME_FMT: &str = "%Y-%m-%dT%H:%M:%S";
/// Schema version stored in `PRAGMA user_version`. Databases up to v2.1 have 0.
/// To change the schema, raise it and add a step in `run_migrations`.
const SCHEMA_VERSION: i64 = 3;

/// Columns read by `map_note` and `map_summary`, for a query on `notes n`.
const NOTE_COLUMNS: &str = "n.id, n.folder_id, n.title, n.content_html, n.content_plain, n.is_pinned, n.editor_mode, n.plain_language, n.is_locked, n.is_encrypted, n.deleted_at, n.created_at, n.updated_at";
const SUMMARY_COLUMNS: &str = "n.id, n.folder_id, n.title, instr(n.content_html, 'data-type=\"taskItem\"') > 0, n.content_plain, n.is_pinned, n.editor_mode, n.plain_language, n.is_locked, n.is_encrypted, n.deleted_at, n.created_at, n.updated_at";
/// Same as `EXCERPT_LENGTH` in `src/utils/noteSummary.ts`.
const EXCERPT_CHARS: usize = 120;

/// Minimum for new encryptions. Notes encrypted with a shorter one still open.
const MIN_PASSWORD_CHARS: usize = 10;

/// Setting present while the files may keep readable text of an encrypted note.
const CLEANUP_PENDING_KEY: &str = "plaintext_cleanup_pending";

/// Local hour (09:00) used as the base reminder time for all-day events.
pub const ALL_DAY_ALERT_HOUR: u32 = 9;

/// Base URL used in note HTML to reference files stored in `attachments/<sha256>`.
const ASSET_URL_PREFIX: &str = "http://minerva-asset.localhost/";

pub fn now_local_str() -> String {
    Local::now().format(DATETIME_FMT).to_string()
}

pub fn parse_local_dt(s: &str) -> Option<NaiveDateTime> {
    NaiveDateTime::parse_from_str(s, DATETIME_FMT)
        .or_else(|_| NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M"))
        .ok()
}

fn day_of_month(iso: &str) -> Result<i64, String> {
    parse_local_dt(iso)
        .map(|dt| i64::from(dt.day()))
        .ok_or_else(|| "La fecha/hora de inicio tiene un formato inválido".to_string())
}

/// Groups the writes of one operation: without `commit`, all of them are undone.
fn begin(conn: &mut Connection) -> Result<Transaction<'_>, String> {
    conn.transaction()
        .map_err(|e| format!("No se pudo iniciar la operación: {e}"))
}

fn commit(tx: Transaction<'_>) -> Result<(), String> {
    tx.commit()
        .map_err(|e| format!("No se pudieron guardar los cambios: {e}"))
}

pub struct Database {
    conn: Mutex<Connection>,
    db_path: Option<PathBuf>,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("No se pudo crear el directorio de datos: {e}"))?;
        }
        let db = Self::connect(path)?;
        if db.init_schema()? {
            db.seed_welcome_content()?;
        }
        let _ = db.migrate_inline_base64_images();
        let _ = db.backfill_attachment_links();
        Ok(db)
    }

    /// Opens a database that belongs to the user, such as a backup, without adding example notes.
    pub fn open_without_seed(path: &Path) -> Result<Self, String> {
        let db = Self::connect(path)?;
        db.init_schema()?;
        Ok(db)
    }

    fn connect(path: &Path) -> Result<Self, String> {
        let conn = Connection::open(path)
            .map_err(|e| format!("No se pudo abrir la base de datos SQLite: {e}"))?;
        Ok(Self {
            conn: Mutex::new(conn),
            db_path: Some(path.to_path_buf()),
        })
    }

    /// Checks that a file from outside is an intact Minerva database this version can open.
    pub fn check_file(path: &Path) -> Result<(), String> {
        let damaged = |e: rusqlite::Error| format!("La base de datos del respaldo está dañada: {e}");
        let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(damaged)?;
        conn.pragma_update(None, "trusted_schema", false).map_err(damaged)?;
        let integrity: String = conn
            .query_row("PRAGMA integrity_check(1)", [], |r| r.get(0))
            .map_err(damaged)?;
        if integrity != "ok" {
            return Err("La base de datos del respaldo está dañada".into());
        }
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .map_err(damaged)?;
        if version > SCHEMA_VERSION {
            return Err("El respaldo se creó con una versión más reciente de Minerva. Actualiza la aplicación para restaurarlo.".into());
        }
        // Minerva has no triggers or views; in a tampered file they would run with its queries
        let (tables, code): (i64, i64) = conn
            .query_row(
                "SELECT COALESCE(SUM(type = 'table' AND name IN ('notes', 'folders', 'settings')), 0),
                        COALESCE(SUM(type IN ('trigger', 'view')), 0)
                 FROM sqlite_master",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(damaged)?;
        if tables != 3 || code != 0 {
            return Err("El archivo no es una base de datos de Minerva".into());
        }
        Ok(())
    }

    /// Drops the settings of a backup that only make sense on the computer that created it.
    /// Returns the hash of every attachment it uses.
    pub fn prepare_for_this_computer(&self) -> Result<Vec<String>, String> {
        let export_dir = self.get_settings()?.export_dir;
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM settings WHERE key = 'window_geometry'", [])
            .map_err(|e| e.to_string())?;
        if export_dir.is_some_and(|dir| !Path::new(&dir).is_dir()) {
            conn.execute("DELETE FROM settings WHERE key = 'export_dir'", [])
                .map_err(|e| e.to_string())?;
        }
        let mut stmt = conn
            .prepare("SELECT hash_sha256 FROM attachments")
            .map_err(|e| e.to_string())?;
        let hashes = stmt
            .query_map([], |r| r.get(0))
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<String>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(hashes)
    }

    /// Closes the database leaving everything in the main file, without `-wal` or `-shm`.
    pub fn close_as_single_file(self) -> Result<(), String> {
        let conn = self.conn.into_inner().map_err(|e| e.to_string())?;
        let mode: String = conn
            .query_row("PRAGMA journal_mode = DELETE", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if mode != "delete" {
            return Err("No se pudo cerrar la base de datos del respaldo".into());
        }
        conn.close().map_err(|(_, e)| e.to_string())
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory()
            .map_err(|e| format!("Error abriendo SQLite en memoria: {e}"))?;
        let db = Self {
            conn: Mutex::new(conn),
            db_path: None,
        };
        db.init_schema()?;
        Ok(db)
    }

    pub fn data_dir(&self) -> Option<PathBuf> {
        self.db_path
            .as_ref()
            .and_then(|p| p.parent().map(|d| d.to_path_buf()))
    }

    pub fn attachments_dir(&self) -> Option<PathBuf> {
        self.data_dir().map(|d| d.join("attachments"))
    }

    /// Brings the schema up to `SCHEMA_VERSION`, copying existing data to `backups/` first.
    /// Returns whether the database is new.
    fn init_schema(&self) -> Result<bool, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .map_err(|e| match e.sqlite_error_code() {
                Some(ErrorCode::NotADatabase | ErrorCode::DatabaseCorrupt) => {
                    "El archivo de datos está dañado.".to_string()
                }
                _ => format!("No se pudo leer la base de datos: {e}"),
            })?;
        if version > SCHEMA_VERSION {
            return Err("La base de datos se creó con una versión más reciente de Minerva. Actualiza la aplicación para abrirla.".into());
        }

        let is_new = !conn
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'notes')",
                [],
                |r| r.get::<_, bool>(0),
            )
            .map_err(|e| e.to_string())?;

        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;")
            .map_err(|e| format!("Error configurando SQLite: {e}"))?;

        if version < SCHEMA_VERSION {
            if !is_new {
                self.backup_before_migration_locked(&conn, version)?;
            }
            let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
            Self::run_migrations(&tx, version)?;
            tx.pragma_update(None, "user_version", SCHEMA_VERSION)
                .map_err(|e| format!("Error guardando la versión de la base de datos: {e}"))?;
            tx.commit()
                .map_err(|e| format!("Error confirmando la migración: {e}"))?;
        }

        self.seed_builtin_templates_locked(&conn)?;
        Ok(is_new)
    }

    /// If the copy fails, the migration must not run.
    fn backup_before_migration_locked(&self, conn: &Connection, version: i64) -> Result<(), String> {
        let Some(dir) = self.data_dir() else {
            return Ok(());
        };
        let backups_dir = dir.join("backups");
        std::fs::create_dir_all(&backups_dir)
            .map_err(|e| format!("No se pudo crear la carpeta de respaldos: {e}"))?;
        let stamp = Local::now().format("%Y%m%d-%H%M%S");
        let target = backups_dir.join(format!("minerva-pre-migracion-v{version}-{stamp}.db"));
        conn.execute("VACUUM INTO ?1", params![target.to_string_lossy()])
            .map_err(|e| format!("No se pudo copiar la base de datos antes de actualizarla: {e}"))?;
        Ok(())
    }

    fn run_migrations(conn: &Connection, from: i64) -> Result<(), String> {
        if from < 1 {
            Self::migrate_to_v1(conn)?;
        }
        if from < 2 {
            Self::migrate_to_v2(conn)?;
        }
        if from < 3 {
            Self::migrate_to_v3(conn)?;
        }
        Ok(())
    }

    /// Makes the search index erase deleted words, and schedules a cleanup for the notes encrypted
    /// before that.
    fn migrate_to_v3(conn: &Connection) -> Result<(), String> {
        conn.execute("INSERT INTO notes_fts (notes_fts, rank) VALUES ('secure-delete', 1)", [])
            .map_err(|e| format!("Error configurando el índice de búsqueda: {e}"))?;
        let has_encrypted: bool = conn
            .query_row("SELECT EXISTS (SELECT 1 FROM notes WHERE is_encrypted = 1)", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if has_encrypted {
            mark_cleanup_pending_locked(conn)?;
        }
        Ok(())
    }

    /// Tracks alerts per occurrence, so a recurring series no longer stops after its first one.
    fn migrate_to_v2(conn: &Connection) -> Result<(), String> {
        conn.execute_batch(
            "ALTER TABLE events ADD COLUMN last_notified_occurrence TEXT;
             ALTER TABLE events ADD COLUMN recurrence_anchor_day INTEGER;",
        )
        .map_err(|e| format!("Error migrando la tabla events: {e}"))?;

        let events: Vec<ReminderEvent> = {
            let mut stmt = conn
                .prepare(
                    "SELECT id, title, description, start_at, end_at, all_day, color, category,
                            recurrence_rule, remind_before_minutes, status, snooze_until,
                            last_notified_at, linked_note_id, created_at, updated_at,
                            last_notified_occurrence, recurrence_anchor_day
                     FROM events",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], map_event)
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            rows
        };
        for ev in events {
            // The occurrence already alerted must not sound again after the update
            let notified = ev.last_notified_at.as_deref().map(|at| {
                parse_local_dt(at)
                    .and_then(|at| triggered_occurrence(&ev, at))
                    .map(|occ| occ.start.format(DATETIME_FMT).to_string())
                    .unwrap_or_else(|| ev.start_at.clone())
            });
            conn.execute(
                "UPDATE events SET last_notified_occurrence = ?1, recurrence_anchor_day = ?2 WHERE id = ?3",
                params![notified, day_of_month(&ev.start_at).ok(), ev.id],
            )
            .map_err(|e| format!("Error migrando recordatorios: {e}"))?;
        }
        Ok(())
    }

    /// Creates the v2.1 schema, or completes the one left by any earlier version.
    fn migrate_to_v1(conn: &Connection) -> Result<(), String> {
        conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS folders (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                color TEXT NOT NULL DEFAULT '#2563EB',
                sort_order INTEGER NOT NULL DEFAULT 0,
                parent_id TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY (parent_id) REFERENCES folders(id) ON DELETE SET NULL
            );

            CREATE TABLE IF NOT EXISTS notes (
                id TEXT PRIMARY KEY,
                folder_id TEXT,
                title TEXT NOT NULL,
                content_html TEXT NOT NULL,
                content_plain TEXT NOT NULL,
                is_pinned INTEGER NOT NULL DEFAULT 0,
                editor_mode TEXT NOT NULL DEFAULT 'rich',
                plain_language TEXT NOT NULL DEFAULT 'plaintext',
                is_locked INTEGER NOT NULL DEFAULT 0,
                is_encrypted INTEGER NOT NULL DEFAULT 0,
                crypto_salt TEXT,
                crypto_nonce TEXT,
                deleted_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE SET NULL
            );

            CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
                note_id UNINDEXED,
                title,
                content_plain
            );

            CREATE TABLE IF NOT EXISTS events (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                start_at TEXT NOT NULL,
                end_at TEXT NOT NULL,
                all_day INTEGER NOT NULL DEFAULT 0,
                color TEXT NOT NULL DEFAULT '#2563EB',
                category TEXT NOT NULL DEFAULT 'General',
                recurrence_rule TEXT NOT NULL DEFAULT 'NONE',
                remind_before_minutes INTEGER NOT NULL DEFAULT 15,
                status TEXT NOT NULL DEFAULT 'PENDING',
                snooze_until TEXT,
                last_notified_at TEXT,
                linked_note_id TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (linked_note_id) REFERENCES notes(id) ON DELETE SET NULL
            );

            CREATE INDEX IF NOT EXISTS idx_events_start_at ON events(start_at);
            CREATE INDEX IF NOT EXISTS idx_events_status ON events(status);
            CREATE INDEX IF NOT EXISTS idx_notes_updated_at ON notes(updated_at);

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS note_snapshots (
                id TEXT PRIMARY KEY,
                note_id TEXT NOT NULL,
                title TEXT NOT NULL,
                content_html TEXT NOT NULL,
                content_plain TEXT NOT NULL,
                word_count INTEGER NOT NULL DEFAULT 0,
                reason TEXT NOT NULL DEFAULT 'auto',
                created_at TEXT NOT NULL,
                FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_note_snapshots_note_id ON note_snapshots(note_id, created_at DESC);

            CREATE TABLE IF NOT EXISTS note_templates (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                category TEXT NOT NULL DEFAULT 'Personalizada',
                content_html TEXT NOT NULL,
                is_builtin INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS note_comments (
                id TEXT PRIMARY KEY,
                note_id TEXT NOT NULL,
                anchor_id TEXT NOT NULL DEFAULT '',
                quote TEXT NOT NULL DEFAULT '',
                body TEXT NOT NULL,
                resolved INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_note_comments_note_id ON note_comments(note_id, created_at ASC);

            CREATE TABLE IF NOT EXISTS attachments (
                hash_sha256 TEXT PRIMARY KEY,
                mime_type TEXT NOT NULL,
                original_name TEXT NOT NULL,
                size_bytes INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS note_attachments (
                note_id TEXT NOT NULL,
                hash_sha256 TEXT NOT NULL,
                created_at TEXT NOT NULL,
                PRIMARY KEY (note_id, hash_sha256),
                FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE,
                FOREIGN KEY (hash_sha256) REFERENCES attachments(hash_sha256) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_note_attachments_note ON note_attachments(note_id);
            ",
        )
        .map_err(|e| format!("Error inicializando esquema SQLite: {e}"))?;

        // Idempotent migrations for existing databases missing newer columns on `notes`
        let note_cols: Vec<String> = {
            let mut stmt = conn
                .prepare("PRAGMA table_info(notes)")
                .map_err(|e| e.to_string())?;
            let cols: Vec<String> = stmt
                .query_map([], |row| row.get::<_, String>(1))
                .map_err(|e| e.to_string())?
                .flatten()
                .collect();
            cols
        };

        if !note_cols.iter().any(|c| c == "deleted_at") {
            conn.execute("ALTER TABLE notes ADD COLUMN deleted_at TEXT", [])
                .map_err(|e| format!("Error migrando columna notes.deleted_at: {e}"))?;
        }
        if !note_cols.iter().any(|c| c == "editor_mode") {
            conn.execute(
                "ALTER TABLE notes ADD COLUMN editor_mode TEXT NOT NULL DEFAULT 'rich'",
                [],
            )
            .map_err(|e| format!("Error migrando columna notes.editor_mode: {e}"))?;
        }
        if !note_cols.iter().any(|c| c == "plain_language") {
            conn.execute(
                "ALTER TABLE notes ADD COLUMN plain_language TEXT NOT NULL DEFAULT 'plaintext'",
                [],
            )
            .map_err(|e| format!("Error migrando columna notes.plain_language: {e}"))?;
        }
        if !note_cols.iter().any(|c| c == "is_locked") {
            conn.execute(
                "ALTER TABLE notes ADD COLUMN is_locked INTEGER NOT NULL DEFAULT 0",
                [],
            )
            .map_err(|e| format!("Error migrando columna notes.is_locked: {e}"))?;
        }
        if !note_cols.iter().any(|c| c == "is_encrypted") {
            conn.execute(
                "ALTER TABLE notes ADD COLUMN is_encrypted INTEGER NOT NULL DEFAULT 0",
                [],
            )
            .map_err(|e| format!("Error migrando columna notes.is_encrypted: {e}"))?;
        }
        if !note_cols.iter().any(|c| c == "crypto_salt") {
            conn.execute("ALTER TABLE notes ADD COLUMN crypto_salt TEXT", [])
                .map_err(|e| format!("Error migrando columna notes.crypto_salt: {e}"))?;
        }
        if !note_cols.iter().any(|c| c == "crypto_nonce") {
            conn.execute("ALTER TABLE notes ADD COLUMN crypto_nonce TEXT", [])
                .map_err(|e| format!("Error migrando columna notes.crypto_nonce: {e}"))?;
        }

        // Idempotent migration for `folders.parent_id`
        let folder_cols: Vec<String> = {
            let mut stmt = conn
                .prepare("PRAGMA table_info(folders)")
                .map_err(|e| e.to_string())?;
            let cols: Vec<String> = stmt
                .query_map([], |row| row.get::<_, String>(1))
                .map_err(|e| e.to_string())?
                .flatten()
                .collect();
            cols
        };
        if !folder_cols.iter().any(|c| c == "parent_id") {
            conn.execute(
                "ALTER TABLE folders ADD COLUMN parent_id TEXT REFERENCES folders(id) ON DELETE SET NULL",
                [],
            )
            .map_err(|e| format!("Error migrando columna folders.parent_id: {e}"))?;
        }

        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_notes_deleted_at ON notes(deleted_at)",
            [],
        )
        .map_err(|e| e.to_string())?;

        Ok(())
    }

    fn seed_builtin_templates_locked(&self, conn: &Connection) -> Result<(), String> {
        let builtin_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM note_templates WHERE is_builtin = 1",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);
        if builtin_count > 0 {
            return Ok(());
        }

        let now = now_local_str();
        let builtins: [(&str, &str, &str, &str, &str); 5] = [
            (
                "tpl-blank",
                "En blanco",
                "Comienza con una página limpia lista para escribir.",
                "General",
                "<p></p>",
            ),
            (
                "tpl-meeting",
                "Minuta de reunión",
                "Estructura con participantes, agenda, acuerdos y tareas.",
                "Trabajo",
                "<h1>Minuta de reunión</h1><p><strong>Fecha:</strong> &nbsp;·&nbsp; <strong>Participantes:</strong> </p><h2>Agenda</h2><ul><li><p>Tema 1</p></li><li><p>Tema 2</p></li></ul><h2>Acuerdos y decisiones</h2><blockquote><p>Resumen de decisiones clave tomadas en la sesión.</p></blockquote><h2>Acciones siguientes</h2><ul data-type=\"taskList\"><li data-checked=\"false\" data-type=\"taskItem\"><label><input type=\"checkbox\"><span></span></label><div><p>Definir responsable y fecha límite</p></div></li><li data-checked=\"false\" data-type=\"taskItem\"><label><input type=\"checkbox\"><span></span></label><div><p>Enviar minuta a los asistentes</p></div></li></ul>",
            ),
            (
                "tpl-weekly-tasks",
                "Lista de tareas semanal",
                "Organiza prioridades y pendientes de lunes a viernes.",
                "Productividad",
                "<h1>Plan semanal</h1><h2>Prioridades clave</h2><ul data-type=\"taskList\"><li data-checked=\"false\" data-type=\"taskItem\"><label><input type=\"checkbox\"><span></span></label><div><p>Objetivo principal #1</p></div></li><li data-checked=\"false\" data-type=\"taskItem\"><label><input type=\"checkbox\"><span></span></label><div><p>Objetivo principal #2</p></div></li></ul><h2>Seguimiento diario</h2><table><tbody><tr><th><p>Día</p></th><th><p>Enfoque principal</p></th><th><p>Estado</p></th></tr><tr><td><p>Lunes</p></td><td><p></p></td><td><p>Pendiente</p></td></tr><tr><td><p>Martes</p></td><td><p></p></td><td><p>Pendiente</p></td></tr><tr><td><p>Miércoles</p></td><td><p></p></td><td><p>Pendiente</p></td></tr><tr><td><p>Jueves</p></td><td><p></p></td><td><p>Pendiente</p></td></tr><tr><td><p>Viernes</p></td><td><p></p></td><td><p>Pendiente</p></td></tr></tbody></table>",
            ),
            (
                "tpl-cornell",
                "Apuntes de estudio (Cornell)",
                "Método Cornell con columna de preguntas clave, apuntes y resumen.",
                "Estudio",
                "<h1>Tema de estudio</h1><p><strong>Materia:</strong> &nbsp;·&nbsp; <strong>Fuente:</strong> </p><table><tbody><tr><th><p>Preguntas / Palabras clave</p></th><th><p>Notas y desarrollo</p></th></tr><tr><td><p>Concepto principal</p></td><td><p>Definición, ejemplos y detalles relevantes.</p></td></tr><tr><td><p>¿Por qué importa?</p></td><td><p>Conexiones con otros temas o casos prácticos.</p></td></tr><tr><td><p>Dudas por resolver</p></td><td><p></p></td></tr></tbody></table><h2>Resumen</h2><p>Sintetiza en 3 a 5 líneas las ideas más importantes para repasar rápidamente.</p>",
            ),
            (
                "tpl-tech-doc",
                "Documento técnico",
                "Especificación ligera con contexto, arquitectura, código y verificación.",
                "Ingeniería",
                "<h1>Especificación técnica</h1><h2>1. Contexto y objetivo</h2><p>Describe el problema que se busca resolver y el resultado esperado.</p><h2>2. Propuesta de diseño</h2><ul><li><p><strong>Componentes afectados:</strong> </p></li><li><p><strong>Restricciones:</strong> </p></li></ul><h2>3. Ejemplo de implementación</h2><pre><code class=\"language-typescript\">// Fragmento de ejemplo\nexport function ejemplo(): string {\n  return \"Minerva\";\n}</code></pre><h2>4. Plan de pruebas</h2><ul data-type=\"taskList\"><li data-checked=\"false\" data-type=\"taskItem\"><label><input type=\"checkbox\"><span></span></label><div><p>Pruebas unitarias</p></div></li><li data-checked=\"false\" data-type=\"taskItem\"><label><input type=\"checkbox\"><span></span></label><div><p>Validación manual</p></div></li></ul>",
            ),
        ];

        for (id, name, desc, cat, html) in builtins {
            conn.execute(
                "INSERT OR IGNORE INTO note_templates (id, name, description, category, content_html, is_builtin, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6)",
                params![id, name, desc, cat, html, now],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// Example folders, note and reminder for a new database.
    fn seed_welcome_content(&self) -> Result<(), String> {
        let personal = self.create_folder("Personal".into(), "#2563EB".into(), None)?;
        let _trabajo = self.create_folder("Trabajo".into(), "#059669".into(), None)?;
        let _ideas = self.create_folder("Ideas".into(), "#D97706".into(), None)?;

        let welcome_html = r#"<h1>Bienvenido a Minerva</h1><p>Tu espacio minimalista y ligero para <strong>escribir notas con formato profesional</strong> y <em>organizar recordatorios</em> con calendario y alertas nativas.</p><h2>Novedades que puedes probar ahora</h2><ul><li><p>Escribe <code>/</code> en una línea vacía para insertar encabezados, listas, tablas, citas o bloques de código con resaltado.</p></li><li><p>Organiza con carpetas, usa <code>#etiquetas</code> (como #guia) y conecta ideas con enlaces internos <code>[[Nota]]</code>.</p></li><li><p>Exporta tus notas a <strong>Word (.docx)</strong>, <strong>LibreOffice (.odt)</strong>, <strong>PDF</strong>, <strong>Markdown</strong>, <strong>HTML</strong> o <strong>TXT</strong> directamente a <code>Documentos\Minerva</code>, o importa documentos existentes.</p></li><li><p>Crea notas desde <strong>Plantillas</strong>, consulta el <strong>Esquema</strong> o recupera cambios anteriores en el <strong>Historial de versiones</strong>.</p></li></ul><ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Instalar Minerva con motor nativo Rust</p></div></li><li data-checked="false" data-type="taskItem"><label><input type="checkbox"><span></span></label><div><p>Haz clic en el icono de calendario a la derecha para agendar esta tarea</p></div></li></ul><p>Pulsa <code>F1</code> en cualquier momento para ver todos los atajos de teclado.</p>"#.to_string();
        let welcome_plain = "Bienvenido a Minerva. Tu espacio minimalista y ligero para escribir notas con formato profesional y organizar recordatorios con calendario y alertas nativas. #guia".to_string();

        let note = self.create_note(CreateNoteInput {
            folder_id: Some(personal.id),
            title: Some("Guía rápida de Minerva".into()),
            content_html: Some(welcome_html),
            content_plain: Some(welcome_plain),
            editor_mode: Some("rich".into()),
            plain_language: None,
        })?;

        let now = Local::now().naive_local();
        let start = (now + Duration::hours(2)).format(DATETIME_FMT).to_string();
        let end = (now + Duration::hours(3)).format(DATETIME_FMT).to_string();
        let _ = self.create_event(CreateEventInput {
            title: "Revisar mis notas en Minerva".into(),
            description: Some(
                "Ejemplo de recordatorio con alerta nativa 15 minutos antes.".into(),
            ),
            start_at: start,
            end_at: end,
            all_day: false,
            color: Some("#2563EB".into()),
            category: Some("Personal".into()),
            recurrence_rule: Some("NONE".into()),
            remind_before_minutes: Some(15),
            linked_note_id: Some(note.id),
        });
        Ok(())
    }

    // ==================== FOLDERS (WITH NESTING UP TO 3 LEVELS) ====================

    pub fn list_folders(&self) -> Result<Vec<Folder>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, color, sort_order, parent_id, created_at FROM folders ORDER BY sort_order ASC, name ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(Folder {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    color: row.get(2)?,
                    sort_order: row.get(3)?,
                    parent_id: row.get(4)?,
                    created_at: row.get(5)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    fn validate_folder_parent_locked(
        conn: &Connection,
        folder_id: Option<&str>,
        parent_id: Option<&str>,
    ) -> Result<(), String> {
        let Some(mut cursor) = parent_id.filter(|s| !s.is_empty()).map(str::to_string) else {
            return Ok(());
        };
        if let Some(self_id) = folder_id {
            if cursor == self_id {
                return Err("Una carpeta no puede ser subcarpeta de sí misma".into());
            }
        }
        let mut depth = 1usize;
        let mut visited = HashSet::new();
        loop {
            if !visited.insert(cursor.clone()) {
                return Err("Se detectó un ciclo en la jerarquía de carpetas".into());
            }
            let next_parent: Option<Option<String>> = conn
                .query_row(
                    "SELECT parent_id FROM folders WHERE id = ?1",
                    params![cursor],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|e| e.to_string())?;
            let Some(maybe_parent) = next_parent else {
                return Err("La carpeta padre seleccionada no existe".into());
            };
            if let Some(self_id) = folder_id {
                if maybe_parent.as_deref() == Some(self_id) {
                    return Err("No puedes mover una carpeta dentro de una de sus subcarpetas".into());
                }
            }
            match maybe_parent {
                Some(p) if !p.is_empty() => {
                    depth += 1;
                    if depth >= 3 {
                        return Err("La profundidad máxima permitida es de 3 niveles de carpetas".into());
                    }
                    cursor = p;
                }
                _ => break,
            }
        }
        Ok(())
    }

    fn collect_folder_subtree_ids_locked(conn: &Connection, root_id: &str) -> Result<Vec<String>, String> {
        let mut stmt = conn
            .prepare("SELECT id, parent_id FROM folders")
            .map_err(|e| e.to_string())?;
        let pairs: Vec<(String, Option<String>)> = stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(|e| e.to_string())?
            .flatten()
            .collect();

        let mut children_map: HashMap<String, Vec<String>> = HashMap::new();
        for (id, pid) in pairs {
            if let Some(p) = pid {
                children_map.entry(p).or_default().push(id);
            }
        }

        let mut result = vec![root_id.to_string()];
        let mut queue = vec![root_id.to_string()];
        let mut seen: HashSet<String> = HashSet::from([root_id.to_string()]);
        while let Some(cur) = queue.pop() {
            if let Some(kids) = children_map.get(&cur) {
                for k in kids {
                    if seen.insert(k.clone()) {
                        result.push(k.clone());
                        queue.push(k.clone());
                    }
                }
            }
        }
        Ok(result)
    }

    pub fn create_folder(
        &self,
        name: String,
        color: String,
        parent_id: Option<String>,
    ) -> Result<Folder, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("El nombre de la carpeta no puede estar vacío".into());
        }
        let clean_parent = parent_id.filter(|s| !s.trim().is_empty());
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        Self::validate_folder_parent_locked(&conn, None, clean_parent.as_deref())?;
        let max_order: i64 = conn
            .query_row(
                "SELECT COALESCE(MAX(sort_order), -1) FROM folders",
                [],
                |row| row.get(0),
            )
            .unwrap_or(-1);
        let folder = Folder {
            id: Uuid::new_v4().to_string(),
            name: trimmed.to_string(),
            color,
            sort_order: max_order + 1,
            parent_id: clean_parent,
            created_at: now_local_str(),
        };
        conn.execute(
            "INSERT INTO folders (id, name, color, sort_order, parent_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                folder.id,
                folder.name,
                folder.color,
                folder.sort_order,
                folder.parent_id,
                folder.created_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(folder)
    }

    pub fn update_folder(
        &self,
        id: &str,
        name: String,
        color: String,
        parent_id: Option<String>,
    ) -> Result<Folder, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("El nombre de la carpeta no puede estar vacío".into());
        }
        let clean_parent = parent_id.filter(|s| !s.trim().is_empty());
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        Self::validate_folder_parent_locked(&conn, Some(id), clean_parent.as_deref())?;
        let affected = conn
            .execute(
                "UPDATE folders SET name = ?1, color = ?2, parent_id = ?3 WHERE id = ?4",
                params![trimmed, color, clean_parent, id],
            )
            .map_err(|e| e.to_string())?;
        if affected == 0 {
            return Err("La carpeta no existe".into());
        }
        conn.query_row(
            "SELECT id, name, color, sort_order, parent_id, created_at FROM folders WHERE id = ?1",
            params![id],
            |row| {
                Ok(Folder {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    color: row.get(2)?,
                    sort_order: row.get(3)?,
                    parent_id: row.get(4)?,
                    created_at: row.get(5)?,
                })
            },
        )
        .map_err(|e| e.to_string())
    }

    pub fn delete_folder(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM folders WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ==================== NOTES & TRASH ====================

    /// Active notes with their content, for exporting. The interface uses `list_note_summaries`.
    pub fn list_notes(
        &self,
        folder_id: Option<&str>,
        search_query: Option<&str>,
    ) -> Result<Vec<Note>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        active_notes_locked(&conn, NOTE_COLUMNS, map_note, folder_id, search_query, |n| &n.folder_id)
    }

    pub fn list_note_summaries(
        &self,
        folder_id: Option<&str>,
        search_query: Option<&str>,
    ) -> Result<Vec<NoteSummary>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        active_notes_locked(&conn, SUMMARY_COLUMNS, map_summary, folder_id, search_query, |n| {
            &n.folder_id
        })
    }

    pub fn list_trashed_notes(&self) -> Result<Vec<NoteSummary>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let sql = format!(
            "SELECT {SUMMARY_COLUMNS} FROM notes n
             WHERE n.deleted_at IS NOT NULL ORDER BY n.deleted_at DESC"
        );
        query_all(&conn, &sql, params![], map_summary)
    }

    /// Active notes with a link to `id`. Links inside encrypted notes can't be read.
    pub fn list_backlinks(&self, id: &str) -> Result<Vec<NoteLink>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        query_all(
            &conn,
            "SELECT id, title FROM notes
             WHERE deleted_at IS NULL AND is_encrypted = 0 AND id <> ?1
               AND instr(content_html, ?2) > 0
             ORDER BY updated_at DESC",
            params![id, format!("minerva-note://{id}")],
            |row| Ok(NoteLink { id: row.get(0)?, title: row.get(1)? }),
        )
    }

    pub fn get_note(&self, id: &str) -> Result<Option<Note>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT id, folder_id, title, content_html, content_plain, is_pinned, editor_mode, plain_language, is_locked, is_encrypted, deleted_at, created_at, updated_at FROM notes WHERE id = ?1",
            params![id],
            map_note,
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    pub fn create_note(&self, input: CreateNoteInput) -> Result<Note, String> {
        let now = now_local_str();
        let editor_mode = match input.editor_mode.as_deref() {
            Some("plain") => "plain".to_string(),
            _ => "rich".to_string(),
        };
        let plain_language = input
            .plain_language
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("plaintext")
            .to_string();
        let note = Note {
            id: Uuid::new_v4().to_string(),
            folder_id: input.folder_id,
            title: input.title.unwrap_or_else(|| "Sin título".into()),
            content_html: input.content_html.unwrap_or_else(|| "<p></p>".into()),
            content_plain: input.content_plain.unwrap_or_default(),
            is_pinned: false,
            editor_mode,
            plain_language,
            is_locked: false,
            is_encrypted: false,
            deleted_at: None,
            created_at: now.clone(),
            updated_at: now,
        };
        let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
        let conn = begin(&mut guard)?;
        conn.execute(
            "INSERT INTO notes (id, folder_id, title, content_html, content_plain, is_pinned, editor_mode, plain_language, is_locked, is_encrypted, deleted_at, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, 0, 0, NULL, ?8, ?9)",
            params![
                note.id,
                note.folder_id,
                note.title,
                note.content_html,
                note.content_plain,
                note.editor_mode,
                note.plain_language,
                note.created_at,
                note.updated_at
            ],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "INSERT INTO notes_fts (note_id, title, content_plain) VALUES (?1, ?2, ?3)",
            params![note.id, note.title, note.content_plain],
        )
        .map_err(|e| e.to_string())?;

        link_html_attachments_locked(&conn, &note.id, &note.content_html)?;

        commit(conn)?;
        Ok(note)
    }

    pub fn update_note(&self, input: UpdateNoteInput) -> Result<Note, String> {
        let now = now_local_str();
        let mode_opt = input.editor_mode.as_deref().map(|m| {
            if m == "plain" {
                "plain".to_string()
            } else {
                "rich".to_string()
            }
        });
        let lang_opt = input
            .plain_language
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let locked_opt = input.is_locked.map(|b| if b { 1i64 } else { 0i64 });

        let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
        let conn = begin(&mut guard)?;
        let is_enc: i64 = conn
            .query_row(
                "SELECT is_encrypted FROM notes WHERE id = ?1",
                params![input.id],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if is_enc != 0 {
            return Err("Esta nota está cifrada; usa el flujo de guardado cifrado".into());
        }

        conn.execute(
            "UPDATE notes SET
                folder_id = ?1,
                title = ?2,
                content_html = ?3,
                content_plain = ?4,
                is_pinned = ?5,
                editor_mode = COALESCE(?6, editor_mode),
                plain_language = COALESCE(?7, plain_language),
                is_locked = COALESCE(?8, is_locked),
                updated_at = ?9
             WHERE id = ?10",
            params![
                input.folder_id,
                input.title,
                input.content_html,
                input.content_plain,
                if input.is_pinned { 1 } else { 0 },
                mode_opt,
                lang_opt,
                locked_opt,
                now,
                input.id
            ],
        )
        .map_err(|e| e.to_string())?;

        conn.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![input.id])
            .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO notes_fts (note_id, title, content_plain) VALUES (?1, ?2, ?3)",
            params![input.id, input.title, input.content_plain],
        )
        .map_err(|e| e.to_string())?;

        link_html_attachments_locked(&conn, &input.id, &input.content_html)?;

        let note = conn
            .query_row(
            "SELECT id, folder_id, title, content_html, content_plain, is_pinned, editor_mode, plain_language, is_locked, is_encrypted, deleted_at, created_at, updated_at FROM notes WHERE id = ?1",
            params![input.id],
            map_note,
        )
        .map_err(|e| e.to_string())?;
        commit(conn)?;
        Ok(note)
    }

    /// Changes only the folder, so it also works on encrypted and read-only notes.
    pub fn move_note_to_folder(&self, id: &str, folder_id: Option<&str>) -> Result<Note, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        if let Some(fid) = folder_id {
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS (SELECT 1 FROM folders WHERE id = ?1)",
                    params![fid],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            if !exists {
                return Err("La carpeta de destino ya no existe".into());
            }
        }
        let changed = conn
            .execute(
                "UPDATE notes SET folder_id = ?1 WHERE id = ?2 AND deleted_at IS NULL",
                params![folder_id, id],
            )
            .map_err(|e| e.to_string())?;
        if changed == 0 {
            return Err("La nota no existe o está en la papelera".into());
        }
        conn.query_row(
            "SELECT id, folder_id, title, content_html, content_plain, is_pinned, editor_mode, plain_language, is_locked, is_encrypted, deleted_at, created_at, updated_at FROM notes WHERE id = ?1",
            params![id],
            map_note,
        )
        .map_err(|e| e.to_string())
    }

    pub fn toggle_pin_note(&self, id: &str) -> Result<Note, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE notes SET is_pinned = CASE WHEN is_pinned = 1 THEN 0 ELSE 1 END WHERE id = ?1",
            params![id],
        )
        .map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT id, folder_id, title, content_html, content_plain, is_pinned, editor_mode, plain_language, is_locked, is_encrypted, deleted_at, created_at, updated_at FROM notes WHERE id = ?1",
            params![id],
            map_note,
        )
        .map_err(|e| e.to_string())
    }

    pub fn toggle_lock_note(&self, id: &str) -> Result<Note, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE notes SET is_locked = CASE WHEN is_locked = 1 THEN 0 ELSE 1 END WHERE id = ?1",
            params![id],
        )
        .map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT id, folder_id, title, content_html, content_plain, is_pinned, editor_mode, plain_language, is_locked, is_encrypted, deleted_at, created_at, updated_at FROM notes WHERE id = ?1",
            params![id],
            map_note,
        )
        .map_err(|e| e.to_string())
    }

    // ==================== NOTE ENCRYPTION (ARGON2ID + AES-256-GCM) ====================

    /// After this, call `finish_plaintext_cleanup` to erase the readable text left in the files.
    pub fn encrypt_note(&self, id: &str, password: &str) -> Result<Note, String> {
        if password.chars().count() < MIN_PASSWORD_CHARS {
            return Err(format!(
                "Usa una contraseña de al menos {MIN_PASSWORD_CHARS} caracteres"
            ));
        }
        let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
        let conn = begin(&mut guard)?;
        let note = note_by_id_locked(&conn, id)?.ok_or("La nota no existe")?;
        if note.is_encrypted {
            return Err("Esta nota ya está cifrada".into());
        }

        let content = DecryptedNoteContent {
            html: note.content_html,
            plain: note.content_plain,
            comments: comments_locked(&conn, id)?,
        };
        write_encrypted_locked(&conn, id, password, &content)?;
        conn.execute(
            "UPDATE notes SET is_encrypted = 1, updated_at = ?1 WHERE id = ?2",
            params![now_local_str(), id],
        )
        .map_err(|e| e.to_string())?;

        // Nothing readable may stay in the index, the history or the comments
        conn.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM note_snapshots WHERE note_id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        remove_loose_comments_locked(&conn, id)?;
        mark_cleanup_pending_locked(&conn)?;

        let note = note_by_id_locked(&conn, id)?.ok_or("La nota no existe")?;
        commit(conn)?;
        Ok(note)
    }

    /// Rewrites the files without the text deleted when encrypting. Does nothing if there is none
    /// pending; if it fails, it stays pending for the next start.
    pub fn finish_plaintext_cleanup(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let pending: bool = conn
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM settings WHERE key = ?1)",
                params![CLEANUP_PENDING_KEY],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if !pending {
            return Ok(());
        }
        conn.execute_batch("INSERT INTO notes_fts (notes_fts) VALUES ('optimize'); VACUUM;")
            .map_err(|e| format!("No se pudieron limpiar los restos de texto: {e}"))?;
        // The rewritten database is still in the -wal, after the old pages
        let busy: bool = conn
            .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get(0))
            .map_err(|e| format!("No se pudieron limpiar los restos de texto: {e}"))?;
        if busy {
            return Err("No se pudieron limpiar los restos de texto: otro programa usa la base de datos".into());
        }
        conn.execute("DELETE FROM settings WHERE key = ?1", params![CLEANUP_PENDING_KEY])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Also moves the comments that versions up to v2.1 left readable into the encrypted content:
    /// this is the first moment the password is known.
    pub fn decrypt_note_view(
        &self,
        id: &str,
        password: &str,
    ) -> Result<DecryptedNoteContent, String> {
        let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
        let (content, had_loose_comments) = read_encrypted_locked(&guard, id, password)?;
        if had_loose_comments {
            let moved = begin(&mut guard).and_then(|conn| {
                write_encrypted_locked(&conn, id, password, &content)?;
                remove_loose_comments_locked(&conn, id)?;
                commit(conn)
            });
            drop(guard);
            // Failing here must not prevent reading the note: it is tried again next time
            if let Err(err) = moved.and_then(|()| self.finish_plaintext_cleanup()) {
                eprintln!("Advertencia: no se pudieron cifrar los comentarios: {err}");
            }
        }
        Ok(content)
    }

    pub fn update_encrypted_note(&self, input: UpdateEncryptedNoteInput) -> Result<Note, String> {
        let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
        let conn = begin(&mut guard)?;
        // The comments are not part of this save: they stay as they were stored
        let (stored, had_loose_comments) = read_encrypted_locked(&conn, &input.id, &input.password)?;
        let content = DecryptedNoteContent {
            html: input.content_html,
            plain: input.content_plain,
            comments: stored.comments,
        };
        write_encrypted_locked(&conn, &input.id, &input.password, &content)?;
        if had_loose_comments {
            remove_loose_comments_locked(&conn, &input.id)?;
        }
        let now = now_local_str();
        let mode_opt = input.editor_mode.as_deref().map(|m| {
            if m == "plain" {
                "plain".to_string()
            } else {
                "rich".to_string()
            }
        });
        let lang_opt = input
            .plain_language
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        conn.execute(
            "UPDATE notes SET
                folder_id = ?1,
                title = ?2,
                is_pinned = ?3,
                editor_mode = COALESCE(?4, editor_mode),
                plain_language = COALESCE(?5, plain_language),
                updated_at = ?6
             WHERE id = ?7",
            params![
                input.folder_id,
                input.title,
                if input.is_pinned { 1 } else { 0 },
                mode_opt,
                lang_opt,
                now,
                input.id
            ],
        )
        .map_err(|e| e.to_string())?;

        conn.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![input.id])
            .map_err(|e| e.to_string())?;

        link_html_attachments_locked(&conn, &input.id, &content.html)?;

        let note = conn
            .query_row(
            "SELECT id, folder_id, title, content_html, content_plain, is_pinned, editor_mode, plain_language, is_locked, is_encrypted, deleted_at, created_at, updated_at FROM notes WHERE id = ?1",
            params![input.id],
            map_note,
        )
        .map_err(|e| e.to_string())?;
        commit(conn)?;
        Ok(note)
    }

    /// Replaces the comments of an encrypted note. The rest of its content doesn't change.
    pub fn save_encrypted_comments(
        &self,
        id: &str,
        password: &str,
        comments: Vec<NoteComment>,
    ) -> Result<(), String> {
        if comments.iter().any(|c| c.body.trim().is_empty()) {
            return Err("El comentario no puede estar vacío".into());
        }
        let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
        let conn = begin(&mut guard)?;
        let (mut content, had_loose_comments) = read_encrypted_locked(&conn, id, password)?;
        content.comments = comments;
        write_encrypted_locked(&conn, id, password, &content)?;
        if had_loose_comments {
            remove_loose_comments_locked(&conn, id)?;
        }
        commit(conn)
    }

    /// Copies an encrypted note as it is, so its text never becomes readable. The copy opens with
    /// the same password.
    pub fn duplicate_encrypted_note(&self, id: &str) -> Result<Note, String> {
        let now = now_local_str();
        let copy_id = Uuid::new_v4().to_string();
        let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
        let conn = begin(&mut guard)?;
        let copied = conn
            .execute(
                "INSERT INTO notes (id, folder_id, title, content_html, content_plain, is_pinned,
                                    editor_mode, plain_language, is_locked, is_encrypted,
                                    crypto_salt, crypto_nonce, created_at, updated_at)
                 SELECT ?1, folder_id, title || ' (copia)', content_html, '', 0,
                        editor_mode, plain_language, 0, 1, crypto_salt, crypto_nonce, ?2, ?2
                 FROM notes WHERE id = ?3 AND is_encrypted = 1",
                params![copy_id, now, id],
            )
            .map_err(|e| e.to_string())?;
        if copied == 0 {
            return Err("La nota cifrada no existe".into());
        }
        conn.execute(
            "INSERT INTO note_attachments (note_id, hash_sha256, created_at)
             SELECT ?1, hash_sha256, ?2 FROM note_attachments WHERE note_id = ?3",
            params![copy_id, now, id],
        )
        .map_err(|e| e.to_string())?;
        let note = note_by_id_locked(&conn, &copy_id)?.ok_or("La nota no existe")?;
        commit(conn)?;
        Ok(note)
    }

    pub fn remove_note_encryption(&self, id: &str, password: &str) -> Result<Note, String> {
        let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
        let conn = begin(&mut guard)?;
        let (mut content, _) = read_encrypted_locked(&conn, id, password)?;
        conn.execute("DELETE FROM note_comments WHERE note_id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        for comment in &mut content.comments {
            let taken: bool = conn
                .query_row(
                    "SELECT EXISTS (SELECT 1 FROM note_comments WHERE id = ?1)",
                    params![comment.id],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            if taken {
                // A duplicated note shares the ids of its comments with the original
                let new_id = Uuid::new_v4().to_string();
                content.html = content.html.replace(&comment.id, &new_id);
                comment.id = new_id;
            }
            insert_comment_locked(&conn, comment)?;
        }

        conn.execute(
            "UPDATE notes SET
                content_html = ?1,
                content_plain = ?2,
                is_encrypted = 0,
                crypto_salt = NULL,
                crypto_nonce = NULL,
                updated_at = ?3
             WHERE id = ?4",
            params![content.html, content.plain, now_local_str(), id],
        )
        .map_err(|e| e.to_string())?;
        link_html_attachments_locked(&conn, id, &content.html)?;

        let note = note_by_id_locked(&conn, id)?.ok_or("La nota no existe")?;
        if note.deleted_at.is_none() {
            conn.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![id])
                .map_err(|e| e.to_string())?;
            conn.execute(
                "INSERT INTO notes_fts (note_id, title, content_plain) VALUES (?1, ?2, ?3)",
                params![note.id, note.title, note.content_plain],
            )
            .map_err(|e| e.to_string())?;
        }
        commit(conn)?;
        Ok(note)
    }

    // ==================== DEDUPLICATED ATTACHMENTS (SHA-256) ====================

    pub fn save_attachment_bytes(
        &self,
        note_id: &str,
        original_name: &str,
        mime_type: &str,
        bytes: &[u8],
    ) -> Result<AttachmentInfo, String> {
        if bytes.is_empty() {
            return Err("El archivo adjunto está vacío".into());
        }
        if bytes.len() > 25 * 1024 * 1024 {
            return Err("El archivo supera el límite de 25 MB".into());
        }
        let hash = crypto::sha256_hex(bytes);
        let clean_name = Path::new(original_name)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("adjunto")
            .trim()
            .to_string();
        let mime = if mime_type.trim().is_empty() {
            guess_mime_from_filename(&clean_name).to_string()
        } else {
            mime_type.trim().to_string()
        };

        // Locked before writing: the orphan cleanup could delete the file before its row exists
        let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
        let conn = begin(&mut guard)?;
        if let Some(dir) = self.attachments_dir() {
            std::fs::create_dir_all(&dir)
                .map_err(|e| format!("No se pudo crear la carpeta attachments: {e}"))?;
            let file_path = dir.join(&hash);
            if !file_path.exists() {
                std::fs::write(&file_path, bytes)
                    .map_err(|e| format!("No se pudo guardar el archivo adjunto: {e}"))?;
            }
        }

        let now = now_local_str();
        let size_bytes = bytes.len() as u64;
        conn.execute(
            "INSERT OR IGNORE INTO attachments (hash_sha256, mime_type, original_name, size_bytes, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![hash, mime, clean_name, size_bytes as i64, now],
        )
        .map_err(|e| e.to_string())?;

        conn.execute(
            "INSERT OR IGNORE INTO note_attachments (note_id, hash_sha256, created_at)
             VALUES (?1, ?2, ?3)",
            params![note_id, hash, now],
        )
        .map_err(|e| e.to_string())?;

        commit(conn)?;
        Ok(AttachmentInfo {
            asset_url: format!("http://minerva-asset.localhost/{hash}"),
            hash_sha256: hash,
            mime_type: mime,
            original_name: clean_name,
            size_bytes,
            created_at: now,
        })
    }

    pub fn attach_file_from_path(
        &self,
        note_id: &str,
        file_path: &Path,
    ) -> Result<AttachmentInfo, String> {
        let bytes = std::fs::read(file_path)
            .map_err(|e| format!("No se pudo leer el archivo seleccionado: {e}"))?;
        let name = file_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("archivo");
        let mime = guess_mime_from_filename(name);
        self.save_attachment_bytes(note_id, name, mime, &bytes)
    }

    pub fn list_note_attachments(&self, note_id: &str) -> Result<Vec<AttachmentInfo>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT a.hash_sha256, a.mime_type, a.original_name, a.size_bytes, na.created_at
                 FROM note_attachments na
                 INNER JOIN attachments a ON a.hash_sha256 = na.hash_sha256
                 WHERE na.note_id = ?1
                 ORDER BY na.created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![note_id], |row| {
                let hash: String = row.get(0)?;
                Ok(AttachmentInfo {
                    asset_url: format!("http://minerva-asset.localhost/{hash}"),
                    hash_sha256: hash,
                    mime_type: row.get(1)?,
                    original_name: row.get(2)?,
                    size_bytes: row.get::<_, i64>(3)?.max(0) as u64,
                    created_at: row.get(4)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn remove_note_attachment(&self, note_id: &str, hash_sha256: &str) -> Result<(), String> {
        {
            let conn = self.conn.lock().map_err(|e| e.to_string())?;
            conn.execute(
                "DELETE FROM note_attachments WHERE note_id = ?1 AND hash_sha256 = ?2",
                params![note_id, hash_sha256],
            )
            .map_err(|e| e.to_string())?;
        }
        let _ = self.cleanup_orphan_attachments();
        Ok(())
    }

    pub fn resolve_attachment_bytes(
        &self,
        hash_sha256: &str,
    ) -> Result<(Vec<u8>, String, String), String> {
        let clean = hash_sha256.trim();
        if clean.len() != 64 || !clean.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err("Identificador de adjunto inválido".into());
        }
        let (mime, orig_name): (String, String) = {
            let conn = self.conn.lock().map_err(|e| e.to_string())?;
            conn.query_row(
                "SELECT mime_type, original_name FROM attachments WHERE hash_sha256 = ?1",
                params![clean],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Adjunto no encontrado".to_string())?
        };
        let dir = self
            .attachments_dir()
            .ok_or_else(|| "Directorio de adjuntos no disponible".to_string())?;
        let path = dir.join(clean);
        let bytes = std::fs::read(&path)
            .map_err(|e| format!("No se pudo leer el archivo adjunto en disco: {e}"))?;
        Ok((bytes, mime, orig_name))
    }

    pub fn resolve_asset_urls_to_data_uris(&self, html: &str) -> String {
        const PREFIX: &str = ASSET_URL_PREFIX;
        if !html.contains(PREFIX) {
            return html.to_string();
        }
        let mut out = String::with_capacity(html.len());
        let mut rest = html;
        while let Some(idx) = rest.find(PREFIX) {
            out.push_str(&rest[..idx]);
            let after = &rest[idx + PREFIX.len()..];
            let hash: String = after
                .chars()
                .take_while(|c| c.is_ascii_hexdigit())
                .collect();
            if hash.len() == 64 {
                if let Ok((bytes, mime, _)) = self.resolve_attachment_bytes(&hash) {
                    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
                    out.push_str(&format!("data:{mime};base64,{b64}"));
                    rest = &after[hash.len()..];
                    continue;
                }
            }
            out.push_str(PREFIX);
            rest = after;
        }
        out.push_str(rest);
        out
    }

    pub fn migrate_inline_base64_images(&self) -> Result<usize, String> {
        if self.attachments_dir().is_none() {
            return Ok(0);
        }
        let candidates: Vec<(String, String)> = {
            let conn = self.conn.lock().map_err(|e| e.to_string())?;
            let mut stmt = conn
                .prepare(
                    "SELECT id, content_html FROM notes
                     WHERE is_encrypted = 0 AND content_html LIKE '%data:image/%'",
                )
                .map_err(|e| e.to_string())?;
            let rows: Vec<(String, String)> = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(|e| e.to_string())?
                .flatten()
                .collect();
            rows
        };

        let mut migrated_images = 0usize;
        for (note_id, html) in candidates {
            let mut updated_html = String::with_capacity(html.len());
            let mut rest = html.as_str();
            let mut changed = false;

            while let Some(pos) = rest.find("data:image/") {
                updated_html.push_str(&rest[..pos]);
                let after = &rest[pos..];
                let end_idx = after
                    .find(|c: char| c == '"' || c == '\'' || c == ')' || c.is_whitespace())
                    .unwrap_or(after.len());
                let uri = &after[..end_idx];

                if let Some((meta, b64_part)) =
                    uri.strip_prefix("data:").and_then(|s| s.split_once(","))
                {
                    if meta.contains(";base64") {
                        let mime = meta.split(';').next().unwrap_or("image/png");
                        let cleaned_b64: String =
                            b64_part.chars().filter(|c| !c.is_whitespace()).collect();
                        if let Ok(bytes) =
                            base64::engine::general_purpose::STANDARD.decode(&cleaned_b64)
                        {
                            let ext = ext_from_mime(mime);
                            let fname = format!("imagen.{ext}");
                            if let Ok(info) =
                                self.save_attachment_bytes(&note_id, &fname, mime, &bytes)
                            {
                                updated_html.push_str(&info.asset_url);
                                rest = &after[end_idx..];
                                changed = true;
                                migrated_images += 1;
                                continue;
                            }
                        }
                    }
                }
                updated_html.push_str(uri);
                rest = &after[end_idx..];
            }
            updated_html.push_str(rest);

            if changed {
                let conn = self.conn.lock().map_err(|e| e.to_string())?;
                let _ = conn.execute(
                    "UPDATE notes SET content_html = ?1 WHERE id = ?2",
                    params![updated_html, note_id],
                );
            }
        }

        Ok(migrated_images)
    }

    /// Links images referenced by existing notes and snapshots that were stored without a
    /// `note_attachments` row (duplicated notes, notes created from templates, pasted images).
    /// Encrypted notes can't be inspected here; they are linked the next time they are saved.
    pub fn backfill_attachment_links(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let rows: Vec<(String, String)> = {
            let mut stmt = conn
                .prepare(
                    "SELECT id, content_html FROM notes
                     WHERE is_encrypted = 0 AND instr(content_html, ?1) > 0
                     UNION ALL
                     SELECT note_id, content_html FROM note_snapshots
                     WHERE instr(content_html, ?1) > 0",
                )
                .map_err(|e| e.to_string())?;
            let mapped = stmt
                .query_map(params![ASSET_URL_PREFIX], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            mapped
        };
        for (note_id, html) in rows {
            link_html_attachments_locked(&conn, &note_id, &html)?;
        }
        Ok(())
    }

    /// Deletes attachments no note is linked to, except those still used by a template.
    pub fn cleanup_orphan_attachments(&self) -> Result<usize, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let orphans: Vec<String> = {
            let mut stmt = conn
                .prepare(
                    "SELECT a.hash_sha256 FROM attachments a
                     LEFT JOIN note_attachments na ON na.hash_sha256 = a.hash_sha256
                     WHERE na.hash_sha256 IS NULL
                       AND NOT EXISTS (
                           SELECT 1 FROM note_templates t
                           WHERE instr(t.content_html, a.hash_sha256) > 0
                       )",
                )
                .map_err(|e| e.to_string())?;
            let hashes: Vec<String> = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?
                .flatten()
                .collect();
            for h in &hashes {
                let _ = conn.execute("DELETE FROM attachments WHERE hash_sha256 = ?1", params![h]);
            }
            hashes
        };

        if let Some(dir) = self.attachments_dir() {
            for h in &orphans {
                let _ = std::fs::remove_file(dir.join(h));
            }
        }
        Ok(orphans.len())
    }

    /// Writes a consistent copy of the database to a new file.
    /// It reads through its own connection, so the app can go on using the database meanwhile.
    pub fn copy_to(&self, target: &Path) -> Result<(), String> {
        let path = self
            .db_path
            .as_ref()
            .ok_or("No hay ruta física de base de datos disponible")?;
        Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .and_then(|conn| {
                conn.busy_timeout(std::time::Duration::from_secs(5))?;
                conn.execute("VACUUM INTO ?1", params![target.to_string_lossy()])
            })
            .map_err(|e| format!("Error copiando la base de datos: {e}"))?;
        Ok(())
    }

    /// Soft-deletes a note (moves it to Trash) and removes it from FTS search index.
    pub fn delete_note(&self, id: &str) -> Result<(), String> {
        let now = now_local_str();
        let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
        let conn = begin(&mut guard)?;
        conn.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE notes SET deleted_at = ?1, is_pinned = 0 WHERE id = ?2",
            params![now, id],
        )
        .map_err(|e| e.to_string())?;
        commit(conn)?;
        Ok(())
    }

    /// Restores a note from Trash and re-indexes it in FTS5.
    pub fn restore_note(&self, id: &str) -> Result<Note, String> {
        let now = now_local_str();
        let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
        let conn = begin(&mut guard)?;
        conn.execute(
            "UPDATE notes SET deleted_at = NULL, updated_at = ?1 WHERE id = ?2",
            params![now, id],
        )
        .map_err(|e| e.to_string())?;

        let note = conn
            .query_row(
                "SELECT id, folder_id, title, content_html, content_plain, is_pinned, editor_mode, plain_language, is_locked, is_encrypted, deleted_at, created_at, updated_at FROM notes WHERE id = ?1",
                params![id],
                map_note,
            )
            .map_err(|e| e.to_string())?;

        conn.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        if !note.is_encrypted {
            conn.execute(
                "INSERT INTO notes_fts (note_id, title, content_plain) VALUES (?1, ?2, ?3)",
                params![note.id, note.title, note.content_plain],
            )
            .map_err(|e| e.to_string())?;
        }

        commit(conn)?;
        Ok(note)
    }

    /// Permanently removes a single note from SQLite.
    pub fn purge_note(&self, id: &str) -> Result<(), String> {
        {
            let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
            let conn = begin(&mut guard)?;
            conn.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![id])
                .map_err(|e| e.to_string())?;
            conn.execute("DELETE FROM notes WHERE id = ?1", params![id])
                .map_err(|e| e.to_string())?;
            commit(conn)?;
        }
        let _ = self.cleanup_orphan_attachments();
        Ok(())
    }

    /// Permanently deletes all notes currently in Trash.
    pub fn empty_trash(&self) -> Result<usize, String> {
        let deleted = {
            let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
            let conn = begin(&mut guard)?;
            conn.execute(
                "DELETE FROM notes_fts WHERE note_id IN (SELECT id FROM notes WHERE deleted_at IS NOT NULL)",
                [],
            )
            .map_err(|e| e.to_string())?;
            let deleted = conn
                .execute("DELETE FROM notes WHERE deleted_at IS NOT NULL", [])
                .map_err(|e| e.to_string())?;
            commit(conn)?;
            deleted
        };
        let _ = self.cleanup_orphan_attachments();
        Ok(deleted)
    }

    // ==================== GLOBAL FTS5 SEARCH WITH SNIPPETS ====================

    pub fn search_notes_global(&self, query: &str) -> Result<Vec<GlobalSearchHit>, String> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        let fts_query = build_fts_query(trimmed);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT n.id, n.title, n.folder_id, n.editor_mode, n.plain_language,
                        snippet(notes_fts, 2, '[[H]]', '[[/H]]', ' … ', 20) AS snip,
                        n.updated_at
                 FROM notes n
                 INNER JOIN notes_fts f ON f.note_id = n.id
                 WHERE notes_fts MATCH ?1 AND n.deleted_at IS NULL AND n.is_encrypted = 0
                 ORDER BY bm25(notes_fts), n.updated_at DESC
                 LIMIT 50",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![fts_query], |row| {
                Ok(GlobalSearchHit {
                    note_id: row.get(0)?,
                    title: row.get(1)?,
                    folder_id: row.get(2)?,
                    editor_mode: row.get(3)?,
                    plain_language: row.get(4)?,
                    snippet: row.get::<_, Option<String>>(5)?.unwrap_or_default(),
                    updated_at: row.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    // ==================== NOTE COMMENTS ====================

    pub fn list_note_comments(&self, note_id: &str) -> Result<Vec<NoteComment>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        comments_locked(&conn, note_id)
    }

    pub fn create_note_comment(&self, input: CreateCommentInput) -> Result<NoteComment, String> {
        let body = input.body.trim();
        if body.is_empty() {
            return Err("El comentario no puede estar vacío".into());
        }
        let now = now_local_str();
        let comment = NoteComment {
            id: Uuid::new_v4().to_string(),
            note_id: input.note_id,
            anchor_id: input.anchor_id,
            quote: input.quote.trim().chars().take(180).collect(),
            body: body.to_string(),
            resolved: false,
            created_at: now.clone(),
            updated_at: now,
        };
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        if note_by_id_locked(&conn, &comment.note_id)?.is_some_and(|n| n.is_encrypted) {
            return Err("Los comentarios de una nota cifrada se guardan con su contraseña".into());
        }
        insert_comment_locked(&conn, &comment)?;
        Ok(comment)
    }

    pub fn set_comment_resolved(&self, id: &str, resolved: bool) -> Result<NoteComment, String> {
        let now = now_local_str();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let affected = conn
            .execute(
                "UPDATE note_comments SET resolved = ?1, updated_at = ?2 WHERE id = ?3",
                params![if resolved { 1 } else { 0 }, now, id],
            )
            .map_err(|e| e.to_string())?;
        if affected == 0 {
            return Err("El comentario no existe".into());
        }
        conn.query_row(
            "SELECT id, note_id, anchor_id, quote, body, resolved, created_at, updated_at
             FROM note_comments WHERE id = ?1",
            params![id],
            map_comment,
        )
        .map_err(|e| e.to_string())
    }

    pub fn delete_note_comment(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM note_comments WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ==================== EVENTS / REMINDERS ====================

    pub fn list_events(
        &self,
        range_start: Option<&str>,
        range_end: Option<&str>,
    ) -> Result<Vec<ReminderEvent>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        match (range_start, range_end) {
            (Some(start), Some(end)) => {
                let mut stmt = conn
                    .prepare(
                        "SELECT id, title, description, start_at, end_at, all_day, color, category,
                                recurrence_rule, remind_before_minutes, status, snooze_until,
                                last_notified_at, linked_note_id, created_at, updated_at,
                    last_notified_occurrence, recurrence_anchor_day
                         FROM events
                         WHERE end_at >= ?1 AND start_at <= ?2
                         ORDER BY start_at ASC",
                    )
                    .map_err(|e| e.to_string())?;
                let rows = stmt
                    .query_map(params![start, end], map_event)
                    .map_err(|e| e.to_string())?;
                rows.collect::<Result<Vec<_>, _>>()
                    .map_err(|e| e.to_string())
            }
            _ => {
                let mut stmt = conn
                    .prepare(
                        "SELECT id, title, description, start_at, end_at, all_day, color, category,
                                recurrence_rule, remind_before_minutes, status, snooze_until,
                                last_notified_at, linked_note_id, created_at, updated_at,
                    last_notified_occurrence, recurrence_anchor_day
                         FROM events
                         ORDER BY start_at ASC",
                    )
                    .map_err(|e| e.to_string())?;
                let rows = stmt
                    .query_map([], map_event)
                    .map_err(|e| e.to_string())?;
                rows.collect::<Result<Vec<_>, _>>()
                    .map_err(|e| e.to_string())
            }
        }
    }

    pub fn create_event(&self, input: CreateEventInput) -> Result<ReminderEvent, String> {
        let title = input.title.trim();
        if title.is_empty() {
            return Err("El título del recordatorio no puede estar vacío".into());
        }
        let start_norm = normalize_dt(&input.start_at);
        let end_norm = normalize_dt(&input.end_at);
        validate_event_range(&start_norm, &end_norm)?;
        let anchor_day = day_of_month(&start_norm)?;

        let now = now_local_str();
        let ev = ReminderEvent {
            id: Uuid::new_v4().to_string(),
            title: title.to_string(),
            description: input.description.unwrap_or_default(),
            start_at: start_norm,
            end_at: end_norm,
            all_day: input.all_day,
            color: input.color.unwrap_or_else(|| "#2563EB".into()),
            category: input.category.unwrap_or_else(|| "General".into()),
            recurrence_rule: input.recurrence_rule.unwrap_or_else(|| "NONE".into()),
            remind_before_minutes: input.remind_before_minutes.unwrap_or(15),
            status: "PENDING".into(),
            snooze_until: None,
            last_notified_at: None,
            linked_note_id: input.linked_note_id.filter(|s| !s.is_empty()),
            created_at: now.clone(),
            updated_at: now,
            last_notified_occurrence: None,
            recurrence_anchor_day: Some(anchor_day),
        };
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO events (
                id, title, description, start_at, end_at, all_day, color, category,
                recurrence_rule, remind_before_minutes, status, snooze_until,
                last_notified_at, linked_note_id, created_at, updated_at,
                last_notified_occurrence, recurrence_anchor_day
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL, NULL, ?12, ?13, ?14, NULL, ?15)",
            params![
                ev.id,
                ev.title,
                ev.description,
                ev.start_at,
                ev.end_at,
                if ev.all_day { 1 } else { 0 },
                ev.color,
                ev.category,
                ev.recurrence_rule,
                ev.remind_before_minutes,
                ev.status,
                ev.linked_note_id,
                ev.created_at,
                ev.updated_at,
                ev.recurrence_anchor_day
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(ev)
    }

    pub fn update_event(&self, input: UpdateEventInput) -> Result<ReminderEvent, String> {
        let title = input.title.trim();
        if title.is_empty() {
            return Err("El título del recordatorio no puede estar vacío".into());
        }
        let now = now_local_str();
        let start_norm = normalize_dt(&input.start_at);
        let end_norm = normalize_dt(&input.end_at);
        validate_event_range(&start_norm, &end_norm)?;

        let linked = input.linked_note_id.filter(|s| !s.is_empty());

        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let (old_start, old_remind, old_all_day, old_rule, old_anchor): (
            String,
            i64,
            bool,
            String,
            Option<i64>,
        ) = conn
            .query_row(
                "SELECT start_at, remind_before_minutes, all_day, recurrence_rule, recurrence_anchor_day
                 FROM events WHERE id = ?1",
                params![input.id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "El recordatorio ya no existe".to_string())?;

        let reset_notif = old_start != start_norm
            || old_remind != input.remind_before_minutes
            || old_all_day != input.all_day
            || old_rule != input.recurrence_rule;

        // A series of the 31st shows the 28th in February: editing it must not lose the 31st
        let same_day = old_start.get(..10) == start_norm.get(..10);
        let anchor_day = match old_anchor {
            Some(day) if same_day && old_rule == input.recurrence_rule => day,
            _ => day_of_month(&start_norm)?,
        };

        conn.execute(
            "UPDATE events SET
                title = ?1, description = ?2, start_at = ?3, end_at = ?4, all_day = ?5,
                color = ?6, category = ?7, recurrence_rule = ?8, remind_before_minutes = ?9,
                status = ?10, linked_note_id = ?11, updated_at = ?12, recurrence_anchor_day = ?13,
                last_notified_at = CASE WHEN ?14 THEN NULL ELSE last_notified_at END,
                last_notified_occurrence = CASE WHEN ?14 THEN NULL ELSE last_notified_occurrence END,
                snooze_until = CASE WHEN ?14 THEN NULL ELSE snooze_until END
             WHERE id = ?15",
            params![
                title,
                input.description,
                start_norm,
                end_norm,
                input.all_day,
                input.color,
                input.category,
                input.recurrence_rule,
                input.remind_before_minutes,
                input.status,
                linked,
                now,
                anchor_day,
                reset_notif,
                input.id
            ],
        )
        .map_err(|e| e.to_string())?;

        conn.query_row(
            "SELECT id, title, description, start_at, end_at, all_day, color, category,
                    recurrence_rule, remind_before_minutes, status, snooze_until,
                    last_notified_at, linked_note_id, created_at, updated_at,
                    last_notified_occurrence, recurrence_anchor_day
             FROM events WHERE id = ?1",
            params![input.id],
            map_event,
        )
        .map_err(|e| e.to_string())
    }

    pub fn delete_event(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM events WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Puts back an event exactly as it was, including its alert state, to undo a change.
    pub fn restore_event(&self, ev: ReminderEvent) -> Result<ReminderEvent, String> {
        validate_event_range(&ev.start_at, &ev.end_at)?;
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let changed = conn
            .execute(
                "UPDATE events SET
                    title = ?1, description = ?2, start_at = ?3, end_at = ?4, all_day = ?5,
                    color = ?6, category = ?7, recurrence_rule = ?8, remind_before_minutes = ?9,
                    status = ?10, snooze_until = ?11, last_notified_at = ?12,
                    linked_note_id = (SELECT id FROM notes WHERE id = ?13), updated_at = ?14,
                    last_notified_occurrence = ?15, recurrence_anchor_day = ?16
                 WHERE id = ?17",
                params![
                    ev.title,
                    ev.description,
                    ev.start_at,
                    ev.end_at,
                    ev.all_day,
                    ev.color,
                    ev.category,
                    ev.recurrence_rule,
                    ev.remind_before_minutes,
                    ev.status,
                    ev.snooze_until,
                    ev.last_notified_at,
                    ev.linked_note_id,
                    ev.updated_at,
                    ev.last_notified_occurrence,
                    ev.recurrence_anchor_day,
                    ev.id
                ],
            )
            .map_err(|e| e.to_string())?;
        if changed == 0 {
            return Err("El recordatorio ya no existe".into());
        }
        Ok(ev)
    }

    /// Completes a reminder, or reopens it if it was completed. A series moves on to the first
    /// occurrence after `occurrence_start` (by default, its first pending one).
    pub fn complete_event(
        &self,
        id: &str,
        occurrence_start: Option<&str>,
    ) -> Result<ReminderEvent, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let ev: ReminderEvent = conn
            .query_row(
                "SELECT id, title, description, start_at, end_at, all_day, color, category,
                        recurrence_rule, remind_before_minutes, status, snooze_until,
                        last_notified_at, linked_note_id, created_at, updated_at,
                    last_notified_occurrence, recurrence_anchor_day
                 FROM events WHERE id = ?1",
                params![id],
                map_event,
            )
            .map_err(|e| e.to_string())?;

        let now = now_local_str();
        if ev.recurrence_rule != "NONE" && ev.status != "COMPLETED" {
            let start = parse_local_dt(&ev.start_at).ok_or("Fecha de inicio inválida")?;
            let end = parse_local_dt(&ev.end_at).ok_or("Fecha de fin inválida")?;
            let completed = match occurrence_start {
                Some(iso) => parse_local_dt(iso).ok_or("Fecha de la repetición inválida")?,
                None => start,
            };
            let series = series_of(&ev, start);
            let next = series
                .occurrence(series.first_index_after(completed))
                .ok_or("No se pudo calcular la siguiente repetición")?;
            // An alert from an occurrence that was already completed changes nothing
            if next != start {
                conn.execute(
                    "UPDATE events SET start_at = ?1, end_at = ?2, status = 'PENDING',
                            snooze_until = NULL, updated_at = ?3
                     WHERE id = ?4",
                    params![
                        next.format(DATETIME_FMT).to_string(),
                        (next + (end - start)).format(DATETIME_FMT).to_string(),
                        now,
                        id
                    ],
                )
                .map_err(|e| e.to_string())?;
            }
        } else {
            let new_status = if ev.status == "COMPLETED" {
                "PENDING"
            } else {
                "COMPLETED"
            };
            conn.execute(
                "UPDATE events SET status = ?1, snooze_until = NULL, updated_at = ?2 WHERE id = ?3",
                params![new_status, now, id],
            )
            .map_err(|e| e.to_string())?;
        }

        conn.query_row(
            "SELECT id, title, description, start_at, end_at, all_day, color, category,
                    recurrence_rule, remind_before_minutes, status, snooze_until,
                    last_notified_at, linked_note_id, created_at, updated_at,
                    last_notified_occurrence, recurrence_anchor_day
             FROM events WHERE id = ?1",
            params![id],
            map_event,
        )
        .map_err(|e| e.to_string())
    }

    pub fn snooze_event(&self, id: &str, minutes: i64) -> Result<ReminderEvent, String> {
        let now = Local::now().naive_local();
        let snooze_until = (now + Duration::minutes(minutes.max(1)))
            .format(DATETIME_FMT)
            .to_string();
        let now_str = now.format(DATETIME_FMT).to_string();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE events SET status = 'SNOOZED', snooze_until = ?1, updated_at = ?2 WHERE id = ?3",
            params![snooze_until, now_str, id],
        )
        .map_err(|e| e.to_string())?;

        conn.query_row(
            "SELECT id, title, description, start_at, end_at, all_day, color, category,
                    recurrence_rule, remind_before_minutes, status, snooze_until,
                    last_notified_at, linked_note_id, created_at, updated_at,
                    last_notified_occurrence, recurrence_anchor_day
             FROM events WHERE id = ?1",
            params![id],
            map_event,
        )
        .map_err(|e| e.to_string())
    }

    pub fn fetch_and_mark_due_reminders(
        &self,
        now: NaiveDateTime,
    ) -> Result<Vec<ReminderEvent>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, title, description, start_at, end_at, all_day, color, category,
                        recurrence_rule, remind_before_minutes, status, snooze_until,
                        last_notified_at, linked_note_id, created_at, updated_at,
                    last_notified_occurrence, recurrence_anchor_day
                 FROM events
                 WHERE status IN ('PENDING', 'SNOOZED') AND remind_before_minutes >= 0",
            )
            .map_err(|e| e.to_string())?;

        let candidates: Vec<ReminderEvent> = stmt
            .query_map([], map_event)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;

        let mut due = Vec::new();
        let now_str = now.format(DATETIME_FMT).to_string();

        for mut ev in candidates {
            let Some(occurrence) = due_occurrence(&ev, now) else {
                continue;
            };
            // The alert shows, completes and snoozes the occurrence, not the start of the series
            ev.start_at = occurrence.start.format(DATETIME_FMT).to_string();
            ev.end_at = occurrence.end.format(DATETIME_FMT).to_string();
            conn.execute(
                "UPDATE events SET last_notified_at = ?1, last_notified_occurrence = ?2,
                        snooze_until = NULL, status = 'PENDING'
                 WHERE id = ?3",
                params![now_str, ev.start_at, ev.id],
            )
            .map_err(|e| e.to_string())?;
            ev.last_notified_at = Some(now_str.clone());
            ev.last_notified_occurrence = Some(ev.start_at.clone());
            ev.snooze_until = None;
            ev.status = "PENDING".into();
            due.push(ev);
        }

        Ok(due)
    }

    // ==================== SETTINGS & WINDOW GEOMETRY ====================

    pub fn get_settings(&self) -> Result<AppSettings, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut settings = AppSettings::default();

        let mut stmt = conn
            .prepare("SELECT key, value FROM settings")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|e| e.to_string())?;

        for pair in rows.flatten() {
            match pair.0.as_str() {
                "theme" => settings.theme = pair.1,
                "minimize_to_tray" => settings.minimize_to_tray = pair.1 == "true",
                "sound_enabled" => settings.sound_enabled = pair.1 == "true",
                "export_dir" => {
                    let trimmed = pair.1.trim();
                    settings.export_dir = if trimmed.is_empty() {
                        None
                    } else {
                        Some(trimmed.to_string())
                    };
                }
                "spellcheck_enabled" => settings.spellcheck_enabled = pair.1 != "false",
                "editor_zoom" => {
                    if let Ok(z) = pair.1.parse::<u32>() {
                        settings.editor_zoom = z.clamp(75, 200);
                    }
                }
                "editor_width_mode" => {
                    if pair.1 == "full" || pair.1 == "standard" {
                        settings.editor_width_mode = pair.1;
                    }
                }
                "default_new_note_mode"
                    if matches!(pair.1.as_str(), "ask" | "rich" | "plain") =>
                {
                    settings.default_new_note_mode = pair.1;
                }
                _ => {}
            }
        }
        Ok(settings)
    }

    pub fn update_settings(&self, mut settings: AppSettings) -> Result<AppSettings, String> {
        settings.editor_zoom = settings.editor_zoom.clamp(75, 200);
        if settings.editor_width_mode != "full" && settings.editor_width_mode != "standard" {
            settings.editor_width_mode = "standard".to_string();
        }
        if settings.default_new_note_mode != "ask"
            && settings.default_new_note_mode != "rich"
            && settings.default_new_note_mode != "plain"
        {
            settings.default_new_note_mode = "ask".to_string();
        }
        settings.export_dir = settings
            .export_dir
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
        let conn = begin(&mut guard)?;
        let pairs = [
            ("theme", settings.theme.clone()),
            (
                "minimize_to_tray",
                if settings.minimize_to_tray {
                    "true".into()
                } else {
                    "false".into()
                },
            ),
            (
                "sound_enabled",
                if settings.sound_enabled {
                    "true".into()
                } else {
                    "false".into()
                },
            ),
            ("export_dir", settings.export_dir.clone().unwrap_or_default()),
            (
                "spellcheck_enabled",
                if settings.spellcheck_enabled {
                    "true".into()
                } else {
                    "false".into()
                },
            ),
            ("editor_zoom", settings.editor_zoom.to_string()),
            ("editor_width_mode", settings.editor_width_mode.clone()),
            (
                "default_new_note_mode",
                settings.default_new_note_mode.clone(),
            ),
        ];
        for (k, v) in pairs {
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![k, v],
            )
            .map_err(|e| e.to_string())?;
        }
        commit(conn)?;
        Ok(settings)
    }

    // ==================== NOTE SNAPSHOTS (VERSION HISTORY) ====================

    pub fn list_note_snapshots(&self, note_id: &str) -> Result<Vec<NoteSnapshot>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, note_id, title, content_html, content_plain, word_count, reason, created_at
                 FROM note_snapshots
                 WHERE note_id = ?1
                 ORDER BY created_at DESC, rowid DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![note_id], map_snapshot)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn create_note_snapshot(
        &self,
        note_id: &str,
        reason: Option<String>,
    ) -> Result<NoteSnapshot, String> {
        let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
        let conn = begin(&mut guard)?;
        let note = conn
            .query_row(
                "SELECT id, folder_id, title, content_html, content_plain, is_pinned, editor_mode, plain_language, is_locked, is_encrypted, deleted_at, created_at, updated_at
                 FROM notes WHERE id = ?1",
                params![note_id],
                map_note,
            )
            .optional()
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "La nota no existe".to_string())?;

        if note.is_encrypted {
            return Err("Las notas cifradas no guardan instantáneas en texto plano".into());
        }

        let reason_str = reason
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("auto")
            .to_string();

        // Avoid duplicate consecutive auto snapshots with identical title & HTML
        if reason_str == "auto" {
            let latest: Option<NoteSnapshot> = conn
                .query_row(
                    "SELECT id, note_id, title, content_html, content_plain, word_count, reason, created_at
                     FROM note_snapshots WHERE note_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 1",
                    params![note_id],
                    map_snapshot,
                )
                .optional()
                .map_err(|e| e.to_string())?;
            if let Some(prev) = latest {
                if prev.title == note.title && prev.content_html == note.content_html {
                    return Ok(prev);
                }
            }
        }

        let word_count = note.content_plain.split_whitespace().count() as i64;
        let snap = NoteSnapshot {
            id: Uuid::new_v4().to_string(),
            note_id: note.id,
            title: note.title,
            content_html: note.content_html,
            content_plain: note.content_plain,
            word_count,
            reason: reason_str,
            created_at: now_local_str(),
        };

        conn.execute(
            "INSERT INTO note_snapshots (id, note_id, title, content_html, content_plain, word_count, reason, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                snap.id,
                snap.note_id,
                snap.title,
                snap.content_html,
                snap.content_plain,
                snap.word_count,
                snap.reason,
                snap.created_at
            ],
        )
        .map_err(|e| e.to_string())?;

        // Keep at most 40 snapshots per note
        conn.execute(
            "DELETE FROM note_snapshots
             WHERE note_id = ?1 AND id NOT IN (
                SELECT id FROM note_snapshots WHERE note_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 40
             )",
            params![snap.note_id],
        )
        .map_err(|e| e.to_string())?;

        commit(conn)?;
        Ok(snap)
    }

    pub fn restore_note_snapshot(&self, snapshot_id: &str) -> Result<Note, String> {
        let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
        let conn = begin(&mut guard)?;
        let snap = conn
            .query_row(
                "SELECT id, note_id, title, content_html, content_plain, word_count, reason, created_at
                 FROM note_snapshots WHERE id = ?1",
                params![snapshot_id],
                map_snapshot,
            )
            .optional()
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Versión no encontrada".to_string())?;

        // Save current note state as a pre-restore safety snapshot
        if let Some(current) = conn
            .query_row(
                "SELECT id, folder_id, title, content_html, content_plain, is_pinned, editor_mode, plain_language, is_locked, is_encrypted, deleted_at, created_at, updated_at
                 FROM notes WHERE id = ?1",
                params![snap.note_id],
                map_note,
            )
            .optional()
            .map_err(|e| e.to_string())?
        {
            if current.title != snap.title || current.content_html != snap.content_html {
                let wc = current.content_plain.split_whitespace().count() as i64;
                conn.execute(
                    "INSERT INTO note_snapshots (id, note_id, title, content_html, content_plain, word_count, reason, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pre-restore', ?7)",
                    params![
                        Uuid::new_v4().to_string(),
                        current.id,
                        current.title,
                        current.content_html,
                        current.content_plain,
                        wc,
                        now_local_str()
                    ],
                )
                .map_err(|e| e.to_string())?;
            }
        }

        let now = now_local_str();
        conn.execute(
            "UPDATE notes SET title = ?1, content_html = ?2, content_plain = ?3, updated_at = ?4 WHERE id = ?5",
            params![snap.title, snap.content_html, snap.content_plain, now, snap.note_id],
        )
        .map_err(|e| e.to_string())?;

        conn.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![snap.note_id])
            .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO notes_fts (note_id, title, content_plain) VALUES (?1, ?2, ?3)",
            params![snap.note_id, snap.title, snap.content_plain],
        )
        .map_err(|e| e.to_string())?;

        link_html_attachments_locked(&conn, &snap.note_id, &snap.content_html)?;

        let note = conn
            .query_row(
            "SELECT id, folder_id, title, content_html, content_plain, is_pinned, editor_mode, plain_language, is_locked, is_encrypted, deleted_at, created_at, updated_at
             FROM notes WHERE id = ?1",
            params![snap.note_id],
            map_note,
        )
        .map_err(|e| e.to_string())?;
        commit(conn)?;
        Ok(note)
    }

    pub fn delete_note_snapshot(&self, snapshot_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM note_snapshots WHERE id = ?1", params![snapshot_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ==================== NOTE TEMPLATES ====================

    pub fn list_templates(&self) -> Result<Vec<NoteTemplate>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, description, category, content_html, is_builtin, created_at
                 FROM note_templates
                 ORDER BY is_builtin DESC, created_at ASC, name ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], map_template)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn create_template(&self, input: CreateTemplateInput) -> Result<NoteTemplate, String> {
        let name = input.name.trim();
        if name.is_empty() {
            return Err("El nombre de la plantilla no puede estar vacío".into());
        }
        let tpl = NoteTemplate {
            id: Uuid::new_v4().to_string(),
            name: name.to_string(),
            description: input.description.unwrap_or_default().trim().to_string(),
            category: input
                .category
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Personalizada")
                .to_string(),
            content_html: input.content_html,
            is_builtin: false,
            created_at: now_local_str(),
        };
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO note_templates (id, name, description, category, content_html, is_builtin, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)",
            params![
                tpl.id,
                tpl.name,
                tpl.description,
                tpl.category,
                tpl.content_html,
                tpl.created_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(tpl)
    }

    pub fn delete_template(&self, id: &str) -> Result<(), String> {
        let affected = {
            let conn = self.conn.lock().map_err(|e| e.to_string())?;
            conn.execute(
                "DELETE FROM note_templates WHERE id = ?1 AND is_builtin = 0",
                params![id],
            )
            .map_err(|e| e.to_string())?
        };
        if affected == 0 {
            return Err("No se puede eliminar una plantilla integrada".into());
        }
        let _ = self.cleanup_orphan_attachments();
        Ok(())
    }

    pub fn get_window_geometry(&self) -> Result<Option<WindowGeometry>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let raw: Option<String> = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'window_geometry'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        match raw {
            Some(json) => Ok(serde_json::from_str::<WindowGeometry>(&json).ok()),
            None => Ok(None),
        }
    }

    pub fn save_window_geometry(&self, geom: &WindowGeometry) -> Result<(), String> {
        if geom.width < 900 || geom.height < 600 {
            return Ok(());
        }
        let json = serde_json::to_string(geom).map_err(|e| e.to_string())?;
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('window_geometry', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![json],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ==================== DATA INFO & BACKUPS ====================

    pub fn get_data_info(&self) -> Result<DataInfo, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let notes_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM notes WHERE deleted_at IS NULL",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let trashed_notes_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM notes WHERE deleted_at IS NOT NULL",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let events_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM events", [], |r| r.get(0))
            .unwrap_or(0);

        let (db_path, data_dir, db_size_bytes) = match &self.db_path {
            Some(p) => {
                let sz = std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
                let dir = p
                    .parent()
                    .map(|d| d.to_string_lossy().to_string())
                    .unwrap_or_default();
                (p.to_string_lossy().to_string(), dir, sz)
            }
            None => (":memory:".into(), String::new(), 0),
        };

        Ok(DataInfo {
            db_path,
            data_dir,
            db_size_bytes,
            notes_count,
            trashed_notes_count,
            events_count,
            last_auto_backup: self.data_dir().and_then(|d| crate::backup::last_automatic(&d)),
        })
    }

    pub fn export_backup_json(&self) -> Result<BackupSnapshot, String> {
        let folders = self.list_folders()?;
        let events = self.list_events(None, None)?;
        let settings = self.get_settings()?;

        let all_notes = {
            let conn = self.conn.lock().map_err(|e| e.to_string())?;
            let mut stmt = conn
                .prepare(
                    "SELECT id, folder_id, title, content_html, content_plain, is_pinned, editor_mode, plain_language, is_locked, is_encrypted, deleted_at, created_at, updated_at, crypto_salt, crypto_nonce
                     FROM notes ORDER BY updated_at DESC",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| {
                    Ok(ExportedNote {
                        note: map_note(r)?,
                        crypto_salt: r.get(13)?,
                        crypto_nonce: r.get(14)?,
                    })
                })
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            rows
        };

        Ok(BackupSnapshot {
            exported_at: now_local_str(),
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            folders,
            notes: all_notes,
            events,
            settings,
        })
    }

    /// Creates a consistent SQLite backup file inside `<data_dir>/backups/` using VACUUM INTO.
    pub fn create_sqlite_backup(&self) -> Result<PathBuf, String> {
        let Some(dir) = self.data_dir() else {
            return Err("No hay ruta física de base de datos disponible".into());
        };
        let backups_dir = dir.join("backups");
        std::fs::create_dir_all(&backups_dir)
            .map_err(|e| format!("No se pudo crear la carpeta de respaldos: {e}"))?;

        let stamp = Local::now().format("%Y%m%d-%H%M%S").to_string();
        let target = backups_dir.join(format!("minerva-backup-{stamp}.db"));
        self.copy_to(&target)?;
        Ok(target)
    }
}

pub fn validate_event_range(start_at: &str, end_at: &str) -> Result<(), String> {
    let start_dt = parse_local_dt(start_at)
        .ok_or_else(|| "La fecha/hora de inicio tiene un formato inválido".to_string())?;
    let end_dt = parse_local_dt(end_at)
        .ok_or_else(|| "La fecha/hora de fin tiene un formato inválido".to_string())?;
    if end_dt < start_dt {
        return Err("La fecha/hora de fin no puede ser anterior al inicio".into());
    }
    Ok(())
}

struct Occurrence {
    start: NaiveDateTime,
    end: NaiveDateTime,
}

fn series_of(ev: &ReminderEvent, start: NaiveDateTime) -> Series<'_> {
    Series {
        start,
        rule: &ev.recurrence_rule,
        anchor_day: ev
            .recurrence_anchor_day
            .and_then(|day| u32::try_from(day).ok())
            .unwrap_or_else(|| start.day()),
    }
}

/// Time an occurrence counts from for its alert: all-day events use 09:00 instead of midnight.
fn alert_base(ev: &ReminderEvent, start: NaiveDateTime) -> NaiveDateTime {
    if ev.all_day {
        start.date().and_hms_opt(ALL_DAY_ALERT_HOUR, 0, 0).unwrap_or(start)
    } else {
        start
    }
}

/// Latest occurrence whose alert time has already arrived at `now`.
fn triggered_occurrence(ev: &ReminderEvent, now: NaiveDateTime) -> Option<Occurrence> {
    let start = parse_local_dt(&ev.start_at)?;
    let end = parse_local_dt(&ev.end_at)?;
    let alerts = series_of(ev, alert_base(ev, start));
    let index = alerts.first_index_after(now + Duration::minutes(ev.remind_before_minutes)) - 1;
    let occurrence = series_of(ev, start).occurrence(index)?;
    Some(Occurrence {
        start: occurrence,
        end: occurrence + (end - start),
    })
}

/// Occurrence that must alert at `now`: the latest one not alerted yet, up to 24 h after it
/// starts, or the last alerted one if its snooze is over.
fn due_occurrence(ev: &ReminderEvent, now: NaiveDateTime) -> Option<Occurrence> {
    if ev.remind_before_minutes < 0 || ev.status == "COMPLETED" {
        return None;
    }
    let notified = ev.last_notified_occurrence.as_deref().and_then(parse_local_dt);

    if let Some(occ) = triggered_occurrence(ev, now) {
        let is_new = notified.is_none_or(|last| occ.start > last);
        if is_new && now <= alert_base(ev, occ.start) + Duration::hours(24) {
            return Some(occ);
        }
    }

    let snooze_until = ev.snooze_until.as_deref().and_then(parse_local_dt)?;
    if ev.status != "SNOOZED" || snooze_until > now {
        return None;
    }
    let start = parse_local_dt(&ev.start_at)?;
    let end = parse_local_dt(&ev.end_at)?;
    let snoozed = notified.unwrap_or(start);
    Some(Occurrence {
        start: snoozed,
        end: snoozed + (end - start),
    })
}

fn normalize_dt(s: &str) -> String {
    if let Some(dt) = parse_local_dt(s) {
        dt.format(DATETIME_FMT).to_string()
    } else {
        s.to_string()
    }
}

fn build_fts_query(raw: &str) -> String {
    let tokens: Vec<String> = raw
        .split_whitespace()
        .map(|tok| {
            let cleaned: String = tok
                .chars()
                .filter(|c| c.is_alphanumeric() || *c == '_' || *c == '-')
                .collect();
            if cleaned.is_empty() {
                String::new()
            } else {
                format!("\"{cleaned}\"*")
            }
        })
        .filter(|s| !s.is_empty())
        .collect();
    if tokens.is_empty() {
        "\"\"".to_string()
    } else {
        tokens.join(" AND ")
    }
}

fn query_all<T>(
    conn: &Connection,
    sql: &str,
    params: impl rusqlite::Params,
    map: impl FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<T>,
) -> Result<Vec<T>, String> {
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params, map).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// Active notes of a folder and its subfolders, or of all of them, pinned first.
fn active_notes_locked<T>(
    conn: &Connection,
    columns: &str,
    map: fn(&rusqlite::Row<'_>) -> rusqlite::Result<T>,
    folder_id: Option<&str>,
    search_query: Option<&str>,
    folder_of: impl Fn(&T) -> &Option<String>,
) -> Result<Vec<T>, String> {
    let mut rows = match search_query.map(str::trim).filter(|q| !q.is_empty()) {
        Some(query) => query_all(
            conn,
            &format!(
                "SELECT {columns} FROM notes n
                 INNER JOIN notes_fts f ON f.note_id = n.id
                 WHERE notes_fts MATCH ?1 AND n.deleted_at IS NULL AND n.is_encrypted = 0
                 ORDER BY n.is_pinned DESC, n.updated_at DESC"
            ),
            params![build_fts_query(query)],
            map,
        )?,
        None => query_all(
            conn,
            &format!(
                "SELECT {columns} FROM notes n WHERE n.deleted_at IS NULL
                 ORDER BY n.is_pinned DESC, n.updated_at DESC"
            ),
            params![],
            map,
        )?,
    };
    if let Some(id) = folder_id {
        let subtree: HashSet<String> =
            Database::collect_folder_subtree_ids_locked(conn, id)?.into_iter().collect();
        rows.retain(|n| folder_of(n).as_ref().is_some_and(|f| subtree.contains(f)));
    }
    Ok(rows)
}

fn note_by_id_locked(conn: &Connection, id: &str) -> Result<Option<Note>, String> {
    conn.query_row(
        "SELECT id, folder_id, title, content_html, content_plain, is_pinned, editor_mode, plain_language, is_locked, is_encrypted, deleted_at, created_at, updated_at FROM notes WHERE id = ?1",
        params![id],
        map_note,
    )
    .optional()
    .map_err(|e| e.to_string())
}

/// Decrypts a note, adding any comment still stored in `note_comments`. Returns whether there
/// were any.
fn read_encrypted_locked(
    conn: &Connection,
    id: &str,
    password: &str,
) -> Result<(DecryptedNoteContent, bool), String> {
    let row: Option<(String, bool, Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT content_html, is_encrypted, crypto_salt, crypto_nonce FROM notes WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let (ciphertext, is_encrypted, salt, nonce) = row.ok_or("La nota no existe")?;
    if !is_encrypted {
        return Err("Esta nota no está cifrada".into());
    }
    let salt = salt.ok_or("Falta salt de cifrado")?;
    let nonce = nonce.ok_or("Falta nonce de cifrado")?;
    let mut content = crypto::decrypt_note_content(password, &salt, &nonce, &ciphertext)?;

    let loose = comments_locked(conn, id)?;
    let had_loose_comments = !loose.is_empty();
    content.comments.extend(loose);
    for comment in &mut content.comments {
        comment.note_id = id.to_string();
    }
    Ok((content, had_loose_comments))
}

fn write_encrypted_locked(
    conn: &Connection,
    id: &str,
    password: &str,
    content: &DecryptedNoteContent,
) -> Result<(), String> {
    let payload = crypto::encrypt_note_content(password, content)?;
    conn.execute(
        "UPDATE notes SET content_html = ?1, content_plain = '', crypto_salt = ?2, crypto_nonce = ?3
         WHERE id = ?4",
        params![payload.ciphertext_b64, payload.salt_b64, payload.nonce_b64, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Call it once the comments are inside the encrypted content.
fn remove_loose_comments_locked(conn: &Connection, id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM note_comments WHERE note_id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    mark_cleanup_pending_locked(conn)
}

fn mark_cleanup_pending_locked(conn: &Connection) -> Result<(), String> {
    conn.execute(
        "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, 'true')",
        params![CLEANUP_PENDING_KEY],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn comments_locked(conn: &Connection, note_id: &str) -> Result<Vec<NoteComment>, String> {
    let mut stmt = conn
    .prepare(
        "SELECT id, note_id, anchor_id, quote, body, resolved, created_at, updated_at
         FROM note_comments
         WHERE note_id = ?1
         ORDER BY resolved ASC, created_at ASC",
    )
    .map_err(|e| e.to_string())?;
let rows = stmt
    .query_map(params![note_id], map_comment)
    .map_err(|e| e.to_string())?
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| e.to_string())?;
Ok(rows)
}

fn insert_comment_locked(conn: &Connection, comment: &NoteComment) -> Result<(), String> {
    conn.execute(
        "INSERT INTO note_comments (id, note_id, anchor_id, quote, body, resolved, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            comment.id,
            comment.note_id,
            comment.anchor_id,
            comment.quote,
            comment.body,
            comment.resolved,
            comment.created_at,
            comment.updated_at
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Links every attachment referenced in `html` to `note_id`, so orphan cleanup keeps its file.
/// Must be called with the connection lock already held.
fn link_html_attachments_locked(
    conn: &Connection,
    note_id: &str,
    html: &str,
) -> Result<(), String> {
    for part in html.split(ASSET_URL_PREFIX).skip(1) {
        let hash: String = part
            .chars()
            .take_while(|c| c.is_ascii_hexdigit())
            .collect();
        if hash.len() != 64 {
            continue;
        }
        // Selecting from both tables skips unknown notes or hashes instead of breaking a foreign key
        conn.execute(
            "INSERT OR IGNORE INTO note_attachments (note_id, hash_sha256, created_at)
             SELECT n.id, a.hash_sha256, ?3 FROM notes n, attachments a
             WHERE n.id = ?1 AND a.hash_sha256 = ?2",
            params![note_id, hash.to_ascii_lowercase(), now_local_str()],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn guess_mime_from_filename(name: &str) -> &'static str {
    let ext = Path::new(name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "pdf" => "application/pdf",
        "txt" => "text/plain",
        "md" => "text/markdown",
        "csv" => "text/csv",
        "json" => "application/json",
        "zip" => "application/zip",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "odt" => "application/vnd.oasis.opendocument.text",
        _ => "application/octet-stream",
    }
}

fn ext_from_mime(mime: &str) -> &'static str {
    match mime.to_ascii_lowercase().as_str() {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/svg+xml" => "svg",
        "image/bmp" => "bmp",
        _ => "bin",
    }
}

fn map_note(row: &rusqlite::Row<'_>) -> rusqlite::Result<Note> {
    Ok(Note {
        id: row.get(0)?,
        folder_id: row.get(1)?,
        title: row.get(2)?,
        content_html: row.get(3)?,
        content_plain: row.get(4)?,
        is_pinned: row.get::<_, i64>(5)? != 0,
        editor_mode: row.get(6)?,
        plain_language: row.get(7)?,
        is_locked: row.get::<_, i64>(8)? != 0,
        is_encrypted: row.get::<_, i64>(9)? != 0,
        deleted_at: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
    })
}

fn map_summary(row: &rusqlite::Row<'_>) -> rusqlite::Result<NoteSummary> {
    let title: String = row.get(2)?;
    let plain: String = row.get(4)?;
    let is_encrypted = row.get::<_, i64>(9)? != 0;
    let (excerpt, tags) = if is_encrypted {
        (String::new(), Vec::new())
    } else {
        (excerpt_of(&plain), tags::extract_tags(&format!("{title} {plain}")))
    };
    Ok(NoteSummary {
        id: row.get(0)?,
        folder_id: row.get(1)?,
        title,
        excerpt,
        tags,
        has_tasks: row.get(3)?,
        is_pinned: row.get::<_, i64>(5)? != 0,
        editor_mode: row.get(6)?,
        plain_language: row.get(7)?,
        is_locked: row.get::<_, i64>(8)? != 0,
        is_encrypted,
        deleted_at: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
    })
}

/// Start of a text on a single line, reading only as much as needed.
fn excerpt_of(text: &str) -> String {
    let mut excerpt = String::new();
    let mut chars = 0;
    for word in text.split_whitespace() {
        let separator = (chars > 0).then_some(' ');
        for c in separator.into_iter().chain(word.chars()) {
            if chars == EXCERPT_CHARS {
                return excerpt;
            }
            excerpt.push(c);
            chars += 1;
        }
    }
    excerpt
}

fn map_snapshot(row: &rusqlite::Row<'_>) -> rusqlite::Result<NoteSnapshot> {
    Ok(NoteSnapshot {
        id: row.get(0)?,
        note_id: row.get(1)?,
        title: row.get(2)?,
        content_html: row.get(3)?,
        content_plain: row.get(4)?,
        word_count: row.get(5)?,
        reason: row.get(6)?,
        created_at: row.get(7)?,
    })
}

fn map_template(row: &rusqlite::Row<'_>) -> rusqlite::Result<NoteTemplate> {
    Ok(NoteTemplate {
        id: row.get(0)?,
        name: row.get(1)?,
        description: row.get(2)?,
        category: row.get(3)?,
        content_html: row.get(4)?,
        is_builtin: row.get::<_, i64>(5)? != 0,
        created_at: row.get(6)?,
    })
}

fn map_comment(row: &rusqlite::Row<'_>) -> rusqlite::Result<NoteComment> {
    Ok(NoteComment {
        id: row.get(0)?,
        note_id: row.get(1)?,
        anchor_id: row.get(2)?,
        quote: row.get(3)?,
        body: row.get(4)?,
        resolved: row.get::<_, i64>(5)? != 0,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
    })
}

fn map_event(row: &rusqlite::Row<'_>) -> rusqlite::Result<ReminderEvent> {
    Ok(ReminderEvent {
        id: row.get(0)?,
        title: row.get(1)?,
        description: row.get(2)?,
        start_at: row.get(3)?,
        end_at: row.get(4)?,
        all_day: row.get::<_, i64>(5)? != 0,
        color: row.get(6)?,
        category: row.get(7)?,
        recurrence_rule: row.get(8)?,
        remind_before_minutes: row.get(9)?,
        status: row.get(10)?,
        snooze_until: row.get(11)?,
        last_notified_at: row.get(12)?,
        linked_note_id: row.get(13)?,
        created_at: row.get(14)?,
        updated_at: row.get(15)?,
        last_notified_occurrence: row.get(16)?,
        recurrence_anchor_day: row.get(17)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_notes_crud_fts_and_trash_lifecycle() {
        let db = Database::open_in_memory().unwrap();
        let folder = db
            .create_folder("Trabajo".into(), "#059669".into(), None)
            .unwrap();
        let renamed = db
            .update_folder(&folder.id, "Proyectos".into(), "#2563EB".into(), None)
            .unwrap();
        assert_eq!(renamed.name, "Proyectos");
        assert_eq!(renamed.color, "#2563EB");

        let note = db
            .create_note(CreateNoteInput {
                folder_id: Some(folder.id.clone()),
                title: Some("Plan de arquitectura Rust".into()),
                content_html: Some("<p>Usar <strong>Tauri</strong> con SQLite</p>".into()),
                content_plain: Some("Usar Tauri con SQLite".into()),
                editor_mode: None,
                plain_language: None,
            })
            .unwrap();

        assert_eq!(db.list_notes(None, Some("Tauri")).unwrap().len(), 1);

        // Soft delete -> moves to trash and leaves FTS index
        db.delete_note(&note.id).unwrap();
        assert!(db.list_notes(None, None).unwrap().is_empty());
        assert!(db.list_notes(None, Some("Tauri")).unwrap().is_empty());
        assert_eq!(db.list_trashed_notes().unwrap().len(), 1);

        // Restore -> comes back to active notes and FTS index
        let restored = db.restore_note(&note.id).unwrap();
        assert!(restored.deleted_at.is_none());
        assert_eq!(db.list_notes(None, Some("Tauri")).unwrap().len(), 1);
        assert!(db.list_trashed_notes().unwrap().is_empty());

        // Soft delete again and empty trash permanently
        db.delete_note(&note.id).unwrap();
        let purged = db.empty_trash().unwrap();
        assert_eq!(purged, 1);
        assert!(db.get_note(&note.id).unwrap().is_none());
    }

    #[test]
    fn test_due_reminders_all_day_and_range_validation() {
        let db = Database::open_in_memory().unwrap();

        // Invalid range (end < start) must be rejected
        let bad = db.create_event(CreateEventInput {
            title: "Invalido".into(),
            description: None,
            start_at: "2026-12-20T12:00:00".into(),
            end_at: "2026-12-20T10:00:00".into(),
            all_day: false,
            color: None,
            category: None,
            recurrence_rule: None,
            remind_before_minutes: Some(15),
            linked_note_id: None,
        });
        assert!(bad.is_err());

        // All-day event with 15 min lead time should trigger at 08:45, NOT 23:45 the night before
        let all_day = db
            .create_event(CreateEventInput {
                title: "Entrega final".into(),
                description: None,
                start_at: "2026-12-20T00:00:00".into(),
                end_at: "2026-12-20T23:59:00".into(),
                all_day: true,
                color: Some("#DC2626".into()),
                category: Some("Urgente".into()),
                recurrence_rule: Some("NONE".into()),
                remind_before_minutes: Some(15),
                linked_note_id: None,
            })
            .unwrap();

        let midnight = parse_local_dt("2026-12-20T00:05:00").unwrap();
        assert!(db.fetch_and_mark_due_reminders(midnight).unwrap().is_empty());

        let morning = parse_local_dt("2026-12-20T08:45:00").unwrap();
        let due = db.fetch_and_mark_due_reminders(morning).unwrap();
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].id, all_day.id);

        // Weekly recurring event advancement
        let rec = db
            .create_event(CreateEventInput {
                title: "Reunión semanal".into(),
                description: None,
                start_at: "2026-12-20T10:00:00".into(),
                end_at: "2026-12-20T11:00:00".into(),
                all_day: false,
                color: None,
                category: None,
                recurrence_rule: Some("WEEKLY".into()),
                remind_before_minutes: Some(15),
                linked_note_id: None,
            })
            .unwrap();
        let advanced = db.complete_event(&rec.id, None).unwrap();
        assert_eq!(advanced.start_at, "2026-12-27T10:00:00");
        assert_eq!(advanced.status, "PENDING");
    }

    #[test]
    fn test_window_geometry_and_backup_snapshot() {
        let db = Database::open_in_memory().unwrap();
        let geom = WindowGeometry {
            width: 1360,
            height: 860,
            x: Some(120),
            y: Some(80),
            maximized: false,
        };
        db.save_window_geometry(&geom).unwrap();
        let loaded = db.get_window_geometry().unwrap().unwrap();
        assert_eq!(loaded.width, 1360);
        assert_eq!(loaded.x, Some(120));

        let snap = db.export_backup_json().unwrap();
        assert!(!snap.app_version.is_empty());
    }

    #[test]
    fn test_snapshots_templates_and_extended_settings() {
        let db = Database::open_in_memory().unwrap();

        // Built-in templates seeded automatically
        let tpls = db.list_templates().unwrap();
        assert!(tpls.len() >= 5);
        assert!(tpls.iter().any(|t| t.is_builtin && t.name.contains("Minuta")));

        // Custom template lifecycle
        let custom = db
            .create_template(CreateTemplateInput {
                name: "Bitácora diaria".into(),
                description: Some("Plantilla personal".into()),
                category: Some("Personal".into()),
                content_html: "<h1>Bitácora</h1><p>Hoy...</p>".into(),
            })
            .unwrap();
        assert!(!custom.is_builtin);
        db.delete_template(&custom.id).unwrap();
        assert!(db.delete_template("tpl-blank").is_err());

        // Snapshots create, deduplicate, and restore
        let note = db
            .create_note(CreateNoteInput {
                folder_id: None,
                title: Some("Borrador v1".into()),
                content_html: Some("<p>Versión inicial</p>".into()),
                content_plain: Some("Versión inicial".into()),
                editor_mode: None,
                plain_language: None,
            })
            .unwrap();
        let s1 = db.create_note_snapshot(&note.id, Some("auto".into())).unwrap();
        let s1_dup = db.create_note_snapshot(&note.id, Some("auto".into())).unwrap();
        assert_eq!(s1.id, s1_dup.id);

        db.update_note(UpdateNoteInput {
            id: note.id.clone(),
            folder_id: None,
            title: "Borrador v2".into(),
            content_html: "<p>Versión modificada</p>".into(),
            content_plain: "Versión modificada".into(),
            is_pinned: false,
            editor_mode: None,
            plain_language: None,
            is_locked: None,
        })
        .unwrap();

        let restored = db.restore_note_snapshot(&s1.id).unwrap();
        assert_eq!(restored.title, "Borrador v1");
        assert_eq!(restored.content_plain, "Versión inicial");
        assert!(db.list_note_snapshots(&note.id).unwrap().len() >= 2);

        // Extended settings round-trip
        let updated = db
            .update_settings(AppSettings {
                theme: "dark".into(),
                minimize_to_tray: false,
                sound_enabled: true,
                export_dir: Some("C:\\Docs\\Minerva".into()),
                spellcheck_enabled: false,
                editor_zoom: 125,
                editor_width_mode: "full".into(),
                default_new_note_mode: "plain".into(),
            })
            .unwrap();
        let loaded = db.get_settings().unwrap();
        assert_eq!(loaded.export_dir, updated.export_dir);
        assert!(!loaded.spellcheck_enabled);
        assert_eq!(loaded.editor_zoom, 125);
        assert_eq!(loaded.editor_width_mode, "full");
        assert_eq!(loaded.default_new_note_mode, "plain");
    }

    #[test]
    fn test_plain_mode_language_and_lock_toggle() {
        let db = Database::open_in_memory().unwrap();
        let plain_note = db
            .create_note(CreateNoteInput {
                folder_id: None,
                title: Some("Script SQL".into()),
                content_html: Some("<pre><code class=\"language-sql\">SELECT 1;</code></pre>".into()),
                content_plain: Some("SELECT 1;".into()),
                editor_mode: Some("plain".into()),
                plain_language: Some("sql".into()),
            })
            .unwrap();
        assert_eq!(plain_note.editor_mode, "plain");
        assert_eq!(plain_note.plain_language, "sql");
        assert!(!plain_note.is_locked);

        let locked = db.toggle_lock_note(&plain_note.id).unwrap();
        assert!(locked.is_locked);

        let converted = db
            .update_note(UpdateNoteInput {
                id: plain_note.id.clone(),
                folder_id: None,
                title: "Script SQL".into(),
                content_html: "<p>SELECT 1;</p>".into(),
                content_plain: "SELECT 1;".into(),
                is_pinned: false,
                editor_mode: Some("rich".into()),
                plain_language: Some("plaintext".into()),
                is_locked: Some(false),
            })
            .unwrap();
        assert_eq!(converted.editor_mode, "rich");
        assert!(!converted.is_locked);
    }

    #[test]
    fn test_note_comments_and_global_fts_search() {
        let db = Database::open_in_memory().unwrap();
        let note = db
            .create_note(CreateNoteInput {
                folder_id: None,
                title: Some("Especificación Minerva".into()),
                content_html: Some("<p>Motor SQLite con búsqueda instantánea.</p>".into()),
                content_plain: Some("Motor SQLite con búsqueda instantánea.".into()),
                editor_mode: Some("rich".into()),
                plain_language: None,
            })
            .unwrap();

        let hits = db.search_notes_global("SQLite").unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].note_id, note.id);
        assert!(hits[0].snippet.contains("[[H]]SQLite[[/H]]"));

        let c = db
            .create_note_comment(CreateCommentInput {
                note_id: note.id.clone(),
                anchor_id: "cmt-1".into(),
                quote: "Motor SQLite".into(),
                body: "Verificar índices WAL".into(),
            })
            .unwrap();
        assert!(!c.resolved);
        assert_eq!(db.list_note_comments(&note.id).unwrap().len(), 1);

        let resolved = db.set_comment_resolved(&c.id, true).unwrap();
        assert!(resolved.resolved);

        db.delete_note_comment(&c.id).unwrap();
        assert!(db.list_note_comments(&note.id).unwrap().is_empty());
    }

    #[test]
    fn test_nested_folders_cycle_prevention_and_filtering() {
        let db = Database::open_in_memory().unwrap();
        let root = db.create_folder("Empresa".into(), "#2563EB".into(), None).unwrap();
        let child = db
            .create_folder("Ingeniería".into(), "#059669".into(), Some(root.id.clone()))
            .unwrap();
        let grand = db
            .create_folder("Rust".into(), "#D97706".into(), Some(child.id.clone()))
            .unwrap();

        assert!(db
            .create_folder("Nivel4".into(), "#000000".into(), Some(grand.id.clone()))
            .is_err());
        assert!(db
            .update_folder(&root.id, "Empresa".into(), "#2563EB".into(), Some(child.id.clone()))
            .is_err());

        let _note = db
            .create_note(CreateNoteInput {
                folder_id: Some(grand.id.clone()),
                title: Some("Memoria Rust".into()),
                content_html: Some("<p>Ownership</p>".into()),
                content_plain: Some("Ownership".into()),
                editor_mode: Some("rich".into()),
                plain_language: None,
            })
            .unwrap();

        assert_eq!(db.list_notes(Some(&root.id), None).unwrap().len(), 1);
        assert_eq!(db.list_notes(Some(&child.id), None).unwrap().len(), 1);
        assert_eq!(db.list_notes(Some(&grand.id), None).unwrap().len(), 1);
    }

    #[test]
    fn test_note_encryption_decrypt_update_and_fts_exclusion() {
        let db = Database::open_in_memory().unwrap();
        let note = db
            .create_note(CreateNoteInput {
                folder_id: None,
                title: Some("Claves privadas".into()),
                content_html: Some("<p>PIN secreto 9944</p>".into()),
                content_plain: Some("PIN secreto 9944".into()),
                editor_mode: Some("rich".into()),
                plain_language: None,
            })
            .unwrap();

        assert_eq!(db.list_notes(None, Some("9944")).unwrap().len(), 1);

        let enc = db.encrypt_note(&note.id, "mi-pass-fuerte").unwrap();
        assert!(enc.is_encrypted);
        assert!(enc.content_plain.is_empty());
        assert!(!enc.content_html.contains("9944"));

        assert!(db.list_notes(None, Some("9944")).unwrap().is_empty());
        assert!(db.search_notes_global("9944").unwrap().is_empty());
        assert!(db.decrypt_note_view(&note.id, "incorrecta").is_err());

        let dec = db.decrypt_note_view(&note.id, "mi-pass-fuerte").unwrap();
        assert_eq!(dec.plain, "PIN secreto 9944");

        let upd = db
            .update_encrypted_note(UpdateEncryptedNoteInput {
                id: note.id.clone(),
                password: "mi-pass-fuerte".into(),
                folder_id: None,
                title: "Claves privadas".into(),
                content_html: "<p>Nuevo PIN 7788</p>".into(),
                content_plain: "Nuevo PIN 7788".into(),
                is_pinned: false,
                editor_mode: None,
                plain_language: None,
            })
            .unwrap();
        assert!(upd.is_encrypted);
        assert!(db.list_notes(None, Some("7788")).unwrap().is_empty());

        let dec2 = db.decrypt_note_view(&note.id, "mi-pass-fuerte").unwrap();
        assert_eq!(dec2.plain, "Nuevo PIN 7788");

        let plain_again = db.remove_note_encryption(&note.id, "mi-pass-fuerte").unwrap();
        assert!(!plain_again.is_encrypted);
        assert_eq!(plain_again.content_plain, "Nuevo PIN 7788");
        assert_eq!(db.list_notes(None, Some("7788")).unwrap().len(), 1);
    }

    #[test]
    fn test_attachment_sha256_deduplication_and_orphan_cleanup() {
        let tmp_dir = std::env::temp_dir().join(format!("minerva-att-test-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&tmp_dir).unwrap();
        let db_path = tmp_dir.join("test.db");
        let db = Database::open_without_seed(&db_path).unwrap();

        let n1 = db
            .create_note(CreateNoteInput {
                folder_id: None,
                title: Some("N1".into()),
                content_html: Some("<p>A</p>".into()),
                content_plain: Some("A".into()),
                editor_mode: None,
                plain_language: None,
            })
            .unwrap();
        let n2 = db
            .create_note(CreateNoteInput {
                folder_id: None,
                title: Some("N2".into()),
                content_html: Some("<p>B</p>".into()),
                content_plain: Some("B".into()),
                editor_mode: None,
                plain_language: None,
            })
            .unwrap();

        let sample = b"contenido-imagen-identico";
        let a1 = db.save_attachment_bytes(&n1.id, "foto.png", "image/png", sample).unwrap();
        let a2 = db.save_attachment_bytes(&n2.id, "copia.png", "image/png", sample).unwrap();
        assert_eq!(a1.hash_sha256, a2.hash_sha256);

        let att_file = tmp_dir.join("attachments").join(&a1.hash_sha256);
        assert!(att_file.exists());

        db.remove_note_attachment(&n1.id, &a1.hash_sha256).unwrap();
        assert!(att_file.exists());

        db.remove_note_attachment(&n2.id, &a1.hash_sha256).unwrap();
        assert!(!att_file.exists());

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    fn temp_db(tag: &str) -> (PathBuf, Database) {
        let dir = std::env::temp_dir().join(format!("minerva-{tag}-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = Database::open_without_seed(&dir.join("test.db")).unwrap();
        (dir, db)
    }

    fn series(db: &Database, start: &str, end: &str, rule: &str) -> ReminderEvent {
        db.create_event(CreateEventInput {
            title: "Serie".into(),
            description: None,
            start_at: start.into(),
            end_at: end.into(),
            all_day: false,
            color: None,
            category: None,
            recurrence_rule: Some(rule.into()),
            remind_before_minutes: Some(15),
            linked_note_id: None,
        })
        .unwrap()
    }

    /// Starts of the occurrences that alert at `now`.
    fn alerts(db: &Database, now: &str) -> Vec<String> {
        db.fetch_and_mark_due_reminders(parse_local_dt(now).unwrap())
            .unwrap()
            .into_iter()
            .map(|ev| ev.start_at)
            .collect()
    }

    fn only_event(db: &Database) -> ReminderEvent {
        db.list_events(None, None).unwrap().remove(0)
    }

    #[test]
    fn test_recurrence_matches_shared_fixtures() {
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Case {
            name: String,
            start: String,
            rule: String,
            anchor_day: u32,
            after: String,
            next: Vec<String>,
        }
        let cases: Vec<Case> =
            serde_json::from_str(include_str!("../../../src/utils/recurrence.fixtures.json")).unwrap();
        for case in cases {
            let series = Series {
                start: parse_local_dt(&case.start).unwrap(),
                rule: &case.rule,
                anchor_day: case.anchor_day,
            };
            let first = series.first_index_after(parse_local_dt(&case.after).unwrap());
            let got: Vec<String> = (first..)
                .take(case.next.len())
                .map(|i| series.occurrence(i).unwrap().format(DATETIME_FMT).to_string())
                .collect();
            assert_eq!(got, case.next, "{}", case.name);
        }
    }

    #[test]
    fn test_series_alerts_every_day_without_completing_it() {
        let db = Database::open_in_memory().unwrap();
        series(&db, "2026-12-29T08:00:00", "2026-12-29T08:15:00", "DAILY");
        for day in ["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"] {
            assert!(alerts(&db, &format!("{day}T07:44:00")).is_empty());
            assert_eq!(alerts(&db, &format!("{day}T07:45:00")), [format!("{day}T08:00:00")]);
            assert!(alerts(&db, &format!("{day}T07:45:10")).is_empty());
        }
        // Three days off: only the last occurrence
        assert_eq!(alerts(&db, "2027-01-06T07:00:00"), ["2027-01-05T08:00:00"]);
        assert!(alerts(&db, "2027-01-06T07:00:10").is_empty());
    }

    #[test]
    fn test_old_occurrence_does_not_alert() {
        let db = Database::open_in_memory().unwrap();
        series(&db, "2026-12-01T08:00:00", "2026-12-01T09:00:00", "MONTHLY");
        assert!(alerts(&db, "2026-12-03T08:00:00").is_empty());
        assert_eq!(alerts(&db, "2027-01-01T08:00:00"), ["2027-01-01T08:00:00"]);
    }

    #[test]
    fn test_snooze_only_affects_the_alerted_occurrence() {
        let db = Database::open_in_memory().unwrap();
        let ev = series(&db, "2026-12-01T08:00:00", "2026-12-01T08:15:00", "DAILY");
        assert_eq!(alerts(&db, "2026-12-02T08:00:00").len(), 1);
        let set_snooze = |until: &str| {
            db.conn
                .lock()
                .unwrap()
                .execute(
                    "UPDATE events SET status = 'SNOOZED', snooze_until = ?1 WHERE id = ?2",
                    params![until, ev.id],
                )
                .unwrap();
        };
        set_snooze("2026-12-02T08:10:00");
        assert!(alerts(&db, "2026-12-02T08:09:00").is_empty());
        assert_eq!(alerts(&db, "2026-12-02T08:10:00"), ["2026-12-02T08:00:00"]);
        // The next occurrence sounds even if the previous one is still snoozed
        set_snooze("2026-12-03T12:00:00");
        assert_eq!(alerts(&db, "2026-12-03T07:45:00"), ["2026-12-03T08:00:00"]);
        assert!(alerts(&db, "2026-12-03T12:00:00").is_empty());
    }

    #[test]
    fn test_completing_a_late_series_and_undoing_it() {
        let db = Database::open_in_memory().unwrap();
        let ev = series(&db, "2026-12-20T23:00:00", "2026-12-21T01:00:00", "DAILY");
        assert_eq!(alerts(&db, "2026-12-23T23:00:00").len(), 1);
        let before = only_event(&db);

        let done = db.complete_event(&ev.id, Some("2026-12-23T23:00:00")).unwrap();
        assert_eq!(done.start_at, "2026-12-24T23:00:00");
        assert_eq!(done.end_at, "2026-12-25T01:00:00");
        // Completing the same occurrence again from an old alert does nothing
        let again = db.complete_event(&ev.id, Some("2026-12-23T23:00:00")).unwrap();
        assert_eq!(again.start_at, done.start_at);

        db.restore_event(before).unwrap();
        assert_eq!(only_event(&db).start_at, "2026-12-20T23:00:00");
        assert!(alerts(&db, "2026-12-23T23:05:00").is_empty());
        assert_eq!(alerts(&db, "2026-12-24T23:00:00"), ["2026-12-24T23:00:00"]);
    }

    #[test]
    fn test_monthly_series_keeps_its_day() {
        let db = Database::open_in_memory().unwrap();
        let ev = series(&db, "2027-01-31T09:00:00", "2027-01-31T10:00:00", "MONTHLY");
        let feb = db.complete_event(&ev.id, None).unwrap();
        assert_eq!(feb.start_at, "2027-02-28T09:00:00");

        let edit = |start: &str, end: &str| {
            db.update_event(UpdateEventInput {
                id: ev.id.clone(),
                title: "Renombrada".into(),
                description: String::new(),
                start_at: start.into(),
                end_at: end.into(),
                all_day: false,
                color: "#2563EB".into(),
                category: "General".into(),
                recurrence_rule: "MONTHLY".into(),
                remind_before_minutes: 15,
                status: "PENDING".into(),
                linked_note_id: None,
            })
            .unwrap()
        };
        edit("2027-02-28T11:00:00", "2027-02-28T12:00:00");
        assert_eq!(db.complete_event(&ev.id, None).unwrap().start_at, "2027-03-31T11:00:00");
        // Moving it to another day does change the series
        edit("2027-03-15T11:00:00", "2027-03-15T12:00:00");
        assert_eq!(db.complete_event(&ev.id, None).unwrap().start_at, "2027-04-15T11:00:00");
    }

    #[test]
    fn test_migrated_series_does_not_repeat_old_alerts() {
        let (dir, db) = temp_db("series");
        series(&db, "2026-12-01T08:00:00", "2026-12-01T08:15:00", "DAILY");
        db.conn
            .lock()
            .unwrap()
            .execute_batch(
                "ALTER TABLE events DROP COLUMN last_notified_occurrence;
                 ALTER TABLE events DROP COLUMN recurrence_anchor_day;
                 UPDATE events SET last_notified_at = '2026-12-01T07:45:03';
                 PRAGMA user_version = 1;",
            )
            .unwrap();
        drop(db);

        let db = Database::open(&dir.join("test.db")).unwrap();
        let ev = only_event(&db);
        assert_eq!(ev.last_notified_occurrence.as_deref(), Some("2026-12-01T08:00:00"));
        assert_eq!(ev.recurrence_anchor_day, Some(1));
        assert!(alerts(&db, "2026-12-01T09:00:00").is_empty());
        assert_eq!(alerts(&db, "2026-12-05T08:00:00"), ["2026-12-05T08:00:00"]);
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn schema_version(db: &Database) -> i64 {
        db.conn
            .lock()
            .unwrap()
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn test_old_database_is_backed_up_and_migrated_once() {
        let dir = std::env::temp_dir().join(format!("minerva-mig-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("test.db");
        // Schema of v2.0: no editor modes, encryption or subfolders
        Connection::open(&path)
            .unwrap()
            .execute_batch(
                "CREATE TABLE folders (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
                 CREATE TABLE notes (id TEXT PRIMARY KEY, folder_id TEXT, title TEXT NOT NULL, content_html TEXT NOT NULL, content_plain TEXT NOT NULL, is_pinned INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
                 CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                 INSERT INTO folders VALUES ('f1', 'Clase', '#2563EB', 0, '2026-01-01T00:00:00');
                 INSERT INTO notes VALUES ('n1', 'f1', 'Antigua', '<p>hola</p>', 'hola', 1, '2026-01-01T00:00:00', '2026-01-01T00:00:00');
                 INSERT INTO settings VALUES ('theme', 'dark');",
            )
            .unwrap();

        for _ in 0..2 {
            let db = Database::open(&path).unwrap();
            assert_eq!(schema_version(&db), SCHEMA_VERSION);
            let note = db.get_note("n1").unwrap().unwrap();
            assert_eq!((note.title.as_str(), note.editor_mode.as_str()), ("Antigua", "rich"));
            assert_eq!(note.folder_id.as_deref(), Some("f1"));
            assert_eq!(db.get_settings().unwrap().theme, "dark");
        }

        let backups: Vec<PathBuf> = std::fs::read_dir(dir.join("backups"))
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .collect();
        assert_eq!(backups.len(), 1);
        let copy = Connection::open(&backups[0]).unwrap();
        let title: String = copy
            .query_row("SELECT title FROM notes WHERE id = 'n1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(title, "Antigua");
        drop(copy);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_migration_does_not_run_without_backup() {
        let dir = std::env::temp_dir().join(format!("minerva-mig-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("test.db");
        Connection::open(&path)
            .unwrap()
            .execute_batch("CREATE TABLE notes (id TEXT PRIMARY KEY);")
            .unwrap();
        // A file where the folder should be makes the copy impossible
        std::fs::write(dir.join("backups"), b"x").unwrap();

        assert!(Database::open(&path).is_err());
        let conn = Connection::open(&path).unwrap();
        let tables: i64 = conn
            .query_row("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(tables, 1);
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_newer_database_is_rejected() {
        let (dir, db) = temp_db("newer");
        db.conn
            .lock()
            .unwrap()
            .pragma_update(None, "user_version", SCHEMA_VERSION + 1)
            .unwrap();
        drop(db);
        assert!(Database::open(&dir.join("test.db")).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_move_encrypted_note_between_folders() {
        let db = Database::open_in_memory().unwrap();
        let folder = db.create_folder("Privado".into(), "#2563EB".into(), None).unwrap();
        let note = note_with_html(&db, "<p>secreto</p>");
        let encrypted = db.encrypt_note(&note.id, "clave-segura").unwrap();

        let moved = db.move_note_to_folder(&note.id, Some(&folder.id)).unwrap();
        assert_eq!(moved.folder_id.as_deref(), Some(folder.id.as_str()));
        assert_eq!(moved.updated_at, encrypted.updated_at);
        assert_eq!(db.decrypt_note_view(&note.id, "clave-segura").unwrap().html, "<p>secreto</p>");

        assert_eq!(db.move_note_to_folder(&note.id, None).unwrap().folder_id, None);
        assert!(db.move_note_to_folder(&note.id, Some("no-existe")).is_err());
        db.delete_note(&note.id).unwrap();
        assert!(db.move_note_to_folder(&note.id, Some(&folder.id)).is_err());
    }

    fn note_with_html(db: &Database, html: &str) -> Note {
        db.create_note(CreateNoteInput {
            folder_id: None,
            title: Some("Nota".into()),
            content_html: Some(html.into()),
            content_plain: Some(String::new()),
            editor_mode: None,
            plain_language: None,
        })
        .unwrap()
    }

    #[test]
    fn test_duplicated_note_keeps_its_images() {
        let (dir, db) = temp_db("dup");
        let original = note_with_html(&db, "<p></p>");
        let att = db
            .save_attachment_bytes(&original.id, "foto.png", "image/png", b"imagen")
            .unwrap();
        let html = format!("<img src=\"{}\">", att.asset_url);
        let copy = note_with_html(&db, &html);

        db.purge_note(&original.id).unwrap();
        assert!(db.resolve_attachment_bytes(&att.hash_sha256).is_ok());

        // An unknown hash in the HTML must not prevent saving
        let _ = note_with_html(&db, &format!("<img src=\"{ASSET_URL_PREFIX}{}\">", "a".repeat(64)));

        db.purge_note(&copy.id).unwrap();
        assert!(db.resolve_attachment_bytes(&att.hash_sha256).is_err());
        assert!(!dir.join("attachments").join(&att.hash_sha256).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_encrypted_note_links_pasted_image() {
        let (dir, db) = temp_db("enc-img");
        let original = note_with_html(&db, "<p></p>");
        let att = db
            .save_attachment_bytes(&original.id, "foto.png", "image/png", b"imagen")
            .unwrap();
        let secret = note_with_html(&db, "<p></p>");
        db.encrypt_note(&secret.id, "clave-segura").unwrap();
        db.update_encrypted_note(UpdateEncryptedNoteInput {
            id: secret.id.clone(),
            folder_id: None,
            title: "Secreta".into(),
            content_html: format!("<img src=\"{}\">", att.asset_url),
            content_plain: String::new(),
            is_pinned: false,
            editor_mode: None,
            plain_language: None,
            password: "clave-segura".into(),
        })
        .unwrap();

        db.purge_note(&original.id).unwrap();
        assert!(db.resolve_attachment_bytes(&att.hash_sha256).is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_template_keeps_images_until_deleted() {
        let (dir, db) = temp_db("tpl-img");
        let original = note_with_html(&db, "<p></p>");
        let att = db
            .save_attachment_bytes(&original.id, "foto.png", "image/png", b"imagen")
            .unwrap();
        let tpl = db
            .create_template(CreateTemplateInput {
                name: "Con imagen".into(),
                description: None,
                category: None,
                content_html: format!("<img src=\"{}\">", att.asset_url),
            })
            .unwrap();

        db.purge_note(&original.id).unwrap();
        assert!(db.resolve_attachment_bytes(&att.hash_sha256).is_ok());

        db.delete_template(&tpl.id).unwrap();
        assert!(db.resolve_attachment_bytes(&att.hash_sha256).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_backfill_links_images_of_existing_notes() {
        let (dir, db) = temp_db("backfill");
        let original = note_with_html(&db, "<p></p>");
        let att = db
            .save_attachment_bytes(&original.id, "foto.png", "image/png", b"imagen")
            .unwrap();
        let copy = note_with_html(&db, &format!("<img src=\"{}\">", att.asset_url));
        // Simulate a copy made by a version that did not link images
        db.conn
            .lock()
            .unwrap()
            .execute("DELETE FROM note_attachments WHERE note_id = ?1", params![copy.id])
            .unwrap();
        drop(db);

        let db = Database::open(&dir.join("test.db")).unwrap();
        db.purge_note(&original.id).unwrap();
        assert!(db.resolve_attachment_bytes(&att.hash_sha256).is_ok());
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Without the search table, the last writes of each operation fail.
    #[test]
    fn test_failed_operations_leave_no_half_written_data() {
        let db = Database::open_in_memory().unwrap();
        let note = note_with_html(&db, "<p>original</p>");
        let snap = db.create_note_snapshot(&note.id, Some("manual".into())).unwrap();
        db.conn.lock().unwrap().execute_batch("DROP TABLE notes_fts").unwrap();

        assert!(db
            .create_note(CreateNoteInput {
                folder_id: None,
                title: Some("Otra".into()),
                content_html: None,
                content_plain: None,
                editor_mode: None,
                plain_language: None,
            })
            .is_err());
        assert!(db.encrypt_note(&note.id, "contraseña larga").is_err());
        assert!(db.delete_note(&note.id).is_err());
        assert!(db.purge_note(&note.id).is_err());
        db.conn
            .lock()
            .unwrap()
            .execute("UPDATE notes SET content_html = '<p>nuevo</p>'", [])
            .unwrap();
        assert!(db.restore_note_snapshot(&snap.id).is_err());

        let notes = db.list_notes(None, None).unwrap();
        assert_eq!(notes.len(), 1);
        assert!(!notes[0].is_encrypted);
        assert_eq!(notes[0].content_html, "<p>nuevo</p>");
        assert_eq!(db.list_note_snapshots(&note.id).unwrap().len(), 1);
    }

    #[test]
    fn test_json_export_can_decrypt_notes() {
        let db = Database::open_in_memory().unwrap();
        let note = note_with_html(&db, "<p>secreto</p>");
        db.encrypt_note(&note.id, "contraseña larga").unwrap();
        let json = serde_json::to_value(db.export_backup_json().unwrap()).unwrap();
        let exported = &json["notes"][0];
        let field = |name: &str| exported[name].as_str().unwrap().to_string();
        let content = crypto::decrypt_note_content(
            "contraseña larga",
            &field("cryptoSalt"),
            &field("cryptoNonce"),
            &field("contentHtml"),
        )
        .unwrap();
        assert_eq!(content.html, "<p>secreto</p>");
    }

    #[test]
    fn test_welcome_note_is_only_added_to_a_new_database() {
        let dir = std::env::temp_dir().join(format!("minerva-seed-{}", Uuid::new_v4()));
        let path = dir.join("test.db");
        let db = Database::open(&path).unwrap();
        for folder in db.list_folders().unwrap() {
            db.delete_folder(&folder.id).unwrap();
        }
        assert_eq!(db.list_notes(None, None).unwrap().len(), 1);
        drop(db);
        let db = Database::open(&path).unwrap();
        assert_eq!(db.list_notes(None, None).unwrap().len(), 1);
        assert!(db.list_folders().unwrap().is_empty());
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Files of the database that contain `text`, ignoring case.
    fn files_with(dir: &Path, text: &str) -> Vec<String> {
        std::fs::read_dir(dir)
            .unwrap()
            .flatten()
            .filter(|e| e.path().is_file())
            .filter(|e| {
                let bytes = std::fs::read(e.path()).unwrap().to_ascii_lowercase();
                bytes.windows(text.len()).any(|w| w == text.as_bytes())
            })
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect()
    }

    fn comment_on(db: &Database, note_id: &str, body: &str) -> NoteComment {
        db.create_note_comment(CreateCommentInput {
            note_id: note_id.into(),
            anchor_id: "a".into(),
            quote: "Zanahoria citada".into(),
            body: body.into(),
        })
        .unwrap()
    }

    #[test]
    fn test_encrypting_leaves_no_readable_text_in_the_files() {
        let (dir, db) = temp_db("restos");
        // As in v2.1: what is deleted stays in the file until something overwrites it
        db.conn.lock().unwrap().execute_batch("PRAGMA secure_delete = OFF").unwrap();
        for i in 0..40 {
            note_with_html(&db, &format!("<p>relleno {i} {}</p>", "texto ".repeat(200)));
        }
        let note = note_with_html(&db, "<p>zanahoria</p>");
        for i in 0..5 {
            db.update_note(UpdateNoteInput {
                id: note.id.clone(),
                folder_id: None,
                title: "Título".into(),
                content_html: format!("<p>zanahoria {i} {}</p>", "zanahoria ".repeat(900)),
                content_plain: format!("zanahoria {i} {}", "zanahoria ".repeat(900)),
                is_pinned: false,
                editor_mode: None,
                plain_language: None,
                is_locked: None,
            })
            .unwrap();
            db.create_note_snapshot(&note.id, Some("manual".into())).unwrap();
        }
        comment_on(&db, &note.id, "zanahoria comentada");
        assert!(!files_with(&dir, "zanahoria").is_empty());

        db.encrypt_note(&note.id, "contraseña larga").unwrap();
        db.finish_plaintext_cleanup().unwrap();
        assert_eq!(files_with(&dir, "zanahoria"), Vec::<String>::new());
        // Editing it later must not bring the text back either
        db.update_encrypted_note(UpdateEncryptedNoteInput {
            id: note.id.clone(),
            password: "contraseña larga".into(),
            folder_id: None,
            title: "Título".into(),
            content_html: "<p>zanahoria nueva</p>".into(),
            content_plain: "zanahoria nueva".into(),
            is_pinned: false,
            editor_mode: None,
            plain_language: None,
        })
        .unwrap();
        let content = db.decrypt_note_view(&note.id, "contraseña larga").unwrap();
        assert_eq!(content.html, "<p>zanahoria nueva</p>");
        assert_eq!(content.comments[0].body, "zanahoria comentada");
        assert_eq!(files_with(&dir, "zanahoria"), Vec::<String>::new());
        drop(db);
        assert_eq!(files_with(&dir, "zanahoria"), Vec::<String>::new());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_notes_encrypted_by_earlier_versions_are_cleaned() {
        let (dir, db) = temp_db("restos-v2");
        let note = note_with_html(&db, "<p>nabo</p>");
        db.create_note_snapshot(&note.id, Some("manual".into())).unwrap();
        db.encrypt_note(&note.id, "contraseña larga").unwrap();
        {
            // State left by v2.1: readable comment, nothing pending, and deleted text in the file
            let conn = db.conn.lock().unwrap();
            conn.execute_batch(
                "PRAGMA secure_delete = OFF;
                 DELETE FROM settings;
                 INSERT INTO note_comments (id, note_id, quote, body, created_at, updated_at)
                 SELECT 'c1', id, 'cita nabo', 'nabo comentado', 'x', 'x' FROM notes;
                 CREATE TABLE sobra (t TEXT);
                 INSERT INTO sobra VALUES ('zanahoria');
                 DROP TABLE sobra;
                 INSERT INTO notes_fts (notes_fts, rank) VALUES ('secure-delete', 0);
                 PRAGMA user_version = 2;",
            )
            .unwrap();
        }
        drop(db);
        assert!(!files_with(&dir, "zanahoria").is_empty());

        let db = Database::open(&dir.join("test.db")).unwrap();
        db.finish_plaintext_cleanup().unwrap();
        assert!(files_with(&dir, "zanahoria").is_empty());
        assert!(!files_with(&dir, "nabo").is_empty());

        assert!(db.decrypt_note_view(&note.id, "otra contraseña").is_err());
        assert_eq!(db.list_note_comments(&note.id).unwrap().len(), 1);
        for _ in 0..2 {
            let content = db.decrypt_note_view(&note.id, "contraseña larga").unwrap();
            assert_eq!(content.comments.len(), 1);
            assert_eq!(content.comments[0].body, "nabo comentado");
        }
        assert!(db.list_note_comments(&note.id).unwrap().is_empty());
        assert!(files_with(&dir, "nabo").is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_comments_survive_encryption_and_duplicates() {
        let db = Database::open_in_memory().unwrap();
        let note = note_with_html(&db, "<p>x</p>");
        let comment = comment_on(&db, &note.id, "uno");
        let html = format!(r#"<p><span data-comment-id="{}">x</span></p>"#, comment.id);
        db.conn
            .lock()
            .unwrap()
            .execute("UPDATE notes SET content_html = ?1", params![html])
            .unwrap();
        let pass = "contraseña larga";
        assert!(db.encrypt_note(&note.id, "contraseñ").is_err());
        db.encrypt_note(&note.id, pass).unwrap();
        assert!(db
            .create_note_comment(CreateCommentInput {
                note_id: note.id.clone(),
                anchor_id: String::new(),
                quote: String::new(),
                body: "en claro".into(),
            })
            .is_err());

        let mut comments = db.decrypt_note_view(&note.id, pass).unwrap().comments;
        comments[0].resolved = true;
        assert!(db.save_encrypted_comments(&note.id, "otra contraseña", comments.clone()).is_err());
        db.save_encrypted_comments(&note.id, pass, comments).unwrap();

        let copy = db.duplicate_encrypted_note(&note.id).unwrap();
        assert!(copy.is_encrypted);
        for id in [&note.id, &copy.id] {
            let open = db.remove_note_encryption(id, pass).unwrap();
            let comments = db.list_note_comments(id).unwrap();
            assert_eq!(comments.len(), 1);
            assert!(comments[0].resolved);
            assert!(open.content_html.contains(&comments[0].id));
        }
    }

    /// The erasing index is a newer feature of SQLite: checks that it stays consistent.
    #[test]
    fn test_search_index_stays_consistent() {
        let (dir, db) = temp_db("indice");
        let words = ["casa", "perro", "árbol", "cielo", "mar", "sol", "luna"];
        let mut ids = Vec::new();
        for i in 0..400usize {
            let text = format!("{} {} n{i}", words[i % 7], words[(i * 3) % 7]).repeat(1 + i % 20);
            ids.push(note_with_html(&db, "<p>a</p>").id);
            let id = ids[(i * 7) % ids.len()].clone();
            if i % 5 == 0 {
                db.delete_note(&id).unwrap();
            } else {
                db.update_note(UpdateNoteInput {
                    id,
                    folder_id: None,
                    title: words[i % 7].into(),
                    content_html: "<p>a</p>".into(),
                    content_plain: text,
                    is_pinned: false,
                    editor_mode: None,
                    plain_language: None,
                    is_locked: None,
                })
                .unwrap();
            }
        }
        db.conn
            .lock()
            .unwrap()
            .execute("INSERT INTO notes_fts (notes_fts) VALUES ('integrity-check')", [])
            .unwrap();
        assert!(!db.search_notes_global("perro").unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn add(db: &Database, title: &str, html: &str, plain: &str) -> Note {
        db.create_note(CreateNoteInput {
            folder_id: None,
            title: Some(title.into()),
            content_html: Some(html.into()),
            content_plain: Some(plain.into()),
            editor_mode: None,
            plain_language: None,
        })
        .unwrap()
    }

    #[test]
    fn summaries_describe_the_note_and_reveal_nothing_encrypted() {
        let db = Database::open_in_memory().unwrap();
        let text = format!("  Primera\n\nlínea #Casa {}", "ñ".repeat(200));
        let tasks = r#"<ul data-type="taskList"><li data-type="taskItem">x</li></ul>"#;
        let note = add(&db, "Compra #urgente", tasks, &text);

        let summary = db.list_note_summaries(None, Some("urgente")).unwrap().remove(0);
        assert_eq!(summary.id, note.id);
        assert!(summary.excerpt.starts_with("Primera línea #Casa ñ"));
        assert_eq!(summary.excerpt.chars().count(), EXCERPT_CHARS);
        assert_eq!(summary.tags, ["urgente", "casa"]);
        assert!(summary.has_tasks);

        db.encrypt_note(&note.id, "contraseña-larga").unwrap();
        let summary = db.list_note_summaries(None, None).unwrap().remove(0);
        assert!(summary.is_encrypted && !summary.has_tasks);
        assert!(summary.excerpt.is_empty() && summary.tags.is_empty());
    }

    #[test]
    fn backlinks_come_from_active_notes() {
        let db = Database::open_in_memory().unwrap();
        let target = add(&db, "Destino", "<p></p>", "");
        let link = format!(r#"<a href="minerva-note://{}">[[Destino]]</a>"#, target.id);
        let source = add(&db, "Origen", &link, "[[Destino]]");
        let trashed = add(&db, "Borrada", &link, "[[Destino]]");
        db.delete_note(&trashed.id).unwrap();

        let links = db.list_backlinks(&target.id).unwrap();
        assert_eq!(links, [NoteLink { id: source.id, title: "Origen".into() }]);
    }

    #[test]
    fn copying_the_database_does_not_block_it() {
        let (dir, db) = temp_db("copy");
        add(&db, "Guardada", "<p>x</p>", "x");
        let target = dir.join("copia.db");
        let in_use = db.conn.lock().unwrap();
        db.copy_to(&target).unwrap();
        drop(in_use);
        let copy = Database::open_without_seed(&target).unwrap();
        assert_eq!(copy.list_notes(None, None).unwrap().len(), 1);
        drop((db, copy));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
