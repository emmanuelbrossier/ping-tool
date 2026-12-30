import { useEffect, useRef, useState } from "react";
import type { SwitchPort, SwitchReport } from "@/lib/probe-types";
import { useI18n } from "@/lib/i18n";
import { useProbes } from "@/lib/use-probes";

const VENDORS = [
  { id: "cisco", label: "Cisco" },
  { id: "netgear", label: "Netgear géré" },
  { id: "netgear-smart", label: "Netgear smart" },
  { id: "unifi", label: "UniFi" },
];

type Event = { at: number; text: string };
type Phrase = (fr: string, en: string) => string;

export function SwitchPanel({ active }: { active: boolean }) {
  const { t, msg, locale } = useI18n();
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
      const next = await switchRead(host.trim(), vendor, smart ? "" : user.trim(), password, vendor === "unifi" ? site.trim() : undefined);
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
        <p className="text-[11px] tracking-widest text-muted">{t("SWITCHS", "SWITCHES")}</p>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          {t(
            "Lecture seule. Rien n’est modifié sur l’équipement, et le mot de passe n’est pas enregistré. Cisco et Netgear géré sont lus en SSH, avec des commandes ",
            "Read only. Nothing is changed on the device, and the password is not saved. Cisco and Managed Netgear are read over SSH, with ",
          )}
          <span className="font-mono">show</span>
          {t(
            " déjà prévues. Un Netgear smart, comme le GS324TP, utilise le mot de passe de sa page web. Aucune communauté à créer.",
            " commands already prepared. A Netgear smart, such as the GS324TP, uses its web page password. No community to create.",
          )}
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
          {t("Marque", "Brand")}
          <select value={vendor} onChange={(event) => setVendor(event.target.value)} className="h-9 rounded-lg border border-line bg-bg px-2 text-sm text-ink">
            {VENDORS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.id === "netgear" ? t("Netgear géré", "Managed Netgear") : item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          {t("Adresse", "Address")}
          <input value={host} onChange={(event) => setHost(event.target.value)} placeholder="192.168.1.2" className="h-9 rounded-lg border border-line bg-bg px-2 text-sm" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          {smart ? t("Mot de passe", "Password") : t("Identifiant", "User name")}
          {smart ? (
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="off" className="h-9 rounded-lg border border-line bg-bg px-2 text-sm" />
          ) : (
            <input value={user} onChange={(event) => setUser(event.target.value)} autoComplete="off" className="h-9 rounded-lg border border-line bg-bg px-2 text-sm" />
          )}
        </label>
        {smart ? null : (
          <label className="flex flex-col gap-1 text-xs text-muted">
            {t("Mot de passe", "Password")}
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="off" className="h-9 rounded-lg border border-line bg-bg px-2 text-sm" />
          </label>
        )}
        <div className="flex items-end gap-2">
          <button type="submit" disabled={busy || !host.trim() || !password || (!smart && !user.trim())} className="h-9 rounded-lg bg-signal px-3 text-sm font-medium text-bg disabled:opacity-60">
            {busy ? t("Lecture…", "Reading…") : t("Lire", "Read")}
          </button>
          <button
            type="button"
            onClick={() => setFollow((value) => !value)}
            disabled={!report}
            className="h-9 rounded-lg border border-line px-3 text-sm disabled:opacity-50"
          >
            {follow ? t("Pause", "Pause") : t("Suivre", "Follow")}
          </button>
        </div>
        {vendor === "unifi" ? (
          <label className="flex flex-col gap-1 text-xs text-muted md:col-span-2">
            {t("Site UniFi", "UniFi site")}
            <input value={site} onChange={(event) => setSite(event.target.value)} className="h-9 rounded-lg border border-line bg-bg px-2 text-sm" />
          </label>
        ) : null}
      </form>
      {error ? <p className="text-sm text-loss">{error === "Lecture impossible." ? t("Lecture impossible.", "Could not read.") : msg(error)}</p> : null}
      {report ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted">
            {report.device || report.host}
            {report.fingerprint ? t(` · empreinte ${report.fingerprint}`, ` · fingerprint ${report.fingerprint}`) : ""} · {switchNote(report.note, t)}
          </p>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="font-mono text-xs text-muted">
                <tr>
                  <th className="px-3 py-2 font-normal">{t("Port", "Port")}</th>
                  <th className="px-3 py-2 font-normal">{t("Nom", "Name")}</th>
                  <th className="px-3 py-2 font-normal">{t("État", "State")}</th>
                  <th className="px-3 py-2 font-normal">VLAN</th>
                  <th className="px-3 py-2 font-normal">{t("Débit", "Speed")}</th>
                  <th className="px-3 py-2 font-normal">{t("Dernière coupure", "Last drop")}</th>
                  <th className="px-3 py-2 font-normal">{t("Erreurs", "Errors")}</th>
                </tr>
              </thead>
              <tbody>
                {report.ports.map((port) => (
                  <tr key={port.name} className="border-t border-line">
                    <td className="px-3 py-2 font-mono">{port.name}</td>
                    <td className="px-3 py-2">{port.label || "—"}</td>
                    <td className="px-3 py-2" style={{ color: port.up ? "var(--tg-ok, #34b068)" : "var(--tg-loss, #e15a4a)" }}>
                      {port.adminDown ? t("désactivé", "disabled") : port.up ? "up" : "down"}
                    </td>
                    <td className="px-3 py-2 font-mono text-muted">{port.vlan || "—"}</td>
                    <td className="px-3 py-2 font-mono text-muted">{port.speed || "—"}</td>
                    <td className="px-3 py-2 text-muted">{port.lastChange ? switchAge(port.lastChange, t) : "—"}</td>
                    <td className="px-3 py-2 text-muted">{port.errors ? switchErrors(port.errors, t) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {events.length ? (
            <div className="rounded-xl border border-line p-3">
              <p className="text-xs text-muted">{t("Changements vus pendant le suivi", "Changes seen while following")}</p>
              <ul className="mt-2 flex flex-col gap-1 text-sm">
                {events.map((event, index) => (
                  <li key={`${event.at}-${index}`}>
                    <span className="font-mono text-xs text-muted">{new Date(event.at).toLocaleTimeString(locale)}</span> {eventText(event.text, t)}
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

function eventText(text: string, t: Phrase): string {
  const passed = /^(.+) est passé (up|down)\.$/.exec(text);
  if (passed) return t(text, `${passed[1]} went ${passed[2]}.`);
  const drop = /^(.+) indique une coupure : (.*)\.$/.exec(text);
  if (drop) return t(text, `${drop[1]} reports a drop: ${switchAge(drop[2], t)}.`);
  return text;
}

function switchAge(value: string, t: Phrase): string {
  const seconds = /^il y a (\d+) s$/.exec(value);
  if (seconds) return t(value, `${seconds[1]}s ago`);
  const minutes = /^il y a (\d+) min$/.exec(value);
  if (minutes) return t(value, `${minutes[1]} min ago`);
  const hours = /^il y a (\d+) h (\d+) min$/.exec(value);
  if (hours) return t(value, `${hours[1]} h ${hours[2]} min ago`);
  const days = /^il y a (\d+) j$/.exec(value);
  if (days) return t(value, `${days[1]}d ago`);
  return value;
}

function switchErrors(value: string, t: Phrase): string {
  const plain = /^(\d+) en réception, (\d+) en émission$/.exec(value);
  if (plain) return t(value, `${plain[1]} received, ${plain[2]} sent`);
  const errors = /^(\d+) erreurs en réception, (\d+) en émission$/.exec(value);
  if (errors) return t(value, `${errors[1]} receive errors, ${errors[2]} transmit`);
  return value;
}

function switchNote(value: string, t: Phrase): string {
  if (value === "Lecture seule, avec le mot de passe de la page web. Aucune modification n'est envoyée.") {
    return t(value, "Read only, using the web page password. No change is sent.");
  }
  if (value === "Lecture seule. Aucune configuration n'est modifiée.") {
    return t(value, "Read only. No configuration is changed.");
  }
  if (value === "Lecture seule, via le contrôleur. Aucun port n'est modifié.") {
    return t(value, "Read only, through the controller. No port is changed.");
  }
  return value;
}
