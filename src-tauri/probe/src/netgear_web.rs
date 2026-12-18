use std::time::Duration;

use super::switch::SwitchPort;

pub fn login_post_allowed(path: &str) -> bool {
    let path = path.split('?').next().unwrap_or(path);
    if path.contains("..") || path.contains('\\') {
        return false;
    }
    matches!(
        path,
        "/" | "/login.cgi" | "/login.htm" | "/login.html" | "/base/cheetah_login.html" | "/v1/base/cheetah_login.html"
    )
}

pub fn read(host: &str, password: &str) -> Result<Vec<SwitchPort>, String> {
    let host = host.trim().trim_start_matches("https://").trim_start_matches("http://").trim_end_matches('/');
    if host.is_empty() || host.contains('/') || host.chars().any(|char| char.is_whitespace() || char.is_control()) {
        return Err("Adresse invalide.".into());
    }
    let mut last = "La page du switch n'a pas répondu.".to_string();
    for scheme in ["http", "https"] {
        match read_base(&format!("{scheme}://{host}"), password) {
            Ok(ports) if !ports.is_empty() => return Ok(ports),
            Ok(_) => last = "Connecté, mais aucun port reconnu sur la page.".into(),
            Err(error) if error.contains("refusé") => return Err(error),
            Err(error) => last = error,
        }
    }
    Err(last)
}

fn read_base(base: &str, password: &str) -> Result<Vec<SwitchPort>, String> {
    let agent = agent();
    let home = get(&agent, &format!("{base}/"), "")?;
    let login_page = choose_login(&agent, base, home)?;
    let cookie = login(&agent, base, password, &login_page)?;
    let mut queue = status_paths();
    let mut seen = std::collections::BTreeSet::new();
    let mut saw_session = false;
    let mut reads = 0;
    while let Some(path) = queue.first().cloned() {
        queue.remove(0);
        if !seen.insert(path.clone()) || !get_allowed(&path) {
            continue;
        }
        reads += 1;
        if reads > 24 {
            break;
        }
        let response = match get(&agent, &format!("{base}{path}"), &cookie) {
            Ok(response) => response,
            Err(_) => continue,
        };
        if is_login(&response.body) {
            continue;
        }
        saw_session = true;
        for link in linked_pages(&path, &response.body) {
            if get_allowed(&link) && !seen.contains(&link) {
                queue.push(link);
            }
        }
        let ports = parse_ports(&response.body);
        if !ports.is_empty() {
            return Ok(ports);
        }
    }
    if saw_session {
        Err("Connecté, mais la page des ports n'est pas reconnue.".into())
    } else {
        Err("Mot de passe refusé.".into())
    }
}

fn choose_login(agent: &ureq::Agent, base: &str, home: Page) -> Result<Page, String> {
    if is_login(&home.body) {
        return Ok(home);
    }
    for path in ["/base/cheetah_login.html", "/login.cgi", "/login.htm", "/login.html"] {
        if let Ok(page) = get(agent, &format!("{base}{path}"), &home.cookie) {
            if is_login(&page.body) {
                return Ok(page);
            }
        }
    }
    Err("La page de connexion du switch n'a pas été reconnue.".into())
}

fn login(agent: &ureq::Agent, base: &str, password: &str, page: &Page) -> Result<String, String> {
    let response = if let Some(seed) = field_value(&page.body, "rand") {
        let hash = format!("{:x}", md5::compute(special_merge(password, &seed)));
        post(agent, base, "/login.cgi", &page.cookie, &format!("password={hash}"))?
    } else if names_pwd(&page.body) {
        let action = form_action(&page.body).unwrap_or_else(|| "/base/cheetah_login.html".into());
        let path = normalize_action(&page.path, &action);
        if !login_post_allowed(&path) {
            return Err("Envoi refusé : lecture seule.".into());
        }
        let mut body = format!("pwd={}", form_escape(password));
        if page.body.to_ascii_lowercase().contains("err_flag") {
            body.push_str("&err_flag=0&err_msg=");
        }
        post(agent, base, &path, &page.cookie, &body)?
    } else {
        let body = format!("submitId=pwdLogin&password={}", form_escape(password));
        post(agent, base, "/login.htm", &page.cookie, &body)
            .or_else(|_| post(agent, base, "/login.cgi", &page.cookie, &format!("password={}", form_escape(password))))?
    };
    if is_login(&response.body) {
        return Err("Mot de passe refusé.".into());
    }
    Ok(if response.cookie.is_empty() { page.cookie.clone() } else { response.cookie })
}

fn special_merge(password: &str, seed: &str) -> String {
    let password: Vec<char> = password.chars().collect();
    let seed: Vec<char> = seed.chars().collect();
    let mut merged = String::new();
    for index in 0..password.len().max(seed.len()) {
        if let Some(char) = password.get(index) {
            merged.push(*char);
        }
        if let Some(char) = seed.get(index) {
            merged.push(*char);
        }
    }
    merged
}

fn status_paths() -> Vec<String> {
    [
        "/switching/port/port_config.html",
        "/switching/port/portStatus.html",
        "/switching/port/port_status.html",
        "/base/web_main.html",
        "/base/main.html",
        "/monitoring/ports/port_statistics.html",
        "/monitoring/ports/port_detailed.html",
        "/portStatistics.cgi",
        "/status.htm",
        "/config/status_status.htm",
        "/port_status.htm",
        "/portStatus.htm",
        "/",
    ]
    .into_iter()
    .map(str::to_string)
    .collect()
}

fn get_allowed(path: &str) -> bool {
    let path = path.split('?').next().unwrap_or(path);
    if path.contains("..") || path.contains('\\') || path.contains("://") || !path.starts_with('/') {
        return false;
    }
    let lower = path.to_ascii_lowercase();
    const BANNED: &[&str] = &[
        "set.cgi", "logout", "reboot", "save", "delete", "upload", "download", "apply", "password", "reset", "restore", "firmware", "config_save",
    ];
    if BANNED.iter().any(|word| lower.contains(word)) {
        return false;
    }
    path == "/" || lower.ends_with(".html") || lower.ends_with(".htm") || lower.ends_with(".cgi")
}

fn names_pwd(body: &str) -> bool {
    let lower = body.to_ascii_lowercase();
    lower.contains("name=\"pwd\"") || lower.contains("name='pwd'")
}

fn form_action(body: &str) -> Option<String> {
    let lower = body.to_ascii_lowercase();
    let form = lower.find("<form")?;
    let end = lower[form..].find('>')? + form;
    let tag = &body[form..end];
    let lower_tag = tag.to_ascii_lowercase();
    let index = lower_tag.find("action=")? + "action=".len();
    let rest = tag[index..].trim_start();
    let mut chars = rest.chars();
    let quote = chars.next()?;
    if quote == '"' || quote == '\'' {
        rest[1..].split(quote).next().map(str::to_string)
    } else {
        Some(rest.split_whitespace().next()?.to_string())
    }
}

fn normalize_action(page_path: &str, action: &str) -> String {
    let action = action.split('?').next().unwrap_or(action).trim();
    if action.is_empty() {
        return page_path.to_string();
    }
    if action.starts_with('/') {
        return action.to_string();
    }
    let dir = page_path.rsplit_once('/').map(|(dir, _)| dir).unwrap_or("");
    if dir.is_empty() { format!("/{action}") } else { format!("{dir}/{action}") }
}

fn linked_pages(page_path: &str, body: &str) -> Vec<String> {
    let mut out = Vec::new();
    let lower = body.to_ascii_lowercase();
    let mut index = 0;
    let bytes = lower.as_bytes();
    while index + 5 < bytes.len() {
        let kind = if bytes[index..].starts_with(b"src=") {
            Some(4)
        } else if bytes[index..].starts_with(b"href=") {
            Some(5)
        } else {
            None
        };
        if let Some(width) = kind {
            let start = index + width;
            if start < body.len() {
                let quote = body.as_bytes()[start];
                if quote == b'"' || quote == b'\'' {
                    if let Some(end) = body[start + 1..].find(quote as char) {
                        let value = &body[start + 1..start + 1 + end];
                        if let Some(path) = page_path_of(page_path, value) {
                            if get_allowed(&path) && path_interesting(&path) {
                                out.push(path);
                            }
                        }
                        index = start + 1 + end;
                        continue;
                    }
                }
            }
        }
        index += 1;
    }
    out
}

fn page_path_of(page_path: &str, value: &str) -> Option<String> {
    let value = value.trim();
    if value.is_empty() || value.starts_with('#') || value.to_ascii_lowercase().starts_with("javascript:") || value.contains("://") {
        return None;
    }
    Some(normalize_action(page_path, value))
}

fn path_interesting(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    ["port", "status", "monitor", "stat", "sysinfo", "main"].iter().any(|word| lower.contains(word))
}

fn is_login(body: &str) -> bool {
    let lower = body.to_ascii_lowercase();
    lower.contains("type=\"password\"") || lower.contains("type='password'") || lower.contains("name=\"password\"") || names_pwd(body)
}

pub fn parse_ports(body: &str) -> Vec<SwitchPort> {
    let mut ports = Vec::new();
    for row in body.split("<tr").skip(1) {
        let cells = row
            .split("<td")
            .skip(1)
            .map(|cell| {
                let text = cell.split("</td").next().unwrap_or(cell);
                strip_tags(text).trim().to_string()
            })
            .filter(|cell| !cell.is_empty())
            .collect::<Vec<_>>();
        if let Some(port) = port_from_cells(&cells) {
            ports.push(port);
        }
    }
    if ports.is_empty() {
        ports.extend(parse_loose(body));
    }
    ports
}

fn port_from_cells(cells: &[String]) -> Option<SwitchPort> {
    let name = cells.first()?.trim();
    if !looks_port(name) {
        return None;
    }
    let status = cells.iter().find_map(|cell| link_state(cell))?;
    let speed = cells.iter().find_map(|cell| speed_of(cell)).unwrap_or_default();
    Some(SwitchPort {
        name: name.to_string(),
        label: cells.get(1).filter(|cell| link_state(cell).is_none() && speed_of(cell).is_none()).cloned().unwrap_or_default(),
        up: status,
        admin_down: cells.iter().any(|cell| {
            let lower = cell.to_ascii_lowercase();
            lower.contains("disable") && !lower.contains("link")
        }),
        vlan: String::new(),
        speed,
        errors: String::new(),
        last_change: String::new(),
    })
}

fn parse_loose(body: &str) -> Vec<SwitchPort> {
    let mut ports = Vec::new();
    for line in body.lines() {
        let lower = line.to_ascii_lowercase();
        let Some(state) = link_state(&lower) else { continue };
        let name = line.split_whitespace().next().unwrap_or("").trim_matches(|char: char| !char.is_ascii_alphanumeric() && char != '/');
        if looks_port(name) {
            ports.push(SwitchPort {
                name: name.to_string(),
                label: String::new(),
                up: state,
                admin_down: lower.contains("disable") && !lower.contains("link"),
                vlan: String::new(),
                speed: speed_of(line).unwrap_or_default(),
                errors: String::new(),
                last_change: String::new(),
            });
        }
    }
    ports
}

fn looks_port(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let number = lower.trim_start_matches(|char: char| !char.is_ascii_digit()).parse::<u16>().ok();
    (1..=52).contains(&number.unwrap_or(0))
        || lower.starts_with("gi")
        || lower.starts_with('g') && lower[1..].chars().next().is_some_and(|char| char.is_ascii_digit())
}

fn link_state(text: &str) -> Option<bool> {
    let lower = text.to_ascii_lowercase();
    if lower.contains("link down") || lower.contains("notconnect") || lower == "down" || lower.contains(" down") {
        Some(false)
    } else if lower.contains("link up") || lower.contains("connected") || lower == "up" || lower.contains(" up") {
        Some(true)
    } else {
        None
    }
}

fn speed_of(text: &str) -> Option<String> {
    let lower = text.to_ascii_lowercase();
    for word in lower.split(|char: char| !char.is_ascii_alphanumeric() && char != '.') {
        let word = word.trim_end_matches("mbps").trim_end_matches("mbs").trim_end_matches('m');
        if matches!(word, "10000" | "10g") {
            return Some("10000".into());
        }
        if matches!(word, "2500" | "2.5g") {
            return Some("2500".into());
        }
        if matches!(word, "1000" | "1g") {
            return Some("1000".into());
        }
        if word == "100" {
            return Some("100".into());
        }
        if word == "10" {
            return Some("10".into());
        }
    }
    None
}

fn strip_tags(value: &str) -> String {
    let mut out = String::new();
    let mut tag = false;
    for char in value.chars() {
        if char == '<' {
            tag = true;
        } else if char == '>' {
            tag = false;
        } else if !tag {
            out.push(char);
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn field_value(body: &str, name: &str) -> Option<String> {
    for token in [format!("id=\"{name}\""), format!("name=\"{name}\"")] {
        let Some(index) = body.find(&token) else { continue };
        let Some(value) = body[index..].split("value=\"").nth(1).and_then(|item| item.split('"').next()) else { continue };
        if !value.is_empty() {
            return Some(value.to_string());
        }
    }
    None
}

struct Page {
    url: String,
    path: String,
    body: String,
    cookie: String,
    status: u16,
    location: String,
}

fn get(agent: &ureq::Agent, url: &str, cookie: &str) -> Result<Page, String> {
    let mut page = exchange(agent.get(url).set("Cookie", cookie).call(), url)?;
    page.cookie = merge_cookie(cookie, &page.cookie);
    follow(agent, page)
}

fn post(agent: &ureq::Agent, base: &str, path: &str, cookie: &str, body: &str) -> Result<Page, String> {
    if !login_post_allowed(path) {
        return Err("Envoi refusé : lecture seule.".into());
    }
    let url = format!("{base}{path}");
    let mut page = exchange(
        agent
            .post(&url)
            .set("Cookie", cookie)
            .set("Content-Type", "application/x-www-form-urlencoded")
            .send_string(body),
        &url,
    )?;
    page.cookie = merge_cookie(cookie, &page.cookie);
    follow(agent, page)
}

fn follow(agent: &ureq::Agent, mut page: Page) -> Result<Page, String> {
    for _ in 0..4 {
        if !matches!(page.status, 301 | 302 | 303 | 307 | 308) || page.location.is_empty() {
            break;
        }
        let next = resolve_location(&page.url, &page.location);
        if !next.starts_with("http://") && !next.starts_with("https://") {
            break;
        }
        let cookie = page.cookie.clone();
        page = exchange(agent.get(&next).set("Cookie", &cookie).call(), &next)?;
        page.cookie = merge_cookie(&cookie, &page.cookie);
    }
    Ok(page)
}

fn resolve_location(current_url: &str, location: &str) -> String {
    if location.starts_with("http://") || location.starts_with("https://") {
        return location.to_string();
    }
    let Some(scheme_end) = current_url.find("://") else { return String::new() };
    let after = &current_url[scheme_end + 3..];
    let host = after.split('/').next().unwrap_or(after);
    let origin = format!("{}://{host}", &current_url[..scheme_end]);
    if location.starts_with('/') {
        format!("{origin}{location}")
    } else {
        let path = current_url.split('?').next().unwrap_or(current_url);
        let dir = path.rsplit_once('/').map(|(dir, _)| dir).unwrap_or(&origin);
        format!("{dir}/{location}")
    }
}

fn exchange(result: Result<ureq::Response, ureq::Error>, url: &str) -> Result<Page, String> {
    let response = match result {
        Ok(response) => response,
        Err(ureq::Error::Status(_, response)) => response,
        Err(_) => return Err("Page du switch injoignable.".into()),
    };
    let status = response.status();
    let location = response.header("location").unwrap_or("").to_string();
    let cookie = cookies_from_sets(response.all("set-cookie"));
    let body = response.into_string().unwrap_or_default();
    let path = url.split("://").nth(1).and_then(|rest| rest.find('/').map(|index| rest[index..].split('?').next().unwrap_or("/").to_string())).unwrap_or_else(|| "/".into());
    Ok(Page { url: url.to_string(), path, body, cookie, status, location })
}

fn cookies_from_sets(sets: Vec<&str>) -> String {
    let flat = sets
        .into_iter()
        .filter_map(|set| {
            let pair = set.split(';').next()?.trim();
            pair.contains('=').then_some(pair.to_string())
        })
        .collect::<Vec<_>>()
        .join("; ");
    merge_cookie("", &flat)
}

fn merge_cookie(existing: &str, extra: &str) -> String {
    let mut pairs: Vec<(String, String)> = Vec::new();
    for raw in [existing, extra] {
        for part in raw.split(';') {
            let Some((name, value)) = part.trim().split_once('=') else { continue };
            let name = name.trim();
            if name.is_empty() || name.contains(' ') || is_cookie_attr(name) {
                continue;
            }
            if let Some(slot) = pairs.iter_mut().find(|(item, _)| item == name) {
                slot.1 = value.trim().to_string();
            } else {
                pairs.push((name.to_string(), value.trim().to_string()));
            }
        }
    }
    pairs.into_iter().map(|(name, value)| format!("{name}={value}")).collect::<Vec<_>>().join("; ")
}

fn is_cookie_attr(name: &str) -> bool {
    matches!(name.to_ascii_lowercase().as_str(), "path" | "domain" | "expires" | "max-age" | "samesite")
}

fn form_escape(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn agent() -> ureq::Agent {
    #[derive(Debug)]
    struct Accept;
    impl rustls::client::danger::ServerCertVerifier for Accept {
        fn verify_server_cert(
            &self,
            _: &rustls::pki_types::CertificateDer<'_>,
            _: &[rustls::pki_types::CertificateDer<'_>],
            _: &rustls::pki_types::ServerName<'_>,
            _: &[u8],
            _: rustls::pki_types::UnixTime,
        ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
            Ok(rustls::client::danger::ServerCertVerified::assertion())
        }
        fn verify_tls12_signature(&self, _: &[u8], _: &rustls::pki_types::CertificateDer<'_>, _: &rustls::DigitallySignedStruct) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
            Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
        }
        fn verify_tls13_signature(&self, _: &[u8], _: &rustls::pki_types::CertificateDer<'_>, _: &rustls::DigitallySignedStruct) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
            Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
        }
        fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
            rustls::crypto::ring::default_provider().signature_verification_algorithms.supported_schemes()
        }
    }
    let config = rustls::ClientConfig::builder_with_provider(std::sync::Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions()
        .expect("versions TLS")
        .dangerous()
        .with_custom_certificate_verifier(std::sync::Arc::new(Accept))
        .with_no_client_auth();
    ureq::AgentBuilder::new().redirects(0).tls_config(std::sync::Arc::new(config)).timeout(Duration::from_secs(8)).build()
}

#[cfg(test)]
mod tests {
    use super::{form_action, get_allowed, login_post_allowed, normalize_action, parse_ports, special_merge};

    #[test]
    fn only_posts_the_login() {
        assert!(login_post_allowed("/login.htm"));
        assert!(login_post_allowed("/login.cgi"));
        assert!(login_post_allowed("/base/cheetah_login.html"));
        assert!(!login_post_allowed("/port_config.cgi"));
        assert!(!login_post_allowed("/switching/port/port_config.html"));
        assert!(!login_post_allowed("/set.cgi"));
        assert!(!login_post_allowed("/login.htm/../set.cgi"));
        assert!(get_allowed("/switching/port/port_config.html"));
        assert!(!get_allowed("/base/logout.html"));
    }

    #[test]
    fn merges_the_seed() {
        assert_eq!(special_merge("admin", "abc123"), "aadbmci1n23");
        assert_eq!(special_merge("admin", "12345"), "a1d2m3i4n5");
    }

    #[test]
    fn reads_a_port_table() {
        let html = "<table><tr><td>1</td><td>Camera</td><td>Link Up</td><td>1000</td></tr><tr><td>2</td><td></td><td>Link Down</td><td></td></tr></table>";
        let ports = parse_ports(html);
        assert_eq!(ports.len(), 2);
        assert!(ports[0].up);
        assert_eq!(ports[0].label, "Camera");
        assert!(!ports[1].up);
    }

    #[test]
    fn reads_the_smart_pro_table() {
        let html = "<table><tr><td>1</td><td>Bureau</td><td>Up</td><td>1000 Mbps</td></tr><tr><td>g2</td><td></td><td>Down</td><td>Auto</td></tr></table>";
        let ports = parse_ports(html);
        assert_eq!(ports.len(), 2);
        assert!(ports[0].up);
        assert_eq!(ports[0].speed, "1000");
        assert_eq!(ports[0].label, "Bureau");
        assert!(!ports[1].up);
    }

    #[test]
    fn keeps_the_login_action() {
        let html = "<form method=\"POST\" action=\"/base/cheetah_login.html\"><input type=\"password\" name=\"pwd\"></form>";
        assert_eq!(form_action(html).as_deref(), Some("/base/cheetah_login.html"));
        assert_eq!(normalize_action("/", ""), "/");
        assert_eq!(normalize_action("/base/cheetah_login.html", "web_main.html"), "/base/web_main.html");
    }
}