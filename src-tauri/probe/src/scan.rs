use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;

const MAX_HOSTS: u32 = 512;
const WORKERS: usize = 16;

const SERVICES: &[(u16, &str, &str)] = &[
    (80, "web", "Web"),
    (443, "secure", "Web sécurisé"),
    (8080, "web", "Web 8080"),
    (8443, "secure", "Web 8443"),
    (3389, "rdp", "Bureau à distance"),
    (22, "ssh", "SSH"),
    (445, "share", "Partage"),
    (5900, "screen", "Écran"),
];

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScanService {
    pub port: u16,
    pub kind: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScanHost {
    pub ip: String,
    pub rtt_ms: Option<f64>,
    pub name: Option<String>,
    pub mac: Option<String>,
    pub vendor: Option<String>,
    pub services: Vec<ScanService>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub scanned: u32,
    pub hosts: Vec<ScanHost>,
}

pub fn scan_range(spec: String) -> Result<ScanReport, String> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| scan_range_inner(spec))) {
        Ok(result) => result,
        Err(_) => Err("L’analyse a été interrompue. Essaie une plage plus courte.".into()),
    }
}

fn scan_range_inner(spec: String) -> Result<ScanReport, String> {
    let ips = parse_range(&spec)?;
    let pending = Mutex::new(ips.clone());
    let found = Mutex::new(Vec::new());
    let workers = WORKERS.min(ips.len().max(1));
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                loop {
                    let Some(ip) = pending.lock().expect("file").pop() else {
                        break;
                    };
                    if let Some(host) = inspect(ip) {
                        found.lock().expect("résultats").push(host);
                    }
                }
            });
        }
    });
    let mut hosts = found.into_inner().expect("résultats");
    hosts.sort_by_key(|host| host.ip.parse::<Ipv4Addr>().unwrap_or(Ipv4Addr::UNSPECIFIED));
    Ok(ScanReport {
        scanned: ips.len() as u32,
        hosts,
    })
}

fn inspect(ip: Ipv4Addr) -> Option<ScanHost> {
    let rtt_ms = ping_quick(ip);
    let services = SERVICES
        .iter()
        .filter(|(port, _, _)| port_open(ip, *port))
        .map(|(port, kind, label)| ScanService {
            port: *port,
            kind: (*kind).to_string(),
            label: (*label).to_string(),
        })
        .collect::<Vec<_>>();
    if rtt_ms.is_none() && services.is_empty() {
        return None;
    }
    let mac = mac_of(ip);
    let vendor = mac.as_deref().and_then(vendor_of);
    Some(ScanHost {
        ip: ip.to_string(),
        rtt_ms,
        name: reverse_name(ip),
        mac,
        vendor,
        services,
    })
}

fn port_open(ip: Ipv4Addr, port: u16) -> bool {
    let address = SocketAddr::from((ip, port));
    TcpStream::connect_timeout(&address, Duration::from_millis(120)).is_ok()
}

fn reverse_name(ip: Ipv4Addr) -> Option<String> {
    let looked = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| dns_lookup::lookup_addr(&ip.into())));
    let name = looked.ok()?.ok()?;
    let trimmed = name.trim().trim_end_matches('.').to_string();
    if trimmed.is_empty() || trimmed == ip.to_string() {
        None
    } else {
        Some(trimmed)
    }
}

fn ping_quick(ip: Ipv4Addr) -> Option<f64> {
    #[cfg(windows)]
    {
        return crate::winicmp::ping_quick(ip);
    }
    #[cfg(not(windows))]
    {
        let _ = ip;
        None
    }
}

fn vendor_of(mac: &str) -> Option<String> {
    let bytes = mac_bytes(mac)?;
    if bytes[0] & 0x02 != 0 {
        return Some("Adresse locale".into());
    }
    if bytes[0] & 0x01 != 0 {
        return None;
    }
    const STRIDE: usize = 36;
    let table = include_bytes!("oui.bin");
    let key = ((bytes[0] as u32) << 16) | ((bytes[1] as u32) << 8) | bytes[2] as u32;
    let mut low = 0usize;
    let mut high = table.len() / STRIDE;
    while low < high {
        let mid = (low + high) / 2;
        let record = &table[mid * STRIDE..mid * STRIDE + 3];
        let found = ((record[0] as u32) << 16) | ((record[1] as u32) << 8) | record[2] as u32;
        match found.cmp(&key) {
            std::cmp::Ordering::Less => low = mid + 1,
            std::cmp::Ordering::Greater => high = mid,
            std::cmp::Ordering::Equal => {
                let name = &table[mid * STRIDE + 3..mid * STRIDE + STRIDE];
                let end = name.iter().position(|byte| *byte == 0).unwrap_or(name.len());
                let text = String::from_utf8_lossy(&name[..end]).trim().to_string();
                return if text.is_empty() { None } else { Some(text) };
            }
        }
    }
    None
}

fn mac_bytes(mac: &str) -> Option<[u8; 6]> {
    let mut bytes = [0u8; 6];
    let mut index = 0;
    for part in mac.split(['-', ':']) {
        if index == 6 || part.len() != 2 {
            return None;
        }
        bytes[index] = u8::from_str_radix(part, 16).ok()?;
        index += 1;
    }
    if index == 6 { Some(bytes) } else { None }
}

fn mac_of(ip: Ipv4Addr) -> Option<String> {
    #[cfg(windows)]
    {
        return crate::winicmp::mac(ip);
    }
    #[cfg(not(windows))]
    {
        let _ = ip;
        None
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalRange {
    pub name: String,
    pub address: String,
    pub range: String,
    pub preferred: bool,
}

pub fn local_ranges() -> Vec<LocalRange> {
    #[cfg(windows)]
    {
        let found = adapter_ranges();
        if !found.is_empty() {
            return found;
        }
        return ipconfig_ranges();
    }
    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

pub fn range_of(octets: [u8; 4], prefix: u8) -> Option<(String, String)> {
    if octets[0] == 0 || octets[0] == 127 || octets[0] >= 224 {
        return None;
    }
    let prefix = if prefix == 0 || prefix > 30 { 24 } else { prefix.max(24) };
    let ip = u32::from(Ipv4Addr::from(octets));
    let mask = u32::MAX << (32 - prefix);
    let start = (ip & mask) + 1;
    let end = (ip & mask) | !mask;
    let end = end.saturating_sub(1);
    if end <= start || end - start + 1 > MAX_HOSTS {
        return None;
    }
    let address = Ipv4Addr::from(octets).to_string();
    Some((address, format!("{}-{}", Ipv4Addr::from(start), Ipv4Addr::from(end))))
}

#[cfg(windows)]
fn adapter_ranges() -> Vec<LocalRange> {
    use std::alloc::{alloc, dealloc, Layout};
    use windows::Win32::Foundation::ERROR_BUFFER_OVERFLOW;
    use windows::Win32::NetworkManagement::IpHelper::{
        GetAdaptersAddresses, GAA_FLAG_INCLUDE_GATEWAYS, GAA_FLAG_INCLUDE_PREFIX, IP_ADAPTER_ADDRESSES_LH,
    };
    use windows::Win32::Networking::WinSock::{AF_INET, SOCKADDR_IN};

    let mut found = Vec::new();
    unsafe {
        let mut size = 0u32;
        let flags = GAA_FLAG_INCLUDE_PREFIX | GAA_FLAG_INCLUDE_GATEWAYS;
        let first = GetAdaptersAddresses(AF_INET.0 as u32, flags, None, None, &mut size);
        if first != ERROR_BUFFER_OVERFLOW.0 && first != 0 {
            return found;
        }
        if size == 0 {
            return found;
        }
        let layout = Layout::from_size_align(size as usize, 16).ok();
        let Some(layout) = layout else {
            return found;
        };
        let raw = alloc(layout);
        if raw.is_null() {
            return found;
        }
        let status = GetAdaptersAddresses(
            AF_INET.0 as u32,
            flags,
            None,
            Some(raw.cast()),
            &mut size,
        );
        if status == 0 {
            let mut current = raw as *const IP_ADAPTER_ADDRESSES_LH;
            while !current.is_null() {
                let adapter = &*current;
                let mut unicast = adapter.FirstUnicastAddress;
                while !unicast.is_null() {
                    let entry = &*unicast;
                    let sock = entry.Address.lpSockaddr;
                    if !sock.is_null() && (*sock).sa_family == AF_INET {
                        let sin = &*(sock as *const SOCKADDR_IN);
                        let octets = sin.sin_addr.S_un.S_addr.to_le_bytes();
                        if let Some((address, range)) = range_of(octets, entry.OnLinkPrefixLength) {
                            let name = adapter_name(adapter.FriendlyName);
                            if !found.iter().any(|item: &LocalRange| item.range == range) {
                                let preferred = machine_subnet(
                                    adapter.OperStatus.0,
                                    adapter.IfType,
                                    !adapter.FirstGatewayAddress.is_null(),
                                    octets,
                                    &name,
                                );
                                found.push(LocalRange {
                                    name,
                                    address,
                                    range,
                                    preferred,
                                });
                            }
                        }
                    }
                    unicast = entry.Next;
                }
                current = adapter.Next;
            }
        }
        dealloc(raw, layout);
    }
    mark_preferred(&mut found);
    found
}

fn machine_subnet(status: i32, if_type: u32, gateway: bool, octets: [u8; 4], name: &str) -> bool {
    const UP: i32 = 1;
    const ETHERNET: u32 = 6;
    const WIFI: u32 = 71;
    status == UP
        && gateway
        && matches!(if_type, ETHERNET | WIFI)
        && !is_link_local(octets)
        && !is_side_adapter(name)
}

fn is_link_local(octets: [u8; 4]) -> bool {
    octets[0] == 169 && octets[1] == 254
}

fn is_side_adapter(name: &str) -> bool {
    let name = name.to_lowercase();
    [
        "bluetooth",
        "hotspot",
        "vpn",
        "virtual",
        "hyper-v",
        "vethernet",
        "loopback",
        "tunnel",
        "teredo",
        "isatap",
        "wintun",
        "wireguard",
        "tailscale",
    ]
    .iter()
    .any(|word| name.contains(word))
}

fn mark_preferred(found: &mut [LocalRange]) {
    if !found.iter().any(|item| item.preferred) {
        if let Some(item) = found.iter_mut().find(|item| {
            let ip = item.address.parse::<Ipv4Addr>().unwrap_or(Ipv4Addr::UNSPECIFIED);
            !is_link_local(ip.octets()) && !is_side_adapter(&item.name)
        }) {
            item.preferred = true;
        }
    }
    let Some(index) = found.iter().position(|item| item.preferred) else {
        return;
    };
    for (at, item) in found.iter_mut().enumerate() {
        item.preferred = at == index;
    }
}

#[cfg(windows)]
fn ipconfig_ranges() -> Vec<LocalRange> {
    let output = std::process::Command::new("ipconfig").output();
    let Ok(output) = output else {
        return Vec::new();
    };
    ranges_from_ipconfig(&String::from_utf8_lossy(&output.stdout))
}

fn ranges_from_ipconfig(text: &str) -> Vec<LocalRange> {
    let mut found = Vec::new();
    let mut name = "Réseau".to_string();
    let mut pending: Option<Ipv4Addr> = None;
    for line in text.lines() {
        let trimmed = line.trim();
        if !line.starts_with([' ', '\t']) && trimmed.ends_with(':') && !trimmed.contains('.') {
            name = trimmed.trim_end_matches(':').trim().chars().take(48).collect();
            if name.is_empty() {
                name = "Réseau".into();
            }
            pending = None;
            continue;
        }
        let Some(ip) = first_ipv4(trimmed) else {
            continue;
        };
        if is_mask(ip) {
            if let Some(address) = pending.take() {
                push_range(&mut found, &name, address, prefix_of(ip));
            }
        } else if !skip_address(ip) {
            pending = Some(ip);
        }
    }
    mark_preferred(&mut found);
    found
}

fn first_ipv4(line: &str) -> Option<Ipv4Addr> {
    let bytes = line.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index].is_ascii_digit() {
            let start = index;
            while index < bytes.len() && (bytes[index].is_ascii_digit() || bytes[index] == b'.') {
                index += 1;
            }
            if let Ok(ip) = std::str::from_utf8(&bytes[start..index]).unwrap_or("").parse::<Ipv4Addr>() {
                return Some(ip);
            }
        } else {
            index += 1;
        }
    }
    None
}

fn is_mask(ip: Ipv4Addr) -> bool {
    let value = u32::from(ip);
    value != 0 && value.leading_ones() + value.trailing_zeros() == 32 && value.leading_ones() > 0
}

fn prefix_of(mask: Ipv4Addr) -> u8 {
    u32::from(mask).leading_ones() as u8
}

fn skip_address(ip: Ipv4Addr) -> bool {
    let [a, _, _, _] = ip.octets();
    a == 0 || a == 127 || a >= 224
}

fn push_range(found: &mut Vec<LocalRange>, name: &str, address: Ipv4Addr, prefix: u8) {
    let octets = address.octets();
    let Some((address, range)) = range_of(octets, prefix) else {
        return;
    };
    if found.iter().any(|item| item.range == range) {
        return;
    }
    found.push(LocalRange {
        name: name.to_string(),
        address,
        range,
        preferred: !is_link_local(octets) && !is_side_adapter(name),
    });
}

#[cfg(windows)]
fn adapter_name(name: windows::core::PWSTR) -> String {
    if name.is_null() {
        return "Réseau".into();
    }
    let text = unsafe { name.to_string() }.unwrap_or_default();
    let text = text.trim();
    if text.is_empty() {
        "Réseau".into()
    } else {
        text.chars().take(48).collect()
    }
}

pub fn parse_range(spec: &str) -> Result<Vec<Ipv4Addr>, String> {
    let spec = spec.trim();
    let Some((start_raw, end_raw)) = spec.split_once('-') else {
        return Err("Indique une plage, par exemple 192.168.1.1-254.".into());
    };
    let start: Ipv4Addr = start_raw
        .trim()
        .parse()
        .map_err(|_| "Début de plage invalide. Exemple : 192.168.1.1-254.")?;
    let end_raw = end_raw.trim();
    let end = if end_raw.contains('.') {
        end_raw
            .parse::<Ipv4Addr>()
            .map_err(|_| "Fin de plage invalide.")?
    } else {
        let last: u8 = end_raw.parse().map_err(|_| "Fin de plage invalide. Exemple : 254.")?;
        let mut octets = start.octets();
        octets[3] = last;
        Ipv4Addr::from(octets)
    };
    let from = u32::from(start);
    let to = u32::from(end);
    if to < from {
        return Err("La fin de la plage est avant le début.".into());
    }
    let count = to - from + 1;
    if count > MAX_HOSTS {
        return Err(format!("{MAX_HOSTS} adresses maximum."));
    }
    if start.octets()[0] >= 224 || end.octets()[0] >= 224 {
        return Err("Les adresses de diffusion ne se sondent pas.".into());
    }
    Ok((from..=to).map(Ipv4Addr::from).collect())
}

#[cfg(test)]
mod tests {
    use super::parse_range;

    #[test]
    fn last_octet_range() {
        let ips = parse_range("192.168.1.1-3").unwrap();
        assert_eq!(ips.len(), 3);
        assert_eq!(ips[0].to_string(), "192.168.1.1");
        assert_eq!(ips[2].to_string(), "192.168.1.3");
    }

    #[test]
    fn full_end_address() {
        let ips = parse_range("10.0.0.1-10.0.0.2").unwrap();
        assert_eq!(ips.len(), 2);
    }

    #[test]
    fn rejects_a_wide_span() {
        assert!(parse_range("10.0.0.1-10.1.0.1").is_err());
    }

    #[test]
    fn reads_ipconfig_in_french() {
        let text = "\
Carte Ethernet Ethernet :\r\n\
\r\n\
   Adresse IPv4. . . . . . . . . . . . . .: 192.168.61.15\r\n\
   Masque de sous-réseau . . . . . . . . .: 255.255.255.0\r\n\
";
        let ranges = super::ranges_from_ipconfig(text);
        assert_eq!(ranges.len(), 1);
        assert_eq!(ranges[0].address, "192.168.61.15");
        assert_eq!(ranges[0].range, "192.168.61.1-192.168.61.254");
    }

    #[test]
    fn subnet_from_host() {
        let (_, range) = super::range_of([192, 168, 1, 42], 24).unwrap();
        assert_eq!(range, "192.168.1.1-192.168.1.254");
        let (_, narrowed) = super::range_of([10, 2, 3, 4], 16).unwrap();
        assert_eq!(narrowed, "10.2.3.1-10.2.3.254");
    }
}
