import { useEffect, useRef, useState } from "react";
import type { SwitchPort, SwitchReport } from "@/lib/probe-types";
import { useProbes } from "@/lib/use-probes";

const VENDORS = [
  { id: "cisco", label: "Cisco" },
  { id: "netgear", label: "Netgear géré" },
  { id: "netgear-smart", label: "Netgear smart" },
  { id: "unifi", label: "UniFi" },
];

type Event = { at: number; text: string };

export function SwitchPanel({ active }: { active: boolean }) {
  const { switchRead } = useProbes();
  const [vendor, setVendor] = useState("cisco");
  const [host, setHost] = useState("");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [site, setSite] = useState("default");
  const [report, setReport] = useState<SwitchReport | null>(null);
  const previous = useRef<SwitchPort[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [follow, setFollow] = useState(false);
  const flying = useRef(false);

  const smart = vendor === "netgear-smart";

  async function read() {
    if (flying.current) return;
    flying.current = true;
    setBusy(true);
    setError(null);
    try {
      const next = await switchRead(host.trim(), vendor, smart ? "snmp" : user.trim(), password, vendor === "unifi" ? site.trim() : undefined);
      setEvents((current) => [...changes(previous.current, next.ports), ...current].slice(0, 40));
      previous.current = next.ports;
      setReport(next);
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : typeof caught === "string" ? caught : "Lecture impossible.");
    } finally {
      flying.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!active || !follow || !report) return;
    const timer = window.setInterval(() => void read(), 5000);
    return () => window.clearInterval(timer);
  }, [active, follow, report, host, vendor, user, password, site]);

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <div className="min-w-0">
        <p className="text-[11px] tracking-widest text-muted">SWITCHS</p>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Lecture seule. Rien n’est modifié sur l’équipement, et le mot de passe n’est pas enregistré. Cisco et Netgear géré sont lus en SSH, avec des commandes <span className="font-mono">show</span> déjà prévues. Un Netgear smart, comme le GS324TP, est lu en SNMP : il faut une communauté en Read Only, activée une fois sur le switch.
        </p>
      </div>
      <form
        className="grid gap-3 rounded-xl border border-line bg-surface p-4 md:grid-cols-[10rem_1fr_1fr_1fr_auto]"
        onSubmit={(event) => {
          event.preventDefault();
          void read();
        }}
      >
        <label className="flex flex-col gap-1 text-xs text-muted">
          Marque
          <select value={vendor} onChange={(event) => setVendor(event.target.value)} className="h-9 rounded-lg border border-line bg-bg px-2 text-sm text-ink">
            {VENDORS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Adresse
          <input value={host} onChange={(event) => setHost(event.target.value)} placeholder="192.168.1.2" className="h-9 rounded-lg border border-line bg-bg px-2 text-sm" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          {smart ? "Communauté" : "Identifiant"}
          {smart ? (
            <input value={password} onChange={(event) => setPassword(event.target.value)} placeholder="public" autoComplete="off" className="h-9 rounded-lg border border-line bg-bg px-2 text-sm" />
          ) : (
            <input value={user} onChange={(event) => setUser(event.target.value)} autoComplete="off" className="h-9 rounded-lg border border-line bg-bg px-2 text-sm" />
          )}
        </label>
        {smart ? null : (
          <label className="flex flex-col gap-1 text-xs text-muted">
            Mot de passe
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="off" className="h-9 rounded-lg border border-line bg-bg px-2 text-sm" />
          </label>
        )}
        <div className="flex items-end gap-2">
          <button type="submit" disabled={busy || !host.trim() || !password || (!smart && !user.trim())} className="h-9 rounded-lg bg-signal px-3 text-sm font-medium text-bg disabled:opacity-60">
            {busy ? "Lecture…" : "Lire"}
          </button>
          <button
            type="button"
            onClick={() => setFollow((value) => !value)}
            disabled={!report}
            className="h-9 rounded-lg border border-line px-3 text-sm disabled:opacity-50"
          >
            {follow ? "Pause" : "Suivre"}
          </button>
        </div>
        {vendor === "unifi" ? (
          <label className="flex flex-col gap-1 text-xs text-muted md:col-span-2">
            Site UniFi
            <input value={site} onChange={(event) => setSite(event.target.value)} className="h-9 rounded-lg border border-line bg-bg px-2 text-sm" />
          </label>
        ) : null}
      </form>
      {error ? <p className="text-sm text-loss">{error}</p> : null}
      {report ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted">
            {report.device || report.host}
            {report.fingerprint ? ` · empreinte ${report.fingerprint}` : ""} · {report.note}
          </p>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="font-mono text-xs text-muted">
                <tr>
                  <th className="px-3 py-2 font-normal">Port</th>
                  <th className="px-3 py-2 font-normal">Nom</th>
                  <th className="px-3 py-2 font-normal">État</th>
                  <th className="px-3 py-2 font-normal">VLAN</th>
                  <th className="px-3 py-2 font-normal">Débit</th>
                  <th className="px-3 py-2 font-normal">Dernière coupure</th>
                  <th className="px-3 py-2 font-normal">Erreurs</th>
                </tr>
              </thead>
              <tbody>
                {report.ports.map((port) => (
                  <tr key={port.name} className="border-t border-line">
                    <td className="px-3 py-2 font-mono">{port.name}</td>
                    <td className="px-3 py-2">{port.label || "—"}</td>
                    <td className="px-3 py-2" style={{ color: port.up ? "var(--tg-ok, #34b068)" : "var(--tg-loss, #e15a4a)" }}>
                      {port.adminDown ? "désactivé" : port.up ? "up" : "down"}
                    </td>
                    <td className="px-3 py-2 font-mono text-muted">{port.vlan || "—"}</td>
                    <td className="px-3 py-2 font-mono text-muted">{port.speed || "—"}</td>
                    <td className="px-3 py-2 text-muted">{port.lastChange || "—"}</td>
                    <td className="px-3 py-2 text-muted">{port.errors || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {events.length ? (
            <div className="rounded-xl border border-line p-3">
              <p className="text-xs text-muted">Changements vus pendant le suivi</p>
              <ul className="mt-2 flex flex-col gap-1 text-sm">
                {events.map((event, index) => (
                  <li key={`${event.at}-${index}`}>
                    <span className="font-mono text-xs text-muted">{new Date(event.at).toLocaleTimeString()}</span> {event.text}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function changes(previous: SwitchPort[], next: SwitchPort[]): Event[] {
  const at = Date.now();
  const found: Event[] = [];
  for (const port of next) {
    const before = previous.find((item) => item.name === port.name);
    if (!before) continue;
    if (before.up !== port.up) {
      found.push({ at, text: `${port.name} est passé ${port.up ? "up" : "down"}.` });
    } else if (port.lastChange && port.lastChange !== before.lastChange) {
      found.push({ at, text: `${port.name} indique une coupure : ${port.lastChange}.` });
    }
  }
  return found;
}
