use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

use pingouille_probe::{spawn_term, TermEntry, TermHandle, TermNote, TermOrder};
use tauri::{AppHandle, Emitter, Manager};

fn sessions() -> &'static Mutex<HashMap<u64, TermHandle>> {
    static SESSIONS: OnceLock<Mutex<HashMap<u64, TermHandle>>> = OnceLock::new();
    SESSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn next_id() -> u64 {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

pub fn open(app: AppHandle, host: String, port: u16, user: String, password: String) -> Result<u64, String> {
    let host = host.trim().to_string();
    let user = user.trim().to_string();
    if host.is_empty() || host.contains([' ', '\t']) || user.is_empty() {
        return Err("Indique l'adresse et l'identifiant.".into());
    }
    if port == 0 {
        return Err("Port invalide.".into());
    }
    let id = next_id();
    let path = known_path(&app);
    let path_check = path.clone();
    let path_save = path;
    let known_check = host.clone();
    let known_save = host.clone();
    let app_note = app.clone();
    let handle = spawn_term(
        host,
        port,
        user,
        password,
        move |fingerprint| remembered(&path_check, &known_check, port, fingerprint),
        move |fingerprint| remember(&path_save, &known_save, port, fingerprint),
        move |note| publish(&app_note, id, note),
    );
    sessions().lock().unwrap_or_else(|error| error.into_inner()).insert(id, handle);
    Ok(id)
}

pub fn trust(id: u64, accept: bool) -> Result<(), String> {
    let sessions = sessions().lock().unwrap_or_else(|error| error.into_inner());
    let handle = sessions.get(&id).ok_or("Session fermée.")?;
    handle.trust(accept);
    Ok(())
}

pub fn write(id: u64, data: Vec<u8>) -> Result<(), String> {
    order(id, TermOrder::Write(data))
}

pub fn resize(id: u64, cols: u32, rows: u32) -> Result<(), String> {
    order(id, TermOrder::Resize { cols, rows })
}

pub fn close(id: u64) -> Result<(), String> {
    order(id, TermOrder::Close)
}

pub fn list(id: u64, path: String) -> Result<Vec<TermEntry>, String> {
    wait(id, |reply| TermOrder::List { path, reply })
}

pub fn mkdir(id: u64, path: String) -> Result<(), String> {
    wait(id, |reply| TermOrder::Mkdir { path, reply })
}

pub fn remove(id: u64, path: String, dir: bool) -> Result<(), String> {
    wait(id, |reply| TermOrder::Remove { path, dir, reply })
}

pub fn rename(id: u64, from: String, to: String) -> Result<(), String> {
    wait(id, |reply| TermOrder::Rename { from, to, reply })
}

pub fn download(app: &AppHandle, id: u64, remote: String) -> Result<(), String> {
    let name = remote.rsplit(['/', '\\']).next().filter(|item| !item.is_empty()).unwrap_or("fichier");
    let Some(local) = pick(app, true, name)? else {
        return Ok(());
    };
    wait(id, |reply| TermOrder::Download {
        remote,
        local: local.to_string_lossy().to_string(),
        reply,
    })
}

pub fn upload(app: &AppHandle, id: u64, directory: String) -> Result<(), String> {
    let Some(local) = pick(app, false, "")? else {
        return Ok(());
    };
    let name = local.file_name().and_then(|item| item.to_str()).unwrap_or("fichier");
    let remote = if directory.ends_with('/') || directory.is_empty() {
        format!("{directory}{name}")
    } else {
        format!("{directory}/{name}")
    };
    wait(id, |reply| TermOrder::Upload {
        local: local.to_string_lossy().to_string(),
        remote,
        reply,
    })
}

fn order(id: u64, order: TermOrder) -> Result<(), String> {
    let sessions = sessions().lock().unwrap_or_else(|error| error.into_inner());
    let handle = sessions.get(&id).ok_or("Session fermée.")?;
    handle.order(order)
}

fn wait<T, F>(id: u64, build: F) -> Result<T, String>
where
    F: FnOnce(std::sync::mpsc::Sender<Result<T, String>>) -> TermOrder,
{
    let (sender, receiver) = std::sync::mpsc::channel();
    order(id, build(sender))?;
    receiver.recv().map_err(|_| "Session fermée.".to_string())?
}

fn publish(app: &AppHandle, id: u64, note: TermNote) {
    let payload = match note {
        TermNote::HostKey(fingerprint) => serde_json::json!({ "id": id, "kind": "hostKey", "fingerprint": fingerprint }),
        TermNote::Data(data) => serde_json::json!({ "id": id, "kind": "data", "data": base64(&data) }),
        TermNote::Ready { home, sftp } => serde_json::json!({ "id": id, "kind": "ready", "home": home, "sftp": sftp }),
        TermNote::Failed(message) => {
            sessions().lock().unwrap_or_else(|error| error.into_inner()).remove(&id);
            serde_json::json!({ "id": id, "kind": "failed", "message": message })
        }
        TermNote::Closed(message) => {
            sessions().lock().unwrap_or_else(|error| error.into_inner()).remove(&id);
            serde_json::json!({ "id": id, "kind": "closed", "message": message })
        }
    };
    let _ = app.emit("term", payload);
}

fn known_path(app: &AppHandle) -> PathBuf {
    let dir = app.path().app_config_dir().unwrap_or_else(|_| std::env::temp_dir());
    let _ = std::fs::create_dir_all(&dir);
    dir.join("ssh-known.txt")
}

fn remembered(path: &std::path::Path, host: &str, port: u16, fingerprint: &str) -> bool {
    let Ok(text) = std::fs::read_to_string(path) else {
        return false;
    };
    text.lines().any(|line| line == format!("{host} {port} {fingerprint}"))
}

fn remember(path: &std::path::Path, host: &str, port: u16, fingerprint: &str) {
    if remembered(path, host, port, fingerprint) {
        return;
    }
    let mut text = std::fs::read_to_string(path).unwrap_or_default();
    if !text.is_empty() && !text.ends_with('\n') {
        text.push('\n');
    }
    text.push_str(&format!("{host} {port} {fingerprint}\n"));
    let _ = std::fs::write(path, text);
}

fn base64(data: &[u8]) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in data.chunks(3) {
        let mut value = (chunk[0] as u32) << 16;
        if chunk.len() > 1 {
            value |= (chunk[1] as u32) << 8;
        }
        if chunk.len() > 2 {
            value |= chunk[2] as u32;
        }
        out.push(TABLE[((value >> 18) & 63) as usize] as char);
        out.push(TABLE[((value >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((value >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(value & 63) as usize] as char } else { '=' });
    }
    out
}

fn pick(app: &AppHandle, save: bool, name: &str) -> Result<Option<PathBuf>, String> {
    let (sender, receiver) = std::sync::mpsc::channel();
    let name = name.to_string();
    app.run_on_main_thread(move || {
        let _ = sender.send(choose(save, &name));
    })
    .map_err(|_| "Choix du fichier impossible.".to_string())?;
    receiver.recv().map_err(|_| "Choix du fichier impossible.".to_string())
}

#[cfg(windows)]
fn choose(save: bool, name: &str) -> Option<PathBuf> {
    if save {
        rfd::FileDialog::new().set_title("Enregistrer le fichier").set_file_name(name).save_file()
    } else {
        rfd::FileDialog::new().set_title("Envoyer un fichier").pick_file()
    }
}

#[cfg(not(windows))]
fn choose(_save: bool, _name: &str) -> Option<PathBuf> {
    None
}
