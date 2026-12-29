use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tokio::sync::{mpsc, oneshot};

pub struct TermHandle {
    orders: mpsc::UnboundedSender<TermOrder>,
    trust: Mutex<Option<oneshot::Sender<bool>>>,
}

pub enum TermOrder {
    Write(Vec<u8>),
    Resize { cols: u32, rows: u32 },
    List { path: String, reply: std::sync::mpsc::Sender<Result<Vec<TermEntry>, String>> },
    Mkdir { path: String, reply: std::sync::mpsc::Sender<Result<(), String>> },
    Remove { path: String, dir: bool, reply: std::sync::mpsc::Sender<Result<(), String>> },
    Rename { from: String, to: String, reply: std::sync::mpsc::Sender<Result<(), String>> },
    Download { remote: String, local: String, reply: std::sync::mpsc::Sender<Result<(), String>> },
    Upload { local: String, remote: String, reply: std::sync::mpsc::Sender<Result<(), String>> },
    Close,
}

pub enum TermNote {
    HostKey(String),
    Data(Vec<u8>),
    Ready { home: String, sftp: bool },
    Failed(String),
    Closed(String),
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TermEntry {
    pub name: String,
    pub path: String,
    pub dir: bool,
    pub size: u64,
}

impl TermHandle {
    pub fn trust(&self, accept: bool) {
        if let Some(sender) = self.trust.lock().unwrap_or_else(|error| error.into_inner()).take() {
            let _ = sender.send(accept);
        }
    }

    pub fn order(&self, order: TermOrder) -> Result<(), String> {
        self.orders.send(order).map_err(|_| "Session fermée.".to_string())
    }
}

pub fn spawn_term<N, K, R>(host: String, port: u16, user: String, password: String, known: K, remember: R, note: N) -> TermHandle
where
    N: Fn(TermNote) + Send + Sync + 'static,
    K: Fn(&str) -> bool + Send + 'static,
    R: Fn(&str) + Send + 'static,
{
    let (orders_tx, orders_rx) = mpsc::unbounded_channel();
    let (trust_tx, trust_rx) = oneshot::channel();
    std::thread::spawn(move || {
        let runtime = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
            Ok(runtime) => runtime,
            Err(_) => {
                note(TermNote::Failed("Connexion SSH impossible.".into()));
                return;
            }
        };
        runtime.block_on(run_session(host, port, user, password, known, remember, note, trust_rx, orders_rx));
    });
    TermHandle {
        orders: orders_tx,
        trust: Mutex::new(Some(trust_tx)),
    }
}

async fn run_session<N, K, R>(
    host: String,
    port: u16,
    user: String,
    password: String,
    known: K,
    remember: R,
    note: N,
    trust: oneshot::Receiver<bool>,
    mut orders: mpsc::UnboundedReceiver<TermOrder>,
) where
    N: Fn(TermNote) + Send + Sync + 'static,
    K: Fn(&str) -> bool + Send + 'static,
    R: Fn(&str) + Send + 'static,
{
    let note: std::sync::Arc<dyn Fn(TermNote) + Send + Sync> = std::sync::Arc::new(note);
    let rejected = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let connected = connect(&host, port, &user, &password, known, remember, note.clone(), trust, rejected.clone()).await;
    drop(password);
    let Ok((session, mut shell, sftp, home)) = connected else {
        return;
    };
    (note.as_ref())(TermNote::Ready {
        home: home.clone(),
        sftp: sftp.is_some(),
    });
    let mut sftp = sftp;
    let mut files = SftpBuf::default();
    let mut ids = 1u32;
    let mut parked = VecDeque::new();
    loop {
        let order = if let Some(order) = parked.pop_front() {
            order
        } else {
            let incoming = tokio::select! {
                message = shell.wait() => Left::Shell(message),
                message = wait_sftp(&mut sftp) => Left::Sftp(message),
                order = orders.recv() => Left::Order(order),
            };
            match incoming {
                Left::Shell(message) => {
                    if !forward_shell(message, note.as_ref()) {
                        break;
                    }
                    continue;
                }
                Left::Sftp(Some(russh::ChannelMsg::Data { data })) => {
                    files.push(&data);
                    continue;
                }
                Left::Sftp(Some(_)) => continue,
                Left::Sftp(None) => {
                    sftp = None;
                    continue;
                }
                Left::Order(Some(order)) => order,
                Left::Order(None) => break,
            }
        };
        if !dispatch(&mut shell, &mut sftp, &mut files, &mut ids, &mut parked, &mut orders, note.as_ref(), &home, order).await {
            break;
        }
    }
    let _ = session.disconnect(russh::Disconnect::ByApplication, "", "English").await;
    (note.as_ref())(TermNote::Closed("Session fermée.".into()));
}

enum Left {
    Shell(Option<russh::ChannelMsg>),
    Sftp(Option<russh::ChannelMsg>),
    Order(Option<TermOrder>),
}

async fn wait_sftp(channel: &mut Option<russh::Channel<russh::client::Msg>>) -> Option<russh::ChannelMsg> {
    match channel.as_mut() {
        Some(channel) => channel.wait().await,
        None => std::future::pending().await,
    }
}

fn forward_shell(message: Option<russh::ChannelMsg>, note: &dyn Fn(TermNote)) -> bool {
    match message {
        Some(russh::ChannelMsg::Data { data }) | Some(russh::ChannelMsg::ExtendedData { data, .. }) => {
            if !data.is_empty() {
                note(TermNote::Data(data.to_vec()));
            }
            true
        }
        Some(russh::ChannelMsg::Eof) | Some(russh::ChannelMsg::Close) | None => false,
        Some(_) => true,
    }
}

async fn dispatch(
    shell: &mut russh::Channel<russh::client::Msg>,
    sftp: &mut Option<russh::Channel<russh::client::Msg>>,
    files: &mut SftpBuf,
    ids: &mut u32,
    parked: &mut VecDeque<TermOrder>,
    orders: &mut mpsc::UnboundedReceiver<TermOrder>,
    note: &dyn Fn(TermNote),
    home: &str,
    order: TermOrder,
) -> bool {
    match order {
        TermOrder::Write(data) => shell.data_bytes(data).await.is_ok(),
        TermOrder::Resize { cols, rows } => shell.window_change(cols.max(20), rows.max(5), 0, 0).await.is_ok(),
        TermOrder::Close => false,
        TermOrder::List { path, reply } => {
            let path = if path.is_empty() { home.to_string() } else { path };
            let result = sftp_list(shell, sftp, files, ids, parked, orders, note, &path).await;
            let _ = reply.send(result);
            true
        }
        TermOrder::Mkdir { path, reply } => {
            let result = sftp_simple(shell, sftp, files, ids, parked, orders, note, encode_mkdir, &path).await;
            let _ = reply.send(result);
            true
        }
        TermOrder::Remove { path, dir, reply } => {
            let result = if dir {
                sftp_simple(shell, sftp, files, ids, parked, orders, note, encode_rmdir, &path).await
            } else {
                sftp_simple(shell, sftp, files, ids, parked, orders, note, encode_remove, &path).await
            };
            let _ = reply.send(result);
            true
        }
        TermOrder::Rename { from, to, reply } => {
            let result = sftp_call(shell, sftp, files, ids, parked, orders, note, encode_rename(*ids + 1, &from, &to), status_ok).await;
            let _ = reply.send(result);
            true
        }
        TermOrder::Download { remote, local, reply } => {
            let result = sftp_download(shell, sftp, files, ids, parked, orders, note, &remote, &local).await;
            let _ = reply.send(result);
            true
        }
        TermOrder::Upload { local, remote, reply } => {
            let result = sftp_upload(shell, sftp, files, ids, parked, orders, note, &local, &remote).await;
            let _ = reply.send(result);
            true
        }
    }
}

struct Gate<K, R> {
    known: K,
    remember: R,
    note: std::sync::Arc<dyn Fn(TermNote) + Send + Sync>,
    trust: Mutex<Option<oneshot::Receiver<bool>>>,
    rejected: Arc<std::sync::atomic::AtomicBool>,
}

impl<K, R> russh::client::Handler for Gate<K, R>
where
    K: Fn(&str) -> bool + Send,
    R: Fn(&str) + Send,
{
    type Error = russh::Error;

    async fn check_server_key(&mut self, key: &russh::keys::PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        use russh::keys::{HashAlg, PublicKeyOrCertificate};
        let fingerprint = match key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.fingerprint(HashAlg::Sha256).to_string(),
            PublicKeyOrCertificate::Certificate(cert) => cert.public_key().fingerprint(HashAlg::Sha256).to_string(),
        };
        if (self.known)(&fingerprint) {
            return Ok(true);
        }
        (self.note.as_ref())(TermNote::HostKey(fingerprint.clone()));
        let receiver = self.trust.lock().unwrap_or_else(|error| error.into_inner()).take();
        let accepted = match receiver {
            Some(receiver) => match tokio::time::timeout(Duration::from_secs(180), receiver).await {
                Ok(Ok(value)) => value,
                _ => false,
            },
            None => false,
        };
        if accepted {
            (self.remember)(&fingerprint);
        } else {
            self.rejected.store(true, std::sync::atomic::Ordering::Relaxed);
        }
        Ok(accepted)
    }
}

async fn connect<K, R>(
    host: &str,
    port: u16,
    user: &str,
    password: &str,
    known: K,
    remember: R,
    note: std::sync::Arc<dyn Fn(TermNote) + Send + Sync>,
    trust: oneshot::Receiver<bool>,
    rejected: Arc<std::sync::atomic::AtomicBool>,
) -> Result<
    (
        russh::client::Handle<Gate<K, R>>,
        russh::Channel<russh::client::Msg>,
        Option<russh::Channel<russh::client::Msg>>,
        String,
    ),
    (),
>
where
    K: Fn(&str) -> bool + Send + 'static,
    R: Fn(&str) + Send + 'static,
{
    use russh::client;
    use std::net::SocketAddr;

    let address = match tokio::time::timeout(Duration::from_secs(8), tokio::net::lookup_host((host, port))).await {
        Ok(Ok(mut found)) => found.next(),
        _ => None,
    };
    let Some(address) = address else {
        (note.as_ref())(TermNote::Failed("Adresse introuvable.".into()));
        return Err(());
    };
    let _: SocketAddr = address;
    let config = std::sync::Arc::new(client::Config {
        inactivity_timeout: None,
        ..Default::default()
    });
    let mut session = match client::connect(
        config,
        address,
        Gate {
            known,
            remember,
            note: note.clone(),
            trust: Mutex::new(Some(trust)),
            rejected: rejected.clone(),
        },
    )
    .await
    {
        Ok(session) => session,
        Err(_) => {
            let message = if rejected.load(std::sync::atomic::Ordering::Relaxed) {
                "Clé du serveur refusée."
            } else {
                "Connexion SSH impossible."
            };
            (note.as_ref())(TermNote::Failed(message.into()));
            return Err(());
        }
    };
    let auth = match session.authenticate_password(user, password).await {
        Ok(auth) => auth,
        Err(_) => {
            (note.as_ref())(TermNote::Failed("Identifiant refusé.".into()));
            return Err(());
        }
    };
    if !auth.success() {
        (note.as_ref())(TermNote::Failed("Identifiant refusé.".into()));
        return Err(());
    }
    let shell = match session.channel_open_session().await {
        Ok(channel) => channel,
        Err(_) => {
            (note.as_ref())(TermNote::Failed("Session SSH refusée.".into()));
            return Err(());
        }
    };
    if shell.request_pty(true, "xterm-256color", 80, 24, 0, 0, &[]).await.is_err() || shell.request_shell(true).await.is_err() {
        (note.as_ref())(TermNote::Failed("Le terminal distant a été refusé.".into()));
        return Err(());
    }
    let (sftp, home) = open_sftp(&mut session).await;
    Ok((session, shell, sftp, home))
}

async fn open_sftp<H: russh::client::Handler>(session: &mut russh::client::Handle<H>) -> (Option<russh::Channel<russh::client::Msg>>, String) {
    let channel = match session.channel_open_session().await {
        Ok(channel) => channel,
        Err(_) => return (None, String::new()),
    };
    if channel.request_subsystem(true, "sftp").await.is_err() {
        return (None, String::new());
    }
    let mut channel = channel;
    let mut files = SftpBuf::default();
    if channel.data_bytes(encode_init()).await.is_err() {
        return (None, String::new());
    }
    let ready = match tokio::time::timeout(Duration::from_secs(8), async {
        loop {
            if files.pop().is_some_and(|packet| packet.first() == Some(&2)) {
                return true;
            }
            match channel.wait().await {
                Some(russh::ChannelMsg::Data { data }) => files.push(&data),
                Some(russh::ChannelMsg::Eof) | Some(russh::ChannelMsg::Close) | None => return false,
                Some(_) => {}
            }
        }
    })
    .await
    {
        Ok(true) => true,
        _ => false,
    };
    if !ready {
        return (None, String::new());
    }
    let home = match request(&mut channel, &mut files, encode_realpath(1, ".")).await {
        Ok(packet) => parse_name(&packet).ok().and_then(|entries| entries.into_iter().next()).map(|(name, _, _)| name).unwrap_or_else(|| ".".into()),
        Err(_) => ".".into(),
    };
    (Some(channel), home)
}

async fn request(channel: &mut russh::Channel<russh::client::Msg>, files: &mut SftpBuf, packet: Vec<u8>) -> Result<Vec<u8>, String> {
    channel.data_bytes(packet).await.map_err(|_| "Transfert impossible.".to_string())?;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(20);
    loop {
        if let Some(packet) = files.pop() {
            return Ok(packet);
        }
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        if left.is_zero() {
            return Err("Le serveur n'a pas répondu.".into());
        }
        let message = tokio::time::timeout(left, channel.wait()).await;
        match message {
            Ok(Some(russh::ChannelMsg::Data { data })) => files.push(&data),
            _ => return Err("Transfert interrompu.".into()),
        }
    }
}

async fn sftp_list(
    shell: &mut russh::Channel<russh::client::Msg>,
    sftp: &mut Option<russh::Channel<russh::client::Msg>>,
    files: &mut SftpBuf,
    ids: &mut u32,
    parked: &mut VecDeque<TermOrder>,
    orders: &mut mpsc::UnboundedReceiver<TermOrder>,
    note: &dyn Fn(TermNote),
    path: &str,
) -> Result<Vec<TermEntry>, String> {
    let channel = sftp.as_mut().ok_or("Ce serveur ne propose pas le transfert de fichiers.")?;
    *ids += 1;
    let opened = exchange(shell, channel, files, parked, orders, note, encode_opendir(*ids, path), *ids).await?;
    let handle = parse_handle(&opened)?;
    let mut entries = Vec::new();
    loop {
        *ids += 1;
        let packet = exchange(shell, channel, files, parked, orders, note, encode_readdir(*ids, &handle), *ids).await?;
        if packet.first() == Some(&101) {
            if status_code(&packet) == Some(1) {
                break;
            }
            return Err(status_message(&packet));
        }
        for (name, perms, size) in parse_name(&packet)? {
            if name == "." || name == ".." {
                continue;
            }
            entries.push(TermEntry {
                path: join_remote(path, &name),
                dir: perms & 0o170000 == 0o040000,
                name,
                size,
            });
        }
    }
    *ids += 1;
    let _ = exchange(shell, channel, files, parked, orders, note, encode_close(*ids, &handle), *ids).await;
    entries.sort_by(|left, right| right.dir.cmp(&left.dir).then(left.name.to_lowercase().cmp(&right.name.to_lowercase())));
    Ok(entries)
}

async fn sftp_simple<E>(
    shell: &mut russh::Channel<russh::client::Msg>,
    sftp: &mut Option<russh::Channel<russh::client::Msg>>,
    files: &mut SftpBuf,
    ids: &mut u32,
    parked: &mut VecDeque<TermOrder>,
    orders: &mut mpsc::UnboundedReceiver<TermOrder>,
    note: &dyn Fn(TermNote),
    encode: E,
    path: &str,
) -> Result<(), String>
where
    E: Fn(u32, &str) -> Vec<u8>,
{
    let channel = sftp.as_mut().ok_or("Ce serveur ne propose pas le transfert de fichiers.")?;
    *ids += 1;
    let id = *ids;
    let packet = exchange(shell, channel, files, parked, orders, note, encode(id, path), id).await?;
    status_ok(&packet)
}

async fn sftp_call<F>(
    shell: &mut russh::Channel<russh::client::Msg>,
    sftp: &mut Option<russh::Channel<russh::client::Msg>>,
    files: &mut SftpBuf,
    ids: &mut u32,
    parked: &mut VecDeque<TermOrder>,
    orders: &mut mpsc::UnboundedReceiver<TermOrder>,
    note: &dyn Fn(TermNote),
    packet: Vec<u8>,
    done: F,
) -> Result<(), String>
where
    F: FnOnce(&[u8]) -> Result<(), String>,
{
    let channel = sftp.as_mut().ok_or("Ce serveur ne propose pas le transfert de fichiers.")?;
    *ids += 1;
    let id = *ids;
    let reply = exchange(shell, channel, files, parked, orders, note, packet, id).await?;
    done(&reply)
}

async fn sftp_download(
    shell: &mut russh::Channel<russh::client::Msg>,
    sftp: &mut Option<russh::Channel<russh::client::Msg>>,
    files: &mut SftpBuf,
    ids: &mut u32,
    parked: &mut VecDeque<TermOrder>,
    orders: &mut mpsc::UnboundedReceiver<TermOrder>,
    note: &dyn Fn(TermNote),
    remote: &str,
    local: &str,
) -> Result<(), String> {
    let channel = sftp.as_mut().ok_or("Ce serveur ne propose pas le transfert de fichiers.")?;
    *ids += 1;
    let opened = exchange(shell, channel, files, parked, orders, note, encode_open(*ids, remote, 0x1), *ids).await?;
    let handle = parse_handle(&opened)?;
    let mut file = std::fs::File::create(local).map_err(|_| "Enregistrement impossible.".to_string())?;
    let mut offset = 0u64;
    let result = loop {
        *ids += 1;
        let packet = match exchange(shell, channel, files, parked, orders, note, encode_read(*ids, &handle, offset, 32_768), *ids).await {
            Ok(packet) => packet,
            Err(error) => break Err(error),
        };
        if packet.first() == Some(&101) {
            if status_code(&packet) == Some(1) {
                break Ok(());
            }
            break Err(status_message(&packet));
        }
        let data = match parse_data(&packet) {
            Ok(data) => data,
            Err(error) => break Err(error),
        };
        if data.is_empty() {
            break Ok(());
        }
        offset += data.len() as u64;
        if std::io::Write::write_all(&mut file, &data).is_err() {
            break Err("Enregistrement impossible.".into());
        }
    };
    *ids += 1;
    let _ = exchange(shell, channel, files, parked, orders, note, encode_close(*ids, &handle), *ids).await;
    if result.is_err() {
        let _ = std::fs::remove_file(local);
    }
    result
}

async fn sftp_upload(
    shell: &mut russh::Channel<russh::client::Msg>,
    sftp: &mut Option<russh::Channel<russh::client::Msg>>,
    files: &mut SftpBuf,
    ids: &mut u32,
    parked: &mut VecDeque<TermOrder>,
    orders: &mut mpsc::UnboundedReceiver<TermOrder>,
    note: &dyn Fn(TermNote),
    local: &str,
    remote: &str,
) -> Result<(), String> {
    let bytes = std::fs::read(local).map_err(|_| "Lecture du fichier impossible.".to_string())?;
    let channel = sftp.as_mut().ok_or("Ce serveur ne propose pas le transfert de fichiers.")?;
    *ids += 1;
    let opened = exchange(shell, channel, files, parked, orders, note, encode_open(*ids, remote, 0x1a), *ids).await?;
    let handle = parse_handle(&opened)?;
    let mut offset = 0usize;
    let result = loop {
        if offset >= bytes.len() {
            break Ok(());
        }
        let end = (offset + 32_768).min(bytes.len());
        *ids += 1;
        let packet = match exchange(
            shell,
            channel,
            files,
            parked,
            orders,
            note,
            encode_write(*ids, &handle, offset as u64, &bytes[offset..end]),
            *ids,
        )
        .await
        {
            Ok(packet) => packet,
            Err(error) => break Err(error),
        };
        if let Err(error) = status_ok(&packet) {
            break Err(error);
        }
        offset = end;
    };
    *ids += 1;
    let _ = exchange(shell, channel, files, parked, orders, note, encode_close(*ids, &handle), *ids).await;
    result
}

async fn exchange(
    shell: &mut russh::Channel<russh::client::Msg>,
    sftp: &mut russh::Channel<russh::client::Msg>,
    files: &mut SftpBuf,
    parked: &mut VecDeque<TermOrder>,
    orders: &mut mpsc::UnboundedReceiver<TermOrder>,
    note: &dyn Fn(TermNote),
    packet: Vec<u8>,
    id: u32,
) -> Result<Vec<u8>, String> {
    sftp.data_bytes(packet).await.map_err(|_| "Transfert impossible.".to_string())?;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(60);
    loop {
        if let Some(packet) = files.pop_id(id) {
            return Ok(packet);
        }
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        if left.is_zero() {
            return Err("Le serveur n'a pas répondu.".into());
        }
        tokio::select! {
            message = shell.wait() => {
                if !forward_shell(message, note) {
                    return Err("Session fermée.".into());
                }
            }
            message = sftp.wait() => {
                match message {
                    Some(russh::ChannelMsg::Data { data }) => files.push(&data),
                    _ => return Err("Transfert interrompu.".into()),
                }
            }
            order = orders.recv() => {
                match order {
                    Some(TermOrder::Write(data)) => {
                        if shell.data_bytes(data).await.is_err() {
                            return Err("Session fermée.".into());
                        }
                    }
                    Some(TermOrder::Resize { cols, rows }) => {
                        let _ = shell.window_change(cols.max(20), rows.max(5), 0, 0).await;
                    }
                    Some(order) => parked.push_back(order),
                    None => return Err("Session fermée.".into()),
                }
            }
        }
    }
}

#[derive(Default)]
struct SftpBuf {
    raw: Vec<u8>,
    ready: VecDeque<Vec<u8>>,
}

impl SftpBuf {
    fn push(&mut self, data: &[u8]) {
        self.raw.extend_from_slice(data);
        while self.raw.len() >= 4 {
            let len = u32::from_be_bytes([self.raw[0], self.raw[1], self.raw[2], self.raw[3]]) as usize;
            if len > 8 * 1024 * 1024 || self.raw.len() < 4 + len {
                break;
            }
            self.ready.push_back(self.raw[4..4 + len].to_vec());
            self.raw.drain(..4 + len);
        }
    }

    fn pop(&mut self) -> Option<Vec<u8>> {
        self.ready.pop_front()
    }

    fn pop_id(&mut self, id: u32) -> Option<Vec<u8>> {
        let index = self.ready.iter().position(|packet| packet_id(packet) == Some(id) || packet.first() == Some(&2))?;
        self.ready.remove(index)
    }
}

fn packet_id(packet: &[u8]) -> Option<u32> {
    if packet.len() < 5 || packet[0] == 1 || packet[0] == 2 {
        return None;
    }
    Some(u32::from_be_bytes([packet[1], packet[2], packet[3], packet[4]]))
}

fn frame(body: Vec<u8>) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 + body.len());
    out.extend_from_slice(&(body.len() as u32).to_be_bytes());
    out.extend(body);
    out
}

fn put_str(body: &mut Vec<u8>, value: &str) {
    body.extend_from_slice(&(value.len() as u32).to_be_bytes());
    body.extend_from_slice(value.as_bytes());
}

fn put_bytes(body: &mut Vec<u8>, value: &[u8]) {
    body.extend_from_slice(&(value.len() as u32).to_be_bytes());
    body.extend_from_slice(value);
}

pub fn encode_init() -> Vec<u8> {
    let mut body = vec![1];
    body.extend_from_slice(&3u32.to_be_bytes());
    frame(body)
}

fn encode_realpath(id: u32, path: &str) -> Vec<u8> {
    let mut body = vec![16];
    body.extend_from_slice(&id.to_be_bytes());
    put_str(&mut body, path);
    frame(body)
}

fn encode_opendir(id: u32, path: &str) -> Vec<u8> {
    let mut body = vec![11];
    body.extend_from_slice(&id.to_be_bytes());
    put_str(&mut body, path);
    frame(body)
}

fn encode_readdir(id: u32, handle: &[u8]) -> Vec<u8> {
    let mut body = vec![12];
    body.extend_from_slice(&id.to_be_bytes());
    put_bytes(&mut body, handle);
    frame(body)
}

fn encode_close(id: u32, handle: &[u8]) -> Vec<u8> {
    let mut body = vec![4];
    body.extend_from_slice(&id.to_be_bytes());
    put_bytes(&mut body, handle);
    frame(body)
}

fn encode_mkdir(id: u32, path: &str) -> Vec<u8> {
    let mut body = vec![14];
    body.extend_from_slice(&id.to_be_bytes());
    put_str(&mut body, path);
    body.extend_from_slice(&0u32.to_be_bytes());
    frame(body)
}

fn encode_remove(id: u32, path: &str) -> Vec<u8> {
    let mut body = vec![13];
    body.extend_from_slice(&id.to_be_bytes());
    put_str(&mut body, path);
    frame(body)
}

fn encode_rmdir(id: u32, path: &str) -> Vec<u8> {
    let mut body = vec![15];
    body.extend_from_slice(&id.to_be_bytes());
    put_str(&mut body, path);
    frame(body)
}

fn encode_rename(id: u32, from: &str, to: &str) -> Vec<u8> {
    let mut body = vec![18];
    body.extend_from_slice(&id.to_be_bytes());
    put_str(&mut body, from);
    put_str(&mut body, to);
    frame(body)
}

fn encode_open(id: u32, path: &str, flags: u32) -> Vec<u8> {
    let mut body = vec![3];
    body.extend_from_slice(&id.to_be_bytes());
    put_str(&mut body, path);
    body.extend_from_slice(&flags.to_be_bytes());
    body.extend_from_slice(&0u32.to_be_bytes());
    frame(body)
}

fn encode_read(id: u32, handle: &[u8], offset: u64, length: u32) -> Vec<u8> {
    let mut body = vec![5];
    body.extend_from_slice(&id.to_be_bytes());
    put_bytes(&mut body, handle);
    body.extend_from_slice(&offset.to_be_bytes());
    body.extend_from_slice(&length.to_be_bytes());
    frame(body)
}

fn encode_write(id: u32, handle: &[u8], offset: u64, data: &[u8]) -> Vec<u8> {
    let mut body = vec![6];
    body.extend_from_slice(&id.to_be_bytes());
    put_bytes(&mut body, handle);
    body.extend_from_slice(&offset.to_be_bytes());
    put_bytes(&mut body, data);
    frame(body)
}

fn parse_handle(packet: &[u8]) -> Result<Vec<u8>, String> {
    if packet.first() != Some(&102) {
        return Err(if packet.first() == Some(&101) { status_message(packet) } else { "Réponse inattendue.".into() });
    }
    read_blob(packet, 5).map(|(blob, _)| blob)
}

fn parse_data(packet: &[u8]) -> Result<Vec<u8>, String> {
    if packet.first() != Some(&103) {
        return Err("Réponse inattendue.".into());
    }
    read_blob(packet, 5).map(|(blob, _)| blob)
}

fn parse_name(packet: &[u8]) -> Result<Vec<(String, u32, u64)>, String> {
    if packet.first() != Some(&104) {
        return Err(if packet.first() == Some(&101) { status_message(packet) } else { "Réponse inattendue.".into() });
    }
    let count = read_u32(packet, 5)? as usize;
    let mut cursor = 9;
    let mut names = Vec::with_capacity(count);
    for _ in 0..count {
        let (name, next) = read_text(packet, cursor)?;
        let (longname, next) = read_text(packet, next)?;
        let (mut perms, size, next) = read_attrs(packet, next)?;
        if perms & 0o170000 == 0 && longname.starts_with('d') {
            perms |= 0o040000;
        }
        names.push((name, perms, size));
        cursor = next;
    }
    Ok(names)
}

fn status_ok(packet: &[u8]) -> Result<(), String> {
    if packet.first() == Some(&101) && status_code(packet) == Some(0) {
        Ok(())
    } else if packet.first() == Some(&101) {
        Err(status_message(packet))
    } else {
        Err("Réponse inattendue.".into())
    }
}

fn status_code(packet: &[u8]) -> Option<u32> {
    if packet.first() != Some(&101) || packet.len() < 9 {
        return None;
    }
    Some(u32::from_be_bytes([packet[5], packet[6], packet[7], packet[8]]))
}

fn status_message(packet: &[u8]) -> String {
    read_text(packet, 9).ok().map(|(text, _)| text).filter(|text| !text.is_empty()).unwrap_or_else(|| "Opération refusée.".into())
}

fn read_u32(packet: &[u8], at: usize) -> Result<u32, String> {
    let bytes: [u8; 4] = packet.get(at..at + 4).ok_or("Réponse incomplète.")?.try_into().unwrap();
    Ok(u32::from_be_bytes(bytes))
}

fn read_u64(packet: &[u8], at: usize) -> Result<u64, String> {
    let bytes: [u8; 8] = packet.get(at..at + 8).ok_or("Réponse incomplète.")?.try_into().unwrap();
    Ok(u64::from_be_bytes(bytes))
}

fn read_blob(packet: &[u8], at: usize) -> Result<(Vec<u8>, usize), String> {
    let len = read_u32(packet, at)? as usize;
    let start = at + 4;
    let end = start + len;
    let blob = packet.get(start..end).ok_or("Réponse incomplète.")?.to_vec();
    Ok((blob, end))
}

fn read_text(packet: &[u8], at: usize) -> Result<(String, usize), String> {
    let (blob, next) = read_blob(packet, at)?;
    Ok((String::from_utf8_lossy(&blob).to_string(), next))
}

fn read_attrs(packet: &[u8], at: usize) -> Result<(u32, u64, usize), String> {
    let flags = read_u32(packet, at)?;
    let mut cursor = at + 4;
    let mut size = 0u64;
    let mut perms = 0u32;
    if flags & 0x1 != 0 {
        size = read_u64(packet, cursor)?;
        cursor += 8;
    }
    if flags & 0x2 != 0 {
        cursor += 8;
    }
    if flags & 0x4 != 0 {
        perms = read_u32(packet, cursor)?;
        cursor += 4;
    }
    if flags & 0x8 != 0 {
        cursor += 8;
    }
    if flags & 0x8000_0000 != 0 {
        let count = read_u32(packet, cursor)? as usize;
        cursor += 4;
        for _ in 0..count {
            let (_, next) = read_blob(packet, cursor)?;
            let (_, next) = read_blob(packet, next)?;
            cursor = next;
        }
    }
    Ok((perms, size, cursor))
}

pub fn join_remote(dir: &str, name: &str) -> String {
    if dir.is_empty() || dir == "/" {
        format!("/{name}")
    } else {
        format!("{}/{}", dir.trim_end_matches('/'), name)
    }
}

pub fn parent_remote(path: &str) -> String {
    if path.is_empty() || path == "/" {
        return "/".into();
    }
    match path.trim_end_matches('/').rfind('/') {
        Some(0) | None => "/".into(),
        Some(index) => path[..index].into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_directory_name() {
        let mut body = vec![104];
        body.extend_from_slice(&7u32.to_be_bytes());
        body.extend_from_slice(&1u32.to_be_bytes());
        put_str(&mut body, "docs");
        put_str(&mut body, "drwx");
        body.extend_from_slice(&0x5u32.to_be_bytes());
        body.extend_from_slice(&12u64.to_be_bytes());
        body.extend_from_slice(&0o040755u32.to_be_bytes());
        let mut buf = SftpBuf::default();
        buf.push(&frame(body));
        let packet = buf.pop_id(7).unwrap();
        let names = parse_name(&packet).unwrap();
        assert_eq!(names, vec![("docs".into(), 0o040755, 12)]);
        assert!(names[0].1 & 0o170000 == 0o040000);
    }

    #[test]
    fn joins_remote_paths() {
        assert_eq!(join_remote("/home", "a"), "/home/a");
        assert_eq!(join_remote("/", "a"), "/a");
        assert_eq!(parent_remote("/home/a"), "/home");
        assert_eq!(parent_remote("/home"), "/");
    }
}
