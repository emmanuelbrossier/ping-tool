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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![probe, discover, scan, open_host, local_ranges])
        .run(tauri::generate_context!())
        .expect("Pingouille n'a pas pu démarrer");
}
