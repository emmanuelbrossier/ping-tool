import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Trash2 } from "lucide-react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { listen } from "@tauri-apps/api/event";
import { useMonitor, type SshFavorite } from "@/lib/monitor-store";
import type { TermFile } from "@/lib/use-probes";
import { useProbes } from "@/lib/use-probes";
import { useI18n, type Lang } from "@/lib/i18n";

type Phase = "form" | "connecting" | "open";
type SshTarget = { host: string; port: number; token: number };
type TermEvent = {
  id: number;
  kind: "hostKey" | "data" | "ready" | "failed" | "closed";
  fingerprint?: string;
  data?: string;
  home?: string;
  sftp?: boolean;
  message?: string;
};

export function TermPanel({ active, light, target }: { active: boolean; light: boolean; target?: SshTarget | null }) {
  const probes = useProbes();
  const { t, msg, locale, lang } = useI18n();
  const [host, setHost] = useState("");
  const [port, setPort] = useState("22");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [phase, setPhase] = useState<Phase>("form");
  const [session, setSession] = useState<number | null>(null);
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [home, setHome] = useState("");
  const [directory, setDirectory] = useState("");
  const [files, setFiles] = useState<TermFile[]>([]);
  const [sftp, setSftp] = useState(true);
  const [selected, setSelected] = useState<TermFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filesWidth, setFilesWidth] = useState(readFilesWidth);
  const screen = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const sessionRef = useRef<number | null>(null);
  const pending = useRef(false);
  const queue = useRef<Uint8Array[]>([]);
  const seenTarget = useRef(0);
  const presetEpoch = useRef(0);
  const hostRef = useRef(host);
  const portRef = useRef(port);
  const lightRef = useRef(light);
  const copy = useRef({ t, msg });
  hostRef.current = host;
  portRef.current = port;
  lightRef.current = light;
  copy.current = { t, msg };

  useEffect(() => {
    if (!target || target.token === seenTarget.current) return;
    seenTarget.current = target.token;
    const nextPort = String(target.port || 22);
    const same = hostRef.current === target.host && portRef.current === nextPort;
    if (!same) {
      presetEpoch.current += 1;
      const id = sessionRef.current;
      sessionRef.current = null;
      pending.current = false;
      if (id != null) void probes.termClose(id).catch(() => undefined);
      setSession(null);
      setPhase("form");
      setFiles([]);
      setFingerprint(null);
      setPassword("");
      term.current?.reset();
    }
    setHost(target.host);
    setPort(nextPort);
    setError(null);
  }, [target, probes]);
  useEffect(() => {
    if (phase !== "open") return;
    const screenNode = screen.current;
    if (!screenNode) return;
    const terminal = new Terminal({
      cursorBlink: true,
      fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
      fontSize: 13,
      theme: palette(lightRef.current),
    });
    const addon = new FitAddon();
    terminal.loadAddon(addon);
    terminal.open(screenNode);
    term.current = terminal;
    fit.current = addon;
    addon.fit();
    for (const chunk of queue.current) terminal.write(chunk);
    queue.current = [];
    const data = terminal.onData((text) => {
      const id = sessionRef.current;
      if (id == null) return;
      const bytes = Array.from(new TextEncoder().encode(text));
      void probes.termWrite(id, bytes);
    });
    const resize = terminal.onResize(({ cols, rows }) => {
      const id = sessionRef.current;
      if (id != null) void probes.termResize(id, cols, rows);
    });
    return () => {
      data.dispose();
      resize.dispose();
      terminal.dispose();
      term.current = null;
    };
  }, [phase, probes]);

  useEffect(() => {
    term.current?.options && (term.current.options.theme = palette(light));
  }, [light]);

  useEffect(() => {
    if (!active || phase !== "open") return;
    const frame = window.requestAnimationFrame(() => fit.current?.fit());
    return () => window.cancelAnimationFrame(frame);
  }, [active, phase, filesWidth]);

  useEffect(() => {
    if (import.meta.env.VITE_DESKTOP !== "1") return;
    let unlisten: (() => void) | undefined;
    let gone = false;
    void listen<TermEvent>("term", (event) => {
      const payload = event.payload;
      if (sessionRef.current == null && pending.current) sessionRef.current = payload.id;
      if (payload.id !== sessionRef.current) return;
      if (payload.kind === "data" && payload.data) {
        const bytes = bytesOf(payload.data);
        if (term.current) term.current.write(bytes);
        else queue.current.push(bytes);
      }
      if (payload.kind === "hostKey") setFingerprint(payload.fingerprint ?? "");
      if (payload.kind === "ready") {
        setPhase("open");
        setHome(payload.home ?? "");
        setDirectory(payload.home ?? "");
        setSftp(payload.sftp !== false);
        setPassword("");
        fit.current?.fit();
        if (payload.sftp !== false && payload.home) void load(payload.id, payload.home);
      }
      if (payload.kind === "failed" || payload.kind === "closed") {
        setPhase("form");
        setSession(null);
        sessionRef.current = null;
        pending.current = false;
        setFingerprint(null);
        setFiles([]);
        term.current?.reset();
        if (payload.kind === "failed") setError(payload.message == null ? copy.current.t("Connexion impossible.", "Connection failed.") : copy.current.msg(payload.message));
      }
    }).then((stop) => {
      if (gone) stop();
      else unlisten = stop;
    });
    return () => {
      gone = true;
      unlisten?.();
    };
  }, []);

  async function load(id: number, path: string) {
    try {
      const found = await probes.termList(id, path);
      setDirectory(path);
      setFiles(found);
      setSelected(null);
      setError(null);
    } catch (caught) {
      setError(messageOf(caught, copy.current.msg, copy.current.t));
    }
  }

  async function connect() {
    setError(null);
    setPhase("connecting");
    pending.current = true;
    const epoch = presetEpoch.current;
    try {
      const id = await probes.termOpen(host.trim(), Number(port) || 22, user.trim(), password);
      if (epoch !== presetEpoch.current) {
        await probes.termClose(id).catch(() => undefined);
        return;
      }
      sessionRef.current = id;
      pending.current = false;
      setSession(id);
    } catch (caught) {
      pending.current = false;
      if (epoch !== presetEpoch.current) return;
      setPhase("form");
      setError(messageOf(caught, msg, t));
    }
  }

  async function disconnect() {
    if (session != null) await probes.termClose(session).catch(() => undefined);
    sessionRef.current = null;
    pending.current = false;
    setSession(null);
    setPhase("form");
    setFiles([]);
    term.current?.reset();
  }

  async function makeFolder() {
    const name = await named(t("Nom du dossier", "Folder name"), "");
    if (!name || session == null) return;
    try {
      await probes.termMkdir(session, join(directory, name));
      await load(session, directory);
    } catch (caught) {
      setError(messageOf(caught, copy.current.msg, copy.current.t));
    }
  }

  async function renameSelected() {
    if (!selected || session == null) return;
    const name = await named(t("Nouveau nom", "New name"), selected.name);
    if (!name) return;
    try {
      await probes.termRename(session, selected.path, join(directory, name));
      await load(session, directory);
    } catch (caught) {
      setError(messageOf(caught, copy.current.msg, copy.current.t));
    }
  }

  async function uploadFile() {
    if (session == null) return;
    setError(null);
    try {
      await probes.termUpload(session, directory);
      await load(session, directory);
    } catch (caught) {
      setError(messageOf(caught, copy.current.msg, copy.current.t));
    }
  }

  function trust(accept: boolean) {
    const id = sessionRef.current;
    if (id != null) void probes.termTrust(id, accept);
    setFingerprint(null);
  }

  const input = "h-9 rounded-lg border border-line bg-bg px-2 text-sm text-fg";

  return (
    <section className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-end gap-2 border-b border-line px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] tracking-widest text-muted">SSH</p>
          <p className="mt-1 text-sm text-muted">
            {t("Terminal et fichiers, dans la même fenêtre. Le mot de passe n’est pas enregistré. D’après", "Terminal and files, in the same window. The password is not saved. Based on")}{" "}
            <span className="text-fg">TermDock</span> {t("de Laurent,", "by Laurent,")}{" "}
            <span className="font-mono text-xs">github.com/LabLaurent/TermDock</span>.
          </p>
        </div>
        {phase === "open" ? (
          <button type="button" onClick={() => void disconnect()} className="h-9 rounded-lg border border-line px-3 text-sm">
            {t("Fermer", "Close")}
          </button>
        ) : null}
      </div>
      {phase !== "open" ? (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 p-4">
          <form
            id="ssh-connect"
            method="dialog"
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void connect();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-[1fr_6rem_1fr]">
              <label className="flex flex-col gap-1 text-xs text-muted">
                {t("Adresse", "Address")}
                <input value={host} onChange={(event) => setHost(event.target.value)} className={input} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
              </label>
              <label className="flex flex-col gap-1 text-xs text-muted">
                {t("Port", "Port")}
                <input value={port} onChange={(event) => setPort(event.target.value)} className={input} inputMode="numeric" />
              </label>
              <label className="flex flex-col gap-1 text-xs text-muted">
                {t("Identifiant", "User")}
                <input value={user} onChange={(event) => setUser(event.target.value)} className={input} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
              </label>
            </div>
            <label className="flex flex-col gap-1 text-xs text-muted">
              {t("Mot de passe", "Password")}
              <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} className={input} />
            </label>
          </form>
          <div className="flex flex-wrap items-center gap-2">
            <SshFavorites
              current={{ host, port, user }}
              onPick={(entry) => {
                setHost(entry.host);
                setPort(String(entry.port));
                setUser(entry.user);
              }}
            />
            <button type="submit" form="ssh-connect" disabled={phase === "connecting"} className="h-9 rounded-lg bg-signal px-4 text-sm font-semibold text-bg">
              {phase === "connecting" ? t("Connexion…", "Connecting…") : t("Ouvrir", "Open")}
            </button>
          </div>
          {error ? <p className="text-sm text-loss">{error}</p> : null}
          {import.meta.env.VITE_DESKTOP !== "1" ? <p className="text-sm text-muted">{t("Le terminal s’ouvre depuis le programme Windows.", "The terminal opens from the Windows program.")}</p> : null}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div ref={screen} className="min-h-0 min-w-0 flex-1 overflow-hidden px-2 py-2" />
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t("Largeur des fichiers", "File panel width")}
            tabIndex={0}
            onPointerDown={(event) => {
              const handle = event.currentTarget;
              const startX = event.clientX;
              const startW = filesWidth;
              handle.setPointerCapture(event.pointerId);
              const move = (next: PointerEvent) => setFilesWidth(clampWidth(startW + startX - next.clientX));
              const stop = () => {
                handle.removeEventListener("pointermove", move);
                handle.removeEventListener("pointerup", stop);
                setFilesWidth((width) => {
                  window.localStorage.setItem(FILES_WIDTH_KEY, String(width));
                  return width;
                });
              };
              handle.addEventListener("pointermove", move);
              handle.addEventListener("pointerup", stop);
            }}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              setFilesWidth((width) => {
                const next = clampWidth(width + (event.key === "ArrowLeft" ? 24 : -24));
                window.localStorage.setItem(FILES_WIDTH_KEY, String(next));
                return next;
              });
            }}
            onDoubleClick={() => {
              setFilesWidth(320);
              window.localStorage.setItem(FILES_WIDTH_KEY, "320");
            }}
            className="w-1.5 shrink-0 cursor-col-resize bg-line/80 hover:bg-signal"
          />
          <aside className="flex shrink-0 flex-col border-l border-line" style={{ width: filesWidth }}>
            <div className="flex items-center gap-2 border-b border-line px-3 py-2">
              <p className="min-w-0 flex-1 truncate font-mono text-xs text-muted" title={directory}>
                {directory || home}
              </p>
              <button type="button" className="text-xs text-signal" onClick={() => session != null && void load(session, parentOf(directory))}>
                {t("Parent", "Parent")}
              </button>
            </div>
            {sftp ? (
              <div className="min-h-0 flex-1 overflow-y-auto">
                {files.map((file) => (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setSelected(file)}
                    onDoubleClick={() => {
                      if (file.dir && session != null) void load(session, file.path);
                    }}
                    className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${selected?.path === file.path ? "bg-signal-dim text-signal" : "hover:bg-surface"}`}
                  >
                    <span className="min-w-0 flex-1 truncate">{file.dir ? `${file.name}/` : file.name}</span>
                    <span className="shrink-0 text-xs text-muted">{file.dir ? "" : formatBytes(file.size, locale, lang)}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="p-3 text-sm text-muted">{t("Ce serveur ne propose pas le transfert de fichiers.", "This server does not offer file transfer.")}</p>
            )}
            {sftp && session != null ? (
              <div className="flex flex-wrap gap-1 border-t border-line p-2">
                <Tiny onClick={() => void makeFolder()}>{t("Dossier", "Folder")}</Tiny>
                <button type="button" onClick={() => void uploadFile()} className="rounded-md bg-signal px-2 py-1 text-xs font-semibold text-bg">
                  {t("Ajouter un fichier", "Upload a file")}
                </button>
                <Tiny
                  disabled={!selected || selected.dir}
                  onClick={() => selected && void probes.termDownload(session, selected.path).catch((caught) => setError(messageOf(caught, msg, t)))}
                >
                  {t("Télécharger", "Download")}
                </Tiny>
                <Tiny disabled={!selected} onClick={() => void renameSelected()}>
                  {t("Renommer", "Rename")}
                </Tiny>
                <Tiny
                  disabled={!selected}
                  onClick={() => {
                    if (!selected || !window.confirm(t(`Supprimer ${selected.name} ?`, `Delete ${selected.name}?`))) return;
                    void probes.termRemove(session, selected.path, selected.dir).then(() => load(session, directory)).catch((caught) => setError(messageOf(caught, msg, t)));
                  }}
                >
                  {t("Supprimer", "Delete")}
                </Tiny>
              </div>
            ) : null}
            {error ? <p className="px-3 pb-2 text-xs text-loss">{error}</p> : null}
          </aside>
        </div>
      )}
      {fingerprint ? (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-bg/80 p-4">
          <div className="max-w-lg rounded-xl border border-line bg-surface p-4">
            <p className="text-sm font-semibold">{t("Clé du serveur", "Server key")}</p>
            <p className="mt-2 text-sm text-muted">{t(`Première connexion vers ${host}. La clé n’est enregistrée que si tu la reconnais.`, `First connection to ${host}. The key is saved only if you recognize it.`)}</p>
            <p className="mt-3 break-all font-mono text-xs">{fingerprint}</p>
            <div className="mt-4 flex gap-2">
              <button type="button" className="h-9 rounded-lg bg-signal px-3 text-sm font-semibold text-bg" onClick={() => trust(true)}>
                {t("Faire confiance", "Trust")}
              </button>
              <button type="button" className="h-9 rounded-lg border border-line px-3 text-sm" onClick={() => trust(false)}>
                {t("Refuser", "Refuse")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

const FILES_WIDTH_KEY = "pingouille.ssh.files";

function readFilesWidth(): number {
  if (typeof window === "undefined") return 320;
  const saved = Number(window.localStorage.getItem(FILES_WIDTH_KEY));
  return clampWidth(Number.isFinite(saved) && saved > 0 ? saved : 320);
}

function clampWidth(width: number): number {
  return Math.min(960, Math.max(220, Math.round(width)));
}

function Tiny({ children, onClick, disabled }: { children: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="rounded-md border border-line px-2 py-1 text-xs disabled:opacity-40">
      {children}
    </button>
  );
}

function named(title: string, current: string): Promise<string | null> {
  const value = window.prompt(title, current);
  const trimmed = value?.trim();
  return Promise.resolve(trimmed ? trimmed : null);
}

function parentOf(path: string): string {
  if (!path || path === "/") return "/";
  const trimmed = path.replace(/\/+$/, "");
  const index = trimmed.lastIndexOf("/");
  if (index <= 0) return "/";
  return trimmed.slice(0, index);
}

function join(directory: string, name: string): string {
  if (!directory || directory === "/") return `/${name}`;
  return `${directory.replace(/\/+$/, "")}/${name}`;
}

function formatBytes(value: number, locale: string, lang: Lang): string {
  const units = lang === "en" ? ["B", "KB", "MB", "GB"] : ["o", "Ko", "Mo", "Go"];
  let size = value;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size.toLocaleString(locale, { maximumFractionDigits: index === 0 ? 0 : 1 })} ${units[index]}`;
}

function SshFavorites({
  current,
  onPick,
}: {
  current: { host: string; port: string; user: string };
  onPick: (entry: SshFavorite) => void;
}) {
  const { t, msg } = useI18n();
  const folders = useMonitor((state) => state.sshFolders);
  const addFolder = useMonitor((state) => state.addSshFolder);
  const removeFolder = useMonitor((state) => state.removeSshFolder);
  const addFavorite = useMonitor((state) => state.addSshFavorite);
  const removeFavorite = useMonitor((state) => state.removeSshFavorite);
  const toggleFolder = useMonitor((state) => state.toggleSshFolder);
  const [open, setOpen] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [drafts, setDrafts] = useState<Record<string, { host: string; port: string; user: string; label: string }>>({});
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-9 items-center gap-2 rounded-lg border border-line bg-surface px-3 text-sm"
      >
        {t("Favoris", "Favorites")}
        <ChevronDown className="size-3.5 text-muted" aria-hidden="true" />
      </button>
      {open ? (
        <div className="absolute left-0 z-30 mt-1 w-[28rem] max-w-[80vw] rounded-xl border border-line bg-surface p-3 shadow-lg">
          <p className="text-xs text-muted">{t("Dossiers repliables. Un clic remplit la connexion. Le mot de passe n’est pas gardé.", "Collapsible folders. A click fills the connection. The password is not kept.")}</p>
          <div className="mt-2 max-h-96 space-y-2 overflow-y-auto">
            {folders.length === 0 ? <p className="text-sm text-muted">{t("Aucun dossier.", "No folders.")}</p> : null}
            {folders.map((folder) => {
              const draft = drafts[folder.id] ?? { host: "", port: "22", user: "", label: "" };
              return (
                <section key={folder.id} className="rounded-lg border border-line p-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => toggleFolder(folder.id)}
                      className="flex min-w-0 flex-1 items-center gap-1 text-left"
                      aria-expanded={!folder.collapsed}
                    >
                      {folder.collapsed ? <ChevronRight className="size-3.5 shrink-0 text-muted" /> : <ChevronDown className="size-3.5 shrink-0 text-muted" />}
                      <span className="truncate text-sm font-semibold">{folder.name}</span>
                      <span className="font-mono text-xs text-muted">{folder.entries.length}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeFolder(folder.id)}
                      className="inline-flex size-7 items-center justify-center rounded-lg text-muted"
                      aria-label={t(`Supprimer le dossier ${folder.name}`, `Delete folder ${folder.name}`)}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                  {folder.collapsed ? null : (
                    <>
                      <ul className="mt-1 space-y-1">
                        {folder.entries.map((item) => (
                          <li key={`${item.user}@${item.host}:${item.port}`} className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                onPick(item);
                                setOpen(false);
                              }}
                              className="min-w-0 flex-1 rounded-md px-2 py-1 text-left hover:bg-bg"
                            >
                              <span className="block truncate text-xs">{item.label || `${item.user}@${item.host}`}</span>
                              <span className="block truncate font-mono text-[11px] text-muted">
                                {item.label ? `${item.user}@${item.host}:${item.port}` : `${t("port", "port")} ${item.port}`}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => removeFavorite(folder.id, item.host, item.port, item.user)}
                              className="px-1 text-xs text-muted"
                              aria-label={t(`Retirer ${item.user}@${item.host} des favoris`, `Remove ${item.user}@${item.host} from favorites`)}
                            >
                              ×
                            </button>
                          </li>
                        ))}
                      </ul>
                      <div
                        className="mt-2 grid grid-cols-[1fr_4.5rem_1fr] gap-1"
                        onKeyDown={(event) => {
                          if (event.key !== "Enter") return;
                          event.preventDefault();
                          const message = addFavorite(folder.id, draft.host, draft.port, draft.user, draft.label);
                          setError(message ? msg(message) : message);
                          if (!message) setDrafts((value) => ({ ...value, [folder.id]: { host: "", port: "22", user: "", label: "" } }));
                        }}
                      >
                        <input
                          value={draft.host}
                          onChange={(event) => setDrafts((value) => ({ ...value, [folder.id]: { ...draft, host: event.target.value } }))}
                          placeholder={t("IP ou hôte", "IP or host")}
                          aria-label={t(`Adresse dans ${folder.name}`, `Address in ${folder.name}`)}
                          className="h-8 min-w-0 rounded-lg border border-line bg-bg px-2 text-xs outline-none focus:border-signal"
                        />
                        <input
                          value={draft.port}
                          onChange={(event) => setDrafts((value) => ({ ...value, [folder.id]: { ...draft, port: event.target.value } }))}
                          placeholder="22"
                          inputMode="numeric"
                          aria-label={t(`Port dans ${folder.name}`, `Port in ${folder.name}`)}
                          className="h-8 min-w-0 rounded-lg border border-line bg-bg px-2 text-xs outline-none focus:border-signal"
                        />
                        <input
                          value={draft.user}
                          onChange={(event) => setDrafts((value) => ({ ...value, [folder.id]: { ...draft, user: event.target.value } }))}
                          placeholder={t("Identifiant", "User")}
                          aria-label={t(`Identifiant dans ${folder.name}`, `User in ${folder.name}`)}
                          className="h-8 min-w-0 rounded-lg border border-line bg-bg px-2 text-xs outline-none focus:border-signal"
                        />
                        <input
                          value={draft.label}
                          onChange={(event) => setDrafts((value) => ({ ...value, [folder.id]: { ...draft, label: event.target.value } }))}
                          placeholder={t("Nom", "Name")}
                          aria-label={t(`Nom dans ${folder.name}`, `Name in ${folder.name}`)}
                          className="col-span-2 h-8 min-w-0 rounded-lg border border-line bg-bg px-2 text-xs outline-none focus:border-signal"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const message = addFavorite(folder.id, draft.host, draft.port, draft.user, draft.label);
                            setError(message ? msg(message) : message);
                            if (!message) setDrafts((value) => ({ ...value, [folder.id]: { host: "", port: "22", user: "", label: "" } }));
                          }}
                          className="h-8 rounded-lg border border-line px-2 text-xs"
                        >
                          {t("Ajouter", "Add")}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const message = addFavorite(folder.id, current.host, current.port, current.user, "");
                          setError(message ? msg(message) : message);
                        }}
                        className="mt-1 h-8 w-full rounded-lg border border-line px-2 text-xs"
                      >
                        {t("Retenir la connexion saisie", "Remember the entered connection")}
                      </button>
                    </>
                  )}
                </section>
              );
            })}
          </div>
          <div
            className="mt-3 flex gap-1 border-t border-line pt-3"
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              const message = addFolder(folderName);
              setError(message ? msg(message) : message);
              if (!message) setFolderName("");
            }}
          >
            <input
              value={folderName}
              onChange={(event) => setFolderName(event.target.value)}
              placeholder={t("Nouveau dossier, ex. Client Dupont", "New folder, e.g. Client Dupont")}
              aria-label={t("Nom du dossier favori", "Favorite folder name")}
              className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-bg px-2 text-xs outline-none focus:border-signal"
            />
            <button
              type="button"
              onClick={() => {
                const message = addFolder(folderName);
                setError(message ? msg(message) : message);
                if (!message) setFolderName("");
              }}
              className="h-8 rounded-lg bg-signal px-2 text-xs font-medium text-bg"
            >
              {t("Dossier", "Folder")}
            </button>
          </div>
          {error ? <p className="mt-2 text-xs text-loss">{error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

function messageOf(caught: unknown, msg: (message: string) => string, t: (fr: string, en: string) => string): string {
  if (typeof caught === "string" && caught) return msg(caught);
  if (caught instanceof Error && caught.message) return msg(caught.message);
  return t("Action impossible.", "Action failed.");
}

function bytesOf(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function palette(light: boolean) {
  return light
    ? { background: "#f4f7fb", foreground: "#152033", cursor: "#1a66d8", selectionBackground: "#d5e1ef" }
    : { background: "#060b16", foreground: "#e7eef8", cursor: "#5aa7ff", selectionBackground: "#163056" };
}
