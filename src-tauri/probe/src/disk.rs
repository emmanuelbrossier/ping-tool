use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Volume {
    pub letter: String,
    pub label: String,
    pub kind: String,
    pub total: u64,
    pub free: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskNode {
    pub name: String,
    pub path: String,
    pub bytes: u64,
    pub files: u64,
    pub kind: String,
    pub children: Vec<DiskNode>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskReport {
    pub root: String,
    pub total: u64,
    pub free: u64,
    pub scanned: u64,
    pub files: u64,
    pub denied: u64,
    pub tree: DiskNode,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskProgress {
    pub files: u64,
    pub path: String,
}

pub fn volumes() -> Vec<Volume> {
    #[cfg(windows)]
    {
        list_volumes()
    }
    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

pub fn scan_disk(root: String, progress: impl FnMut(u64, &str) + Send) -> Result<DiskReport, String> {
    #[cfg(windows)]
    {
        scan_windows(root, progress)
    }
    #[cfg(not(windows))]
    {
        let _ = (root, progress);
        Err("L'analyse de disque fonctionne sur le programme Windows.".into())
    }
}

pub fn delete_path(path: String) -> Result<(), String> {
    let path = safe_target(&path)?;
    let meta = std::fs::symlink_metadata(&path).map_err(|_| "Élément introuvable.".to_string())?;
    let result = if meta.is_dir() {
        std::fs::remove_dir_all(&path)
    } else {
        std::fs::remove_file(&path)
    };
    result.map_err(|_| "Suppression impossible. Le fichier est peut-être utilisé.".to_string())
}

pub fn open_path(path: String) -> Result<(), String> {
    let path = safe_target(&path)?;
    #[cfg(windows)]
    {
        open_windows(&path)
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("L'ouverture se fait depuis le programme Windows.".into())
    }
}

pub fn properties_path(path: String) -> Result<(), String> {
    let path = safe_target(&path)?;
    #[cfg(windows)]
    {
        properties_windows(&path)
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("Les propriétés s'ouvrent depuis le programme Windows.".into())
    }
}

fn safe_target(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Aucun élément à traiter.".into());
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err("Chemin refusé.".into());
    }
    let canonical = std::fs::canonicalize(&path).map_err(|_| "Élément introuvable.".to_string())?;
    if is_drive_root(&canonical) {
        return Err("Le lecteur entier ne peut pas être modifié.".into());
    }
    Ok(canonical)
}

fn is_drive_root(path: &Path) -> bool {
    let text = path.to_string_lossy().replace('/', "\\");
    let text = text.trim_start_matches("\\\\?\\");
    let bytes = text.as_bytes();
    bytes.len() == 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'\\'
}

fn root_of(input: &str) -> Result<PathBuf, String> {
    let trimmed = input.trim().trim_end_matches(['\\', '/']);
    let mut chars = trimmed.chars();
    let letter = chars.next().filter(|char| char.is_ascii_alphabetic()).ok_or("Choisis un lecteur, par exemple C:\\.")?;
    if chars.next() != Some(':') || chars.next().is_some() {
        return Err("Choisis un lecteur, par exemple C:\\.".into());
    }
    Ok(PathBuf::from(format!("{}:\\", letter.to_ascii_uppercase())))
}

#[cfg(windows)]
fn list_volumes() -> Vec<Volume> {
    use windows::Win32::Storage::FileSystem::{GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW};
    use windows::core::PCWSTR;
    let mask = unsafe { GetLogicalDrives() };
    let mut volumes = Vec::new();
    for index in 0..26 {
        if mask & (1 << index) == 0 {
            continue;
        }
        let letter = (b'A' + index) as char;
        let root = format!("{letter}:\\");
        let wide = wide(&root);
        let kind_code = unsafe { GetDriveTypeW(PCWSTR(wide.as_ptr())) };
        if kind_code == 0 || kind_code == 1 || kind_code == 5 {
            continue;
        }
        let mut free_to_caller = 0u64;
        let mut total = 0u64;
        let mut free = 0u64;
        if unsafe { GetDiskFreeSpaceExW(PCWSTR(wide.as_ptr()), Some(&mut free_to_caller), Some(&mut total), Some(&mut free)) }.is_err() {
            continue;
        }
        let mut name = [0u16; 64];
        let label = if unsafe {
            GetVolumeInformationW(PCWSTR(wide.as_ptr()), Some(&mut name), None, None, None, None)
        }
        .is_ok()
        {
            wide_text(&name)
        } else {
            String::new()
        };
        let kind = match kind_code {
            2 => "amovible",
            4 => "réseau",
            6 => "mémoire",
            _ => "fixe",
        };
        volumes.push(Volume {
            letter: format!("{letter}:"),
            label: if label.is_empty() { kind_label(kind).into() } else { label },
            kind: kind.into(),
            total,
            free,
        });
    }
    volumes
}

#[cfg(windows)]
fn kind_label(kind: &str) -> &'static str {
    match kind {
        "amovible" => "Disque amovible",
        "réseau" => "Lecteur réseau",
        "mémoire" => "Disque mémoire",
        _ => "Disque local",
    }
}

#[cfg(windows)]
fn scan_windows(root: String, progress: impl FnMut(u64, &str) + Send) -> Result<DiskReport, String> {
    use std::sync::{atomic::{AtomicU64, Ordering}, Arc, Mutex};
    use std::thread;
    let root_path = root_of(&root)?;
    let root_text = root_path.to_string_lossy().to_string();
    let (total, free) = space_of(&root_path);
    let stats = Arc::new(Stats {
        files: AtomicU64::new(0),
        denied: AtomicU64::new(0),
    });
    let progress = Arc::new(Mutex::new(progress));
    let entries = read_dir(&root_path).unwrap_or_default();
    let mut tree = DiskNode {
        name: root_text.trim_end_matches('\\').to_string(),
        path: root_text.clone(),
        bytes: 0,
        files: 0,
        kind: "dir".into(),
        children: Vec::new(),
    };
    let mut loose_bytes = 0u64;
    let mut loose_files = 0u64;
    let mut folders = Vec::new();
    for entry in entries {
        if entry.directory {
            folders.push(entry);
            continue;
        }
        absorb_file(&mut tree, &root_path, &entry, &stats, &progress, &mut loose_bytes, &mut loose_files);
    }
    if loose_bytes > 0 {
        tree.children.push(DiskNode {
            name: "Petits fichiers".into(),
            path: String::new(),
            bytes: loose_bytes,
            files: loose_files,
            kind: "other".into(),
            children: Vec::new(),
        });
    }
    let scanned_folders = thread::scope(|scope| {
        let mut jobs = Vec::new();
        for entry in folders {
            let stats = Arc::clone(&stats);
            let progress = Arc::clone(&progress);
            let root_path = root_path.clone();
            jobs.push(scope.spawn(move || {
                let path = root_path.join(&entry.name);
                walk(&path, entry.name, &stats, &progress)
            }));
        }
        jobs.into_iter().filter_map(|job| job.join().ok()).collect::<Vec<_>>()
    });
    for folder in scanned_folders {
        tree.bytes += folder.bytes;
        tree.files += folder.files;
        if folder.bytes > 0 || folder.files > 0 {
            tree.children.push(folder);
        }
    }
    let scanned = tree.bytes;
    prune(&mut tree);
    let _ = progress.lock().map(|mut callback| callback(stats.files.load(Ordering::Relaxed), &root_text));
    Ok(DiskReport {
        root: root_text,
        total,
        free,
        scanned,
        files: stats.files.load(Ordering::Relaxed),
        denied: stats.denied.load(Ordering::Relaxed),
        tree,
    })
}

#[cfg(windows)]
struct Stats {
    files: std::sync::atomic::AtomicU64,
    denied: std::sync::atomic::AtomicU64,
}

#[cfg(windows)]
struct Found {
    name: String,
    bytes: u64,
    directory: bool,
}

#[cfg(windows)]
fn walk(path: &Path, name: String, stats: &Stats, progress: &std::sync::Mutex<impl FnMut(u64, &str)>) -> DiskNode {
    let mut node = DiskNode {
        name,
        path: path.to_string_lossy().to_string(),
        bytes: 0,
        files: 0,
        kind: "dir".into(),
        children: Vec::new(),
    };
    let entries = match read_dir(path) {
        Some(entries) => entries,
        None => {
            stats.denied.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            return node;
        }
    };
    let mut loose_bytes = 0u64;
    let mut loose_files = 0u64;
    for entry in entries {
        if entry.directory {
            let child = walk(&path.join(&entry.name), entry.name, stats, progress);
            node.bytes += child.bytes;
            node.files += child.files;
            if child.bytes > 0 || child.files > 0 {
                node.children.push(child);
            }
        } else {
            absorb_file(&mut node, path, &entry, stats, progress, &mut loose_bytes, &mut loose_files);
        }
    }
    if loose_bytes > 0 {
        node.children.push(DiskNode {
            name: "Petits fichiers".into(),
            path: String::new(),
            bytes: loose_bytes,
            files: loose_files,
            kind: "other".into(),
            children: Vec::new(),
        });
    }
    node
}

#[cfg(windows)]
fn absorb_file(
    node: &mut DiskNode,
    parent: &Path,
    entry: &Found,
    stats: &Stats,
    progress: &std::sync::Mutex<impl FnMut(u64, &str)>,
    loose_bytes: &mut u64,
    loose_files: &mut u64,
) {
    use std::sync::atomic::Ordering;
    node.bytes += entry.bytes;
    node.files += 1;
    let count = stats.files.fetch_add(1, Ordering::Relaxed) + 1;
    if count % 8000 == 0 {
        if let Ok(mut callback) = progress.lock() {
            callback(count, &parent.to_string_lossy());
        }
    }
    if entry.bytes >= 1024 * 1024 {
        node.children.push(DiskNode {
            name: entry.name.clone(),
            path: parent.join(&entry.name).to_string_lossy().to_string(),
            bytes: entry.bytes,
            files: 1,
            kind: "file".into(),
            children: Vec::new(),
        });
        return;
    }
    *loose_bytes += entry.bytes;
    *loose_files += 1;
}

#[cfg(windows)]
fn read_dir(path: &Path) -> Option<Vec<Found>> {
    use windows::Win32::Storage::FileSystem::{
        FindFirstFileExW, FindNextFileW, FIND_FIRST_EX_LARGE_FETCH, WIN32_FIND_DATAW, FindExInfoBasic,
        FindExSearchNameMatch,
    };
    use windows::core::PCWSTR;
    let pattern = long_pattern(path);
    let wide = wide(&pattern);
    let mut data = WIN32_FIND_DATAW::default();
    let handle = unsafe {
        FindFirstFileExW(
            PCWSTR(wide.as_ptr()),
            FindExInfoBasic,
            &mut data as *mut WIN32_FIND_DATAW as *mut core::ffi::c_void,
            FindExSearchNameMatch,
            None,
            FIND_FIRST_EX_LARGE_FETCH,
        )
    }
    .ok()?;
    let _guard = FindGuard(handle);
    let mut found = Vec::new();
    loop {
        if let Some(entry) = found_from(&data) {
            found.push(entry);
        }
        if unsafe { FindNextFileW(handle, &mut data) }.is_err() {
            break;
        }
    }
    Some(found)
}

#[cfg(windows)]
struct FindGuard(windows::Win32::Foundation::HANDLE);

#[cfg(windows)]
impl Drop for FindGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = windows::Win32::Storage::FileSystem::FindClose(self.0);
        }
    }
}

#[cfg(windows)]
fn found_from(data: &windows::Win32::Storage::FileSystem::WIN32_FIND_DATAW) -> Option<Found> {
    const DIRECTORY: u32 = 16;
    const REPARSE: u32 = 1024;
    let name = wide_text(&data.cFileName);
    if name.is_empty() || name == "." || name == ".." || data.dwFileAttributes & REPARSE != 0 {
        return None;
    }
    let directory = data.dwFileAttributes & DIRECTORY != 0;
    let bytes = if directory {
        0
    } else {
        ((data.nFileSizeHigh as u64) << 32) | data.nFileSizeLow as u64
    };
    Some(Found { name, bytes, directory })
}

#[cfg(windows)]
fn long_pattern(path: &Path) -> String {
    let text = path.to_string_lossy().replace('/', "\\");
    let text = text.trim_end_matches('\\');
    if let Some(rest) = text.strip_prefix("\\\\?\\") {
        format!("\\\\?\\{rest}\\*")
    } else {
        format!("\\\\?\\{text}\\*")
    }
}

#[cfg(windows)]
fn space_of(root: &Path) -> (u64, u64) {
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    use windows::core::PCWSTR;
    let wide = wide(&root.to_string_lossy());
    let mut free_to_caller = 0u64;
    let mut total = 0u64;
    let mut free = 0u64;
    if unsafe { GetDiskFreeSpaceExW(PCWSTR(wide.as_ptr()), Some(&mut free_to_caller), Some(&mut total), Some(&mut free)) }.is_err() {
        return (0, 0);
    }
    (total, free)
}

fn prune(node: &mut DiskNode) {
    if node.kind != "dir" || node.children.is_empty() {
        return;
    }
    node.children.sort_by(|left, right| right.bytes.cmp(&left.bytes).then(left.name.cmp(&right.name)));
    let floor = (node.bytes / 700).max(512 * 1024);
    let mut kept = Vec::new();
    let mut rest_bytes = 0u64;
    let mut rest_files = 0u64;
    for (index, mut child) in node.children.drain(..).enumerate() {
        if kept.len() < 60 && (index < 30 || child.bytes >= floor) {
            if child.kind == "dir" {
                prune(&mut child);
            }
            kept.push(child);
        } else {
            rest_bytes += child.bytes;
            rest_files += if child.kind == "file" { 1 } else { child.files };
        }
    }
    if rest_bytes > 0 {
        if let Some(other) = kept.iter_mut().find(|child| child.kind == "other") {
            other.bytes += rest_bytes;
            other.files += rest_files;
        } else {
            kept.push(DiskNode {
                name: "Autres".into(),
                path: String::new(),
                bytes: rest_bytes,
                files: rest_files,
                kind: "other".into(),
                children: Vec::new(),
            });
        }
    }
    kept.sort_by(|left, right| right.bytes.cmp(&left.bytes).then(left.name.cmp(&right.name)));
    node.children = kept;
}

#[cfg(windows)]
fn open_windows(path: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let text = display_path(path);
    let dir = std::fs::metadata(&text).map(|meta| meta.is_dir()).unwrap_or(false);
    let mut command = std::process::Command::new("explorer.exe");
    if dir {
        command.arg(&text);
    } else {
        command.arg(format!("/select,{text}"));
    }
    command.creation_flags(0x0800_0000).spawn().map(|_| ()).map_err(|_| "Ouverture impossible.".to_string())
}

#[cfg(windows)]
fn properties_windows(path: &Path) -> Result<(), String> {
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    use windows::core::PCWSTR;
    let file = wide(&display_path(path));
    let verb = wide("properties");
    let result = unsafe { ShellExecuteW(None, PCWSTR(verb.as_ptr()), PCWSTR(file.as_ptr()), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) };
    if (result.0 as isize) <= 32 {
        return Err("Propriétés indisponibles.".into());
    }
    Ok(())
}

#[cfg(windows)]
fn display_path(path: &Path) -> String {
    let text = path.to_string_lossy().replace('/', "\\");
    text.trim_start_matches("\\\\?\\").to_string()
}

#[cfg(windows)]
fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
fn wide_text(value: &[u16]) -> String {
    let end = value.iter().position(|unit| *unit == 0).unwrap_or(value.len());
    String::from_utf16_lossy(&value[..end]).trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::{prune, DiskNode};

    #[test]
    fn keeps_the_largest_children() {
        let mut children = vec![DiskNode {
            name: "big".into(),
            path: "C:\\big".into(),
            bytes: 800,
            files: 1,
            kind: "dir".into(),
            children: vec![],
        }];
        for index in 0..40 {
            children.push(DiskNode {
                name: format!("tiny-{index}"),
                path: format!("C:\\tiny-{index}"),
                bytes: 10,
                files: 1,
                kind: "dir".into(),
                children: vec![],
            });
        }
        let mut tree = DiskNode {
            name: "C:".into(),
            path: "C:\\".into(),
            bytes: 1200,
            files: 41,
            kind: "dir".into(),
            children,
        };
        prune(&mut tree);
        assert!(tree.children.iter().any(|child| child.name == "big"));
        assert!(tree.children.iter().any(|child| child.kind == "other"));
        assert!(tree.children.len() < 40);
    }
}
