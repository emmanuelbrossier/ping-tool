mod term;
mod update;

#[tauri::command]
async fn probe(hosts: Vec<String>) -> Result<Vec<pingouille_probe::ProbeResult>, String> {
    tauri::async_runtime::spawn_blocking(move || pingouille_probe::probe_many(hosts))
        .await
        .map_err(|_| "Mesure impossible.".to_string())?
}

#[tauri::command]
async fn discover(hosts: Vec<String>) -> Result<Vec<pingouille_probe::PathResult>, String> {
    tauri::async_runtime::spawn_blocking(move || pingouille_probe::discover_many(hosts))
        .await
        .map_err(|_| "Chemin indisponible.".to_string())?
}

#[tauri::command]
fn local_ranges() -> Vec<pingouille_probe::LocalRange> {
    pingouille_probe::local_ranges()
}

#[tauri::command]
async fn scan(range: String) -> Result<pingouille_probe::ScanReport, String> {
    tauri::async_runtime::spawn_blocking(move || pingouille_probe::scan_range(range))
        .await
        .map_err(|_| "Analyse impossible.".to_string())?
}

#[tauri::command]
fn disk_volumes() -> Vec<pingouille_probe::Volume> {
    pingouille_probe::volumes()
}

#[tauri::command]
async fn disk_scan(app: tauri::AppHandle, root: String) -> Result<pingouille_probe::DiskReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        pingouille_probe::scan_disk(root, |files, path| {
            use tauri::Emitter;
            let _ = app.emit(
                "disk-progress",
                pingouille_probe::DiskProgress {
                    files,
                    path: path.to_string(),
                },
            );
        })
    })
    .await
    .map_err(|_| "Analyse du disque impossible.".to_string())?
}

#[tauri::command]
fn disk_delete(path: String) -> Result<(), String> {
    pingouille_probe::delete_path(path)
}

#[tauri::command]
fn disk_open(path: String) -> Result<(), String> {
    pingouille_probe::open_path(path)
}

#[tauri::command]
fn disk_properties(path: String) -> Result<(), String> {
    pingouille_probe::properties_path(path)
}

#[tauri::command]
fn term_open(app: tauri::AppHandle, host: String, port: Option<u16>, user: String, password: String) -> Result<u64, String> {
    term::open(app, host, port.unwrap_or(22), user, password)
}

#[tauri::command]
fn term_trust(id: u64, accept: bool) -> Result<(), String> {
    term::trust(id, accept)
}

#[tauri::command]
fn term_write(id: u64, data: Vec<u8>) -> Result<(), String> {
    term::write(id, data)
}

#[tauri::command]
fn term_resize(id: u64, cols: u32, rows: u32) -> Result<(), String> {
    term::resize(id, cols, rows)
}

#[tauri::command]
fn term_close(id: u64) -> Result<(), String> {
    term::close(id)
}

#[tauri::command]
fn term_list(id: u64, path: String) -> Result<Vec<pingouille_probe::TermEntry>, String> {
    term::list(id, path)
}

#[tauri::command]
fn term_mkdir(id: u64, path: String) -> Result<(), String> {
    term::mkdir(id, path)
}

#[tauri::command]
fn term_remove(id: u64, path: String, dir: bool) -> Result<(), String> {
    term::remove(id, path, dir)
}

#[tauri::command]
fn term_rename(id: u64, from: String, to: String) -> Result<(), String> {
    term::rename(id, from, to)
}

#[tauri::command]
fn term_download(app: tauri::AppHandle, id: u64, remote: String) -> Result<(), String> {
    term::download(&app, id, remote)
}

#[tauri::command]
fn term_upload(app: tauri::AppHandle, id: u64, directory: String) -> Result<(), String> {
    term::upload(&app, id, directory)
}

#[tauri::command]
async fn switch_read(host: String, vendor: String, user: String, password: String, site: Option<String>) -> Result<pingouille_probe::SwitchReport, String> {
    tauri::async_runtime::spawn_blocking(move || pingouille_probe::read_switch(&host, &vendor, &user, &password, site.as_deref()))
        .await
        .map_err(|_| "Lecture du switch impossible.".to_string())?
}

#[tauri::command]
async fn wifi_live() -> Result<pingouille_probe::LiveReport, String> {
    tauri::async_runtime::spawn_blocking(pingouille_probe::wifi_live)
        .await
        .map_err(|_| "Lecture du signal impossible.".to_string())?
}

#[tauri::command]
async fn wifi_scan() -> Result<pingouille_probe::WifiReport, String> {
    tauri::async_runtime::spawn_blocking(pingouille_probe::wifi_scan)
        .await
        .map_err(|_| "Lecture Wi-Fi impossible.".to_string())?
}

#[tauri::command]
fn open_host(ip: String, kind: String, port: Option<u16>) -> Result<(), String> {
    let address: std::net::Ipv4Addr = ip.parse().map_err(|_| "Adresse invalide.".to_string())?;
    let ip = address.to_string();
    let allowed = [80u16, 443, 8080, 8443, 3389, 22, 445, 5900];
    if let Some(port) = port {
        if !allowed.contains(&port) {
            return Err("Port non pris en charge.".into());
        }
    }
    let mut command = match kind.as_str() {
        "web" => {
            let url = match port {
                Some(port) if port != 80 => format!("http://{ip}:{port}"),
                _ => format!("http://{ip}"),
            };
            let mut command = std::process::Command::new("cmd");
            command.args(["/C", "start", "", &url]);
            command
        }
        "secure" => {
            let url = match port {
                Some(port) if port != 443 => format!("https://{ip}:{port}"),
                _ => format!("https://{ip}"),
            };
            let mut command = std::process::Command::new("cmd");
            command.args(["/C", "start", "", &url]);
            command
        }
        "rdp" => return open_rdp(&ip),
        "ssh" => {
            let mut command = std::process::Command::new("cmd");
            command.args(["/C", "start", &format!("SSH {ip}"), "cmd"]);
            command
                .spawn()
                .map(|_| ())
                .map_err(|_| "Impossible d'ouvrir l'invite de commandes.".to_string())?;
            return Ok(());
        }
        "share" => {
            let mut command = std::process::Command::new("explorer");
            command.arg(format!(r"\\{ip}"));
            command
        }
        _ => return Err("Action inconnue.".into()),
    };
    command
        .spawn()
        .map(|_| ())
        .map_err(|_| "Impossible d'ouvrir l'outil.".to_string())
}

#[tauri::command]
fn open_tool(id: String) -> Result<(), String> {
    pingouille_probe::open_system_tool(&id)
}

#[tauri::command]
fn open_page(page: String) -> Result<(), String> {
    let url = match page.as_str() {
        "readme" => "https://github.com/emmanuelbrossier/ping-tool",
        "license" => "https://github.com/emmanuelbrossier/ping-tool/blob/main/LICENSE",
        _ => return Err("Page inconnue.".into()),
    };
    #[cfg(windows)]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .spawn()
            .map_err(|_| "Impossible d'ouvrir la page.".to_string())?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        let _ = url;
        Err("Cette page s'ouvre depuis le programme Windows.".into())
    }
}

fn open_rdp(ip: &str) -> Result<(), String> {
    let path = std::env::temp_dir().join(format!("pingouille-{ip}.rdp"));
    let body = format!("full address:s:{ip}\r\nprompt for credentials:i:1\r\n");
    std::fs::write(&path, body).map_err(|_| "Impossible de préparer le bureau à distance.".to_string())?;
    std::process::Command::new("mstsc")
        .arg("/edit")
        .arg(&path)
        .spawn()
        .map(|_| ())
        .map_err(|_| "Impossible d'ouvrir le bureau à distance.".to_string())
}

#[tauri::command]
fn save_export(app: tauri::AppHandle, filename: String, body: String, encoding: Option<String>) -> Result<(), String> {
    let name = filename
        .rsplit(['/', '\\'])
        .next()
        .filter(|item| !item.is_empty())
        .unwrap_or("pingouille.html")
        .to_string();
    let kind = if name.to_ascii_lowercase().ends_with(".csv") {
        "csv"
    } else if name.to_ascii_lowercase().ends_with(".pdf") {
        "pdf"
    } else {
        "html"
    };
    let title = match kind {
        "csv" => "CSV",
        "pdf" => "PDF",
        _ => "HTML",
    };
    let (sender, receiver) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = sender.send(pick_save_path(&name, title, kind));
    })
    .map_err(|_| "Enregistrement impossible.".to_string())?;
    let path = receiver.recv().map_err(|_| "Enregistrement impossible.".to_string())?;
    let Some(path) = path else {
        return Ok(());
    };
    let bytes = if encoding.as_deref() == Some("base64") {
        decode_base64(&body)?
    } else {
        body.into_bytes()
    };
    std::fs::write(&path, bytes).map_err(|_| "Enregistrement impossible.".to_string())
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    fn value(byte: u8) -> Result<u8, String> {
        match byte {
            b'A'..=b'Z' => Ok(byte - b'A'),
            b'a'..=b'z' => Ok(byte - b'a' + 26),
            b'0'..=b'9' => Ok(byte - b'0' + 52),
            b'+' => Ok(62),
            b'/' => Ok(63),
            _ => Err("Export illisible.".into()),
        }
    }
    let cleaned: Vec<u8> = input.bytes().filter(|byte| !byte.is_ascii_whitespace()).collect();
    if cleaned.is_empty() || cleaned.len() % 4 != 0 {
        return Err("Export illisible.".into());
    }
    let mut out = Vec::with_capacity(cleaned.len() / 4 * 3);
    for chunk in cleaned.chunks(4) {
        let pad = chunk.iter().filter(|byte| **byte == b'=').count();
        if pad > 2 {
            return Err("Export illisible.".into());
        }
        let mut data = [0u8; 4];
        for (index, byte) in chunk.iter().enumerate() {
            data[index] = if *byte == b'=' { 0 } else { value(*byte)? };
        }
        out.push((data[0] << 2) | (data[1] >> 4));
        if pad < 2 {
            out.push((data[1] << 4) | (data[2] >> 2));
        }
        if pad < 1 {
            out.push((data[2] << 6) | data[3]);
        }
    }
    Ok(out)
}

#[tauri::command]
fn check_update(app: tauri::AppHandle) -> update::UpdateStatus {
    update::status(&app.package_info().version.to_string())
}

#[tauri::command]
async fn install_update(app: tauri::AppHandle) -> Result<(), String> {
    let path = tauri::async_runtime::spawn_blocking(update::download_installer)
        .await
        .map_err(|_| "Téléchargement impossible.".to_string())??;
    launch_installer(&path)?;
    std::thread::sleep(std::time::Duration::from_millis(400));
    app.exit(0);
    Ok(())
}

#[cfg(windows)]
fn launch_installer(path: &std::path::Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    std::process::Command::new(path)
        .creation_flags(0x00000008)
        .spawn()
        .map(|_| ())
        .map_err(|_| "L'installateur n'a pas pu démarrer.".to_string())
}

#[cfg(not(windows))]
fn launch_installer(_path: &std::path::Path) -> Result<(), String> {
    Err("La mise à jour s'installe depuis le programme Windows.".into())
}

#[cfg(windows)]
fn pick_save_path(name: &str, title: &str, kind: &str) -> Option<std::path::PathBuf> {
    rfd::FileDialog::new()
        .set_title("Enregistrer l'export")
        .set_file_name(name)
        .add_filter(title, &[kind])
        .save_file()
}

#[cfg(not(windows))]
fn pick_save_path(_name: &str, _title: &str, _kind: &str) -> Option<std::path::PathBuf> {
    None
}

fn prepare_portable() {
    let Ok(exe) = std::env::current_exe() else { return };
    let name = exe.file_name().and_then(|item| item.to_str()).unwrap_or("").to_ascii_lowercase();
    if !name.contains("portable") && !name.contains("chromium") {
        return;
    }
    let Some(dir) = exe.parent() else { return };
    let data = dir.join("donnees");
    if std::fs::create_dir_all(&data).is_ok() {
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &data);
    }
}

fn prepare_bundled_webview() {
    let Ok(exe) = std::env::current_exe() else { return };
    let Some(dir) = exe.parent() else { return };
    let runtime = dir.join("webview");
    if runtime.join("msedgewebview2.exe").is_file() {
        std::env::set_var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", &runtime);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    prepare_portable();
    prepare_bundled_webview();
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            probe,
            discover,
            scan,
            wifi_scan,
            wifi_live,
            switch_read,
            term_open,
            term_trust,
            term_write,
            term_resize,
            term_close,
            term_list,
            term_mkdir,
            term_remove,
            term_rename,
            term_download,
            term_upload,
            disk_volumes,
            disk_scan,
            disk_delete,
            disk_open,
            disk_properties,
            open_host,
            open_tool,
            open_page,
            local_ranges,
            save_export,
            check_update,
            install_update
        ])
        .run(tauri::generate_context!())
        .expect("Pingouille n'a pas pu démarrer");
}
