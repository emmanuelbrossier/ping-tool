import { useEffect, useState } from "react";
import { Monitor, Plus } from "lucide-react";
import { formatMs } from "@/lib/stats";
import type { ScanHost, ScanService } from "@/lib/probe-types";
import { useProbes } from "@/lib/use-probes";

const ACTIONS: Record<string, string> = {
  web: "Site",
  secure: "Site sécurisé",
  rdp: "Bureau à distance",
  ssh: "SSH",
  share: "Partage",
};

export function DiscoverPanel({ onAdd }: { onAdd: (ip: string) => void }) {
  const { scan, openHost } = useProbes();
  const [range, setRange] = useState("192.168.1.1-254");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanned, setScanned] = useState(0);
  const [hosts, setHosts] = useState<ScanHost[]>([]);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const saved = window.localStorage.getItem("tracegrid.scan");
    if (saved) setRange(saved);
  }, []);

  async function run() {
    setBusy(true);
    setError(null);
    setDone(false);
    window.localStorage.setItem("tracegrid.scan", range.trim());
    try {
      const report = await scan(range);
      setHosts(report.hosts);
      setScanned(report.scanned);
      setDone(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Analyse impossible.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
        <label className="text-xs text-muted" htmlFor="range">
          Plage
        </label>
        <input
          id="range"
          value={range}
          onChange={(event) => setRange(event.target.value)}
          placeholder="192.168.1.1-254"
          spellCheck={false}
          className="h-9 w-56 rounded-lg border border-line bg-surface px-3 font-mono text-sm text-fg outline-none focus:border-signal"
        />
        <button
          type="submit"
          disabled={busy}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-signal px-3 text-sm font-medium text-bg disabled:opacity-50"
        >
          <Monitor className="size-4" aria-hidden="true" />
          {busy ? "Analyse…" : "Analyser"}
        </button>
        {done ? (
          <p className="font-mono text-xs text-muted">
            {hosts.length} équipement{hosts.length > 1 ? "s" : ""} sur {scanned}
          </p>
        ) : null}
      </form>
      {error ? <p className="text-sm text-loss">{error}</p> : null}
      {done && hosts.length === 0 ? (
        <p className="text-sm text-muted">Aucun équipement n’a répondu sur cette plage.</p>
      ) : null}
      {hosts.length ? (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[48rem] text-left text-sm">
            <thead className="font-mono text-xs text-muted">
              <tr>
                <th className="px-3 py-2 font-normal">Adresse</th>
                <th className="px-3 py-2 font-normal">Nom</th>
                <th className="px-3 py-2 font-normal">Matériel</th>
                <th className="px-3 py-2 font-normal">Réponse</th>
                <th className="px-3 py-2 font-normal">Services</th>
                <th className="px-3 py-2 font-normal">Outils</th>
              </tr>
            </thead>
            <tbody>
              {hosts.map((host) => (
                <tr key={host.ip} className="border-t border-line">
                  <td className="px-3 py-2 font-mono">{host.ip}</td>
                  <td className="max-w-48 truncate px-3 py-2 text-muted">{host.name ?? "—"}</td>
                  <td className="px-3 py-2 font-mono text-xs text-muted">{host.mac ?? "—"}</td>
                  <td className="px-3 py-2 font-mono">{host.rttMs == null ? "—" : `${formatMs(host.rttMs)} ms`}</td>
                  <td className="px-3 py-2">
                    <span className="flex flex-wrap gap-1">
                      {host.services.map((service) => (
                        <span key={service.port} className="rounded-md border border-line px-1.5 py-0.5 text-xs">
                          {service.label}
                        </span>
                      ))}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <span className="flex flex-wrap gap-1">
                      <button type="button" onClick={() => onAdd(host.ip)} className={toolButton()}>
                        <Plus className="size-3" aria-hidden="true" />
                        Sonde
                      </button>
                      {uniqueActions(host.services).map((service) => (
                        <button
                          key={`${service.kind}-${service.port}`}
                          type="button"
                          onClick={() => void openHost(host.ip, service.kind, service.port).catch(() => setError("Impossible d’ouvrir l’outil."))}
                          className={toolButton()}
                        >
                          {ACTIONS[service.kind] ?? service.label}
                        </button>
                      ))}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function uniqueActions(services: ScanService[]): ScanService[] {
  const seen = new Set<string>();
  return services.filter((service) => {
    if (!ACTIONS[service.kind] || seen.has(service.kind)) return false;
    seen.add(service.kind);
    return true;
  });
}

function toolButton(): string {
  return "inline-flex h-7 items-center gap-1 rounded-lg border border-line px-2 text-xs";
}
