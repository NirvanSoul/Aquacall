//! Local SQLite store (demo). Domain objects are stored as JSON documents
//! with a few indexed columns. Published versions are insert-only.

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Serialize, de::DeserializeOwned};
use std::path::Path;
use std::sync::Mutex;

pub struct Db {
    conn: Mutex<Connection>,
}

const SCHEMA: &str = r#"
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS recordings (
  id TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  doc TEXT NOT NULL,
  peaks TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS analyses (
  id TEXT PRIMARY KEY,
  recording_id TEXT NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  doc TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audits (
  id TEXT PRIMARY KEY,
  recording_id TEXT NOT NULL REFERENCES recordings(id),
  agent_name TEXT NOT NULL,
  doc TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_versions (
  audit_id TEXT NOT NULL REFERENCES audits(id),
  version INTEGER NOT NULL CHECK (version >= 1),
  snapshot TEXT NOT NULL,
  snapshot_sha256 TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (audit_id, version)
);
CREATE TRIGGER IF NOT EXISTS audit_versions_immutable
BEFORE UPDATE ON audit_versions
BEGIN SELECT RAISE(ABORT, 'published versions are immutable'); END;
CREATE TABLE IF NOT EXISTS acknowledgements (
  audit_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  actor TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (audit_id, version, actor),
  FOREIGN KEY (audit_id, version) REFERENCES audit_versions(audit_id, version)
);
CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  audit_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  version INTEGER,
  at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  doc TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
"#;

impl Db {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        let conn = Connection::open(path)?;
        conn.execute_batch(SCHEMA)?;
        let mut conn = conn;
        crate::templates::drop_untouched_starter(&mut conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn with<T>(
        &self,
        f: impl FnOnce(&mut Connection) -> rusqlite::Result<T>,
    ) -> rusqlite::Result<T> {
        let mut c = self.conn.lock().expect("db mutex poisoned");
        f(&mut c)
    }

    pub fn next_counter(&self, name: &str) -> rusqlite::Result<i64> {
        self.with(|c| {
            c.execute(
                "INSERT INTO counters(name, value) VALUES (?1, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1",
                params![name],
            )?;
            c.query_row("SELECT value FROM counters WHERE name = ?1", params![name], |r| r.get(0))
        })
    }

    pub fn get_doc<T: DeserializeOwned>(
        &self,
        table: &str,
        id: &str,
    ) -> rusqlite::Result<Option<T>> {
        let sql = format!("SELECT doc FROM {table} WHERE id = ?1");
        let raw: Option<String> =
            self.with(|c| c.query_row(&sql, params![id], |r| r.get(0)).optional())?;
        Ok(raw.map(|s| serde_json::from_str(&s).expect("stored document must deserialize")))
    }

    pub fn list_docs<T: DeserializeOwned>(&self, sql: &str) -> rusqlite::Result<Vec<T>> {
        self.with(|c| {
            let mut st = c.prepare(sql)?;
            let rows = st.query_map([], |r| r.get::<_, String>(0))?;
            rows.map(|r| {
                r.map(|s| serde_json::from_str(&s).expect("stored document must deserialize"))
            })
            .collect()
        })
    }
}

pub fn to_json<T: Serialize>(v: &T) -> String {
    serde_json::to_string(v).expect("serializable")
}
