import { useEffect, useState } from "react";
import { Check, Monitor, Plus, Router } from "lucide-react";
import { formatMs } from "@/lib/stats";
import type { LocalRange, ScanHost, ScanService } from "@/lib/probe-types";
import { useMonitor } from "@/lib/monitor-store";
import { useProbes } from "@/lib/use-probes";
import { useI18n } from "@/lib/i18n";

type Translate = (fr: string, en: string) => string;

const ACTIONS: Record<string, readonly [string, string]> = {
  web: ["Site", "Site"],
  secure: ["Site sécurisé", "Secure site"],
  rdp: ["Bureau à distance", "Remote Desktop"],
  ssh: ["SSH", "SSH"],
  share: ["Partage", "Share"],
};

const SERVICE_TONE: Record<string, string> = {
  web: "border-[var(--svc-web)] bg-[var(--svc-web-bg)] text-[var(--svc-web)]",
  secure: "border-[var(--svc-secure)] bg-[var(--svc-secure-bg)] text-[var(--svc-secure)]",
  rdp: "border-[var(--svc-rdp)] bg-[var(--svc-rdp-bg)] text-[var(--svc-rdp)]",
  ssh: "border-[var(--svc-ssh)] bg-[var(--svc-ssh-bg)] text-[var(--svc-ssh)]",
  share: "border-[var(--svc-share)] bg-[var(--svc-share-bg)] text-[var(--svc-share)]",
  screen: "border-[var(--svc-screen)] bg-[var(--svc-screen-bg)] text-[var(--svc-screen)]",
};

const HISTORY_KEY = "tracegrid.scans";

type SavedScan = {
  id: string;
  at: number;
  label: string;
  scanned: number;
  hosts: ScanHost[];
};

export function DiscoverPanel({
  onAdd,
  onAddMany,
  onOpenProbes,
  onOpenSsh,
}: {
  onAdd: (ip: string) => string | null;
  onAddMany: (ips: string[]) => string;
  onOpenProbes: () => void;
  onOpenSsh: (ip: string, port: number) => void;
}) {
  const { scan, openHost, localRanges } = useProbes();
  const { t, msg, locale } = useI18n();
  const followedKey = useMonitor((state) => state.targets.map((target) => target.host).join("\n"));
  const followed = new Set(followedKey.split("\n").filter(Boolean));
  const [range, setRange] = useState("192.168.1.1-254");
  const [locals, setLocals] = useState<LocalRange[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [custom, setCustom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<SavedScan[]>(readHistory);
  const [activeId, setActiveId] = useState<string | null>(history[0]?.id ?? null);
  const [scanned, setScanned] = useState(history[0]?.scanned ?? 0);
  const [hosts, setHosts] = useState<ScanHost[]>(history[0]?.hosts ?? []);
  const [checked, setChecked] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [done, setDone] = useState(history.length > 0);

  useEffect(() => {
    let alive = true;
    void localRanges()
      .then((list) => {
        if (!alive) return;
        setLocals(list);
        const savedMode = window.localStorage.getItem("tracegrid.scanMode");
        const saved = window.localStorage.getItem("tracegrid.scan");
        if (savedMode === "custom" && saved) {
          setCustom(true);
          setRange(saved);
          return;
        }
        setCustom(false);
        setPicked([]);
        if (saved && !list.length) setRange(saved);
      })
      .catch((caught) => {
        if (!alive) return;
        setCustom(true);
        setError(failure(caught));
      });
    return () => {
      alive = false;
    };
  }, []);

  function showScan(id: string) {
    const snap = history.find((item) => item.id === id);
    if (!snap) return;
    setActiveId(snap.id);
    setHosts(snap.hosts);
    setScanned(snap.scanned);
    setChecked([]);
    setNotice(null);
    setDone(true);
    setError(null);
  }

  function forgetScan(id: string) {
    const next = history.filter((item) => item.id !== id);
    setHistory(next);
    writeHistory(next);
    const fallback = next[0];
    if (!fallback) {
      setActiveId(null);
      setHosts([]);
      setScanned(0);
      setDone(false);
      return;
    }
    if (activeId === id) showFrom(fallback);
  }

  function showFrom(snap: SavedScan) {
    setActiveId(snap.id);
    setHosts(snap.hosts);
    setScanned(snap.scanned);
    setChecked([]);
    setNotice(null);
    setDone(true);
  }

  function follow(ip: string) {
    const error = onAdd(ip);
    if (!error) {
      setError(null);
      setNotice(t(`${ip} est suivie dans Sondes.`, `${ip} is now watched in Probes.`));
      return;
    }
    if (error.includes("déjà")) {
      setError(null);
      setNotice(t(`${ip} est déjà suivie dans Sondes.`, `${ip} is already watched in Probes.`));
      return;
    }
    setError(error);
  }

  function choose(next: string) {
    setCustom(false);
    setPicked((current) => (current.includes(next) ? current.filter((item) => item !== next) : [...current, next]));
  }

  async function run(explicit?: string[]) {
    const targets = explicit?.length ? explicit : !custom && picked.length ? picked : [range.trim()];
    if (!targets.some(Boolean)) {
      setError("Choisis une plage, ou le sous-réseau de ce poste.");
      return;
    }
    if (explicit?.length) {
      setCustom(false);
      setPicked(explicit);
    }
    setBusy(true);
    setError(null);
    setDone(false);
    window.localStorage.setItem("tracegrid.scanMode", explicit?.length || (!custom && picked.length) ? "local" : "custom");
    if (!explicit?.length && custom) window.localStorage.setItem("tracegrid.scan", range.trim());
    try {
      const merged = new Map<string, ScanHost>();
      let covered = 0;
      for (const item of targets) {
        const report = await scan(item);
        covered += report.scanned;
        for (const host of report.hosts) merged.set(host.ip, host);
      }
      const found = [...merged.values()].sort((a, b) => a.ip.localeCompare(b.ip, undefined, { numeric: true }));
      const snap: SavedScan = {
        id: crypto.randomUUID(),
        at: Date.now(),
        label: targets.join(" · "),
        scanned: covered,
        hosts: found,
      };
      setHistory((current) => {
        const next = [snap, ...current].slice(0, 12);
        writeHistory(next);
        return next;
      });
      setActiveId(snap.id);
      setHosts(found);
      setChecked([]);
      setNotice(null);
      setScanned(covered);
      setDone(true);
    } catch (caught) {
      setError(failure(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
        {locals.length ? (
          <div>
            <p className="text-[11px] tracking-widest text-muted">{t("PLAGES DE CE POSTE", "RANGES ON THIS PC")}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {locals.map((item) => {
                const active = !custom && picked.includes(item.range);
                return (
                  <button
                    key={`${item.name}-${item.range}`}
                    type="button"
                    onClick={() => choose(item.range)}
                    className={`rounded-xl border px-3 py-2 text-left ${active ? "border-signal bg-signal-dim" : "border-line bg-surface"}`}
                  >
                    <span className="block max-w-64 truncate text-sm font-semibold">{item.name}</span>
                    <span className="block font-mono text-xs text-muted">{item.address}</span>
                    <span className="block font-mono text-xs">{item.range}</span>
                    {item.preferred ? <span className="block text-xs text-signal">{t("Sous-réseau de ce poste", "This PC's subnet")}</span> : null}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-muted">{t("Rien n’est coché. Ce poste analyse seulement le réseau utilisé par la machine.", "Nothing is checked. This PC only scans the network the machine is using.")}</p>
          </div>
        ) : (
          <p className="text-sm text-muted">{t("Aucune plage locale détectée. Indique-la à la main.", "No local range detected. Enter one manually.")}</p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {locals.some((item) => item.preferred) ? (
            <button
              type="button"
              disabled={busy}
              title={t("Le sous-réseau de ce poste va être analysé.", "This PC's subnet will be scanned.")}
              onClick={() => void run(locals.filter((item) => item.preferred).map((item) => item.range))}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-signal px-3 text-sm font-medium text-bg disabled:opacity-50"
            >
              <Router className="size-4" aria-hidden="true" />
              {t("Ce poste", "This PC")}
            </button>
          ) : null}
          <label className="text-xs text-muted" htmlFor="range">
            {t("Personnalisée", "Custom")}
          </label>
          <input
            id="range"
            value={range}
            onChange={(event) => {
              setRange(event.target.value);
              setCustom(true);
            }}
            placeholder="192.168.1.1-254"
            spellCheck={false}
            className={`h-9 w-72 rounded-lg border bg-surface px-3 font-mono text-sm text-fg outline-none focus:border-signal ${custom ? "border-signal" : "border-line"}`}
          />
          <button
            type="submit"
            disabled={busy}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-signal px-3 text-sm font-medium text-bg disabled:opacity-50"
          >
            <Monitor className="size-4" aria-hidden="true" />
            {busy ? t("Analyse… une grande plage peut prendre une minute", "Scanning… a large range can take a minute") : t("Analyser", "Scan")}
          </button>
          {done ? (
            <p className="font-mono text-xs text-muted">
              {hosts.length > 1 ? t(`${hosts.length} équipements sur ${scanned}`, `${hosts.length} devices out of ${scanned}`) : t(`${hosts.length} équipement sur ${scanned}`, `${hosts.length} device out of ${scanned}`)}
            </p>
          ) : null}
          {history.length ? (
            <div className="ml-auto flex items-center gap-2 rounded-xl border border-line bg-surface px-2 py-1">
              <label className="text-xs text-muted" htmlFor="scan-history">
                {t("Historique", "History")}
              </label>
              <select
                id="scan-history"
                value={activeId ?? history[0].id}
                onChange={(event) => showScan(event.target.value)}
                className="h-8 w-56 max-w-[16rem] rounded-lg border border-line bg-bg px-2 text-xs text-fg outline-none"
              >
                {history.map((item) => (
                  <option key={item.id} value={item.id}>
                    {scanCaption(item, locale, t)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => activeId && forgetScan(activeId)}
                className="h-8 rounded-lg border border-line px-2 text-xs text-muted"
              >
                {t("Oublier", "Forget")}
              </button>
            </div>
          ) : null}
        </div>
      </form>
      {error ? <p className="text-sm text-loss">{shownError(error, t, msg)}</p> : null}
      {done && hosts.length === 0 ? (
        <p className="text-sm text-muted">{t("Aucun équipement n’a répondu sur cette plage.", "No device answered on this range.")}</p>
      ) : null}
      {hosts.length ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-3 py-3">
            <p className="min-w-0 flex-1 text-sm text-muted">
              {t("Coche les équipements à surveiller.", "Check the devices to watch.")}{" "}
              <span className="text-fg">{t("Suivre dans Sondes", "Watch in Probes")}</span>{" "}
              {t("lance un ping continu, avec le graphique des pertes et de la latence.", "starts a continuous ping, with the loss and latency graph.")}{" "}
              {t("Le scan ne fait qu’un passage.", "The scan makes only one pass.")}
            </p>
            <button
              type="button"
              disabled={!checked.length}
              onClick={() => setNotice(onAddMany(checked))}
              className="inline-flex h-9 shrink-0 items-center rounded-lg bg-signal px-3 text-sm font-medium text-bg disabled:opacity-40"
            >
              {checked.length ? t(`Suivre dans Sondes (${checked.length})`, `Watch in Probes (${checked.length})`) : t("Suivre dans Sondes", "Watch in Probes")}
            </button>
          </div>
          {notice ? (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <span>{notice}</span>
              <button type="button" onClick={onOpenProbes} className="font-medium text-signal">
                {t("Voir les sondes", "View probes")}
              </button>
            </p>
          ) : null}
          <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[48rem] text-left text-sm">
            <thead className="font-mono text-xs text-muted">
              <tr>
                <th className="w-10 px-3 py-2 font-normal">
                  <input
                    type="checkbox"
                    aria-label={t("Tout cocher", "Select all")}
                    checked={checked.length === hosts.length}
                    onChange={() => setChecked(checked.length === hosts.length ? [] : hosts.map((host) => host.ip))}
                  />
                </th>
                <th className="px-3 py-2 font-normal">{t("Adresse", "Address")}</th>
                <th className="px-3 py-2 font-normal">{t("Nom", "Name")}</th>
                <th className="px-3 py-2 font-normal">{t("Matériel", "Hardware")}</th>
                <th className="px-3 py-2 font-normal">{t("Constructeur", "Manufacturer")}</th>
                <th className="px-3 py-2 font-normal">{t("Réponse", "Reply")}</th>
                <th className="px-3 py-2 font-normal">{t("Services", "Services")}</th>
                <th className="px-3 py-2 font-normal">{t("Outils", "Tools")}</th>
              </tr>
            </thead>
            <tbody>
              {hosts.map((host) => {
                const watching = followed.has(host.ip.toLowerCase());
                return (
                <tr key={host.ip} className={`border-t border-line ${watching ? "bg-signal-dim" : ""}`}>
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label={t(`Suivre ${host.ip}`, `Watch ${host.ip}`)}
                      checked={checked.includes(host.ip)}
                      onChange={() =>
                        setChecked((current) =>
                          current.includes(host.ip) ? current.filter((ip) => ip !== host.ip) : [...current, host.ip],
                        )
                      }
                    />
                  </td>
                  <td className="px-3 py-2 font-mono">{host.ip}</td>
                  <td className="max-w-48 truncate px-3 py-2 text-muted">{host.name ?? "—"}</td>
                  <td className="px-3 py-2 font-mono text-xs text-muted">{host.mac ?? "—"}</td>
                  <td className="max-w-40 truncate px-3 py-2 text-xs" title={host.vendor ?? undefined}>
                    {host.vendor ?? "—"}
                  </td>
                  <td className="px-3 py-2 font-mono">{host.rttMs == null ? "—" : `${formatMs(host.rttMs)} ms`}</td>
                  <td className="px-3 py-2">
                    <span className="flex flex-wrap gap-1">
                      {host.services.map((service) => (
                        <span key={service.port} className={`rounded-md border px-1.5 py-0.5 text-xs ${serviceTone(service.kind)}`}>
                          {serviceText(service.label, t)}
                        </span>
                      ))}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <span className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        aria-pressed={watching}
                        onClick={() => follow(host.ip)}
                        className={probeButton(watching)}
                      >
                        {watching ? <Check className="size-3" aria-hidden="true" /> : <Plus className="size-3" aria-hidden="true" />}
                        {watching ? t("Suivie", "Watched") : t("Sonde", "Probe")}
                      </button>
                      {uniqueActions(host.services).map((service) => (
                        <button
                          key={`${service.kind}-${service.port}`}
                          type="button"
                          onClick={() => {
                            if (service.kind === "ssh") {
                              onOpenSsh(host.ip, service.port);
                              return;
                            }
                            void openHost(host.ip, service.kind, service.port).catch(() => setError("Impossible d’ouvrir l’outil."));
                          }}
                          className={toolButton(service.kind)}
                        >
                          {actionLabel(service, t)}
                        </button>
                      ))}
                    </span>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function failure(caught: unknown): string {
  if (typeof caught === "string" && caught.trim()) return caught;
  if (caught instanceof Error && caught.message.trim()) return caught.message;
  if (caught && typeof caught === "object" && "message" in caught) {
    const message = (caught as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return "Analyse impossible.";
}

function shownError(message: string, t: Translate, msg: (message: string) => string): string {
  if (message === "Analyse impossible.") return t("Analyse impossible.", "Scan failed.");
  if (message === "Choisis une plage, ou le sous-réseau de ce poste.") return t("Choisis une plage, ou le sous-réseau de ce poste.", "Choose a range, or this PC's subnet.");
  if (message === "Impossible d’ouvrir l’outil.") return t("Impossible d’ouvrir l’outil.", "Could not open the tool.");
  return msg(message);
}

function actionLabel(service: ScanService, t: Translate): string {
  const action = ACTIONS[service.kind];
  return action ? t(action[0], action[1]) : service.label;
}

function serviceText(label: string, t: Translate): string {
  if (label === "Web sécurisé") return t("Web sécurisé", "Secure web");
  if (label === "Bureau à distance") return t("Bureau à distance", "Remote Desktop");
  if (label === "Partage") return t("Partage", "Share");
  if (label === "Écran") return t("Écran", "Screen");
  return label;
}

function uniqueActions(services: ScanService[]): ScanService[] {
  const seen = new Set<string>();
  return services.filter((service) => {
    if (!ACTIONS[service.kind] || seen.has(service.kind)) return false;
    seen.add(service.kind);
    return true;
  });
}

function probeButton(active: boolean): string {
  return active
    ? "inline-flex h-7 items-center gap-1 rounded-lg border border-signal bg-signal px-2 text-xs font-medium text-bg"
    : toolButton();
}

function toolButton(kind?: string): string {
  return `inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-xs ${kind ? serviceTone(kind) : "border-line"}`;
}

function serviceTone(kind: string): string {
  return SERVICE_TONE[kind] ?? "border-line";
}

function readHistory(): SavedScan[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(HISTORY_KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap(parseScan).slice(0, 12);
  } catch {
    return [];
  }
}

function writeHistory(items: SavedScan[]) {
  window.localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
}

function parseScan(value: unknown): SavedScan[] {
  if (!value || typeof value !== "object") return [];
  const item = value as Partial<SavedScan>;
  if (typeof item.id !== "string" || typeof item.label !== "string" || typeof item.at !== "number") return [];
  if (!Array.isArray(item.hosts)) return [];
  const hosts = item.hosts.filter(isHost);
  return [{ id: item.id, at: item.at, label: item.label, scanned: typeof item.scanned === "number" ? item.scanned : hosts.length, hosts }];
}

function isHost(value: unknown): value is ScanHost {
  if (!value || typeof value !== "object") return false;
  const host = value as ScanHost;
  return typeof host.ip === "string" && Array.isArray(host.services);
}

function scanCaption(item: SavedScan, locale: string, t: Translate): string {
  const when = new Date(item.at).toLocaleString(locale, {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const count = item.hosts.length;
  const devices = count > 1 ? t(`${count} équipements`, `${count} devices`) : t(`${count} équipement`, `${count} device`);
  return `${when} · ${item.label} · ${devices}`;
}
