use std::net::{ToSocketAddrs, UdpSocket};
use std::time::Duration;

const GET: u8 = 0xA0;
const GET_NEXT: u8 = 0xA1;
const GET_BULK: u8 = 0xA5;

pub fn pdu_allowed(tag: u8) -> bool {
    tag == GET || tag == GET_NEXT || tag == GET_BULK
}

#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Int(i64),
    Text(String),
    Ticks(u64),
    Counter(u64),
    Empty,
}

pub fn read_ports(host: &str, community: &str) -> Result<(String, Vec<PortRow>), String> {
    let address = format!("{}:161", host.split(':').next().unwrap_or(host));
    let target = address.to_socket_addrs().map_err(|_| "Adresse introuvable.".to_string())?.next().ok_or("Adresse introuvable.")?;
    let socket = UdpSocket::bind("0.0.0.0:0").map_err(|_| "Lecture SNMP impossible.".to_string())?;
    socket.set_read_timeout(Some(Duration::from_secs(4))).ok();
    let name = get_one(&socket, target, community, &[1, 3, 6, 1, 2, 1, 1, 5, 0])?;
    let uptime = get_one(&socket, target, community, &[1, 3, 6, 1, 2, 1, 1, 3, 0])?;
    let sys_name = match name {
        Value::Text(text) => text,
        _ => String::new(),
    };
    let ticks = match uptime {
        Value::Ticks(value) | Value::Counter(value) => value,
        Value::Int(value) => value as u64,
        _ => 0,
    };
    let descr = walk(&socket, target, community, &[1, 3, 6, 1, 2, 1, 2, 2, 1, 2])?;
    let kind = walk(&socket, target, community, &[1, 3, 6, 1, 2, 1, 2, 2, 1, 3]).unwrap_or_default();
    let admin = walk(&socket, target, community, &[1, 3, 6, 1, 2, 1, 2, 2, 1, 7]).unwrap_or_default();
    let oper = walk(&socket, target, community, &[1, 3, 6, 1, 2, 1, 2, 2, 1, 8]).unwrap_or_default();
    let changed = walk(&socket, target, community, &[1, 3, 6, 1, 2, 1, 2, 2, 1, 9]).unwrap_or_default();
    let in_err = walk(&socket, target, community, &[1, 3, 6, 1, 2, 1, 2, 2, 1, 14]).unwrap_or_default();
    let out_err = walk(&socket, target, community, &[1, 3, 6, 1, 2, 1, 2, 2, 1, 20]).unwrap_or_default();
    let if_name = walk(&socket, target, community, &[1, 3, 6, 1, 2, 1, 31, 1, 1, 1, 1]).unwrap_or_default();
    let alias = walk(&socket, target, community, &[1, 3, 6, 1, 2, 1, 31, 1, 1, 1, 18]).unwrap_or_default();
    let speed = walk(&socket, target, community, &[1, 3, 6, 1, 2, 1, 31, 1, 1, 1, 15]).unwrap_or_default();
    let pvid = walk(&socket, target, community, &[1, 3, 6, 1, 2, 1, 17, 7, 1, 4, 5, 1, 1]).unwrap_or_default();
    let bridge = walk(&socket, target, community, &[1, 3, 6, 1, 2, 1, 17, 1, 4, 1, 2]).unwrap_or_default();
    Ok((sys_name, rows_from(ticks, &descr, &kind, &admin, &oper, &changed, &in_err, &out_err, &if_name, &alias, &speed, &pvid, &bridge)))
}

#[derive(Debug, Clone, PartialEq)]
pub struct PortRow {
    pub name: String,
    pub label: String,
    pub up: bool,
    pub admin_down: bool,
    pub vlan: String,
    pub speed: String,
    pub errors: String,
    pub last_change: String,
}

fn rows_from(
    ticks: u64,
    descr: &[(u32, Value)],
    kind: &[(u32, Value)],
    admin: &[(u32, Value)],
    oper: &[(u32, Value)],
    changed: &[(u32, Value)],
    in_err: &[(u32, Value)],
    out_err: &[(u32, Value)],
    if_name: &[(u32, Value)],
    alias: &[(u32, Value)],
    speed: &[(u32, Value)],
    pvid: &[(u32, Value)],
    bridge: &[(u32, Value)],
) -> Vec<PortRow> {
    let mut indexes: Vec<u32> = descr.iter().map(|(index, _)| *index).collect();
    indexes.sort_unstable();
    indexes.dedup();
    let mut rows = Vec::new();
    for index in indexes {
        let kind = number_at(kind, index);
        let name = text_at(if_name, index).filter(|value| !value.is_empty()).unwrap_or_else(|| text_at(descr, index).unwrap_or_else(|| index.to_string()));
        if !keep_port(kind, &name) {
            continue;
        }
        let admin_down = number_at(admin, index) == 2;
        let up = number_at(oper, index) == 1 && !admin_down;
        let received = number_at(in_err, index) as u64;
        let sent = number_at(out_err, index) as u64;
        let mbps = number_at(speed, index);
        let vlan_index = bridge.iter().find(|(_, value)| number_of(value) as u32 == index).map(|(bridge_port, _)| *bridge_port).unwrap_or(index);
        rows.push(PortRow {
            name,
            label: text_at(alias, index).unwrap_or_default(),
            up,
            admin_down,
            vlan: {
                let vlan = number_at(pvid, vlan_index);
                if vlan > 0 { vlan.to_string() } else { String::new() }
            },
            speed: if mbps > 0 { mbps.to_string() } else { String::new() },
            errors: if received + sent > 0 { format!("{received} en réception, {sent} en émission") } else { String::new() },
            last_change: since(ticks, number_at(changed, index) as u64),
        });
    }
    rows
}

fn keep_port(kind: i64, name: &str) -> bool {
    if matches!(kind, 6 | 62 | 69 | 117 | 161) {
        return true;
    }
    if kind != 0 {
        return false;
    }
    let lower = name.to_ascii_lowercase();
    lower.starts_with('g') || lower.starts_with("port") || lower.chars().next().is_some_and(|char| char.is_ascii_digit())
}

fn since(now: u64, changed: u64) -> String {
    if changed == 0 || now < changed {
        return String::new();
    }
    let seconds = (now - changed) / 100;
    if seconds < 60 {
        format!("il y a {seconds} s")
    } else if seconds < 3600 {
        format!("il y a {} min", seconds / 60)
    } else if seconds < 86_400 {
        format!("il y a {} h {} min", seconds / 3600, (seconds % 3600) / 60)
    } else {
        format!("il y a {} j", seconds / 86_400)
    }
}

fn text_at(rows: &[(u32, Value)], index: u32) -> Option<String> {
    rows.iter().find(|(item, _)| *item == index).and_then(|(_, value)| match value {
        Value::Text(text) => Some(text.clone()),
        _ => None,
    })
}

fn number_at(rows: &[(u32, Value)], index: u32) -> i64 {
    rows.iter().find(|(item, _)| *item == index).map(|(_, value)| number_of(value)).unwrap_or(0)
}

fn number_of(value: &Value) -> i64 {
    match value {
        Value::Int(number) => *number,
        Value::Ticks(number) | Value::Counter(number) => *number as i64,
        _ => 0,
    }
}

fn get_one(socket: &UdpSocket, target: std::net::SocketAddr, community: &str, oid: &[u32]) -> Result<Value, String> {
    let packet = message(GET, community, 1, &[(oid.to_vec(), Value::Empty)], 0, 0);
    let values = exchange(socket, target, &packet)?;
    values.into_iter().next().map(|(_, value)| value).ok_or_else(|| "SNMP n'a rien renvoyé.".to_string())
}

fn walk(socket: &UdpSocket, target: std::net::SocketAddr, community: &str, root: &[u32]) -> Result<Vec<(u32, Value)>, String> {
    match walk_with(socket, target, community, root, GET_BULK) {
        Ok(rows) => Ok(rows),
        Err(error) if error.contains("refusée") => walk_with(socket, target, community, root, GET_NEXT),
        Err(error) => Err(error),
    }
}

fn walk_with(socket: &UdpSocket, target: std::net::SocketAddr, community: &str, root: &[u32], tag: u8) -> Result<Vec<(u32, Value)>, String> {
    let mut cursor = root.to_vec();
    let mut rows = Vec::new();
    for _ in 0..80 {
        let packet = if tag == GET_BULK {
            message(GET_BULK, community, 1, &[(cursor.clone(), Value::Empty)], 0, 20)
        } else {
            message(GET_NEXT, community, 1, &[(cursor.clone(), Value::Empty)], 0, 0)
        };
        let batch = exchange(socket, target, &packet)?;
        if batch.is_empty() {
            break;
        }
        let mut advanced = false;
        for (oid, value) in batch {
            if !oid.starts_with(root) || matches!(value, Value::Empty) {
                return Ok(rows);
            }
            if let Some(index) = oid.last().copied() {
                rows.push((index, value));
            }
            cursor = oid;
            advanced = true;
            if tag == GET_NEXT {
                break;
            }
        }
        if !advanced {
            break;
        }
    }
    Ok(rows)
}

fn exchange(socket: &UdpSocket, target: std::net::SocketAddr, packet: &[u8]) -> Result<Vec<(Vec<u32>, Value)>, String> {
    socket.send_to(packet, target).map_err(|_| "SNMP injoignable.".to_string())?;
    let mut buffer = [0u8; 8192];
    let size = socket.recv(&mut buffer).map_err(|_| "SNMP injoignable. Active une communauté en lecture seule sur le switch.".to_string())?;
    parse_message(&buffer[..size])
}

fn message(tag: u8, community: &str, request: i64, binds: &[(Vec<u32>, Value)], non_repeaters: i64, max_repetitions: i64) -> Vec<u8> {
    let mut body = encode_int(request);
    body.extend(encode_int(non_repeaters));
    body.extend(encode_int(max_repetitions));
    let mut list = Vec::new();
    for (oid, value) in binds {
        let mut bind = encode_oid(oid);
        bind.extend(encode_value(value));
        list.extend(tlv(0x30, &bind));
    }
    body.extend(tlv(0x30, &list));
    let mut message = encode_int(1);
    message.extend(tlv(0x04, community.as_bytes()));
    message.extend(tlv(tag, &body));
    tlv(0x30, &message)
}

fn encode_value(value: &Value) -> Vec<u8> {
    match value {
        Value::Empty => tlv(0x05, &[]),
        Value::Int(number) => encode_int(*number),
        Value::Text(text) => tlv(0x04, text.as_bytes()),
        Value::Ticks(number) => tlv(0x43, &unsigned(*number)),
        Value::Counter(number) => tlv(0x41, &unsigned(*number)),
    }
}

fn encode_int(value: i64) -> Vec<u8> {
    let bytes = value.to_be_bytes();
    let mut start = 0;
    while start + 1 < bytes.len() && ((bytes[start] == 0 && bytes[start + 1] & 0x80 == 0) || (bytes[start] == 0xff && bytes[start + 1] & 0x80 != 0)) {
        start += 1;
    }
    tlv(0x02, &bytes[start..])
}

fn unsigned(value: u64) -> Vec<u8> {
    let bytes = value.to_be_bytes();
    let start = bytes.iter().position(|byte| *byte != 0).unwrap_or(bytes.len() - 1);
    let mut out = bytes[start..].to_vec();
    if out[0] & 0x80 != 0 {
        out.insert(0, 0);
    }
    out
}

fn encode_oid(oid: &[u32]) -> Vec<u8> {
    let mut body = vec![(oid[0] * 40 + oid[1]) as u8];
    for part in &oid[2..] {
        body.extend(base128(*part));
    }
    tlv(0x06, &body)
}

fn base128(mut value: u32) -> Vec<u8> {
    let mut parts = vec![(value & 0x7f) as u8];
    value >>= 7;
    while value > 0 {
        parts.push(((value & 0x7f) as u8) | 0x80);
        value >>= 7;
    }
    parts.reverse();
    parts
}

fn tlv(tag: u8, value: &[u8]) -> Vec<u8> {
    let mut out = vec![tag];
    out.extend(length(value.len()));
    out.extend(value);
    out
}

fn length(len: usize) -> Vec<u8> {
    if len < 128 {
        vec![len as u8]
    } else if len < 256 {
        vec![0x81, len as u8]
    } else {
        vec![0x82, (len >> 8) as u8, (len & 0xff) as u8]
    }
}

fn parse_message(bytes: &[u8]) -> Result<Vec<(Vec<u32>, Value)>, String> {
    let mut cursor = Cursor { data: bytes, pos: 0 };
    let (tag, body) = cursor.tlv().map_err(|_| "Réponse SNMP illisible.".to_string())?;
    if tag != 0x30 {
        return Err("Réponse SNMP illisible.".into());
    }
    let mut inner = Cursor { data: body, pos: 0 };
    let _ = inner.tlv().map_err(|_| "Réponse SNMP illisible.".to_string())?;
    let _ = inner.tlv().map_err(|_| "Réponse SNMP illisible.".to_string())?;
    let (pdu_tag, pdu) = inner.tlv().map_err(|_| "Réponse SNMP illisible.".to_string())?;
    if pdu_tag != 0xA2 {
        return Err("Réponse SNMP illisible.".into());
    }
    let mut pdu = Cursor { data: pdu, pos: 0 };
    let _ = pdu.int().map_err(|_| "Réponse SNMP illisible.".to_string())?;
    let error = pdu.int().map_err(|_| "Réponse SNMP illisible.".to_string())?;
    let _ = pdu.int().map_err(|_| "Réponse SNMP illisible.".to_string())?;
    if error != 0 {
        return Err("Communauté refusée, ou lecture SNMP refusée.".into());
    }
    let (_, binds) = pdu.tlv().map_err(|_| "Réponse SNMP illisible.".to_string())?;
    let mut list = Cursor { data: binds, pos: 0 };
    let mut rows = Vec::new();
    while list.pos < list.data.len() {
        let (_, bind) = list.tlv().map_err(|_| "Réponse SNMP illisible.".to_string())?;
        let mut item = Cursor { data: bind, pos: 0 };
        let oid = item.oid().map_err(|_| "Réponse SNMP illisible.".to_string())?;
        let value = item.value().map_err(|_| "Réponse SNMP illisible.".to_string())?;
        rows.push((oid, value));
    }
    Ok(rows)
}

struct Cursor<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Cursor<'a> {
    fn tlv(&mut self) -> Result<(u8, &'a [u8]), ()> {
        let tag = *self.data.get(self.pos).ok_or(())?;
        self.pos += 1;
        let (len, width) = read_length(&self.data[self.pos..]).ok_or(())?;
        self.pos += width;
        let end = self.pos + len;
        if end > self.data.len() {
            return Err(());
        }
        let value = &self.data[self.pos..end];
        self.pos = end;
        Ok((tag, value))
    }

    fn int(&mut self) -> Result<i64, ()> {
        let (tag, value) = self.tlv()?;
        if tag != 0x02 {
            return Err(());
        }
        Ok(signed(value))
    }

    fn oid(&mut self) -> Result<Vec<u32>, ()> {
        let (tag, value) = self.tlv()?;
        if tag != 0x06 || value.is_empty() {
            return Err(());
        }
        let mut oid = vec![value[0] as u32 / 40, value[0] as u32 % 40];
        let mut number = 0u32;
        for byte in &value[1..] {
            number = (number << 7) | (*byte as u32 & 0x7f);
            if byte & 0x80 == 0 {
                oid.push(number);
                number = 0;
            }
        }
        Ok(oid)
    }

    fn value(&mut self) -> Result<Value, ()> {
        let (tag, value) = self.tlv()?;
        Ok(match tag {
            0x02 => Value::Int(signed(value)),
            0x04 => Value::Text(String::from_utf8_lossy(value).trim_matches(char::from(0)).trim().to_string()),
            0x05 | 0x80 | 0x81 | 0x82 => Value::Empty,
            0x41 | 0x42 | 0x46 => Value::Counter(decode_unsigned(value)),
            0x43 => Value::Ticks(decode_unsigned(value)),
            _ => Value::Empty,
        })
    }
}

fn read_length(data: &[u8]) -> Option<(usize, usize)> {
    let first = *data.first()?;
    if first < 128 {
        Some((first as usize, 1))
    } else if first == 0x81 {
        Some((*data.get(1)? as usize, 2))
    } else if first == 0x82 {
        Some((((*data.get(1)? as usize) << 8) | *data.get(2)? as usize, 3))
    } else {
        None
    }
}

fn signed(bytes: &[u8]) -> i64 {
    let mut value = if bytes.first().is_some_and(|byte| byte & 0x80 != 0) { -1 } else { 0 };
    for byte in bytes {
        value = (value << 8) | *byte as i64;
    }
    value
}

fn decode_unsigned(bytes: &[u8]) -> u64 {
    let mut value = 0u64;
    for byte in bytes {
        value = (value << 8) | *byte as u64;
    }
    value
}

#[cfg(test)]
mod tests {
    use super::{message, parse_message, pdu_allowed, rows_from, since, Value, GET, GET_BULK, GET_NEXT};

    #[test]
    fn never_writes() {
        assert!(pdu_allowed(GET));
        assert!(pdu_allowed(GET_NEXT));
        assert!(pdu_allowed(GET_BULK));
        assert!(!pdu_allowed(0xA3));
    }

    #[test]
    fn reads_a_response() {
        let packet = message(0xA2, "public", 7, &[(vec![1, 3, 6, 1, 2, 1, 2, 2, 1, 8, 1], Value::Int(1))], 0, 0);
        let rows = parse_message(&packet).unwrap();
        assert_eq!(rows[0].1, Value::Int(1));
        assert_eq!(rows[0].0.last(), Some(&1));
    }

    #[test]
    fn builds_ports() {
        let descr = vec![(1, Value::Text("g1".into())), (100, Value::Text("cpu".into()))];
        let kind = vec![(1, Value::Int(6)), (100, Value::Int(24))];
        let admin = vec![(1, Value::Int(1))];
        let oper = vec![(1, Value::Int(1))];
        let changed = vec![(1, Value::Ticks(500))];
        let empty = Vec::new();
        let ports = rows_from(1500, &descr, &kind, &admin, &oper, &changed, &empty, &empty, &empty, &empty, &empty, &empty, &empty);
        assert_eq!(ports.len(), 1);
        assert!(ports[0].up);
        assert_eq!(ports[0].name, "g1");
        assert_eq!(since(1500, 500), "il y a 10 s");
    }
}
