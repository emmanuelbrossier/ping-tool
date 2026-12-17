use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MachineAddress {
    pub address: String,
    pub mask: String,
    pub prefix: u8,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MachineAdapter {
    pub name: String,
    pub description: String,
    pub kind: String,
    pub mac: String,
    pub up: bool,
    pub dhcp: bool,
    pub dhcp_server: String,
    pub lease_obtained: Option<u64>,
    pub lease_expires: Option<u64>,
    pub addresses: Vec<MachineAddress>,
    pub gateways: Vec<String>,
    pub dns: Vec<String>,
    pub speed_mbps: Option<u64>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MachineReport {
    pub name: String,
    pub domain: String,
    pub adapters: Vec<MachineAdapter>,
}

pub fn machine_info() -> Result<MachineReport, String> {
    #[cfg(windows)]
    {
        machine_windows()
    }
    #[cfg(not(windows))]
    {
        Err("La fiche de cette machine se lit depuis le programme Windows.".into())
    }
}

#[cfg(windows)]
fn machine_windows() -> Result<MachineReport, String> {
    let leases = leases();
    let mut adapters = adapters(&leases);
    adapters.sort_by(|left, right| {
        right.up.cmp(&left.up).then(left.kind.cmp(&right.kind)).then(left.name.cmp(&right.name))
    });
    Ok(MachineReport {
        name: computer_name(windows::Win32::System::SystemInformation::ComputerNameDnsHostname),
        domain: computer_name(windows::Win32::System::SystemInformation::ComputerNameDnsDomain),
        adapters,
    })
}

#[cfg(windows)]
struct Lease {
    dhcp: bool,
    server: String,
    obtained: Option<u64>,
    expires: Option<u64>,
}

#[cfg(windows)]
fn adapters(leases: &std::collections::HashMap<String, Lease>) -> Vec<MachineAdapter> {
    use std::alloc::{alloc, dealloc, Layout};
    use windows::Win32::Foundation::ERROR_BUFFER_OVERFLOW;
    use windows::Win32::NetworkManagement::IpHelper::{
        GetAdaptersAddresses, GAA_FLAG_INCLUDE_ALL_INTERFACES, GAA_FLAG_INCLUDE_GATEWAYS, GAA_FLAG_INCLUDE_PREFIX,
        IP_ADAPTER_ADDRESSES_LH,
    };
    use windows::Win32::Networking::WinSock::AF_UNSPEC;

    let mut found = Vec::new();
    unsafe {
        let mut size = 0u32;
        let flags = GAA_FLAG_INCLUDE_PREFIX | GAA_FLAG_INCLUDE_GATEWAYS | GAA_FLAG_INCLUDE_ALL_INTERFACES;
        let first = GetAdaptersAddresses(AF_UNSPEC.0 as u32, flags, None, None, &mut size);
        if first != ERROR_BUFFER_OVERFLOW.0 && first != 0 || size == 0 {
            return found;
        }
        let Ok(layout) = Layout::from_size_align(size as usize, 16) else {
            return found;
        };
        let raw = alloc(layout);
        if raw.is_null() {
            return found;
        }
        let status = GetAdaptersAddresses(AF_UNSPEC.0 as u32, flags, None, Some(raw.cast()), &mut size);
        if status == 0 {
            let mut current = raw as *const IP_ADAPTER_ADDRESSES_LH;
            while !current.is_null() {
                if let Some(adapter) = read_adapter(&*current, leases) {
                    found.push(adapter);
                }
                current = (*current).Next;
            }
        }
        dealloc(raw, layout);
    }
    found
}

#[cfg(windows)]
fn read_adapter(
    adapter: &windows::Win32::NetworkManagement::IpHelper::IP_ADAPTER_ADDRESSES_LH,
    leases: &std::collections::HashMap<String, Lease>,
) -> Option<MachineAdapter> {
    let name = wide(adapter.FriendlyName);
    if name.is_empty() {
        return None;
    }
    let id = ansi(adapter.AdapterName);
    let lease = leases.get(&id);
    let flags = unsafe { adapter.Anonymous2.Flags };
    let addresses = unicast(adapter.FirstUnicastAddress);
    let mac = mac_of(&adapter.PhysicalAddress, adapter.PhysicalAddressLength);
    let up = adapter.OperStatus.0 == 1;
    if addresses.is_empty() && !up && mac.is_empty() {
        return None;
    }
    let kind = kind_of(adapter.IfType);
    let ipv4 = addresses.iter().any(|address| address.address.contains('.'));
    if kind == "tunnel" && !ipv4 {
        return None;
    }
    let dhcp = flags & 4 != 0 || lease.is_some_and(|item| item.dhcp);
    let speed = adapter.TransmitLinkSpeed / 1_000_000;
    let server = socket_text(&adapter.Dhcpv4Server).filter(|text| text != "0.0.0.0");
    Some(MachineAdapter {
        name,
        description: wide(adapter.Description),
        kind,
        mac,
        up,
        dhcp,
        dhcp_server: server.or_else(|| lease.map(|item| item.server.clone())).unwrap_or_default(),
        lease_obtained: lease.and_then(|item| item.obtained),
        lease_expires: lease.and_then(|item| item.expires),
        addresses,
        gateways: sockets(adapter.FirstGatewayAddress as *const u8, gateway_next, gateway_address),
        dns: sockets(adapter.FirstDnsServerAddress as *const u8, dns_next, dns_address),
        speed_mbps: if speed == 0 { None } else { Some(speed) },
    })
}

#[cfg(windows)]
fn unicast(mut current: *mut windows::Win32::NetworkManagement::IpHelper::IP_ADAPTER_UNICAST_ADDRESS_LH) -> Vec<MachineAddress> {
    let mut found = Vec::new();
    unsafe {
        while !current.is_null() {
            let entry = &*current;
            if let Some(address) = socket_text(&entry.Address) {
                if address != "0.0.0.0" && address != "::" {
                    let prefix = entry.OnLinkPrefixLength;
                    let mask = if prefix <= 32 && address.contains('.') { mask_of(prefix) } else { String::new() };
                    if !found.iter().any(|item: &MachineAddress| item.address == address) {
                        found.push(MachineAddress { address, mask, prefix });
                    }
                }
            }
            current = entry.Next;
        }
    }
    found
}

#[cfg(windows)]
fn leases() -> std::collections::HashMap<String, Lease> {
    use std::alloc::{alloc, dealloc, Layout};
    use windows::Win32::Foundation::ERROR_BUFFER_OVERFLOW;
    use windows::Win32::NetworkManagement::IpHelper::{GetAdaptersInfo, IP_ADAPTER_INFO};

    let mut found = std::collections::HashMap::new();
    unsafe {
        let mut size = 0u32;
        let first = GetAdaptersInfo(None, &mut size);
        if first != ERROR_BUFFER_OVERFLOW.0 || size == 0 {
            return found;
        }
        let Ok(layout) = Layout::from_size_align(size as usize, 16) else {
            return found;
        };
        let raw = alloc(layout);
        if raw.is_null() {
            return found;
        }
        if GetAdaptersInfo(Some(raw.cast()), &mut size) == 0 {
            let mut current = raw as *const IP_ADAPTER_INFO;
            while !current.is_null() {
                let info = &*current;
                let id = ansi_bytes(&info.AdapterName);
                let server = ip_text(&info.DhcpServer.IpAddress.String);
                let obtained = unix_time(info.LeaseObtained);
                let expires = unix_time(info.LeaseExpires);
                if !id.is_empty() {
                    found.insert(
                        id,
                        Lease {
                            dhcp: info.DhcpEnabled != 0,
                            server: if server == "0.0.0.0" { String::new() } else { server },
                            obtained,
                            expires,
                        },
                    );
                }
                current = info.Next;
            }
        }
        dealloc(raw, layout);
    }
    found
}

#[cfg(windows)]
fn gateway_next(raw: *const u8) -> *const u8 {
    unsafe { (*(raw as *const windows::Win32::NetworkManagement::IpHelper::IP_ADAPTER_GATEWAY_ADDRESS_LH)).Next as *const u8 }
}

#[cfg(windows)]
fn gateway_address(raw: *const u8) -> Option<String> {
    let entry = unsafe { &*(raw as *const windows::Win32::NetworkManagement::IpHelper::IP_ADAPTER_GATEWAY_ADDRESS_LH) };
    socket_text(&entry.Address)
}

#[cfg(windows)]
fn dns_next(raw: *const u8) -> *const u8 {
    unsafe { (*(raw as *const windows::Win32::NetworkManagement::IpHelper::IP_ADAPTER_DNS_SERVER_ADDRESS_XP)).Next as *const u8 }
}

#[cfg(windows)]
fn dns_address(raw: *const u8) -> Option<String> {
    let entry = unsafe { &*(raw as *const windows::Win32::NetworkManagement::IpHelper::IP_ADAPTER_DNS_SERVER_ADDRESS_XP) };
    socket_text(&entry.Address)
}

#[cfg(windows)]
fn sockets(start: *const u8, next: fn(*const u8) -> *const u8, read: fn(*const u8) -> Option<String>) -> Vec<String> {
    let mut found = Vec::new();
    let mut current = start;
    let mut guard = 0;
    while !current.is_null() && guard < 32 {
        if let Some(text) = read(current) {
            if text != "0.0.0.0" && !found.contains(&text) {
                found.push(text);
            }
        }
        current = next(current);
        guard += 1;
    }
    found
}

#[cfg(windows)]
fn socket_text(address: &windows::Win32::Networking::WinSock::SOCKET_ADDRESS) -> Option<String> {
    use windows::Win32::Networking::WinSock::{AF_INET, AF_INET6, SOCKADDR_IN, SOCKADDR_IN6};
    if address.lpSockaddr.is_null() {
        return None;
    }
    unsafe {
        let family = (*address.lpSockaddr).sa_family;
        if family == AF_INET {
            let sin = &*(address.lpSockaddr as *const SOCKADDR_IN);
            let ip = std::net::Ipv4Addr::from(sin.sin_addr.S_un.S_addr.to_le_bytes());
            return Some(ip.to_string());
        }
        if family == AF_INET6 {
            let sin = &*(address.lpSockaddr as *const SOCKADDR_IN6);
            let ip = std::net::Ipv6Addr::from(sin.sin6_addr.u.Byte);
            return Some(ip.to_string());
        }
    }
    None
}

#[cfg(windows)]
fn computer_name(kind: windows::Win32::System::SystemInformation::COMPUTER_NAME_FORMAT) -> String {
    use windows::Win32::System::SystemInformation::GetComputerNameExW;
    use windows::core::PWSTR;
    unsafe {
        let mut size = 0u32;
        let _ = GetComputerNameExW(kind, None, &mut size);
        if size == 0 {
            return String::new();
        }
        let mut buffer = vec![0u16; size as usize];
        if GetComputerNameExW(kind, Some(PWSTR(buffer.as_mut_ptr())), &mut size).is_err() {
            return String::new();
        }
        let end = buffer.iter().position(|unit| *unit == 0).unwrap_or(buffer.len());
        String::from_utf16_lossy(&buffer[..end]).trim().to_string()
    }
}

#[cfg(windows)]
fn wide(value: windows::core::PWSTR) -> String {
    if value.is_null() {
        return String::new();
    }
    unsafe { value.to_string() }.unwrap_or_default().trim().to_string()
}

#[cfg(windows)]
fn ansi(value: windows::core::PSTR) -> String {
    if value.is_null() {
        return String::new();
    }
    unsafe {
        let mut length = 0usize;
        while *value.0.add(length) != 0 && length < 260 {
            length += 1;
        }
        let bytes = std::slice::from_raw_parts(value.0 as *const u8, length);
        String::from_utf8_lossy(bytes).trim().to_string()
    }
}

#[cfg(windows)]
fn ansi_bytes(bytes: &[i8]) -> String {
    let end = bytes.iter().position(|unit| *unit == 0).unwrap_or(bytes.len());
    let raw: Vec<u8> = bytes[..end].iter().map(|unit| *unit as u8).collect();
    String::from_utf8_lossy(&raw).trim().to_string()
}

#[cfg(windows)]
fn ip_text(bytes: &[i8]) -> String {
    ansi_bytes(bytes)
}

#[cfg(windows)]
fn mac_of(bytes: &[u8], length: u32) -> String {
    let length = (length as usize).min(bytes.len());
    if length == 0 {
        return String::new();
    }
    bytes[..length].iter().map(|byte| format!("{byte:02X}")).collect::<Vec<_>>().join(":")
}

#[cfg(windows)]
fn kind_of(kind: u32) -> String {
    match kind {
        6 => "ethernet".into(),
        71 => "wifi".into(),
        24 => "loopback".into(),
        23 | 131 => "tunnel".into(),
        _ => "autre".into(),
    }
}

#[cfg(windows)]
fn unix_time(value: i64) -> Option<u64> {
    if value <= 0 {
        None
    } else {
        Some(value as u64)
    }
}

fn mask_of(prefix: u8) -> String {
    if prefix > 32 {
        return String::new();
    }
    let bits = if prefix == 0 { 0 } else { u32::MAX << (32 - prefix) };
    std::net::Ipv4Addr::from(bits).to_string()
}

#[cfg(test)]
mod tests {
    use super::mask_of;

    #[test]
    fn writes_a_dotted_mask() {
        assert_eq!(mask_of(24), "255.255.255.0");
        assert_eq!(mask_of(32), "255.255.255.255");
        assert_eq!(mask_of(0), "0.0.0.0");
    }
}
