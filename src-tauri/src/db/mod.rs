pub mod models;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::{Datelike, Duration, Local, NaiveDate, NaiveDateTime};
use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use self::models::{
    AppSettings, BackupSnapshot, CreateEventInput, CreateNoteInput, CreateTemplateInput, DataInfo,
    Folder, Note, NoteSnapshot, NoteTemplate, ReminderEvent, UpdateEventInput, UpdateNoteInput,
    WindowGeometry,
};

pub const DATETIME_FMT: &str = "%Y-%m-%dT%H:%M:%S";
/// Local hour (09:00) used as the base reminder time for all-day events.
pub const ALL_DAY_ALERT_HOUR: u32 = 9;

pub fn now_local_str() -> String {
    Local::now().format(DATETIME_FMT).to_string()
}

pub fn parse_local_dt(s: &str) -> Option<NaiveDateTime> {
    NaiveDateTime::parse_from_str(s, DATETIME_FMT)
        .or_else(|_| NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M"))
        .ok()
}

pub fn advance_datetime(dt: NaiveDateTime, rule: &str) -> Option<NaiveDateTime> {
    match rule {
        "DAILY" => Some(dt + Duration::days(1)),
        "WEEKLY" => Some(dt + Duration::days(7)),
        "MONTHLY" => {
            let (mut year, mut month) = (dt.year(), dt.month());
            if month == 12 {
                year += 1;
                month = 1;
            } else {
                month += 1;
            }
            let day = dt.day();
            let target_date = NaiveDate::from_ymd_opt(year, month, day)
                .or_else(|| NaiveDate::from_ymd_opt(year, month, 30))
                .or_else(|| NaiveDate::from_ymd_opt(year, month, 29))
                .or_else(|| NaiveDate::from_ymd_opt(year, month, 28))?;
            Some(target_date.and_time(dt.time()))
        }
        _ => None,
    }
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
        let conn = Connection::open(path)
            .map_err(|e| format!("No se pudo abrir la base de datos SQLite: {e}"))?;
        let db = Self {
            conn: Mutex::new(conn),
            db_path: Some(path.to_path_buf()),
        };
        db.init_schema()?;
        db.seed_if_empty()?;
        Ok(db)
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

    fn init_schema(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS folders (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                color TEXT NOT NULL DEFAULT '#2563EB',
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS notes (
                id TEXT PRIMARY KEY,
                folder_id TEXT,
                title TEXT NOT NULL,
                content_html TEXT NOT NULL,
                content_plain TEXT NOT NULL,
                is_pinned INTEGER NOT NULL DEFAULT 0,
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
            ",
        )
        .map_err(|e| format!("Error inicializando esquema SQLite: {e}"))?;

        self.seed_builtin_templates_locked(&conn)?;

        // Idempotent migration for v1.0 databases missing `notes.deleted_at`
        let has_deleted_at: bool = {
            let mut stmt = conn
                .prepare("PRAGMA table_info(notes)")
                .map_err(|e| e.to_string())?;
            let cols: Vec<String> = stmt
                .query_map([], |row| row.get::<_, String>(1))
                .map_err(|e| e.to_string())?
                .flatten()
                .collect();
            cols.iter().any(|c| c == "deleted_at")
        };

        if !has_deleted_at {
            conn.execute("ALTER TABLE notes ADD COLUMN deleted_at TEXT", [])
                .map_err(|e| format!("Error migrando columna notes.deleted_at: {e}"))?;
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

    fn seed_if_empty(&self) -> Result<(), String> {
        let folder_count: i64 = {
            let conn = self.conn.lock().map_err(|e| e.to_string())?;
            conn.query_row("SELECT COUNT(*) FROM folders", [], |row| row.get(0))
                .map_err(|e| e.to_string())?
        };

        if folder_count == 0 {
            let personal = self.create_folder("Personal".into(), "#2563EB".into())?;
            let _trabajo = self.create_folder("Trabajo".into(), "#059669".into())?;
            let _ideas = self.create_folder("Ideas".into(), "#D97706".into())?;

            let welcome_html = r#"<h1>Bienvenido a Minerva</h1><p>Tu espacio minimalista y ligero para <strong>escribir notas con formato profesional</strong> y <em>organizar recordatorios</em> con calendario y alertas nativas.</p><h2>Novedades que puedes probar ahora</h2><ul><li><p>Escribe <code>/</code> en una línea vacía para insertar encabezados, listas, tablas, citas o bloques de código con resaltado.</p></li><li><p>Organiza con carpetas, usa <code>#etiquetas</code> (como #guia) y conecta ideas con enlaces internos <code>[[Nota]]</code>.</p></li><li><p>Exporta tus notas a <strong>Word (.docx)</strong>, <strong>LibreOffice (.odt)</strong>, <strong>PDF</strong>, <strong>Markdown</strong>, <strong>HTML</strong> o <strong>TXT</strong> directamente a <code>Documentos\Minerva</code>, o importa documentos existentes.</p></li><li><p>Crea notas desde <strong>Plantillas</strong>, consulta el <strong>Esquema</strong> o recupera cambios anteriores en el <strong>Historial de versiones</strong>.</p></li></ul><ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Instalar Minerva con motor nativo Rust</p></div></li><li data-checked="false" data-type="taskItem"><label><input type="checkbox"><span></span></label><div><p>Haz clic en el icono de calendario a la derecha para agendar esta tarea</p></div></li></ul><p>Pulsa <code>F1</code> en cualquier momento para ver todos los atajos de teclado.</p>"#.to_string();
            let welcome_plain = "Bienvenido a Minerva. Tu espacio minimalista y ligero para escribir notas con formato profesional y organizar recordatorios con calendario y alertas nativas. #guia".to_string();

            let note = self.create_note(CreateNoteInput {
                folder_id: Some(personal.id),
                title: Some("Guía rápida de Minerva".into()),
                content_html: Some(welcome_html),
                content_plain: Some(welcome_plain),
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
        }
        Ok(())
    }

    // ==================== FOLDERS ====================

    pub fn list_folders(&self) -> Result<Vec<Folder>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, color, sort_order, created_at FROM folders ORDER BY sort_order ASC, name ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(Folder {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    color: row.get(2)?,
                    sort_order: row.get(3)?,
                    created_at: row.get(4)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn create_folder(&self, name: String, color: String) -> Result<Folder, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("El nombre de la carpeta no puede estar vacío".into());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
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
            created_at: now_local_str(),
        };
        conn.execute(
            "INSERT INTO folders (id, name, color, sort_order, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                folder.id,
                folder.name,
                folder.color,
                folder.sort_order,
                folder.created_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(folder)
    }

    pub fn update_folder(&self, id: &str, name: String, color: String) -> Result<Folder, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("El nombre de la carpeta no puede estar vacío".into());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let affected = conn
            .execute(
                "UPDATE folders SET name = ?1, color = ?2 WHERE id = ?3",
                params![trimmed, color, id],
            )
            .map_err(|e| e.to_string())?;
        if affected == 0 {
            return Err("La carpeta no existe".into());
        }
        conn.query_row(
            "SELECT id, name, color, sort_order, created_at FROM folders WHERE id = ?1",
            params![id],
            |row| {
                Ok(Folder {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    color: row.get(2)?,
                    sort_order: row.get(3)?,
                    created_at: row.get(4)?,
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

    pub fn list_notes(
        &self,
        folder_id: Option<&str>,
        search_query: Option<&str>,
    ) -> Result<Vec<Note>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let query_trimmed = search_query.map(str::trim).filter(|s| !s.is_empty());

        if let Some(q) = query_trimmed {
            let fts_query = build_fts_query(q);
            let sql = if folder_id.is_some() {
                "SELECT n.id, n.folder_id, n.title, n.content_html, n.content_plain, n.is_pinned, n.deleted_at, n.created_at, n.updated_at
                 FROM notes n
                 INNER JOIN notes_fts f ON f.note_id = n.id
                 WHERE notes_fts MATCH ?1 AND n.deleted_at IS NULL AND n.folder_id = ?2
                 ORDER BY n.is_pinned DESC, n.updated_at DESC"
            } else {
                "SELECT n.id, n.folder_id, n.title, n.content_html, n.content_plain, n.is_pinned, n.deleted_at, n.created_at, n.updated_at
                 FROM notes n
                 INNER JOIN notes_fts f ON f.note_id = n.id
                 WHERE notes_fts MATCH ?1 AND n.deleted_at IS NULL
                 ORDER BY n.is_pinned DESC, n.updated_at DESC"
            };
            let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
            let rows = if let Some(fid) = folder_id {
                stmt.query_map(params![fts_query, fid], map_note)
                    .map_err(|e| e.to_string())?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|e| e.to_string())?
            } else {
                stmt.query_map(params![fts_query], map_note)
                    .map_err(|e| e.to_string())?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|e| e.to_string())?
            };
            return Ok(rows);
        }

        let sql = if folder_id.is_some() {
            "SELECT id, folder_id, title, content_html, content_plain, is_pinned, deleted_at, created_at, updated_at
             FROM notes WHERE deleted_at IS NULL AND folder_id = ?1
             ORDER BY is_pinned DESC, updated_at DESC"
        } else {
            "SELECT id, folder_id, title, content_html, content_plain, is_pinned, deleted_at, created_at, updated_at
             FROM notes WHERE deleted_at IS NULL
             ORDER BY is_pinned DESC, updated_at DESC"
        };
        let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
        let rows = if let Some(fid) = folder_id {
            stmt.query_map(params![fid], map_note)
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        } else {
            stmt.query_map([], map_note)
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };
        Ok(rows)
    }

    pub fn list_trashed_notes(&self) -> Result<Vec<Note>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, folder_id, title, content_html, content_plain, is_pinned, deleted_at, created_at, updated_at
                 FROM notes WHERE deleted_at IS NOT NULL
                 ORDER BY deleted_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], map_note)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn get_note(&self, id: &str) -> Result<Option<Note>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT id, folder_id, title, content_html, content_plain, is_pinned, deleted_at, created_at, updated_at FROM notes WHERE id = ?1",
            params![id],
            map_note,
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    pub fn create_note(&self, input: CreateNoteInput) -> Result<Note, String> {
        let now = now_local_str();
        let note = Note {
            id: Uuid::new_v4().to_string(),
            folder_id: input.folder_id,
            title: input.title.unwrap_or_else(|| "Sin título".into()),
            content_html: input.content_html.unwrap_or_else(|| "<p></p>".into()),
            content_plain: input.content_plain.unwrap_or_default(),
            is_pinned: false,
            deleted_at: None,
            created_at: now.clone(),
            updated_at: now,
        };
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO notes (id, folder_id, title, content_html, content_plain, is_pinned, deleted_at, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 0, NULL, ?6, ?7)",
            params![
                note.id,
                note.folder_id,
                note.title,
                note.content_html,
                note.content_plain,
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

        Ok(note)
    }

    pub fn update_note(&self, input: UpdateNoteInput) -> Result<Note, String> {
        let now = now_local_str();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE notes SET folder_id = ?1, title = ?2, content_html = ?3, content_plain = ?4, is_pinned = ?5, updated_at = ?6
             WHERE id = ?7",
            params![
                input.folder_id,
                input.title,
                input.content_html,
                input.content_plain,
                if input.is_pinned { 1 } else { 0 },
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

        conn.query_row(
            "SELECT id, folder_id, title, content_html, content_plain, is_pinned, deleted_at, created_at, updated_at FROM notes WHERE id = ?1",
            params![input.id],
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
            "SELECT id, folder_id, title, content_html, content_plain, is_pinned, deleted_at, created_at, updated_at FROM notes WHERE id = ?1",
            params![id],
            map_note,
        )
        .map_err(|e| e.to_string())
    }

    /// Soft-deletes a note (moves it to Trash) and removes it from FTS search index.
    pub fn delete_note(&self, id: &str) -> Result<(), String> {
        let now = now_local_str();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE notes SET deleted_at = ?1, is_pinned = 0 WHERE id = ?2",
            params![now, id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Restores a note from Trash and re-indexes it in FTS5.
    pub fn restore_note(&self, id: &str) -> Result<Note, String> {
        let now = now_local_str();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE notes SET deleted_at = NULL, updated_at = ?1 WHERE id = ?2",
            params![now, id],
        )
        .map_err(|e| e.to_string())?;

        let note = conn
            .query_row(
                "SELECT id, folder_id, title, content_html, content_plain, is_pinned, deleted_at, created_at, updated_at FROM notes WHERE id = ?1",
                params![id],
                map_note,
            )
            .map_err(|e| e.to_string())?;

        conn.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO notes_fts (note_id, title, content_plain) VALUES (?1, ?2, ?3)",
            params![note.id, note.title, note.content_plain],
        )
        .map_err(|e| e.to_string())?;

        Ok(note)
    }

    /// Permanently removes a single note from SQLite.
    pub fn purge_note(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM notes WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Permanently deletes all notes currently in Trash.
    pub fn empty_trash(&self) -> Result<usize, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "DELETE FROM notes_fts WHERE note_id IN (SELECT id FROM notes WHERE deleted_at IS NOT NULL)",
            [],
        )
        .map_err(|e| e.to_string())?;
        let deleted = conn
            .execute("DELETE FROM notes WHERE deleted_at IS NOT NULL", [])
            .map_err(|e| e.to_string())?;
        Ok(deleted)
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
                                last_notified_at, linked_note_id, created_at, updated_at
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
                                last_notified_at, linked_note_id, created_at, updated_at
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
        };
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO events (
                id, title, description, start_at, end_at, all_day, color, category,
                recurrence_rule, remind_before_minutes, status, snooze_until,
                last_notified_at, linked_note_id, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL, NULL, ?12, ?13, ?14)",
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
                ev.updated_at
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
        let old: Option<(String, i64, bool)> = conn
            .query_row(
                "SELECT start_at, remind_before_minutes, all_day FROM events WHERE id = ?1",
                params![input.id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get::<_, i64>(2)? != 0)),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        let reset_notif = match old {
            Some((old_start, old_remind, old_all_day)) => {
                old_start != start_norm
                    || old_remind != input.remind_before_minutes
                    || old_all_day != input.all_day
            }
            None => false,
        };

        if reset_notif {
            conn.execute(
                "UPDATE events SET
                    title = ?1, description = ?2, start_at = ?3, end_at = ?4, all_day = ?5,
                    color = ?6, category = ?7, recurrence_rule = ?8, remind_before_minutes = ?9,
                    status = ?10, linked_note_id = ?11, updated_at = ?12,
                    last_notified_at = NULL, snooze_until = NULL
                 WHERE id = ?13",
                params![
                    title,
                    input.description,
                    start_norm,
                    end_norm,
                    if input.all_day { 1 } else { 0 },
                    input.color,
                    input.category,
                    input.recurrence_rule,
                    input.remind_before_minutes,
                    input.status,
                    linked,
                    now,
                    input.id
                ],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
                "UPDATE events SET
                    title = ?1, description = ?2, start_at = ?3, end_at = ?4, all_day = ?5,
                    color = ?6, category = ?7, recurrence_rule = ?8, remind_before_minutes = ?9,
                    status = ?10, linked_note_id = ?11, updated_at = ?12
                 WHERE id = ?13",
                params![
                    title,
                    input.description,
                    start_norm,
                    end_norm,
                    if input.all_day { 1 } else { 0 },
                    input.color,
                    input.category,
                    input.recurrence_rule,
                    input.remind_before_minutes,
                    input.status,
                    linked,
                    now,
                    input.id
                ],
            )
            .map_err(|e| e.to_string())?;
        }

        conn.query_row(
            "SELECT id, title, description, start_at, end_at, all_day, color, category,
                    recurrence_rule, remind_before_minutes, status, snooze_until,
                    last_notified_at, linked_note_id, created_at, updated_at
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

    pub fn complete_event(&self, id: &str) -> Result<ReminderEvent, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let ev: ReminderEvent = conn
            .query_row(
                "SELECT id, title, description, start_at, end_at, all_day, color, category,
                        recurrence_rule, remind_before_minutes, status, snooze_until,
                        last_notified_at, linked_note_id, created_at, updated_at
                 FROM events WHERE id = ?1",
                params![id],
                map_event,
            )
            .map_err(|e| e.to_string())?;

        let now = now_local_str();
        if ev.recurrence_rule != "NONE" {
            if let (Some(s), Some(e)) = (parse_local_dt(&ev.start_at), parse_local_dt(&ev.end_at)) {
                if let (Some(ns), Some(ne)) = (
                    advance_datetime(s, &ev.recurrence_rule),
                    advance_datetime(e, &ev.recurrence_rule),
                ) {
                    let ns_str = ns.format(DATETIME_FMT).to_string();
                    let ne_str = ne.format(DATETIME_FMT).to_string();
                    conn.execute(
                        "UPDATE events SET start_at = ?1, end_at = ?2, status = 'PENDING',
                                snooze_until = NULL, last_notified_at = NULL, updated_at = ?3
                         WHERE id = ?4",
                        params![ns_str, ne_str, now, id],
                    )
                    .map_err(|e| e.to_string())?;
                }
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
                    last_notified_at, linked_note_id, created_at, updated_at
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
                    last_notified_at, linked_note_id, created_at, updated_at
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
                        last_notified_at, linked_note_id, created_at, updated_at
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
            if is_reminder_due(&ev, now) {
                conn.execute(
                    "UPDATE events SET last_notified_at = ?1, snooze_until = NULL, status = 'PENDING' WHERE id = ?2",
                    params![now_str, ev.id],
                )
                .map_err(|e| e.to_string())?;
                ev.last_notified_at = Some(now_str.clone());
                ev.snooze_until = None;
                ev.status = "PENDING".into();
                due.push(ev);
            }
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
        settings.export_dir = settings
            .export_dir
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let conn = self.conn.lock().map_err(|e| e.to_string())?;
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
        ];
        for (k, v) in pairs {
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![k, v],
            )
            .map_err(|e| e.to_string())?;
        }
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
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let note = conn
            .query_row(
                "SELECT id, folder_id, title, content_html, content_plain, is_pinned, deleted_at, created_at, updated_at
                 FROM notes WHERE id = ?1",
                params![note_id],
                map_note,
            )
            .optional()
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "La nota no existe".to_string())?;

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

        Ok(snap)
    }

    pub fn restore_note_snapshot(&self, snapshot_id: &str) -> Result<Note, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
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
                "SELECT id, folder_id, title, content_html, content_plain, is_pinned, deleted_at, created_at, updated_at
                 FROM notes WHERE id = ?1",
                params![snap.note_id],
                map_note,
            )
            .optional()
            .map_err(|e| e.to_string())?
        {
            if current.title != snap.title || current.content_html != snap.content_html {
                let wc = current.content_plain.split_whitespace().count() as i64;
                let _ = conn.execute(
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
                );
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

        conn.query_row(
            "SELECT id, folder_id, title, content_html, content_plain, is_pinned, deleted_at, created_at, updated_at
             FROM notes WHERE id = ?1",
            params![snap.note_id],
            map_note,
        )
        .map_err(|e| e.to_string())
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
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let affected = conn
            .execute(
                "DELETE FROM note_templates WHERE id = ?1 AND is_builtin = 0",
                params![id],
            )
            .map_err(|e| e.to_string())?;
        if affected == 0 {
            return Err("No se puede eliminar una plantilla integrada".into());
        }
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
                    "SELECT id, folder_id, title, content_html, content_plain, is_pinned, deleted_at, created_at, updated_at
                     FROM notes ORDER BY updated_at DESC",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], map_note)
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
    pub fn create_sqlite_backup(&self) -> Result<String, String> {
        let Some(dir) = self.data_dir() else {
            return Err("No hay ruta física de base de datos disponible".into());
        };
        let backups_dir = dir.join("backups");
        std::fs::create_dir_all(&backups_dir)
            .map_err(|e| format!("No se pudo crear la carpeta de respaldos: {e}"))?;

        let stamp = Local::now().format("%Y%m%d-%H%M%S").to_string();
        let target = backups_dir.join(format!("minerva-backup-{stamp}.db"));
        let target_str = target.to_string_lossy().to_string();

        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("VACUUM INTO ?1", params![target_str])
            .map_err(|e| format!("Error creando copia de seguridad SQLite: {e}"))?;

        Ok(target_str)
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

pub fn is_reminder_due(ev: &ReminderEvent, now: NaiveDateTime) -> bool {
    if ev.remind_before_minutes < 0 || ev.status == "COMPLETED" {
        return false;
    }

    if ev.status == "SNOOZED" {
        if let Some(snooze_str) = &ev.snooze_until {
            if let Some(snooze_dt) = parse_local_dt(snooze_str) {
                return snooze_dt <= now;
            }
        }
        return false;
    }

    if ev.last_notified_at.is_some() {
        return false;
    }

    let Some(raw_start_dt) = parse_local_dt(&ev.start_at) else {
        return false;
    };

    // For all-day events, anchor alerts to 09:00 local time instead of 00:00 midnight
    let effective_start_dt = if ev.all_day {
        raw_start_dt
            .date()
            .and_hms_opt(ALL_DAY_ALERT_HOUR, 0, 0)
            .unwrap_or(raw_start_dt)
    } else {
        raw_start_dt
    };

    let trigger_dt = effective_start_dt - Duration::minutes(ev.remind_before_minutes);

    now >= trigger_dt && now <= effective_start_dt + Duration::hours(24)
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

fn map_note(row: &rusqlite::Row<'_>) -> rusqlite::Result<Note> {
    Ok(Note {
        id: row.get(0)?,
        folder_id: row.get(1)?,
        title: row.get(2)?,
        content_html: row.get(3)?,
        content_plain: row.get(4)?,
        is_pinned: row.get::<_, i64>(5)? != 0,
        deleted_at: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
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
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_notes_crud_fts_and_trash_lifecycle() {
        let db = Database::open_in_memory().unwrap();
        let folder = db.create_folder("Trabajo".into(), "#059669".into()).unwrap();
        let renamed = db
            .update_folder(&folder.id, "Proyectos".into(), "#2563EB".into())
            .unwrap();
        assert_eq!(renamed.name, "Proyectos");
        assert_eq!(renamed.color, "#2563EB");

        let note = db
            .create_note(CreateNoteInput {
                folder_id: Some(folder.id.clone()),
                title: Some("Plan de arquitectura Rust".into()),
                content_html: Some("<p>Usar <strong>Tauri</strong> con SQLite</p>".into()),
                content_plain: Some("Usar Tauri con SQLite".into()),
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
        let advanced = db.complete_event(&rec.id).unwrap();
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
            })
            .unwrap();
        let loaded = db.get_settings().unwrap();
        assert_eq!(loaded.export_dir, updated.export_dir);
        assert!(!loaded.spellcheck_enabled);
        assert_eq!(loaded.editor_zoom, 125);
        assert_eq!(loaded.editor_width_mode, "full");
    }
}
