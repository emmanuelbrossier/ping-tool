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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![probe, discover])
        .run(tauri::generate_context!())
        .expect("Pingouille n'a pas pu démarrer");
}
