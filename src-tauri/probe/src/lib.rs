mod disk;
mod netgear_web;
mod scan;
mod switch;
mod term;
mod wifi;

pub use disk::{delete_path, open_path, properties_path, scan_disk, volumes, DiskNode, DiskProgress, DiskReport, Volume};
pub use term::{spawn_term, TermEntry, TermHandle, TermNote, TermOrder};

pub use scan::{local_ranges, scan_range, LocalRange, ScanHost, ScanReport, ScanService};
pub use switch::{read_switch, SwitchPort, SwitchReport};
pub use wifi::{wifi_live, wifi_scan, LiveLink, LiveReport, WifiAdapter, WifiLink, WifiNetwork, WifiReport};

pub fn tool_target(id: &str) -> Option<(&'static str, &'static str)> {
    match id {
        "resmon" => Some(("resmon.exe", "")),
        "perfmon-rel" => Some(("perfmon.exe", "/rel")),
        "appwiz" => Some(("control.exe", "/name Microsoft.ProgramsAndFeatures")),
        "ncpa" => Some(("control.exe", "netconnections")),
        "lusrmgr" => Some(("mmc.exe", "lusrmgr.msc")),
        "msinfo32" => Some(("msinfo32.exe", "")),
        "devmgmt" => Some(("mmc.exe", "devmgmt.msc")),
        "sysdm" => Some(("control.exe", "sysdm.cpl")),
        _ => None,
    }
}

pub fn open_system_tool(id: &str) -> Result<(), String> {
    let Some((file, params)) = tool_target(id) else {
        return Err("Outil inconnu.".into());
    };
    #[cfg(windows)]
    {
        return shell_open(file, params);
    }
    #[cfg(not(windows))]
    {
        let _ = (file, params);
        Err("Ces outils s'ouvrent depuis le programme Windows.".into())
    }
}

#[cfg(windows)]
fn shell_open(file: &str, params: &str) -> Result<(), String> {
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    use windows::core::PCWSTR;
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
    let full = std::path::Path::new(root.trim_end_matches(['\\', '/'])).join("System32").join(file);
    let verb = wide("open");
    let file = wide(&full.to_string_lossy());
    let params = wide(params);
    let result = unsafe {
        ShellExecuteW(
            None,
            PCWSTR(verb.as_ptr()),
            PCWSTR(file.as_ptr()),
            if params.len() > 1 { PCWSTR(params.as_ptr()) } else { PCWSTR::null() },
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if (result.0 as isize) <= 32 {
        Err("Impossible d'ouvrir l'outil.".into())
    } else {
        Ok(())
    }
}

#[cfg(windows)]
fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

use std::net::ToSocketAddrs;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use regex::Regex;
use serde::Serialize;

const PROBE_LIMIT: usize = 100;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProbeResult {
    pub host: String,
    pub ok: bool,
    pub rtt_ms: Option<f64>,
    pub loss: bool,
    pub ip: Option<String>,
    pub method: String,
    pub port: Option<u16>,
    pub error: Option<String>,
    pub at: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HopResult {
    pub hop: u32,
    pub ip: String,
    pub name: String,
    pub rtt_ms: Option<f64>,
    pub loss: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PathResult {
    pub host: String,
    pub ip: Option<String>,
    pub hops: Vec<HopResult>,
    pub mode: String,
    pub error: Option<String>,
}

pub fn probe_many(hosts: Vec<String>) -> Result<Vec<ProbeResult>, String> {
    let hosts = clean_hosts(hosts)?;
    std::thread::scope(|scope| {
        let handles: Vec<_> = hosts
            .into_iter()
            .map(|host| scope.spawn(move || probe_one(host)))
            .collect();
        Ok(handles.into_iter().map(|handle| handle.join().expect("sonde")).collect())
    })
}

pub fn discover_many(hosts: Vec<String>) -> Result<Vec<PathResult>, String> {
    let hosts = clean_hosts(hosts)?;
    let tool = traceroute_tool();
    Ok(hosts.into_iter().map(|host| discover_one(host, tool)).collect())
}

fn probe_one(host: String) -> ProbeResult {
    let at = now_ms();
    match resolve_address(&host) {
        Ok(ip) => match icmp_ping(&ip) {
            Some(Some(rtt)) => ProbeResult {
                host,
                ok: true,
                rtt_ms: Some(rtt),
                loss: false,
                ip: Some(ip),
                method: "icmp".into(),
                port: None,
                error: None,
                at,
            },
            Some(None) => ProbeResult {
                host,
                ok: false,
                rtt_ms: None,
                loss: true,
                ip: Some(ip),
                method: "icmp".into(),
                port: None,
                error: Some("Pas de réponse ICMP".into()),
                at,
            },
            None => tcp_fallback(host, ip, at),
        },
        Err(error) => failed(host, error, at),
    }
}

#[cfg(windows)]
mod winicmp;

fn icmp_ping(ip: &str) -> Option<Option<f64>> {
    #[cfg(windows)]
    if let Some(result) = winicmp::ping(ip) {
        return Some(result);
    }
    icmp_ping_command(ip)
}

fn icmp_ping_command(ip: &str) -> Option<Option<f64>> {
    if !has_ping() {
        return None;
    }
    let args: [&str; 5] = if cfg!(windows) {
        ["-n", "1", "-w", "2000", ip]
    } else {
        ["-c", "1", "-W", "2", ip]
    };
    let (stdout, code) = run("ping", &args, Duration::from_secs(4));
    let rtt = parse_ping_rtt(&stdout);
    if rtt.is_some() || code == 0 && stdout.to_ascii_lowercase().contains("ttl") {
        Some(rtt.or(Some(0.5)))
    } else if has_ping() {
        Some(None)
    } else {
        None
    }
}

fn tcp_fallback(host: String, ip: String, at: u64) -> ProbeResult {
    if let Some(rtt) = tcp_connect(&ip, 443, Duration::from_millis(2500)) {
        return ProbeResult {
            host,
            ok: true,
            rtt_ms: Some(rtt),
            loss: false,
            ip: Some(ip),
            method: "tcp".into(),
            port: Some(443),
            error: None,
            at,
        };
    }
    if let Some(rtt) = tcp_connect(&ip, 80, Duration::from_millis(2500)) {
        return ProbeResult {
            host,
            ok: true,
            rtt_ms: Some(rtt),
            loss: false,
            ip: Some(ip),
            method: "tcp".into(),
            port: Some(80),
            error: None,
            at,
        };
    }
    ProbeResult {
        host,
        ok: false,
        rtt_ms: None,
        loss: true,
        ip: Some(ip),
        method: "tcp".into(),
        port: None,
        error: Some("Pas de réponse".into()),
        at,
    }
}

fn tcp_connect(ip: &str, port: u16, timeout: Duration) -> Option<f64> {
    use std::net::TcpStream;
    let started = Instant::now();
    let address = format!("{ip}:{port}");
    let stream = TcpStream::connect_timeout(&address.parse::<std::net::SocketAddr>().ok()?, timeout).ok()?;
    drop(stream);
    Some((started.elapsed().as_secs_f64() * 10_000.0).round() / 10.0)
}

fn discover_one(host: String, tool: Option<TraceTool>) -> PathResult {
    let ip = match resolve_address(&host) {
        Ok(ip) => ip,
        Err(error) => {
            return PathResult {
                host,
                ip: None,
                hops: Vec::new(),
                mode: "destination".into(),
                error: Some(error),
            };
        }
    };
    #[cfg(windows)]
    if let Some(hops) = winicmp::trace(&ip) {
        if !hops.is_empty() {
            return PathResult {
                host,
                ip: Some(ip),
                hops,
                mode: "traceroute".into(),
                error: None,
            };
        }
    }
    let Some(tool) = tool else {
        return destination_only(host, ip, None);
    };
    let args = tool.args(&ip);
    let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let (stdout, _) = run(tool.cmd, &arg_refs, Duration::from_secs(20));
    let hops = parse_hops(&stdout);
    if hops.is_empty() {
        return destination_only(
            host,
            ip,
            Some("Chemin introuvable, mesure de la destination uniquement.".into()),
        );
    }
    PathResult {
        host,
        ip: Some(ip),
        hops,
        mode: "traceroute".into(),
        error: None,
    }
}

fn destination_only(host: String, ip: String, error: Option<String>) -> PathResult {
    PathResult {
        hops: vec![HopResult {
            hop: 1,
            ip: ip.clone(),
            name: host.clone(),
            rtt_ms: None,
            loss: false,
        }],
        host,
        ip: Some(ip),
        mode: "destination".into(),
        error,
    }
}

#[derive(Clone, Copy)]
struct TraceTool {
    cmd: &'static str,
    kind: TraceKind,
}

#[derive(Clone, Copy)]
enum TraceKind {
    Tracert,
    Traceroute,
    Tracepath,
}

impl TraceTool {
    fn args(self, ip: &str) -> Vec<String> {
        match self.kind {
            TraceKind::Tracert => vec!["-d", "-h", "12", "-w", "800", ip],
            TraceKind::Traceroute => vec!["-n", "-w", "1", "-q", "1", "-m", "12", ip],
            TraceKind::Tracepath => vec!["-n", "-m", "12", ip],
        }
        .into_iter()
        .map(str::to_string)
        .collect()
    }
}

fn traceroute_tool() -> Option<TraceTool> {
    if cfg!(windows) {
        return command_exists("tracert").then_some(TraceTool {
            cmd: "tracert",
            kind: TraceKind::Tracert,
        });
    }
    if command_exists("traceroute") {
        return Some(TraceTool {
            cmd: "traceroute",
            kind: TraceKind::Traceroute,
        });
    }
    if command_exists("tracepath") {
        return Some(TraceTool {
            cmd: "tracepath",
            kind: TraceKind::Tracepath,
        });
    }
    None
}

fn has_ping() -> bool {
    command_exists("ping")
}

fn command_exists(name: &str) -> bool {
    let which = if cfg!(windows) { "where" } else { "which" };
    let (_, code) = run(which, &[name], Duration::from_secs(2));
    code == 0
}

fn run<S: AsRef<str>>(cmd: &str, args: &[S], timeout: Duration) -> (String, i32) {
    let mut command = Command::new(cmd);
    command
        .args(args.iter().map(|arg| arg.as_ref()))
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(_) => return (String::new(), 1),
    };
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut bytes = Vec::new();
                if let Some(mut pipe) = child.stdout.take() {
                    use std::io::Read;
                    let _ = pipe.read_to_end(&mut bytes);
                }
                return (String::from_utf8_lossy(&bytes).into_owned(), status.code().unwrap_or(1));
            }
            Ok(None) if started.elapsed() > timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return (String::new(), 1);
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(_) => return (String::new(), 1),
        }
    }
}

fn resolve_address(host: &str) -> Result<String, String> {
    let host = normalize_host(host)?;
    if parse_ipv4(&host).is_some() {
        assert_reachable(&host)?;
        return Ok(host);
    }
    let looked = format!("{host}:80")
        .to_socket_addrs()
        .map_err(|_| "Nom introuvable.".to_string())?
        .find(|addr| addr.is_ipv4())
        .ok_or_else(|| "Nom introuvable.".to_string())?;
    let ip = looked.ip().to_string();
    assert_reachable(&ip)?;
    Ok(ip)
}

fn clean_hosts(hosts: Vec<String>) -> Result<Vec<String>, String> {
    if hosts.is_empty() {
        return Err("Aucune cible à mesurer.".into());
    }
    if hosts.len() > PROBE_LIMIT {
        return Err(format!("{PROBE_LIMIT} cibles maximum par mesure."));
    }
    let mut seen = std::collections::BTreeSet::new();
    let mut cleaned = Vec::new();
    for raw in hosts {
        let host = normalize_host(&raw)?;
        if seen.insert(host.clone()) {
            cleaned.push(host);
        }
    }
    if cleaned.is_empty() {
        return Err("Aucune cible à mesurer.".into());
    }
    Ok(cleaned)
}

fn normalize_host(raw: &str) -> Result<String, String> {
    let host = raw.trim().trim_end_matches('.').to_ascii_lowercase();
    if host.is_empty() || host.len() > 253 || is_blocked(&host) {
        return Err("Indiquez un nom de domaine ou une IPv4.".into());
    }
    if parse_ipv4(&host).is_some() || is_hostname(&host) {
        return Ok(host);
    }
    Err("Indiquez un nom de domaine ou une IPv4.".into())
}

fn assert_reachable(address: &str) -> Result<(), String> {
    if is_blocked(address) {
        Err("Adresse non autorisée.".into())
    } else {
        Ok(())
    }
}

fn is_blocked(address: &str) -> bool {
    let lower = address.to_ascii_lowercase();
    if lower == "metadata.google.internal" || lower == "169.254.169.254" {
        return true;
    }
    lower == "::1" || lower.starts_with("fe80:") || lower.starts_with("fc") || lower.starts_with("fd")
}

fn parse_ipv4(host: &str) -> Option<[u8; 4]> {
    let mut parts = [0u8; 4];
    let mut split = host.split('.');
    for part in &mut parts {
        let token = split.next()?;
        if token.is_empty() || token.len() > 3 || !token.bytes().all(|byte| byte.is_ascii_digit()) {
            return None;
        }
        *part = token.parse().ok()?;
    }
    if split.next().is_some() {
        return None;
    }
    Some(parts)
}

fn is_hostname(host: &str) -> bool {
    if host.len() > 253 || host.starts_with('.') || host.ends_with('.') {
        return false;
    }
    host.split('.').all(|label| {
        let bytes = label.as_bytes();
        !bytes.is_empty()
            && bytes.len() <= 63
            && bytes.first().is_some_and(|b| b.is_ascii_alphanumeric())
            && bytes.last().is_some_and(|b| b.is_ascii_alphanumeric())
            && bytes.iter().all(|b| b.is_ascii_alphanumeric() || *b == b'-')
    })
}

pub fn parse_ping_rtt(stdout: &str) -> Option<f64> {
    let re = Regex::new(r"(?i)(?:time|temps|dur[ée]e)\s*[=<]\s*(\d+(?:[.,]\d+)?)\s*ms").ok()?;
    let caps = re.captures(stdout)?;
    let raw = caps.get(1)?.as_str().replace(',', ".");
    let value: f64 = raw.parse().ok()?;
    if caps.get(0)?.as_str().contains('<') && value <= 1.0 {
        Some(0.5)
    } else {
        Some(value)
    }
}

pub fn parse_hops(stdout: &str) -> Vec<HopResult> {
    let Ok(line_re) = Regex::new(r"(?m)^\s*(\d+)\s+(.*?)\s*$") else {
        return Vec::new();
    };
    let Ok(ip_re) = Regex::new(r"(\d{1,3}(?:\.\d{1,3}){3})") else {
        return Vec::new();
    };
    let Ok(time_re) = Regex::new(r"(\d+(?:[.,]\d+)?)\s*ms") else {
        return Vec::new();
    };
    let Ok(below) = Regex::new(r"(?i)<\s*1\s*ms") else {
        return Vec::new();
    };
    let mut hops = Vec::new();
    for caps in line_re.captures_iter(stdout) {
        let Ok(hop) = caps[1].parse::<u32>() else { continue };
        if hop == 0 {
            continue;
        }
        let rest = caps.get(2).map(|m| m.as_str().trim()).unwrap_or("");
        let ip = ip_re.find(rest).map(|m| m.as_str().to_string());
        let Some(ip) = ip else {
            hops.push(HopResult { hop, ip: "*".into(), name: "*".into(), rtt_ms: None, loss: true });
            continue;
        };
        let rtt_ms = if below.is_match(rest) {
            Some(0.5)
        } else {
            time_re.captures(rest).and_then(|found| found.get(1)?.as_str().replace(',', ".").parse().ok())
        };
        hops.push(HopResult {
            hop,
            ip: ip.clone(),
            name: ip,
            rtt_ms,
            loss: rtt_ms.is_none(),
        });
    }
    hops
}

fn failed(host: String, error: String, at: u64) -> ProbeResult {
    ProbeResult {
        host,
        ok: false,
        rtt_ms: None,
        loss: true,
        ip: None,
        method: "tcp".into(),
        port: None,
        error: Some(error),
        at,
    }
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_windows_tools() {
        assert_eq!(tool_target("perfmon-rel"), Some(("perfmon.exe", "/rel")));
        assert_eq!(tool_target("resmon"), Some(("resmon.exe", "")));
        assert_eq!(tool_target("appwiz"), Some(("control.exe", "/name Microsoft.ProgramsAndFeatures")));
        assert_eq!(tool_target("ncpa"), Some(("control.exe", "netconnections")));
        assert_eq!(tool_target("lusrmgr"), Some(("mmc.exe", "lusrmgr.msc")));
        assert_eq!(tool_target("msinfo32"), Some(("msinfo32.exe", "")));
        assert_eq!(tool_target("devmgmt"), Some(("mmc.exe", "devmgmt.msc")));
        assert_eq!(tool_target("sysdm"), Some(("control.exe", "sysdm.cpl")));
        assert!(tool_target("cmd").is_none());
    }

    #[test]
    fn reads_english_and_french_ping() {
        assert_eq!(parse_ping_rtt("Reply from 1.1.1.1: bytes=32 time=14ms TTL=57"), Some(14.0));
        assert_eq!(parse_ping_rtt("Réponse de 1.1.1.1 : octets=32 temps=12,4 ms TTL=57"), Some(12.4));
        assert_eq!(parse_ping_rtt("temps<1 ms"), Some(0.5));
    }

    #[test]
    fn reads_tracert_hops() {
        let text = "\
  1    <1 ms    <1 ms    <1 ms  192.168.1.1\n\
  2     *        *        *     Request timed out.\n\
  3    10 ms    11 ms    9 ms  10.12.0.1\n";
        let hops = parse_hops(text);
        assert_eq!(hops.len(), 3);
        assert_eq!(hops[0].ip, "192.168.1.1");
        assert_eq!(hops[0].rtt_ms, Some(0.5));
        assert!(hops[1].loss);
        assert_eq!(hops[2].rtt_ms, Some(10.0));
    }

    #[test]
    fn rejects_metadata_host() {
        assert!(normalize_host("metadata.google.internal").is_err());
        assert!(normalize_host("1.1.1.1").is_ok());
        assert!(normalize_host("192.168.1.1").is_ok());
    }
}
