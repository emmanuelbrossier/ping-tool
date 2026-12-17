use serde::Serialize;
use std::io::{Read, Write};
use std::time::Duration;

const REPO: &str = "https://api.github.com/repos/emmanuelbrossier/ping-tool/releases/latest";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    pub current: String,
    pub latest: Option<String>,
    pub available: bool,
}

#[derive(serde::Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
}

#[derive(serde::Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
}

pub fn status(current: &str) -> UpdateStatus {
    match fetch_release() {
        Ok(release) => {
            let latest = release.tag_name.trim().trim_start_matches('v').to_string();
            let available = is_newer(&latest, current) && installer(&release).is_some();
            UpdateStatus {
                current: current.to_string(),
                latest: Some(latest),
                available,
            }
        }
        Err(_) => UpdateStatus {
            current: current.to_string(),
            latest: None,
            available: false,
        },
    }
}

pub fn download_installer() -> Result<std::path::PathBuf, String> {
    let release = fetch_release().map_err(|_| "La dernière version est inaccessible.".to_string())?;
    let asset = installer(&release).ok_or("L'installateur est introuvable.".to_string())?;
    let version = release.tag_name.trim().trim_start_matches('v');
    let path = std::env::temp_dir().join(format!("Pingouille-setup-{version}.exe"));
    let response = agent(Duration::from_secs(120))
        .map_err(|_| "Téléchargement impossible.".to_string())?
        .get(&asset.browser_download_url)
        .call()
        .map_err(|_| "Téléchargement impossible.".to_string())?;
    let mut reader = response.into_reader().take(80 * 1024 * 1024);
    let mut bytes = Vec::new();
    reader
        .read_to_end(&mut bytes)
        .map_err(|_| "Téléchargement interrompu.".to_string())?;
    if bytes.len() < 200_000 || bytes.starts_with(b"<") {
        return Err("Le fichier reçu n'est pas l'installateur.".into());
    }
    let mut file = std::fs::File::create(&path).map_err(|_| "Enregistrement impossible.".to_string())?;
    file.write_all(&bytes).map_err(|_| "Enregistrement impossible.".to_string())?;
    Ok(path)
}

fn fetch_release() -> Result<Release, ()> {
    let response = agent(Duration::from_secs(20))?.get(REPO).call().map_err(|_| ())?;
    let text = response.into_string().map_err(|_| ())?;
    serde_json::from_str(&text).map_err(|_| ())
}

fn installer(release: &Release) -> Option<&Asset> {
    release.assets.iter().find(|asset| {
        let name = asset.name.to_ascii_lowercase();
        name.starts_with("pingouille-setup")
            && name.ends_with(".exe")
            && asset.browser_download_url.starts_with("https://github.com/emmanuelbrossier/ping-tool/")
    })
}

fn agent(read: Duration) -> Result<ureq::Agent, ()> {
    let connector = ureq::native_tls::TlsConnector::new().map_err(|_| ())?;
    Ok(ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(8))
        .timeout_read(read)
        .user_agent("Pingouille")
        .tls_connector(std::sync::Arc::new(connector))
        .build())
}

fn is_newer(latest: &str, current: &str) -> bool {
    parts(latest) > parts(current)
}

fn parts(value: &str) -> [u32; 3] {
    let mut numbers = [0; 3];
    for (index, part) in value.split('.').take(3).enumerate() {
        numbers[index] = part.parse().unwrap_or(0);
    }
    numbers
}
