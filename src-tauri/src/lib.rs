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
        "rdp" => {
            let mut command = std::process::Command::new("mstsc");
            command.arg(format!("/v:{ip}"));
            command
        }
        "ssh" => {
            let mut command = std::process::Command::new("cmd");
            command.args(["/C", "start", "cmd", "/K", "ssh", &ip]);
            command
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
fn save_export(app: tauri::AppHandle, filename: String, body: String) -> Result<(), String> {
    let name = filename
        .rsplit(['/', '\\'])
        .next()
        .filter(|item| !item.is_empty())
        .unwrap_or("pingouille.html")
        .to_string();
    let kind = if name.to_ascii_lowercase().ends_with(".csv") { "csv" } else { "html" };
    let title = if kind == "csv" { "CSV" } else { "HTML" };
    let (sender, receiver) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = sender.send(pick_save_path(&name, title, kind));
    })
    .map_err(|_| "Enregistrement impossible.".to_string())?;
    let path = receiver.recv().map_err(|_| "Enregistrement impossible.".to_string())?;
    let Some(path) = path else {
        return Ok(());
    };
    std::fs::write(&path, body.as_bytes()).map_err(|_| "Enregistrement impossible.".to_string())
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            probe,
            discover,
            scan,
            open_host,
            local_ranges,
            save_export,
            check_update,
            install_update
        ])
        .run(tauri::generate_context!())
        .expect("Pingouille n'a pas pu démarrer");
}
