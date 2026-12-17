use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct JournalEvent {
    pub at: String,
    pub channel: String,
    pub level: u8,
    pub provider: String,
    pub event_id: u32,
    pub message: String,
    pub title: String,
    pub meaning: String,
    pub check: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct JournalReport {
    pub events: Vec<JournalEvent>,
    pub denied: Vec<String>,
}

pub fn journal(hours: u32, warnings: bool) -> Result<JournalReport, String> {
    #[cfg(windows)]
    {
        read_windows(hours.clamp(1, 168), warnings)
    }
    #[cfg(not(windows))]
    {
        let _ = (hours, warnings);
        Err("Le journal se lit depuis le programme Windows.".into())
    }
}

#[cfg(windows)]
fn read_windows(hours: u32, warnings: bool) -> Result<JournalReport, String> {
    let query = query_of(hours, warnings);
    let mut events = Vec::new();
    let mut denied = Vec::new();
    for (channel, label) in [("System", "Système"), ("Application", "Applications")] {
        match read_channel(channel, &query, 80) {
            Ok(text) => events.extend(parse_events(&text)),
            Err(true) => denied.push(label.into()),
            Err(false) => return Err(format!("Le journal {label} n'a pas répondu.")),
        }
    }
    let security = format!(
        "*[System[(EventID=4625 or EventID=4740 or EventID=4771) and TimeCreated[timediff(@SystemTime) <= {}]]]",
        (hours as u64) * 3_600_000
    );
    match read_channel("Security", &security, 40) {
        Ok(text) => events.extend(parse_events(&text)),
        Err(true) => denied.push("Sécurité".into()),
        Err(false) => {}
    }
    events.sort_by(|left, right| right.at.cmp(&left.at));
    events.truncate(120);
    Ok(JournalReport { events, denied })
}

#[cfg(windows)]
fn query_of(hours: u32, warnings: bool) -> String {
    let levels = if warnings { "Level=1 or Level=2 or Level=3" } else { "Level=1 or Level=2" };
    format!(
        "*[System[({levels}) and TimeCreated[timediff(@SystemTime) <= {}]]]",
        (hours as u64) * 3_600_000
    )
}

#[cfg(windows)]
fn read_channel(channel: &str, query: &str, count: u32) -> Result<String, bool> {
    use std::os::windows::process::CommandExt;
    let output = std::process::Command::new("wevtutil")
        .args(["qe", channel, &format!("/c:{count}"), "/rd:true", "/f:RenderedXml", &format!("/q:{query}")])
        .creation_flags(0x0800_0000)
        .output()
        .map_err(|_| false)?;
    if !output.status.success() {
        let err = decode(&output.stderr).to_lowercase();
        let denied = err.contains("accès refusé") || err.contains("access is denied") || err.contains("refus");
        return Err(denied);
    }
    Ok(decode(&output.stdout))
}

fn decode(bytes: &[u8]) -> String {
    if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
        return utf16(&bytes[2..]);
    }
    if bytes.len() >= 4 && bytes[1] == 0 && bytes[3] == 0 && bytes[0].is_ascii() {
        return utf16(bytes);
    }
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.to_string();
    }
    cp1252(bytes)
}

fn utf16(bytes: &[u8]) -> String {
    let units: Vec<u16> = bytes.chunks(2).filter_map(|pair| pair.get(1).map(|high| u16::from_le_bytes([pair[0], *high]))).collect();
    String::from_utf16_lossy(&units)
}

fn cp1252(bytes: &[u8]) -> String {
    const EXTRA: [char; 32] = [
        '\u{20AC}', '\u{0081}', '\u{201A}', '\u{0192}', '\u{201E}', '\u{2026}', '\u{2020}', '\u{2021}', '\u{02C6}', '\u{2030}', '\u{0160}', '\u{2039}', '\u{0152}', '\u{008D}', '\u{017D}', '\u{008F}', '\u{0090}', '\u{2018}', '\u{2019}', '\u{201C}', '\u{201D}', '\u{2022}', '\u{2013}', '\u{2014}', '\u{02DC}', '\u{2122}', '\u{0161}', '\u{203A}', '\u{0153}', '\u{009D}', '\u{017E}', '\u{0178}',
    ];
    bytes
        .iter()
        .map(|byte| if (0x80..0xA0).contains(byte) { EXTRA[(*byte - 0x80) as usize] } else { char::from(*byte) })
        .collect()
}

fn parse_events(xml: &str) -> Vec<JournalEvent> {
    xml.split("</Event>")
        .filter(|part| part.contains("<Event"))
        .filter_map(parse_event)
        .collect()
}

fn parse_event(xml: &str) -> Option<JournalEvent> {
    let system = section(xml, "System");
    if system.is_empty() {
        return None;
    }
    let provider = attr_after(&system, "Provider", "Name");
    let event_id = number_tag(&system, "EventID")?;
    let mut level = number_tag(&system, "Level").unwrap_or(2).min(255) as u8;
    let at = attr_after(&system, "TimeCreated", "SystemTime");
    let channel = text_tag(&system, "Channel");
    let rendered = section(xml, "RenderingInfo");
    let message = collapse(&decode_entities(&text_tag(&rendered, "Message")));
    let message = if message.is_empty() { data_text(xml) } else { message };
    if matches!(event_id, 4625 | 4740 | 4771) && level == 0 {
        level = 2;
    }
    let (title, meaning, check) = explain(&provider, event_id, &message);
    Some(JournalEvent {
        at,
        channel,
        level,
        provider,
        event_id,
        message,
        title,
        meaning,
        check,
    })
}

fn explain(provider: &str, id: u32, message: &str) -> (String, String, String) {
    let known = match (provider.to_ascii_lowercase(), id) {
        (name, 41) if name.contains("kernel-power") => Some((
            "Arrêt brutal",
            "La machine s'est éteinte ou a planté sans que Windows puisse se fermer normalement. Coupure, blocage, surchauffe ou bouton d'alimentation.",
            "Regarde l'alimentation, la température et s'il y a un écran bleu juste avant. Sur un serveur, vérifie aussi l'onduleur.",
        )),
        (name, 6008) if name.contains("eventlog") => Some((
            "Arrêt inattendu",
            "Au redémarrage, Windows a vu que la session précédente ne s'était pas terminée correctement.",
            "Compare l'heure indiquée avec les autres erreurs de la même minute.",
        )),
        (name, 1074) if name.contains("user32") => Some((
            "Arrêt demandé",
            "Quelqu'un, ou un programme, a demandé un arrêt ou un redémarrage. Ce n'est pas une panne en soi.",
            "Le message Windows donne le compte ou le programme. Une mise à jour en fait souvent partie.",
        )),
        (name, 1001) if name.contains("wer") || name.contains("bugcheck") => Some((
            "Écran bleu",
            "Le cœur de Windows a planté et a noté un code d'erreur. La machine a dû redémarrer.",
            "Le message contient le code. S'il revient, un pilote récent ou la mémoire sont les premières pistes.",
        )),
        (name, 7031) if name.contains("service control") => Some((
            "Service interrompu",
            "Un service s'est arrêté tout seul. Windows a prévu de le relancer, ou l'a déjà fait.",
            "Le message nomme le service. Vérifie qu'il tourne encore, puis les erreurs Applications à la même minute.",
        )),
        (name, 7034) if name.contains("service control") => Some((
            "Service arrêté",
            "Un service s'est terminé d'un coup, sans l'arrêt prévu par Windows.",
            "Le message nomme le service. Disque plein, compte du service ou plantage du programme sont les causes habituelles.",
        )),
        (name, 7000 | 7001) if name.contains("service control") => Some((
            "Service non démarré",
            "Un service ou un pilote n'a pas pu démarrer. Parfois parce qu'un autre service, dont il dépend, n'était pas prêt.",
            "Le message nomme le service. Regarde s'il est en démarrage automatique et si sa dépendance est bien lancée.",
        )),
        (name, 7009 | 7011 | 7022) if name.contains("service control") => Some((
            "Service trop lent",
            "Un service a mis trop de temps à répondre au démarrage ou à l'arrêt. Windows l'a considéré comme bloqué.",
            "Le message nomme le service. Un disque lent ou un service qui attend le réseau expliquent souvent ce délai.",
        )),
        (name, 7023 | 7024) if name.contains("service control") => Some((
            "Service en erreur",
            "Un service s'est arrêté en signalant une erreur précise.",
            "Le message donne le service et souvent un code. C'est ce code qui dit si c'est un droit, un fichier ou un réglage.",
        )),
        (name, 7026) if name.contains("service control") => Some((
            "Pilote non chargé",
            "Windows n'a pas pu charger un pilote au démarrage.",
            "Le message nomme le pilote. Matériel absent, pilote incompatible ou démarrage juste après une mise à jour.",
        )),
        (name, 7 | 11) if name.contains("disk") => Some((
            "Disque en erreur",
            "Le disque a renvoyé une erreur de lecture ou d'écriture. Un secteur ou le contrôleur n'a pas répondu correctement.",
            "Prévois une sauvegarde si elle n'est pas à jour, puis contrôle le câble, le disque et son état de santé.",
        )),
        (name, 51) if name.contains("disk") => Some((
            "Mémoire virtuelle en erreur",
            "Windows n'a pas réussi à écrire dans le fichier d'échange. Le disque est plein, trop lent, ou il décroche.",
            "Vérifie l'espace libre et l'état du disque qui porte le fichier d'échange.",
        )),
        (name, 129 | 153) if name.contains("stor") || name.contains("disk") => Some((
            "Disque réinitialisé",
            "Le disque a cessé de répondre un instant. Windows a relancé la liaison. Une copie ou une base a pu se figer à ce moment.",
            "Si ça se répète : câble, fond de panier, alimentation du disque, ou le disque lui-même.",
        )),
        (name, 157) if name.contains("disk") => Some((
            "Disque retiré",
            "Un disque a disparu sans avoir été éjecté. Clé USB, disque externe ou connexion qui a lâché.",
            "Vérifie le branchement. Une copie en cours à ce moment-là peut être incomplète.",
        )),
        (name, 55) if name.contains("ntfs") => Some((
            "Fichiers endommagés",
            "La structure du disque est incohérente. Windows a repéré une corruption, pas seulement un fichier illisible.",
            "Lance un contrôle du disque avant d'y écrire davantage. Si les erreurs disque s'accumulent, le matériel est en cause.",
        )),
        (name, 98) if name.contains("ntfs") => Some((
            "Disque à vérifier",
            "Le volume n'a pas été fermé proprement. Windows prévoit de le contrôler.",
            "Laisse le contrôle se terminer au démarrage. S'il revient à chaque boot, cherche un arrêt brutal ou un disque fatigué.",
        )),
        (name, 219) if name.contains("kernel-pnp") || name.contains("pnp") => Some((
            "Pilote manquant",
            "Un périphérique n'a pas trouvé de pilote utilisable.",
            "Le message cite le pilote. Souvent un matériel retiré, ou un pilote à réinstaller après une mise à jour.",
        )),
        (name, 10016) if name.contains("dcom") || name.contains("distributedcom") => Some((
            "Droit refusé à un composant",
            "Un programme a demandé une action Windows qu'il n'a pas le droit de faire. C'est très courant, et le plus souvent invisible.",
            "N'interviens que si un logiciel précis échoue à la même heure. Sinon, cet événement peut être ignoré.",
        )),
        (name, 10010) if name.contains("dcom") || name.contains("distributedcom") => Some((
            "Composant sans réponse",
            "Windows a appelé un programme qui n'a pas répondu dans le délai.",
            "Le message cite le programme. Il était fermé, bloqué, ou trop lent.",
        )),
        (name, 5719) if name.contains("netlogon") => Some((
            "Domaine injoignable",
            "Au démarrage, la machine n'a pas trouvé de contrôleur de domaine. Elle a pu continuer avec l'ancien identifiant en cache.",
            "Vérifie le câble ou le Wi-Fi, puis le DNS du domaine. Un VPN qui monte trop tard produit le même message.",
        )),
        (name, 1058 | 1030) if name.contains("grouppolicy") => Some((
            "Stratégie non lue",
            "La machine n'a pas pu lire une stratégie de groupe. Les réglages du domaine n'ont donc pas tous été appliqués.",
            "Vérifie le lien avec le domaine et le DNS. Le partage des stratégies doit répondre.",
        )),
        (name, 1014) if name.contains("dns-client") => Some((
            "Nom non résolu",
            "Windows n'a pas transformé un nom en adresse. La requête DNS a expiré.",
            "Le message cite le nom. Vérifie les DNS de la carte, puis si ce nom existe vraiment.",
        )),
        (name, 129 | 134) if name.contains("time-service") => Some((
            "Heure non synchronisée",
            "La machine n'arrive plus à prendre l'heure sur son serveur de temps. L'horloge peut dériver.",
            "Vérifie le serveur NTP et que le port 123 n'est pas bloqué. Sur un domaine, un écart trop grand casse des connexions.",
        )),
        (name, 36) if name.contains("time-service") => Some((
            "Écart d'horloge",
            "L'heure locale est trop éloignée de celle du domaine ou du serveur de temps.",
            "Remets l'heure, le fuseau, puis relance une synchronisation. Le domaine peut refuser les ouvertures de session tant que l'écart reste grand.",
        )),
        (name, 36871 | 36874 | 36887 | 36888) if name.contains("schannel") => Some((
            "Échec de chiffrement",
            "Une connexion sécurisée a été refusée. Certificat expiré, nom qui ne correspond pas, ou protocole trop ancien.",
            "Vérifie d'abord que l'heure de la machine est bonne. Ensuite le certificat du site ou du service cité.",
        )),
        (name, 20 | 24 | 25 | 31) if name.contains("windowsupdate") => Some((
            "Mise à jour échouée",
            "Windows n'a pas pu télécharger ou installer une mise à jour.",
            "Le message contient un code. Espace disque, redémarrage en attente ou accès au serveur de mises à jour sont les causes les plus fréquentes.",
        )),
        (name, 1000) if name.contains("application error") => Some((
            "Programme planté",
            "Une application s'est fermée toute seule à cause d'une erreur interne.",
            "Le message donne le nom du programme. S'il plante à chaque lancement, réinstalle-le ou regarde ce qui a changé juste avant.",
        )),
        (name, 1002) if name.contains("application hang") => Some((
            "Programme figé",
            "Une application ne répondait plus. L'utilisateur a pu la fermer, ou Windows l'a notée comme bloquée.",
            "Le message donne le nom. Un disque saturé ou un partage réseau injoignable fige souvent le même programme.",
        )),
        (name, 1001) if name.contains("windows error reporting") => Some((
            "Rapport de plantage",
            "Windows a enregistré le plantage d'un programme ou du système, avec un rapport.",
            "Regarde le nom du programme dans le message. S'il s'agit d'un code d'écran bleu, cherche aussi l'arrêt brutal à la même heure.",
        )),
        (name, 1026) if name.contains(".net") => Some((
            "Programme .NET interrompu",
            "Une application .NET a rencontré une erreur qu'elle n'a pas traitée, et elle s'est arrêtée.",
            "Le message cite l'application. Le détail juste en dessous donne souvent le fichier ou la fonction en cause.",
        )),
        (name, 439 | 455 | 474 | 482) if name.contains("esent") => Some((
            "Base interne illisible",
            "Une base utilisée par Windows, souvent la recherche ou les mises à jour, n'a pas pu être lue. Le disque plein est la cause la plus fréquente.",
            "Vérifie l'espace libre. Si le disque a assez de place, le service cité dans le message a une base à réparer.",
        )),
        (name, 8193 | 12293 | 13) if name.contains("vss") || name.contains("volsnap") => Some((
            "Sauvegarde de volume échouée",
            "Windows n'a pas pu prendre une photo du disque pour une sauvegarde ou un point de restauration.",
            "Vérifie l'espace libre et que le service de cliché instantané tourne. Le logiciel de sauvegarde a pu échouer à ce moment-là.",
        )),
        (name, 27) if name.contains("e1") || name.contains("netwtw") || name.contains("mlx") || name.contains("ndis") => Some((
            "Lien réseau perdu",
            "La carte réseau a perdu le lien. Le câble, le switch ou le Wi-Fi a décroché.",
            "Vérifie le branchement et, sur un serveur, le port du switch. Les sondes de la même minute doivent montrer une coupure.",
        )),
        (name, 4227 | 4231) if name.contains("tcpip") => Some((
            "Pile réseau saturée",
            "Windows n'avait plus assez de place pour suivre les connexions réseau. Des ouvertures ont pu échouer.",
            "Cherche le programme qui ouvre énormément de connexions. Un redémarrage soulage, mais le programme en cause reviendra.",
        )),
        (name, 1001 | 1002 | 1003) if name.contains("dhcp") => Some((
            "Adresse non obtenue",
            "La carte n'a pas reçu d'adresse du serveur DHCP, ou l'adresse proposée entrait en conflit.",
            "Vérifie le câble ou le Wi-Fi, le VLAN, puis que le serveur DHCP répond. Une adresse 169.254 veut dire qu'aucune offre n'est arrivée.",
        )),
        (name, 4625) if name.contains("security") || name.contains("audit") => Some((
            "Connexion refusée",
            "Quelqu'un a essayé d'ouvrir une session et a été refusé. Mauvais mot de passe, compte désactivé, ou tentative depuis une autre machine.",
            "Le message donne le compte et l'adresse d'origine. Plusieurs échecs de suite peuvent venir d'un mot de passe enregistré qui n'est plus bon.",
        )),
        (name, 4740) if name.contains("security") || name.contains("audit") => Some((
            "Compte verrouillé",
            "Un compte a été bloqué après trop d'essais ratés.",
            "Le message donne le compte. Cherche le poste ou le service qui répète un ancien mot de passe, sinon le compte reste inutilisable.",
        )),
        (name, 4771) if name.contains("security") || name.contains("audit") => Some((
            "Authentification refusée",
            "Le contrôleur de domaine a refusé une preuve d'identité. Mot de passe, heure décalée ou carte à puce.",
            "Vérifie le compte cité, puis que l'heure de la machine est proche de celle du domaine.",
        )),
        (name, 11) if name.contains("kerberos") => Some((
            "Carte à puce inutilisable pour le domaine",
            "Le certificat de la carte à puce ne contient pas le domaine auquel il appartient. Cette machine n'est pas jointe à un domaine, donc Windows ne peut pas ouvrir de session avec.",
            "Si personne n'utilise de carte à puce ici, cet événement peut être ignoré. Sinon, le certificat doit indiquer le domaine dans son sujet.",
        )),
        _ => None,
    };
    if id == 1042 {
        let folded = message.to_lowercase();
        let source = provider.to_ascii_lowercase();
        if folded.contains("langue") || folded.contains("language") || source.contains("language") || source.contains("mui") {
            return (
                "Langue d'interface protégée".into(),
                "Windows refuse de retirer une langue parce que c'est celle affichée à l'écran. Ce n'est pas une panne.".into(),
                "Rien à corriger, sauf si cette langue doit vraiment disparaître : il faut d'abord en choisir une autre comme langue d'affichage.".into(),
            );
        }
    }
    if let Some((title, meaning, check)) = known {
        return (title.into(), meaning.into(), check.into());
    }
    let clean = collapse(message);
    let title = if provider.is_empty() { format!("Erreur {id}") } else { provider.to_string() };
    let meaning = if clean.is_empty() {
        "Windows a noté une erreur, sans texte lisible. Seuls la source et le numéro sont connus.".into()
    } else {
        clean
    };
    (
        title,
        meaning,
        "Le texte ci-dessus est le message complet de Windows. S'il revient souvent, note l'heure et ce qui se passait sur la machine.".into(),
    )
}

fn section<'a>(xml: &'a str, name: &str) -> &'a str {
    let start = format!("<{name}");
    let Some(at) = xml.find(&start) else { return "" };
    let Some(end_open) = xml[at..].find('>') else { return "" };
    let body = at + end_open + 1;
    let close = format!("</{name}>");
    let Some(rel) = xml[body..].find(&close) else { return "" };
    &xml[body..body + rel]
}

fn text_tag(xml: &str, name: &str) -> String {
    let open = format!("<{name}");
    let Some(at) = xml.find(&open) else { return String::new() };
    let Some(end_open) = xml[at..].find('>') else { return String::new() };
    let body = at + end_open + 1;
    let close = format!("</{name}>");
    let Some(rel) = xml[body..].find(&close) else { return String::new() };
    xml[body..body + rel].trim().to_string()
}

fn number_tag(xml: &str, name: &str) -> Option<u32> {
    text_tag(xml, name).chars().take_while(|item| item.is_ascii_digit()).collect::<String>().parse().ok()
}

fn attr_after(xml: &str, tag: &str, attr: &str) -> String {
    let start = format!("<{tag}");
    let Some(at) = xml.find(&start) else { return String::new() };
    let Some(end) = xml[at..].find('>') else { return String::new() };
    let head = &xml[at..at + end];
    let key = format!("{attr}=");
    let Some(pos) = head.find(&key) else { return String::new() };
    let rest = head[pos + key.len()..].trim_start();
    let Some(quote) = rest.chars().next() else { return String::new() };
    if quote != '"' && quote != '\'' {
        return String::new();
    }
    let body = &rest[quote.len_utf8()..];
    body.split(quote).next().unwrap_or("").trim().to_string()
}

fn data_text(xml: &str) -> String {
    let data = section(xml, "EventData");
    if data.is_empty() {
        return String::new();
    }
    let mut parts = Vec::new();
    let mut rest = data;
    while let Some(at) = rest.find("<Data") {
        rest = &rest[at..];
        let Some(end_open) = rest.find('>') else { break };
        if rest[..end_open].contains("/>") {
            rest = &rest[end_open + 1..];
            continue;
        }
        let body = &rest[end_open + 1..];
        let Some(close) = body.find("</Data>") else { break };
        let text = collapse(&decode_entities(body[..close].trim()));
        if !text.is_empty() {
            parts.push(text);
        }
        rest = &body[close + 7..];
    }
    parts.join(" · ")
}

fn decode_entities(value: &str) -> String {
    let lt = String::from_utf8(vec![b'&', b'l', b't', b';']).unwrap();
    let gt = String::from_utf8(vec![b'&', b'g', b't', b';']).unwrap();
    let quot = String::from_utf8(vec![b'&', b'q', b'u', b'o', b't', b';']).unwrap();
    let apos = String::from_utf8(vec![b'&', b'a', b'p', b'o', b's', b';']).unwrap();
    let amp = String::from_utf8(vec![b'&', b'a', b'm', b'p', b';']).unwrap();
    let mut out = value.replace(&lt, "<").replace(&gt, ">").replace(&quot, "\"").replace(&apos, "'");
    out = out.replace("&#13;", " ").replace("&#10;", " ").replace("&#xD;", " ").replace("&#xA;", " ");
    out.replace(&amp, "&")
}

fn collapse(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::{decode, explain, parse_events};

    #[test]
    fn reads_a_rendered_event() {
        let xml = r#"<Event><System><Provider Name="Service Control Manager"/><EventID Qualifiers="0">7031</EventID><Level>2</Level><TimeCreated SystemTime="2026-12-17T10:00:00.0000000Z"/><Channel>System</Channel></System><RenderingInfo><Message>Le service Spouleur s'est arrêté de manière inattendue.</Message></RenderingInfo></Event>"#;
        let events = parse_events(xml);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].event_id, 7031);
        assert_eq!(events[0].title, "Service interrompu");
        assert!(events[0].message.contains("Spouleur"));
    }

    #[test]
    fn reads_single_quoted_windows_output() {
        let xml = "<Event><System><Provider Name='Microsoft-Windows-Security-Kerberos'/><EventID>11</EventID><Level>2</Level><TimeCreated SystemTime='2026-12-17T10:00:00.0000000Z'/><Channel>System</Channel></System><RenderingInfo><Message>Le nom unique figurant dans le champ Objet.</Message></RenderingInfo></Event>";
        let events = parse_events(xml);
        assert_eq!(events[0].provider, "Microsoft-Windows-Security-Kerberos");
        assert_eq!(events[0].at, "2026-12-17T10:00:00.0000000Z");
        assert_eq!(events[0].title, "Carte à puce inutilisable pour le domaine");
        assert!(events[0].message.contains("Objet"));
    }

    #[test]
    fn decodes_french_windows_text() {
        let text = decode(b"syst\xe8me d\x92ouverture");
        assert_eq!(text, "système d\u{2019}ouverture");
    }

    #[test]
    fn explains_a_harmless_dcom_event() {
        let (title, meaning, _) = explain("Microsoft-Windows-DistributedCOM", 10016, "ignored");
        assert_eq!(title, "Droit refusé à un composant");
        assert!(meaning.contains("souvent"));
    }
}
