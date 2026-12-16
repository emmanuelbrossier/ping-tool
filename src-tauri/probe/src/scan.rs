use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;

const MAX_HOSTS: u32 = 512;
const WORKERS: usize = 32;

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
    pub services: Vec<ScanService>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub scanned: u32,
    pub hosts: Vec<ScanHost>,
}

pub fn scan_range(spec: String) -> Result<ScanReport, String> {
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
    let (rtt_ms, services) = std::thread::scope(|scope| {
        let ping = scope.spawn(move || ping_quick(ip));
        let checks: Vec<_> = SERVICES
            .iter()
            .map(|service| scope.spawn(move || port_open(ip, service.0).then_some(*service)))
            .collect();
        let rtt_ms = ping.join().ok().flatten();
        let services = checks
            .into_iter()
            .filter_map(|handle| handle.join().ok().flatten())
            .map(|(port, kind, label)| ScanService {
                port,
                kind: kind.to_string(),
                label: label.to_string(),
            })
            .collect::<Vec<_>>();
        (rtt_ms, services)
    });
    if rtt_ms.is_none() && services.is_empty() {
        return None;
    }
    Some(ScanHost {
        ip: ip.to_string(),
        rtt_ms,
        name: reverse_name(ip),
        mac: mac_of(ip),
        services,
    })
}

fn port_open(ip: Ipv4Addr, port: u16) -> bool {
    let address = SocketAddr::from((ip, port));
    TcpStream::connect_timeout(&address, Duration::from_millis(180)).is_ok()
}

fn reverse_name(ip: Ipv4Addr) -> Option<String> {
    let name = dns_lookup::lookup_addr(&ip.into()).ok()?;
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
}

pub fn local_ranges() -> Vec<LocalRange> {
    #[cfg(windows)]
    {
        return windows_ranges();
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
fn windows_ranges() -> Vec<LocalRange> {
    use windows::Win32::NetworkManagement::IpHelper::{GetAdaptersAddresses, GAA_FLAG_INCLUDE_PREFIX, IP_ADAPTER_ADDRESSES_LH};
    use windows::Win32::Networking::WinSock::{AF_INET, SOCKADDR_IN};

    let mut found = Vec::new();
    unsafe {
        let mut size = 15_000u32;
        let mut buffer = vec![0u8; size as usize];
        let status = GetAdaptersAddresses(
            AF_INET.0 as u32,
            GAA_FLAG_INCLUDE_PREFIX,
            None,
            Some(buffer.as_mut_ptr().cast()),
            &mut size,
        );
        if status != 0 {
            return found;
        }
        let mut current = buffer.as_ptr() as *const IP_ADAPTER_ADDRESSES_LH;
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
                            found.push(LocalRange { name, address, range });
                        }
                    }
                }
                unicast = entry.Next;
            }
            current = adapter.Next;
        }
    }
    found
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
    fn subnet_from_host() {
        let (_, range) = super::range_of([192, 168, 1, 42], 24).unwrap();
        assert_eq!(range, "192.168.1.1-192.168.1.254");
        let (_, narrowed) = super::range_of([10, 2, 3, 4], 16).unwrap();
        assert_eq!(narrowed, "10.2.3.1-10.2.3.254");
    }
}
