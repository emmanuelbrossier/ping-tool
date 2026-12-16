use std::net::Ipv4Addr;

use windows::Win32::Foundation::HANDLE;
use windows::Win32::NetworkManagement::IpHelper::{
    IcmpCloseHandle, IcmpCreateFile, IcmpSendEcho, ICMP_ECHO_REPLY, IP_DEST_HOST_UNREACHABLE,
    IP_OPTION_INFORMATION, IP_REQ_TIMED_OUT, IP_SUCCESS, IP_TTL_EXPIRED_REASSEM, IP_TTL_EXPIRED_TRANSIT,
};

use crate::HopResult;

struct Icmp(HANDLE);

impl Drop for Icmp {
    fn drop(&mut self) {
        unsafe {
            let _ = IcmpCloseHandle(self.0);
        }
    }
}

struct Echo {
    address: Ipv4Addr,
    status: u32,
    rtt_ms: f64,
}

/// `IcmpSendEcho` attend une adresse au format `inet_addr` : les octets en ordre réseau en mémoire.
fn to_ipaddr(ip: Ipv4Addr) -> u32 {
    u32::from_le_bytes(ip.octets())
}

fn from_ipaddr(addr: u32) -> Ipv4Addr {
    Ipv4Addr::from(addr.to_le_bytes())
}

fn echo(ip: Ipv4Addr, timeout_ms: u32, ttl: u8) -> Option<Echo> {
    let icmp = unsafe { IcmpCreateFile().ok().map(Icmp)? };
    let payload = [0u8; 32];
    let options = IP_OPTION_INFORMATION {
        Ttl: ttl,
        Tos: 0,
        Flags: 0,
        OptionsSize: 0,
        OptionsData: std::ptr::null_mut(),
    };
    let mut buffer = vec![0u8; std::mem::size_of::<ICMP_ECHO_REPLY>() + payload.len() + 64];
    let replies = unsafe {
        IcmpSendEcho(
            icmp.0,
            to_ipaddr(ip),
            payload.as_ptr().cast(),
            payload.len() as u16,
            Some(&options),
            buffer.as_mut_ptr().cast(),
            buffer.len() as u32,
            timeout_ms,
        )
    };
    if replies == 0 {
        return Some(Echo {
            address: Ipv4Addr::UNSPECIFIED,
            status: IP_REQ_TIMED_OUT,
            rtt_ms: 0.0,
        });
    }
    let reply = unsafe { &*buffer.as_ptr().cast::<ICMP_ECHO_REPLY>() };
    let rtt_ms = if reply.RoundTripTime == 0 {
        0.5
    } else {
        reply.RoundTripTime as f64
    };
    Some(Echo {
        address: from_ipaddr(reply.Address),
        status: reply.Status,
        rtt_ms,
    })
}

pub fn ping_quick(ip: Ipv4Addr) -> Option<f64> {
    let reply = echo(ip, 300, 128)?;
    if reply.status == IP_SUCCESS {
        Some(reply.rtt_ms)
    } else {
        None
    }
}

pub fn mac(ip: Ipv4Addr) -> Option<String> {
    let mut bytes = [0u8; 8];
    let mut len = 6u32;
    let status = unsafe {
        windows::Win32::NetworkManagement::IpHelper::SendARP(
            to_ipaddr(ip),
            0,
            bytes.as_mut_ptr().cast(),
            &mut len,
        )
    };
    if status != 0 || len < 6 {
        return None;
    }
    Some(format!(
        "{:02X}-{:02X}-{:02X}-{:02X}-{:02X}-{:02X}",
        bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]
    ))
}
pub fn ping(ip: &str) -> Option<Option<f64>> {
    let ip: Ipv4Addr = ip.parse().ok()?;
    let reply = echo(ip, 2000, 128)?;
    if reply.status == IP_SUCCESS {
        Some(Some(reply.rtt_ms))
    } else {
        Some(None)
    }
}

pub fn trace(ip: &str) -> Option<Vec<HopResult>> {
    let dest: Ipv4Addr = ip.parse().ok()?;
    let mut hops = Vec::new();
    for ttl in 1u8..=12 {
        let Some(reply) = echo(dest, 800, ttl) else {
            return if hops.is_empty() { None } else { Some(hops) };
        };
        let heard = reply.status == IP_SUCCESS
            || reply.status == IP_TTL_EXPIRED_TRANSIT
            || reply.status == IP_TTL_EXPIRED_REASSEM
            || reply.status == IP_DEST_HOST_UNREACHABLE;
        if heard && !reply.address.is_unspecified() {
            let address = reply.address.to_string();
            hops.push(HopResult {
                hop: u32::from(ttl),
                ip: address.clone(),
                name: address,
                rtt_ms: Some(reply.rtt_ms),
                loss: false,
            });
        } else {
            hops.push(HopResult {
                hop: u32::from(ttl),
                ip: "*".into(),
                name: "*".into(),
                rtt_ms: None,
                loss: true,
            });
        }
        if reply.status == IP_SUCCESS {
            break;
        }
    }
    if hops.is_empty() { None } else { Some(hops) }
}
