//! Penyimpanan lokal klien (cache + outbox) di SQLite: `<data>/client-store.db`.
//!
//! Dipakai WebView lewat perintah bertipe saja (tanpa SQL mentah dari UI;
//! `sql:allow-execute` tetap dicabut, plugin SQL dihapus):
//! - `local_store_load_all`   → semua pasangan kunci→nilai (dibaca sekali saat boot)
//! - `local_store_write_batch` → tulis/hapus beberapa kunci dalam SATU transaksi
//! - `local_store_status` / `local_store_mark_migrated` → status migrasi sekali jalan
//!
//! Ketahanan: WAL + `synchronous=FULL` → transaksi yang sudah dikonfirmasi ke
//! UI tetap ada walau aplikasi dimatikan paksa / listrik padam (fsync per commit).

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

/// Hanya kunci aplikasi; batas ukuran mencegah penyalahgunaan dari WebView.
const KEY_PREFIX: &str = "starter.";
const MAX_KEY_LEN: usize = 200;
const MAX_VALUE_BYTES: usize = 64 * 1024 * 1024;
const MAX_BATCH: usize = 5000;
const ALLOWED_MIGRATION_SOURCES: [&str; 2] = ["indexeddb+localstorage", "fresh"];

pub(crate) struct LocalStore {
    conn: Mutex<Option<Connection>>,
    path_override: Option<PathBuf>,
}

impl LocalStore {
    pub(crate) fn new() -> Self {
        Self { conn: Mutex::new(None), path_override: None }
    }

    #[cfg(test)]
    fn at(path: PathBuf) -> Self {
        Self { conn: Mutex::new(None), path_override: Some(path) }
    }

    fn path(&self) -> Result<PathBuf, String> {
        if let Some(p) = &self.path_override {
            return Ok(p.clone());
        }
        if let Ok(custom) = std::env::var("KIT_CLIENT_STORE_DB") {
            let trimmed = custom.trim();
            if !trimmed.is_empty() {
                return Ok(PathBuf::from(trimmed));
            }
        }
        Ok(crate::db_backup::data_dir()?.join("client-store.db"))
    }

    fn with_conn<T>(&self, f: impl FnOnce(&mut Connection) -> Result<T, String>) -> Result<T, String> {
        let mut guard = self.conn.lock().map_err(|_| "local store terkunci".to_string())?;
        if guard.is_none() {
            *guard = Some(open(&self.path()?)?);
        }
        f(guard.as_mut().expect("conn"))
    }

    pub(crate) fn load_all(&self) -> Result<Vec<(String, String)>, String> {
        self.with_conn(|c| {
            let mut stmt = c.prepare("SELECT key, value FROM kv").map_err(err)?;
            let rows = stmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                .map_err(err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(err)
        })
    }

    /// Boot: semua kunci kecuali `starter.inventory.row.*` (katalog besar diisi terpisah).
    pub(crate) fn load_boot(&self) -> Result<Vec<(String, String)>, String> {
        self.with_conn(|c| {
            let mut stmt = c
                .prepare("SELECT key, value FROM kv WHERE key NOT LIKE 'starter.inventory.row.%'")
                .map_err(err)?;
            let rows = stmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                .map_err(err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(err)
        })
    }

    pub(crate) fn load_prefix(&self, prefix: &str) -> Result<Vec<(String, String)>, String> {
        if !prefix.starts_with(KEY_PREFIX) || prefix.len() > MAX_KEY_LEN {
            return Err("prefix tidak valid".into());
        }
        let like = format!("{prefix}%");
        self.with_conn(|c| {
            let mut stmt = c
                .prepare("SELECT key, value FROM kv WHERE key LIKE ?1")
                .map_err(err)?;
            let rows = stmt
                .query_map(params![like], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                .map_err(err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(err)
        })
    }

    pub(crate) fn write_batch(&self, entries: &[KvEntry]) -> Result<usize, String> {
        validate(entries)?;
        self.with_conn(|c| {
            let tx = c.transaction().map_err(err)?;
            let now = now_ms();
            for e in entries {
                match &e.value {
                    Some(v) => {
                        tx.execute(
                            "INSERT INTO kv(key, value, updated_at) VALUES(?1, ?2, ?3)
                             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                            params![e.key, v, now],
                        )
                        .map_err(err)?;
                    }
                    None => {
                        tx.execute("DELETE FROM kv WHERE key = ?1", params![e.key]).map_err(err)?;
                    }
                }
            }
            tx.commit().map_err(err)?;
            Ok(entries.len())
        })
    }

    pub(crate) fn status(&self) -> Result<LocalStoreStatus, String> {
        let path = self.path()?;
        self.with_conn(|c| {
            let migrated: Option<String> = c
                .query_row("SELECT value FROM meta WHERE key = 'migrated_from'", [], |r| r.get(0))
                .optional()
                .map_err(err)?;
            let (keys, bytes): (i64, i64) = c
                .query_row("SELECT COUNT(*), COALESCE(SUM(LENGTH(value)), 0) FROM kv", [], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .map_err(err)?;
            let journal: String = c.query_row("PRAGMA journal_mode", [], |r| r.get(0)).map_err(err)?;
            let synchronous: i64 = c.query_row("PRAGMA synchronous", [], |r| r.get(0)).map_err(err)?;
            Ok(LocalStoreStatus {
                path: path.to_string_lossy().into_owned(),
                migrated_from: migrated,
                keys,
                bytes,
                journal_mode: journal,
                synchronous,
            })
        })
    }

    pub(crate) fn mark_migrated(&self, source: &str) -> Result<(), String> {
        if !ALLOWED_MIGRATION_SOURCES.contains(&source) {
            return Err("sumber migrasi tidak dikenal".into());
        }
        self.with_conn(|c| {
            c.execute(
                "INSERT INTO meta(key, value) VALUES('migrated_from', ?1)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![format!("{source}@{}", now_ms())],
            )
            .map_err(err)?;
            Ok(())
        })
    }
}

fn err(e: rusqlite::Error) -> String {
    e.to_string()
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn open(path: &Path) -> Result<Connection, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let conn = Connection::open(path).map_err(err)?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = FULL;
         PRAGMA busy_timeout = 5000;
         PRAGMA foreign_keys = ON;
         CREATE TABLE IF NOT EXISTS kv (
           key TEXT PRIMARY KEY,
           value TEXT NOT NULL,
           updated_at INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
    )
    .map_err(err)?;
    Ok(conn)
}

fn validate(entries: &[KvEntry]) -> Result<(), String> {
    if entries.len() > MAX_BATCH {
        return Err(format!("batch terlalu besar (maks {MAX_BATCH})"));
    }
    for e in entries {
        if !e.key.starts_with(KEY_PREFIX) || e.key.len() > MAX_KEY_LEN || e.key.chars().any(char::is_control) {
            return Err(format!("kunci tidak diizinkan: {}", e.key.chars().take(60).collect::<String>()));
        }
        if let Some(v) = &e.value {
            if v.len() > MAX_VALUE_BYTES {
                return Err(format!("nilai terlalu besar untuk {}", e.key));
            }
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct KvEntry {
    pub key: String,
    /// `null` = hapus kunci.
    pub value: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalStoreStatus {
    pub path: String,
    pub migrated_from: Option<String>,
    pub keys: i64,
    pub bytes: i64,
    pub journal_mode: String,
    pub synchronous: i64,
}

#[tauri::command(async)]
pub fn local_store_load_all(store: tauri::State<'_, LocalStore>) -> Result<Vec<(String, String)>, String> {
    store.load_all()
}

#[tauri::command(async)]
pub fn local_store_load_boot(store: tauri::State<'_, LocalStore>) -> Result<Vec<(String, String)>, String> {
    store.load_boot()
}

#[tauri::command(async)]
pub fn local_store_load_prefix(
    store: tauri::State<'_, LocalStore>,
    prefix: String,
) -> Result<Vec<(String, String)>, String> {
    store.load_prefix(&prefix)
}

#[tauri::command(async)]
pub fn local_store_write_batch(store: tauri::State<'_, LocalStore>, entries: Vec<KvEntry>) -> Result<usize, String> {
    store.write_batch(&entries)
}

#[tauri::command(async)]
pub fn local_store_status(store: tauri::State<'_, LocalStore>) -> Result<LocalStoreStatus, String> {
    store.status()
}

#[tauri::command(async)]
pub fn local_store_mark_migrated(store: tauri::State<'_, LocalStore>, source: String) -> Result<(), String> {
    store.mark_migrated(&source)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("kit-local-store-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("client-store.db")
    }

    fn kv(key: &str, value: Option<&str>) -> KvEntry {
        KvEntry { key: key.into(), value: value.map(str::to_string) }
    }

    #[test]
    fn write_read_delete_and_pragmas() {
        let store = LocalStore::at(tmp("basic"));
        store
            .write_batch(&[kv("starter.a", Some("1")), kv("starter.b", Some("2"))])
            .unwrap();
        store.write_batch(&[kv("starter.a", Some("3")), kv("starter.b", None)]).unwrap();
        let all = store.load_all().unwrap();
        assert_eq!(all, vec![("starter.a".to_string(), "3".to_string())]);
        let st = store.status().unwrap();
        assert_eq!(st.journal_mode, "wal");
        assert_eq!(st.synchronous, 2, "synchronous=FULL");
        assert_eq!(st.migrated_from, None);
        store.mark_migrated("indexeddb+localstorage").unwrap();
        assert!(store.status().unwrap().migrated_from.unwrap().starts_with("indexeddb+localstorage@"));
        assert!(store.mark_migrated("../evil").is_err());
    }

    #[test]
    fn load_boot_skips_inventory_rows() {
        let store = LocalStore::at(tmp("boot"));
        store
            .write_batch(&[
                kv("starter.inventory.meta", Some("{}")),
                kv("starter.inventory.row.sku1", Some("{\"id\":\"sku1\"}")),
                kv("starter.pos.sales", Some("[]")),
            ])
            .unwrap();
        let boot = store.load_boot().unwrap();
        let keys: Vec<_> = boot.iter().map(|(k, _)| k.as_str()).collect();
        assert!(keys.contains(&"starter.inventory.meta"));
        assert!(keys.contains(&"starter.pos.sales"));
        assert!(!keys.iter().any(|k| k.starts_with("starter.inventory.row.")));
        let rows = store.load_prefix("starter.inventory.row.").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].0, "starter.inventory.row.sku1");
    }

    #[test]
    fn rejects_foreign_keys_and_whole_batch_is_atomic() {
        let store = LocalStore::at(tmp("reject"));
        assert!(store.write_batch(&[kv("other.key", Some("x"))]).is_err());
        assert!(store.write_batch(&[kv("starter.ok", Some("x")), kv("sqlite_master", Some("x"))]).is_err());
        assert!(store.load_all().unwrap().is_empty(), "validasi gagal → tidak ada yang ditulis");
    }

    /// Mode anak: tulis outbox lalu matikan proses seketika (tanpa menutup koneksi).
    #[test]
    fn child_writer_then_abort() {
        let Ok(path) = std::env::var("KIT_LOCAL_STORE_CHILD_DB") else { return };
        let store = LocalStore::at(PathBuf::from(path));
        store
            .write_batch(&[kv("starter.pos.master-outbox", Some("[{\"kind\":\"sale\",\"id\":\"sale-kill-1\"}]"))])
            .unwrap();
        std::process::abort();
    }

    #[test]
    fn committed_write_survives_process_kill() {
        let path = tmp("kill");
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "local_store::tests::child_writer_then_abort", "--test-threads=1", "--nocapture"])
            .env("KIT_LOCAL_STORE_CHILD_DB", &path)
            .status()
            .unwrap();
        assert!(!status.success(), "proses anak harus mati mendadak (abort)");
        let store = LocalStore::at(path);
        let all = store.load_all().unwrap();
        assert!(
            all.iter().any(|(k, v)| k == "starter.pos.master-outbox" && v.contains("sale-kill-1")),
            "outbox hilang setelah proses dimatikan: {all:?}"
        );
    }
}
