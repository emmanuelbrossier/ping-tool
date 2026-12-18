use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SwitchPort {
    pub name: String,
    pub label: String,
    pub up: bool,
    pub admin_down: bool,
    pub vlan: String,
    pub speed: String,
    pub errors: String,
    pub last_change: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SwitchReport {
    pub vendor: String,
    pub host: String,
    pub device: String,
    pub fingerprint: String,
    pub note: String,
    pub ports: Vec<SwitchPort>,
}

pub fn read_switch(host: &str, vendor: &str, user: &str, password: &str, site: Option<&str>) -> Result<SwitchReport, String> {
    let host = clean_host(host)?;
    if vendor == "netgear-smart" {
        if password.is_empty() || password.len() > 128 || password.chars().any(|char| char.is_control()) {
            return Err("Communauté invalide.".into());
        }
        return read_smart(&host, password);
    }
    let user = clean_user(user)?;
    if password.is_empty() || password.len() > 128 || password.chars().any(|char| char.is_control()) {
        return Err("Mot de passe invalide.".into());
    }
    match vendor {
        "cisco" => read_ssh(&host, &user, password, "cisco", CISCO),
        "netgear" => read_ssh(&host, &user, password, "netgear", NETGEAR),
        "unifi" => read_unifi(&host, &user, password, site.unwrap_or("default")),
        _ => Err("Marque non prise en charge.".into()),
    }
}

const CISCO: &[&str] = &["terminal length 0", "show interfaces status", "show interfaces"];
const NETGEAR: &[&str] = &["terminal length 0", "show interfaces status all", "show interfaces status", "show vlan"];

fn clean_host(host: &str) -> Result<String, String> {
    let host = host.trim().trim_end_matches('/');
    if host.is_empty() || host.len() > 200 || host.chars().any(|char| char.is_control() || char.is_whitespace()) {
        return Err("Adresse invalide.".into());
    }
    Ok(host.to_string())
}

fn clean_user(user: &str) -> Result<String, String> {
    let user = user.trim();
    if user.is_empty() || user.len() > 64 || user.chars().any(|char| char.is_control() || char.is_whitespace()) {
        return Err("Identifiant invalide.".into());
    }
    Ok(user.to_string())
}

pub fn command_allowed(command: &str) -> bool {
    let command = command.trim();
    const ALLOWED: &[&str] = &[
        "terminal length 0",
        "show interfaces status",
        "show interfaces",
        "show interfaces status all",
        "show vlan",
    ];
    if !ALLOWED.contains(&command) {
        return false;
    }
    let lower = command.to_ascii_lowercase();
    const BANNED: &[&str] = &[
        "conf",
        "configure",
        "write",
        "clear",
        "reload",
        "delete",
        "copy",
        "shutdown",
        "erase",
        "format",
        "enable",
        "interface",
        "no",
    ];
    !lower.split_whitespace().any(|word| BANNED.contains(&word))
}

fn read_smart(host: &str, community: &str) -> Result<SwitchReport, String> {
    let (address, _) = split_host(host, 161)?;
    let (device, ports) = crate::snmp::read_ports(&address, community)?;
    if ports.is_empty() {
        return Err("Aucun port lu. Vérifie la communauté en lecture seule.".into());
    }
    Ok(SwitchReport {
        vendor: "netgear-smart".into(),
        host: host.into(),
        device,
        fingerprint: String::new(),
        note: "Lecture seule, en SNMP. Aucune écriture n'est envoyée.".into(),
        ports: ports
            .into_iter()
            .map(|port| SwitchPort {
                name: port.name,
                label: port.label,
                up: port.up,
                admin_down: port.admin_down,
                vlan: port.vlan,
                speed: port.speed,
                errors: port.errors,
                last_change: port.last_change,
            })
            .collect(),
    })
}

fn read_ssh(host: &str, user: &str, password: &str, vendor: &str, commands: &[&str]) -> Result<SwitchReport, String> {
    for command in commands {
        if !command_allowed(command) {
            return Err("Commande refusée : lecture seule.".into());
        }
    }
    let (address, port) = split_host(host, 22)?;
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| "Lecture SSH impossible.".to_string())?;
    let transcript = runtime
        .block_on(ssh_show(&address, port, user, password, commands))
        .map_err(|error| if error.is_empty() { "Le switch n'a pas répondu.".into() } else { error })?;
    let mut ports = parse_status(&transcript.output);
    enrich_interfaces(&transcript.output, &mut ports);
    if ports.is_empty() {
        return Err("Aucun port lu. Le switch n'a peut-être pas répondu à une commande show.".into());
    }
    Ok(SwitchReport {
        vendor: vendor.into(),
        host: host.into(),
        device: transcript.device,
        fingerprint: transcript.fingerprint,
        note: "Lecture seule. Aucune configuration n'est modifiée.".into(),
        ports,
    })
}

struct Transcript {
    output: String,
    fingerprint: String,
    device: String,
}

async fn ssh_show(host: &str, port: u16, user: &str, password: &str, commands: &[&str]) -> Result<Transcript, String> {
    use russh::client::{self, Handler};
    use russh::keys::{HashAlg, PublicKeyOrCertificate};
    use russh::Disconnect;
    use std::net::SocketAddr;

    struct Client {
        fingerprint: Arc<Mutex<String>>,
    }

    impl Handler for Client {
        type Error = russh::Error;

        async fn check_server_key(&mut self, key: &PublicKeyOrCertificate) -> Result<bool, Self::Error> {
            let text = match key {
                PublicKeyOrCertificate::PublicKey { key, .. } => key.fingerprint(HashAlg::Sha256).to_string(),
                PublicKeyOrCertificate::Certificate(cert) => cert.public_key().fingerprint(HashAlg::Sha256).to_string(),
            };
            *self.fingerprint.lock().unwrap_or_else(|error| error.into_inner()) = text;
            Ok(true)
        }
    }

    let fingerprint = Arc::new(Mutex::new(String::new()));
    let config = Arc::new(client::Config {
        inactivity_timeout: Some(Duration::from_secs(25)),
        ..<_>::default()
    });
    let address: SocketAddr = tokio::net::lookup_host((host, port))
        .await
        .map_err(|_| "Adresse introuvable.".to_string())?
        .next()
        .ok_or_else(|| "Adresse introuvable.".to_string())?;
    let mut session = client::connect(config, address, Client { fingerprint: fingerprint.clone() })
        .await
        .map_err(|_| "Connexion SSH impossible.".to_string())?;
    let auth = session
        .authenticate_password(user, password)
        .await
        .map_err(|_| "Identifiant refusé.".to_string())?;
    if !auth.success() {
        return Err("Identifiant refusé.".into());
    }
    let mut channel = session.channel_open_session().await.map_err(|_| "Session SSH refusée.".to_string())?;
    channel
        .request_pty(false, "vt100", 200, 40, 0, 0, &[])
        .await
        .map_err(|_| "Session SSH refusée.".to_string())?;
    channel.request_shell(true).await.map_err(|_| "Session SSH refusée.".to_string())?;
    let _ = read_for(&mut channel, Duration::from_millis(700)).await;
    let mut output = String::new();
    let mut device = String::new();
    for command in commands {
        channel
            .data_bytes(format!("{command}\n").into_bytes())
            .await
            .map_err(|_| "Envoi impossible.".to_string())?;
        let chunk = read_for(&mut channel, Duration::from_secs(12)).await;
        if device.is_empty() {
            device = prompt_host(&chunk);
        }
        output.push_str(&chunk);
        output.push('\n');
    }
    let _ = session.disconnect(Disconnect::ByApplication, "", "English").await;
    let _ = channel;
    let fingerprint = fingerprint.lock().unwrap_or_else(|error| error.into_inner()).clone();
    Ok(Transcript { output, fingerprint, device })
}

async fn read_for(channel: &mut russh::Channel<russh::client::Msg>, limit: Duration) -> String {
    use russh::ChannelMsg;
    let mut raw = Vec::new();
    let deadline = tokio::time::Instant::now() + limit;
    loop {
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        if left.is_zero() {
            break;
        }
        let message = tokio::time::timeout(left, channel.wait()).await;
        let Ok(message) = message else { break };
        let Some(message) = message else { break };
        if let ChannelMsg::Data { data } = message {
            raw.extend_from_slice(&data);
            if raw.len() > 500_000 {
                break;
            }
            let text = clean_text(&raw);
            if looks_ready(&text) {
                break;
            }
        }
    }
    clean_text(&raw)
}

fn clean_text(raw: &[u8]) -> String {
    let text = String::from_utf8_lossy(raw);
    let mut out = String::new();
    let mut chars = text.chars().peekable();
    while let Some(char) = chars.next() {
        if char == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                while let Some(next) = chars.next() {
                    if next.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        if char == '\r' {
            continue;
        }
        if char == '\u{8}' {
            out.pop();
            continue;
        }
        if char.is_control() && char != '\n' && char != '\t' {
            continue;
        }
        out.push(char);
    }
    out
}

fn looks_ready(text: &str) -> bool {
    let mut lines = text.lines().rev().filter(|line| !line.trim().is_empty());
    let Some(last) = lines.next() else { return false };
    is_prompt(last) && text.lines().count() > 2
}

fn is_prompt(line: &str) -> bool {
    let line = line.trim();
    if line.len() > 64 || line.len() < 2 {
        return false;
    }
    let (body, mark) = line.split_at(line.len() - 1);
    (mark == "#" || mark == ">") && body.chars().all(|char| char.is_ascii_alphanumeric() || matches!(char, '(' | ')' | '.' | '-' | '_' | ' '))
}

fn prompt_host(text: &str) -> String {
    text.lines()
        .rev()
        .find_map(|line| {
            if !is_prompt(line) {
                return None;
            }
            let line = line.trim();
            Some(line[..line.len() - 1].trim().trim_matches(|char| char == '(' || char == ')').to_string())
        })
        .filter(|name| !name.is_empty())
        .unwrap_or_default()
}

fn split_host(host: &str, default_port: u16) -> Result<(String, u16), String> {
    let host = host.trim_start_matches("https://").trim_start_matches("http://");
    if let Some((name, port)) = host.rsplit_once(':') {
        if !name.is_empty() && !name.contains(':') {
            let port = port.parse().map_err(|_| "Port invalide.".to_string())?;
            return Ok((name.to_string(), port));
        }
    }
    Ok((host.to_string(), default_port))
}

fn read_unifi(host: &str, user: &str, password: &str, site: &str) -> Result<SwitchReport, String> {
    let site = site.trim();
    if site.is_empty() || site.len() > 64 || site.chars().any(|char| !char.is_ascii_alphanumeric() && char != '-' && char != '_') {
        return Err("Site UniFi invalide.".into());
    }
    let base = https_base(host)?;
    let config = rustls_insecure();
    let agent = ureq::AgentBuilder::new().tls_config(std::sync::Arc::new(config)).timeout(Duration::from_secs(20)).build();
    let body = serde_json::json!({ "username": user, "password": password }).to_string();
    let (cookie, devices) = login_unifi(&agent, &base, &body, site)?;
    let _ = cookie;
    let ports = parse_unifi(&devices);
    if ports.is_empty() {
        return Err("Aucun switch lu sur le contrôleur.".into());
    }
    Ok(SwitchReport {
        vendor: "unifi".into(),
        host: host.into(),
        device: "UniFi".into(),
        fingerprint: String::new(),
        note: "Lecture seule, via le contrôleur. Aucun port n'est modifié.".into(),
        ports,
    })
}

fn rustls_insecure() -> rustls::ClientConfig {
    #[derive(Debug)]
    struct Accept;

    impl rustls::client::danger::ServerCertVerifier for Accept {
        fn verify_server_cert(
            &self,
            _end: &rustls::pki_types::CertificateDer<'_>,
            _chain: &[rustls::pki_types::CertificateDer<'_>],
            _name: &rustls::pki_types::ServerName<'_>,
            _ocsp: &[u8],
            _now: rustls::pki_types::UnixTime,
        ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
            Ok(rustls::client::danger::ServerCertVerified::assertion())
        }

        fn verify_tls12_signature(
            &self,
            _message: &[u8],
            _cert: &rustls::pki_types::CertificateDer<'_>,
            _signature: &rustls::DigitallySignedStruct,
        ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
            Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
        }

        fn verify_tls13_signature(
            &self,
            _message: &[u8],
            _cert: &rustls::pki_types::CertificateDer<'_>,
            _signature: &rustls::DigitallySignedStruct,
        ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
            Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
        }

        fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
            rustls::crypto::ring::default_provider().signature_verification_algorithms.supported_schemes()
        }
    }

    let provider = std::sync::Arc::new(rustls::crypto::ring::default_provider());
    rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .expect("versions TLS")
        .dangerous()
        .with_custom_certificate_verifier(std::sync::Arc::new(Accept))
        .with_no_client_auth()
}

fn https_base(host: &str) -> Result<String, String> {
    let host = host.trim_start_matches("https://").trim_start_matches("http://");
    if host.is_empty() {
        return Err("Adresse invalide.".into());
    }
    Ok(format!("https://{host}"))
}

fn login_unifi(agent: &ureq::Agent, base: &str, body: &str, site: &str) -> Result<(String, String), String> {
    let modern = post(agent, &format!("{base}/api/auth/login"), body, None)?;
    if modern.status < 400 {
        let devices = get(agent, &format!("{base}/proxy/network/api/s/{site}/stat/device"), &modern.cookie)?;
        if devices.status < 400 && devices.body.contains("port_table") {
            return Ok((modern.cookie, devices.body));
        }
    }
    let legacy = post(agent, &format!("{base}/api/login"), body, None)?;
    if legacy.status >= 400 {
        return Err("Identifiant refusé, ou contrôleur UniFi introuvable.".into());
    }
    let devices = get(agent, &format!("{base}/api/s/{site}/stat/device"), &legacy.cookie)?;
    if devices.status >= 400 {
        return Err("Le contrôleur n'a pas renvoyé les ports.".into());
    }
    Ok((legacy.cookie, devices.body))
}

struct HttpText {
    status: u16,
    cookie: String,
    body: String,
}

fn post(agent: &ureq::Agent, url: &str, body: &str, cookie: Option<&str>) -> Result<HttpText, String> {
    let mut request = agent.post(url).set("Content-Type", "application/json");
    if let Some(cookie) = cookie {
        request = request.set("Cookie", cookie);
    }
    exchange(request.send_string(body))
}

fn get(agent: &ureq::Agent, url: &str, cookie: &str) -> Result<HttpText, String> {
    exchange(agent.get(url).set("Cookie", cookie).call())
}

fn exchange(result: Result<ureq::Response, ureq::Error>) -> Result<HttpText, String> {
    let response = match result {
        Ok(response) => response,
        Err(ureq::Error::Status(_, response)) => response,
        Err(_) => return Err("Contrôleur UniFi injoignable.".into()),
    };
    let status = response.status();
    let cookie = response
        .header("set-cookie")
        .map(|value| value.split(';').next().unwrap_or("").trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_default();
    let body = response.into_string().unwrap_or_default();
    Ok(HttpText { status, cookie, body })
}

fn parse_status(text: &str) -> Vec<SwitchPort> {
    let mut ports = Vec::new();
    let mut spans: Option<Vec<(usize, usize, String)>> = None;
    for line in text.lines() {
        let line = line.trim_end();
        if line.to_ascii_lowercase().contains("status") && (line.contains("Port") || line.contains("Interface") || line.contains("Vlan") || line.contains("VLAN")) {
            spans = column_spans(line);
            continue;
        }
        let Some(spans) = spans.as_ref() else { continue };
        if line.trim().is_empty() || is_prompt(line) {
            continue;
        }
        let name = column(line, spans, "port").or_else(|| column(line, spans, "interface")).unwrap_or_default();
        if name.is_empty() || name.eq_ignore_ascii_case("port") || !looks_like_port(&name) {
            continue;
        }
        let status = column(line, spans, "status").unwrap_or_default().to_ascii_lowercase();
        let up = status.contains("connect") && !status.contains("not") || status == "up" || status.contains(" up");
        let admin_down = status.contains("disable") || status.contains("admin");
        ports.push(SwitchPort {
            name,
            label: column(line, spans, "name").unwrap_or_default(),
            up: up && !admin_down,
            admin_down,
            vlan: column(line, spans, "vlan").unwrap_or_default(),
            speed: column(line, spans, "speed").unwrap_or_default(),
            errors: String::new(),
            last_change: String::new(),
        });
    }
    ports
}

fn column_spans(header: &str) -> Option<Vec<(usize, usize, String)>> {
    let lower = header.to_ascii_lowercase();
    let mut found = Vec::new();
    for label in ["interface", "port", "name", "link status", "status", "vlan", "duplex", "speed", "type"] {
        if let Some(start) = lower.find(label) {
            found.push((start, label.to_string()));
        }
    }
    if found.iter().all(|(_, label)| label != "port" && label != "interface") {
        return None;
    }
    found.sort_by_key(|(start, _)| *start);
    let mut spans = Vec::new();
    for (index, (start, label)) in found.iter().enumerate() {
        let end = found.get(index + 1).map(|(next, _)| *next).unwrap_or(header.len().saturating_add(24));
        spans.push((*start, end, label.clone()));
    }
    Some(spans)
}

fn column(line: &str, spans: &[(usize, usize, String)], label: &str) -> Option<String> {
    let (_, _, name) = spans.iter().find(|(_, _, name)| name == label)?;
    let start = spans.iter().find(|(_, _, item)| item == name).map(|(start, _, _)| *start)?;
    let end = spans.iter().find(|(_, _, item)| item == name).map(|(_, end, _)| *end)?;
    let chars: Vec<char> = line.chars().collect();
    if start >= chars.len() {
        return Some(String::new());
    }
    Some(chars[start..end.min(chars.len())].iter().collect::<String>().trim().to_string())
}

fn looks_like_port(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.contains('/') || lower.chars().next().is_some_and(|char| char.is_ascii_digit()) || lower.starts_with("gi") || lower.starts_with("fa") || lower.starts_with("te") || lower.starts_with("eth") || lower.starts_with("po")
}

fn enrich_interfaces(text: &str, ports: &mut [SwitchPort]) {
    let mut current: Option<String> = None;
    for line in text.lines() {
        if let Some(name) = interface_header(line) {
            current = Some(name.to_string());
            continue;
        }
        let Some(name) = current.as_deref() else { continue };
        let Some(port) = ports.iter_mut().find(|port| same_port(&port.name, name)) else { continue };
        let lower = line.to_ascii_lowercase();
        if lower.contains("last link flapped") {
            port.last_change = line.split_once("flapped").map(|(_, value)| value.trim()).unwrap_or("").to_string();
        } else if lower.contains("input errors") {
            port.errors = line.trim().to_string();
        }
    }
}

fn interface_header(line: &str) -> Option<&str> {
    let (name, rest) = line.trim().split_once(" is ")?;
    if name.contains(' ') || name.len() > 48 {
        return None;
    }
    let rest = rest.to_ascii_lowercase();
    if rest.starts_with("up") || rest.starts_with("down") || rest.starts_with("administratively down") {
        Some(name)
    } else {
        None
    }
}

fn same_port(left: &str, right: &str) -> bool {
    norm_port(left) == norm_port(right)
}

fn norm_port(name: &str) -> String {
    let mut value = name.trim().to_ascii_lowercase();
    for (long, short) in [
        ("tengigabitethernet", "te"),
        ("gigabitethernet", "gi"),
        ("fastethernet", "fa"),
        ("twentyfivegige", "twe"),
        ("twogigabitethernet", "tw"),
        ("fortygigabitethernet", "fo"),
        ("hundredgige", "hu"),
        ("port-channel", "po"),
    ] {
        if value.starts_with(long) {
            value = format!("{short}{}", &value[long.len()..]);
            break;
        }
    }
    value
}

fn parse_unifi(body: &str) -> Vec<SwitchPort> {
    let value: serde_json::Value = serde_json::from_str(body).unwrap_or(serde_json::Value::Null);
    let Some(devices) = value.get("data").and_then(|item| item.as_array()) else { return Vec::new() };
    let mut ports = Vec::new();
    for device in devices {
        let Some(table) = device.get("port_table").and_then(|item| item.as_array()) else { continue };
        if table.is_empty() {
            continue;
        }
        let device_name = device.get("name").and_then(|item| item.as_str()).unwrap_or("Switch").trim();
        for port in table {
            let index = port.get("port_idx").and_then(|item| item.as_u64()).unwrap_or(0);
            let label = port.get("name").and_then(|item| item.as_str()).unwrap_or("").trim().to_string();
            let up = port.get("up").and_then(|item| item.as_bool()).unwrap_or(false);
            let enabled = port.get("enable").and_then(|item| item.as_bool()).unwrap_or(true);
            let speed = port.get("speed").and_then(|item| item.as_u64()).filter(|speed| *speed > 0).map(|speed| speed.to_string()).unwrap_or_default();
            let vlan = port
                .get("vlan")
                .and_then(|item| item.as_u64().map(|vlan| vlan.to_string()).or_else(|| item.as_str().map(|vlan| vlan.to_string())))
                .or_else(|| port.get("network_name").and_then(|item| item.as_str()).map(|item| item.to_string()))
                .unwrap_or_default();
            let rx = port.get("rx_errors").and_then(|item| item.as_u64()).unwrap_or(0);
            let tx = port.get("tx_errors").and_then(|item| item.as_u64()).unwrap_or(0);
            let errors = if rx + tx > 0 { format!("{} erreurs en réception, {} en émission", rx, tx) } else { String::new() };
            ports.push(SwitchPort {
                name: format!("{device_name} {index}"),
                label,
                up: up && enabled,
                admin_down: !enabled,
                vlan,
                speed,
                errors,
                last_change: String::new(),
            });
        }
    }
    ports
}

#[cfg(test)]
mod tests {
    use super::{command_allowed, parse_status, parse_unifi, same_port};

    #[test]
    fn only_show_commands_are_allowed() {
        assert!(command_allowed("show interfaces status"));
        assert!(command_allowed("show interfaces"));
        assert!(command_allowed("terminal length 0"));
        assert!(!command_allowed("configure terminal"));
        assert!(!command_allowed("write memory"));
        assert!(!command_allowed("clear counters"));
        assert!(!command_allowed("reload"));
        assert!(!command_allowed("interface Gi1/0/1"));
        assert!(!command_allowed("show interfaces status; reload"));
    }

    #[test]
    fn reads_cisco_status() {
        let text = "\
Switch#\n\
Port      Name               Status       Vlan       Duplex  Speed Type\n\
Gi1/0/1   camera bureau      connected    10         a-full  a-1000 10/100/1000BaseTX\n\
Gi1/0/2                      notconnect   1            auto   auto 10/100/1000BaseTX\n\
Gi1/0/3                      disabled     trunk        auto   auto 10/100/1000BaseTX\n\
Switch#\n";
        let ports = parse_status(text);
        assert_eq!(ports.len(), 3);
        assert!(ports[0].up);
        assert_eq!(ports[0].vlan, "10");
        assert_eq!(ports[0].label, "camera bureau");
        assert!(!ports[1].up);
        assert!(ports[2].admin_down);
        assert!(same_port("Gi1/0/1", "GigabitEthernet1/0/1"));
    }

    #[test]
    fn reads_unifi_ports() {
        let body = r#"{"data":[{"name":"US-24","port_table":[{"port_idx":1,"name":"Camera","up":true,"enable":true,"speed":1000,"vlan":20,"rx_errors":2,"tx_errors":0},{"port_idx":2,"name":"Libre","up":false,"enable":true,"speed":0}]}]}"#;
        let ports = parse_unifi(body);
        assert_eq!(ports.len(), 2);
        assert!(ports[0].up);
        assert_eq!(ports[0].vlan, "20");
        assert!(ports[0].errors.contains("2"));
        assert!(!ports[1].up);
    }
}
