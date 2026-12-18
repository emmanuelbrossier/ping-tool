use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WifiReport {
    pub adapters: Vec<WifiAdapter>,
    pub limited: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WifiAdapter {
    pub name: String,
    pub connected: Option<WifiLink>,
    pub networks: Vec<WifiNetwork>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WifiLink {
    pub ssid: String,
    pub bssid: String,
    pub rssi_dbm: i32,
    pub quality: u8,
    pub rx_mbps: Option<f64>,
    pub tx_mbps: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WifiNetwork {
    pub ssid: String,
    pub bssid: Option<String>,
    pub rssi_dbm: i32,
    pub quality: u8,
    pub channel: Option<u32>,
    pub frequency_mhz: Option<u32>,
    pub secured: bool,
    pub connected: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LiveLink {
    pub name: String,
    pub connected: bool,
    pub ssid: String,
    pub bssid: String,
    pub rssi_dbm: i32,
    pub quality: u8,
    pub channel: Option<u32>,
    pub band: String,
    pub rx_mbps: Option<f64>,
    pub tx_mbps: Option<f64>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LiveReport {
    pub links: Vec<LiveLink>,
}

pub fn wifi_live() -> Result<LiveReport, String> {
    #[cfg(windows)]
    {
        let interfaces = netsh(&["wlan", "show", "interfaces"])?;
        if mentions_missing(&interfaces) && !interfaces.to_lowercase().contains("ssid") {
            return Err("Aucune carte Wi-Fi n'est prête.".into());
        }
        Ok(live_from(&interfaces))
    }
    #[cfg(not(windows))]
    {
        Err("Le signal Wi-Fi se lit depuis le programme Windows.".into())
    }
}

pub fn wifi_scan() -> Result<WifiReport, String> {
    #[cfg(windows)]
    {
        scan_windows()
    }
    #[cfg(not(windows))]
    {
        Err("La sonde Wi-Fi fonctionne sur le programme Windows.".into())
    }
}

#[cfg(windows)]
fn scan_windows() -> Result<WifiReport, String> {
    refresh_cache();
    let interfaces = netsh(&["wlan", "show", "interfaces"])?;
    let networks = netsh(&["wlan", "show", "networks", "mode=bssid"])?;
    let report = assemble(&interfaces, &networks);
    if report.adapters.is_empty() && (mentions_missing(&interfaces) || mentions_missing(&networks)) {
        return Err("Aucune carte Wi-Fi n'est prête.".into());
    }
    Ok(report)
}

#[cfg(windows)]
fn refresh_cache() {
    if !wlan_present() {
        return;
    }
    use std::time::Duration;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::NetworkManagement::WiFi::{
        WlanCloseHandle, WlanEnumInterfaces, WlanFreeMemory, WlanOpenHandle, WlanScan, WLAN_INTERFACE_INFO_LIST,
    };
    unsafe {
        let mut version = 0u32;
        let mut handle = HANDLE::default();
        if WlanOpenHandle(2, None, &mut version, &mut handle) != 0 {
            return;
        }
        let mut raw: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
        if WlanEnumInterfaces(handle, None, &mut raw) != 0 || raw.is_null() {
            let _ = WlanCloseHandle(handle, None);
            return;
        }
        let count = (*raw).dwNumberOfItems as usize;
        let mut scanned = false;
        for index in 0..count.min(4) {
            let info = &*(*raw).InterfaceInfo.as_ptr().add(index);
            if WlanScan(handle, &info.InterfaceGuid, None, None, None) == 0 {
                scanned = true;
            }
        }
        WlanFreeMemory(raw.cast());
        let _ = WlanCloseHandle(handle, None);
        if scanned {
            std::thread::sleep(Duration::from_millis(1200));
        }
    }
}

#[cfg(windows)]
fn wlan_present() -> bool {
    use windows::core::w;
    use windows::Win32::System::LibraryLoader::LoadLibraryW;
    unsafe { LoadLibraryW(w!("wlanapi.dll")).is_ok() }
}

#[cfg(windows)]
fn netsh(args: &[&str]) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    let output = std::process::Command::new("netsh")
        .args(args)
        .creation_flags(0x0800_0000)
        .output()
        .map_err(|_| "La commande Wi-Fi de Windows est indisponible.".to_string())?;
    if output.stdout.is_empty() && !output.status.success() {
        return Err("La carte Wi-Fi n'a pas répondu.".into());
    }
    Ok(decode(&output.stdout))
}

fn decode(bytes: &[u8]) -> String {
    String::from_utf8(bytes.to_vec()).unwrap_or_else(|_| bytes.iter().map(|byte| char::from(*byte)).collect())
}

fn mentions_missing(text: &str) -> bool {
    let lower = text.to_lowercase();
    lower.contains("aucune interface")
        || lower.contains("no wireless")
        || lower.contains("pas démarr")
        || lower.contains("not started")
        || lower.contains("n'est pas en cours")
}

struct Iface {
    name: String,
    connected: bool,
    ssid: String,
    bssid: String,
    quality: Option<u8>,
    rx: Option<f64>,
    tx: Option<f64>,
    channel: Option<u32>,
    band: String,
}

struct Seen {
    ssid: String,
    secured: bool,
    bssid: Option<String>,
    quality: Option<u8>,
    channel: Option<u32>,
    band: Option<u32>,
}

fn live_from(text: &str) -> LiveReport {
    let links = parse_interfaces(text)
        .into_iter()
        .map(|iface| {
            let quality = iface.quality.unwrap_or(0);
            LiveLink {
                name: iface.name,
                connected: iface.connected,
                ssid: if iface.ssid.is_empty() { "Réseau masqué".into() } else { iface.ssid },
                bssid: iface.bssid,
                rssi_dbm: dbm_from_quality(quality),
                quality,
                channel: iface.channel,
                band: band_label(&iface.band, iface.channel),
                rx_mbps: iface.rx,
                tx_mbps: iface.tx,
            }
        })
        .collect();
    LiveReport { links }
}

fn assemble(interfaces: &str, networks: &str) -> WifiReport {
    let ifaces = parse_interfaces(interfaces);
    let mut adapters = parse_networks(networks);
    if adapters.is_empty() {
        for iface in &ifaces {
            adapters.push(WifiAdapter {
                name: iface.name.clone(),
                connected: None,
                networks: Vec::new(),
            });
        }
    }
    let only = ifaces.len() == 1 && adapters.len() == 1;
    for adapter in &mut adapters {
        let iface = ifaces.iter().find(|iface| same_name(&iface.name, &adapter.name)).or_else(|| {
            if only { ifaces.first() } else { None }
        });
        let Some(iface) = iface else { continue };
        if !iface.connected || iface.bssid.is_empty() {
            continue;
        }
        let quality = iface.quality.unwrap_or(0);
        adapter.connected = Some(WifiLink {
            ssid: if iface.ssid.is_empty() { "Réseau masqué".into() } else { iface.ssid.clone() },
            bssid: iface.bssid.clone(),
            rssi_dbm: dbm_from_quality(quality),
            quality,
            rx_mbps: iface.rx,
            tx_mbps: iface.tx,
        });
        let mut matched = false;
        for network in &mut adapter.networks {
            network.connected = network.bssid.as_deref() == Some(iface.bssid.as_str());
            if network.connected {
                matched = true;
                if iface.quality.is_some() {
                    network.quality = quality;
                    network.rssi_dbm = dbm_from_quality(quality);
                }
            }
        }
        if !matched && !iface.ssid.is_empty() {
            adapter.networks.insert(
                0,
                WifiNetwork {
                    ssid: iface.ssid.clone(),
                    bssid: Some(iface.bssid.clone()),
                    rssi_dbm: dbm_from_quality(quality),
                    quality,
                    channel: None,
                    frequency_mhz: None,
                    secured: true,
                    connected: true,
                },
            );
        }
        adapter.networks.sort_by(|left, right| right.rssi_dbm.cmp(&left.rssi_dbm).then(left.ssid.cmp(&right.ssid)));
    }
    let limited = adapters.iter().any(|adapter| adapter.networks.iter().any(|network| network.bssid.is_none()));
    WifiReport { adapters, limited }
}

fn parse_interfaces(text: &str) -> Vec<Iface> {
    let mut found = Vec::new();
    let mut current: Option<Iface> = None;
    for line in text.lines() {
        let Some((key, value)) = field(line) else { continue };
        if key == "nom" || key == "name" {
            if let Some(done) = current.take() {
                found.push(done);
            }
            current = Some(Iface {
                name: value,
                connected: false,
                ssid: String::new(),
                bssid: String::new(),
                quality: None,
                rx: None,
                tx: None,
                channel: None,
                band: String::new(),
            });
            continue;
        }
        let Some(iface) = current.as_mut() else { continue };
        if key == "etat" || key == "state" {
            let state = fold(&value);
            iface.connected = state.contains("connect") && !state.contains("deconnect") && !state.contains("disconnect");
        } else if key == "ssid" {
            iface.ssid = value;
        } else if key == "bssid" {
            iface.bssid = mac_text(&value);
        } else if key == "signal" {
            iface.quality = percent(&value);
        } else if key == "canal" || key == "channel" {
            iface.channel = value.split_whitespace().next().and_then(|part| part.parse().ok());
        } else if key == "bande" || key == "band" {
            iface.band = value;
        } else if key.contains("reception") || key.contains("receive") {
            iface.rx = value.replace(',', ".").parse().ok();
        } else if key.contains("transmission") || key.contains("transmit") {
            iface.tx = value.replace(',', ".").parse().ok();
        }
    }
    if let Some(done) = current {
        found.push(done);
    }
    found
}

fn parse_networks(text: &str) -> Vec<WifiAdapter> {
    let mut adapters: Vec<WifiAdapter> = Vec::new();
    let mut index = 0usize;
    let mut ssid = String::new();
    let mut secured = true;
    let mut seen: Option<Seen> = None;
    for line in text.lines() {
        let Some((key, value)) = field(line) else { continue };
        if key.contains("interface") {
            flush_seen(&mut adapters, index, &mut seen);
            adapters.push(WifiAdapter {
                name: value,
                connected: None,
                networks: Vec::new(),
            });
            index = adapters.len() - 1;
            ssid.clear();
            continue;
        }
        if adapters.is_empty() && (key.starts_with("ssid") || key.starts_with("bssid")) {
            adapters.push(WifiAdapter {
                name: "Wi-Fi".into(),
                connected: None,
                networks: Vec::new(),
            });
            index = 0;
        }
        if key.starts_with("ssid") && key != "ssid" {
            flush_seen(&mut adapters, index, &mut seen);
            ssid = if value.is_empty() { "Réseau masqué".into() } else { value };
            secured = true;
        } else if key.starts_with("bssid") && key != "bssid" {
            flush_seen(&mut adapters, index, &mut seen);
            seen = Some(Seen {
                ssid: if ssid.is_empty() { "Réseau masqué".into() } else { ssid.clone() },
                secured,
                bssid: Some(mac_text(&value)).filter(|mac| !mac.is_empty()),
                quality: None,
                channel: None,
                band: None,
            });
        } else if key == "signal" {
            if let Some(item) = seen.as_mut() {
                item.quality = percent(&value);
            }
        } else if key == "canal" || key == "channel" {
            if let Some(item) = seen.as_mut() {
                item.channel = value.split_whitespace().next().and_then(|part| part.parse().ok());
            }
        } else if key == "bande" || key == "band" {
            if let Some(item) = seen.as_mut() {
                item.band = band_mhz(&value);
            }
        } else if key == "chiffrement" || key == "encryption" || key == "authentification" || key == "authentication" {
            let folded = fold(&value);
            if folded.contains("aucun") || folded.contains("none") || folded.contains("ouvert") || folded.contains("ouvrir") || folded.contains("open") {
                secured = false;
                if let Some(item) = seen.as_mut() {
                    item.secured = false;
                }
            }
        }
    }
    flush_seen(&mut adapters, index, &mut seen);
    adapters
}

fn flush_seen(adapters: &mut [WifiAdapter], index: usize, seen: &mut Option<Seen>) {
    let Some(item) = seen.take() else { return };
    let Some(adapter) = adapters.get_mut(index) else { return };
    if item.bssid.is_some() && adapter.networks.iter().any(|network| network.bssid == item.bssid) {
        return;
    }
    let quality = item.quality.unwrap_or(0);
    adapter.networks.push(WifiNetwork {
        ssid: item.ssid,
        bssid: item.bssid,
        rssi_dbm: dbm_from_quality(quality),
        quality,
        channel: item.channel,
        frequency_mhz: item.band,
        secured: item.secured,
        connected: false,
    });
}

fn field(line: &str) -> Option<(String, String)> {
    let (left, right) = line.split_once(':')?;
    let key = fold(left);
    if key.is_empty() {
        return None;
    }
    Some((key, right.trim().to_string()))
}

fn fold(value: &str) -> String {
    value
        .trim()
        .chars()
        .filter(|char| char.is_alphanumeric())
        .flat_map(|char| char.to_lowercase())
        .map(|char| match char {
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'à' | 'â' | 'ä' => 'a',
            'î' | 'ï' => 'i',
            'ô' | 'ö' => 'o',
            'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            other => other,
        })
        .collect()
}

fn percent(value: &str) -> Option<u8> {
    let digits: String = value.chars().take_while(|char| char.is_ascii_digit()).collect();
    let number: u16 = digits.parse().ok()?;
    Some(number.min(100) as u8)
}

fn mac_text(value: &str) -> String {
    let hex: String = value.chars().filter(|char| char.is_ascii_hexdigit()).collect();
    if hex.len() < 12 {
        return String::new();
    }
    hex.chars()
        .take(12)
        .collect::<Vec<_>>()
        .chunks(2)
        .map(|pair| pair.iter().collect::<String>().to_ascii_uppercase())
        .collect::<Vec<_>>()
        .join("-")
}

fn band_mhz(value: &str) -> Option<u32> {
    if value.contains("2.4") || value.contains("2,4") {
        Some(2400)
    } else if value.contains('6') {
        Some(6000)
    } else if value.contains('5') {
        Some(5000)
    } else {
        None
    }
}

fn same_name(left: &str, right: &str) -> bool {
    fold(left) == fold(right)
}

fn band_label(explicit: &str, channel: Option<u32>) -> String {
    let folded = fold(explicit);
    if folded.contains("24") {
        return "2,4 GHz".into();
    }
    if folded.contains('6') && !folded.contains('5') {
        return "6 GHz".into();
    }
    if folded.contains('5') {
        return "5 GHz".into();
    }
    match channel {
        Some(channel) if channel > 0 && channel <= 14 => "2,4 GHz".into(),
        Some(channel) if channel >= 32 => "5 GHz".into(),
        _ => String::new(),
    }
}

fn dbm_from_quality(quality: u8) -> i32 {
    i32::from(quality) / 2 - 100
}

#[cfg(test)]
mod tests {
    use super::{assemble, live_from};

    #[test]
    fn reads_the_connected_link() {
        let text = "\
    Nom : Wi-Fi\n\
    État : connecté\n\
    SSID : Bureau\n\
    BSSID : aa-bb-cc-dd-ee-ff\n\
    Bande : 5 GHz\n\
    Canal : 36\n\
    Signal : 76%\n\
    Vitesse de réception (Mbits/s) : 390\n\
    Vitesse de transmission (Mbits/s) : 240\n";
        let report = live_from(text);
        assert_eq!(report.links.len(), 1);
        let link = &report.links[0];
        assert!(link.connected);
        assert_eq!(link.ssid, "Bureau");
        assert_eq!(link.quality, 76);
        assert_eq!(link.rssi_dbm, -62);
        assert_eq!(link.channel, Some(36));
        assert_eq!(link.band, "5 GHz");
        assert_eq!(link.rx_mbps, Some(390.0));
    }

    #[test]
    fn reads_french_netsh() {
        let interfaces = r#"
    Nom                   : Wi-Fi
    État                  : connecté
    SSID                  : Livebox-AB
    BSSID                 : aa:bb:cc:dd:ee:ff
    Signal                : 80%
    Débit de réception (Mbits/s) : 286,8
    Débit de transmission (Mbits/s) : 144
"#;
        let networks = r#"
Nom de l'interface : Wi-Fi
SSID 1 : Livebox-AB
    Authentification : WPA2-Personnel
    Chiffrement : CCMP
    BSSID 1 : aa:bb:cc:dd:ee:ff
         Signal : 80%
         Bande : 2,4 GHz
         Canal : 6
    BSSID 2 : 11:22:33:44:55:66
         Signal : 40%
         Bande : 5 GHz
         Canal : 36
SSID 2 : Invite
    Authentification : Ouvrir
    Chiffrement : Aucun
    BSSID 1 : 01:02:03:04:05:06
         Signal : 20%
         Canal : 11
"#;
        let report = assemble(interfaces, networks);
        let adapter = &report.adapters[0];
        assert_eq!(adapter.networks.len(), 3);
        let link = adapter.connected.as_ref().unwrap();
        assert_eq!(link.bssid, "AA-BB-CC-DD-EE-FF");
        assert_eq!(link.quality, 80);
        assert_eq!(link.rssi_dbm, -60);
        assert_eq!(link.rx_mbps, Some(286.8));
        let home = adapter.networks.iter().find(|network| network.bssid.as_deref() == Some("AA-BB-CC-DD-EE-FF")).unwrap();
        assert!(home.connected);
        assert_eq!(home.channel, Some(6));
        assert!(home.secured);
        let guest = adapter.networks.iter().find(|network| network.ssid == "Invite").unwrap();
        assert!(!guest.secured);
        assert_eq!(guest.quality, 20);
        assert_eq!(guest.rssi_dbm, -90);
    }
}
