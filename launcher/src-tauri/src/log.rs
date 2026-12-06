//! A small rolling log file (`<data>/logs/launcher.log`) used by the in-app log viewer.
//! Never write tokens or other secrets here.

use crate::config::data_dir;
use std::{fs::{self, OpenOptions}, io::Write, path::PathBuf, sync::OnceLock, time::{SystemTime, UNIX_EPOCH}};
use tauri::AppHandle;

const MAX_BYTES: u64 = 1_000_000;
static LOG_PATH: OnceLock<PathBuf> = OnceLock::new();

pub fn init(app: &AppHandle) {
    let Ok(dir) = data_dir(app) else { return };
    let logs = dir.join("logs");
    let _ = fs::create_dir_all(&logs);
    let path = logs.join("launcher.log");
    if fs::metadata(&path).map(|m| m.len() > MAX_BYTES).unwrap_or(false) {
        let _ = fs::rename(&path, logs.join("launcher.old.log"));
    }
    let _ = LOG_PATH.set(path);
}

/// UTC timestamp like `2026-11-25 14:03:09Z` (days-to-date conversion, no extra crates).
fn timestamp() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let (h, m, s) = (rem / 3600, (rem % 3600) / 60, rem % 60);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if mo <= 2 { 1 } else { 0 };
    format!("{y:04}-{mo:02}-{d:02} {h:02}:{m:02}:{s:02}Z")
}

fn write(level: &str, msg: &str) {
    let Some(path) = LOG_PATH.get() else { return };
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let one_line = msg.replace(['\r', '\n'], " ");
        let _ = writeln!(file, "{} {level:<5} {one_line}", timestamp());
    }
}

pub fn info(msg: &str) {
    write("INFO", msg);
}

pub fn error(msg: &str) {
    write("ERROR", msg);
}
