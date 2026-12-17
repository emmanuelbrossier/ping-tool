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
    use std::time::Duration;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::NetworkManagement::WiFi::{
        WlanCloseHandle, WlanEnumInterfaces, WlanFreeMemory, WlanOpenHandle, WlanScan, WLAN_INTERFACE_INFO_LIST,
    };

    struct Client(HANDLE);
    impl Drop for Client {
        fn drop(&mut self) {
            unsafe {
                let _ = WlanCloseHandle(self.0, None);
            }
        }
    }

    unsafe {
        let mut version = 0u32;
        let mut handle = HANDLE::default();
        let code = WlanOpenHandle(2, None, &mut version, &mut handle);
        if code != 0 {
            return Err(explain(code));
        }
        let client = Client(handle);
        let mut raw: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
        let code = WlanEnumInterfaces(client.0, None, &mut raw);
        if code != 0 {
            return Err(explain(code));
        }
        if raw.is_null() {
            return Err("Aucune carte Wi-Fi.".into());
        }
        let count = (*raw).dwNumberOfItems as usize;
        if count == 0 {
            WlanFreeMemory(raw.cast());
            return Err("Aucune carte Wi-Fi.".into());
        }
        let mut scanned = false;
        for index in 0..count.min(8) {
            let info = &*(*raw).InterfaceInfo.as_ptr().add(index);
            if WlanScan(client.0, &info.InterfaceGuid, None, None, None) == 0 {
                scanned = true;
            }
        }
        if scanned {
            std::thread::sleep(Duration::from_millis(1600));
        }
        let mut adapters = Vec::new();
        let mut limited = false;
        for index in 0..count.min(8) {
            let info = &*(*raw).InterfaceInfo.as_ptr().add(index);
            let (adapter, capped) = read_adapter(client.0, info);
            limited |= capped;
            adapters.push(adapter);
        }
        WlanFreeMemory(raw.cast());
        Ok(WifiReport { adapters, limited })
    }
}

#[cfg(windows)]
unsafe fn read_adapter(
    handle: windows::Win32::Foundation::HANDLE,
    info: &windows::Win32::NetworkManagement::WiFi::WLAN_INTERFACE_INFO,
) -> (WifiAdapter, bool) {
    use windows::Win32::NetworkManagement::WiFi::{
        WlanFreeMemory, WlanGetAvailableNetworkList, WlanGetNetworkBssList, WLAN_AVAILABLE_NETWORK_LIST, WLAN_BSS_ENTRY,
        WLAN_BSS_LIST, dot11_BSS_type_any, WLAN_AVAILABLE_NETWORK_INCLUDE_ALL_ADHOC_PROFILES,
        WLAN_AVAILABLE_NETWORK_INCLUDE_ALL_MANUAL_HIDDEN_PROFILES,
    };

    let name = wide(&info.strInterfaceDescription);
    let name = if name.is_empty() { "Wi-Fi".into() } else { name };
    let link = connected_link(handle, &info.InterfaceGuid);
    let mut networks = Vec::new();
    let mut limited = false;
    let mut denied = false;
    for secured in [true, false] {
        let mut list: *mut WLAN_BSS_LIST = std::ptr::null_mut();
        let code = WlanGetNetworkBssList(
            handle,
            &info.InterfaceGuid,
            None,
            dot11_BSS_type_any,
            secured,
            None,
            &mut list,
        );
        if code == 5 {
            denied = true;
        }
        if code != 0 || list.is_null() {
            continue;
        }
        let count = (*list).dwNumberOfItems as usize;
        let mut entry = (*list).wlanBssEntries.as_ptr();
        for _ in 0..count.min(128) {
            if entry.is_null() {
                break;
            }
            let item = &*entry;
            push_bss(&mut networks, item, link.as_ref());
            let step = (item.ulIeOffset as usize)
                .saturating_add(item.ulIeSize as usize)
                .max(std::mem::size_of::<WLAN_BSS_ENTRY>());
            entry = (entry as *const u8).add(step) as *const WLAN_BSS_ENTRY;
        }
        WlanFreeMemory(list.cast());
    }
    if networks.is_empty() {
        limited = denied;
        let flags = WLAN_AVAILABLE_NETWORK_INCLUDE_ALL_ADHOC_PROFILES
            | WLAN_AVAILABLE_NETWORK_INCLUDE_ALL_MANUAL_HIDDEN_PROFILES;
        let mut list: *mut WLAN_AVAILABLE_NETWORK_LIST = std::ptr::null_mut();
        let code = WlanGetAvailableNetworkList(handle, &info.InterfaceGuid, flags, None, &mut list);
        if code == 0 && !list.is_null() {
            let count = (*list).dwNumberOfItems as usize;
            let base = (*list).Network.as_ptr();
            for index in 0..count.min(128) {
                let item = &*base.add(index);
                let ssid = ssid_of(&item.dot11Ssid);
                let quality = item.wlanSignalQuality.min(100) as u8;
                let rssi = dbm_from_quality(quality);
                let connected = link.as_ref().is_some_and(|link| link.ssid == ssid);
                let bssid = if connected { link.as_ref().map(|link| link.bssid.clone()) } else { None };
                if networks.iter().any(|network| network.ssid == ssid && network.bssid == bssid) {
                    continue;
                }
                networks.push(WifiNetwork {
                    ssid,
                    bssid,
                    rssi_dbm: rssi,
                    quality,
                    channel: None,
                    frequency_mhz: None,
                    secured: item.bSecurityEnabled.as_bool(),
                    connected,
                });
            }
            WlanFreeMemory(list.cast());
        }
    }
    networks.sort_by(|left, right| right.rssi_dbm.cmp(&left.rssi_dbm).then(left.ssid.cmp(&right.ssid)));
    let connected = link.map(|mut link| {
        if let Some(network) = networks.iter().find(|network| network.connected) {
            link.rssi_dbm = network.rssi_dbm;
            link.quality = network.quality;
        }
        link
    });
    (
        WifiAdapter {
            name,
            connected,
            networks,
        },
        limited,
    )
}

#[cfg(windows)]
fn push_bss(
    networks: &mut Vec<WifiNetwork>,
    item: &windows::Win32::NetworkManagement::WiFi::WLAN_BSS_ENTRY,
    link: Option<&WifiLink>,
) {
    let bssid = mac_of(&item.dot11Bssid);
    if networks.iter().any(|network| network.bssid.as_deref() == Some(bssid.as_str())) {
        return;
    }
    let rssi_known = item.lRssi < 0;
    let rssi = if rssi_known {
        item.lRssi
    } else {
        dbm_from_quality(item.uLinkQuality.min(100) as u8)
    };
    let quality = quality_from_dbm(rssi);
    let frequency = if item.ulChCenterFrequency == 0 {
        None
    } else {
        Some(item.ulChCenterFrequency / 1000)
    };
    let connected = link.is_some_and(|link| link.bssid == bssid);
    networks.push(WifiNetwork {
        ssid: ssid_of(&item.dot11Ssid),
        bssid: Some(bssid),
        rssi_dbm: rssi,
        quality,
        channel: frequency.and_then(channel_of),
        frequency_mhz: frequency,
        secured: item.usCapabilityInformation & 0x0010 != 0,
        connected,
    });
}

#[cfg(windows)]
unsafe fn connected_link(
    handle: windows::Win32::Foundation::HANDLE,
    guid: *const windows::core::GUID,
) -> Option<WifiLink> {
    use windows::Win32::NetworkManagement::WiFi::{
        WlanFreeMemory, WlanQueryInterface, WLAN_CONNECTION_ATTRIBUTES, wlan_interface_state_connected,
        wlan_intf_opcode_current_connection,
    };
    let mut size = 0u32;
    let mut data: *mut core::ffi::c_void = std::ptr::null_mut();
    let code = WlanQueryInterface(handle, guid, wlan_intf_opcode_current_connection, None, &mut size, &mut data, None);
    if code != 0 || data.is_null() {
        return None;
    }
    let attrs = &*(data as *const WLAN_CONNECTION_ATTRIBUTES);
    let link = if attrs.isState == wlan_interface_state_connected {
        let assoc = &attrs.wlanAssociationAttributes;
        let quality = assoc.wlanSignalQuality.min(100) as u8;
        Some(WifiLink {
            ssid: ssid_of(&assoc.dot11Ssid),
            bssid: mac_of(&assoc.dot11Bssid),
            rssi_dbm: dbm_from_quality(quality),
            quality,
            rx_mbps: mbps(assoc.ulRxRate),
            tx_mbps: mbps(assoc.ulTxRate),
        })
    } else {
        None
    };
    WlanFreeMemory(data);
    link
}

#[cfg(windows)]
fn ssid_of(ssid: &windows::Win32::NetworkManagement::WiFi::DOT11_SSID) -> String {
    let len = (ssid.uSSIDLength as usize).min(ssid.ucSSID.len());
    let text = String::from_utf8_lossy(&ssid.ucSSID[..len]).trim().trim_matches('\0').to_string();
    if text.is_empty() { "Réseau masqué".into() } else { text }
}

#[cfg(windows)]
fn wide(value: &[u16]) -> String {
    let end = value.iter().position(|unit| *unit == 0).unwrap_or(value.len());
    String::from_utf16_lossy(&value[..end]).trim().to_string()
}

fn mac_of(mac: &[u8; 6]) -> String {
    mac.iter().map(|byte| format!("{byte:02X}")).collect::<Vec<_>>().join("-")
}

fn dbm_from_quality(quality: u8) -> i32 {
    i32::from(quality) / 2 - 100
}

fn quality_from_dbm(rssi: i32) -> u8 {
    if rssi <= -100 {
        0
    } else if rssi >= -50 {
        100
    } else {
        ((rssi + 100) * 2) as u8
    }
}

fn mbps(kbps: u32) -> Option<f64> {
    if kbps == 0 { None } else { Some((kbps as f64 / 100.0).round() / 10.0) }
}

fn channel_of(mhz: u32) -> Option<u32> {
    if (2412..=2472).contains(&mhz) {
        Some((mhz - 2407) / 5)
    } else if mhz == 2484 {
        Some(14)
    } else if (5180..=5885).contains(&mhz) {
        Some((mhz - 5000) / 5)
    } else if (5955..=7115).contains(&mhz) {
        Some((mhz - 5950) / 5)
    } else {
        None
    }
}

fn explain(code: u32) -> String {
    match code {
        5 => "Windows refuse la liste des réseaux. Active la localisation, puis autorise les applications de bureau.".into(),
        1062 => "Le service Wi-Fi de Windows n'est pas démarré.".into(),
        _ => format!("Lecture Wi-Fi impossible ({code})."),
    }
}
