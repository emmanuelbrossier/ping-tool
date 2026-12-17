import { useEffect, useRef, useState } from "react";
import { Pause, Play, RefreshCw, Wifi } from "lucide-react";
import type { WifiReport } from "@/lib/probe-types";
import { useProbes } from "@/lib/use-probes";

export function WifiPanel({ active }: { active: boolean }) {
  const { wifiScan } = useProbes();
  const [report, setReport] = useState<WifiReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [follow, setFollow] = useState(false);
  const flying = useRef(false);
  const started = useRef(false);

  async function refresh() {
    if (flying.current) return;
    flying.current = true;
    setBusy(true);
    setError(null);
    try {
      setReport(await wifiScan());
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : typeof caught === "string" ? caught : "Lecture Wi-Fi impossible.");
    } finally {
      flying.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!active || started.current) return;
    started.current = true;
    void refresh();
  }, [active]);

  useEffect(() => {
    if (!active || !follow) return;
    const timer = window.setInterval(() => void refresh(), 8000);
    return () => window.clearInterval(timer);
  }, [active, follow]);

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] tracking-widest text-muted">SONDE WI-FI</p>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Réseaux visibles, signal en dBm et en %. −50 dBm vaut 100 %, −100 dBm vaut 0 %. L’adresse MAC est celle de la borne.
          </p>
        </div>
        <button type="button" onClick={() => setFollow((value) => !value)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-sm">
          {follow ? <Pause className="size-3.5" aria-hidden="true" /> : <Play className="size-3.5" aria-hidden="true" />}
          {follow ? "Pause" : "Suivre"}
        </button>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={busy}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-signal px-3 text-sm font-medium text-bg disabled:opacity-60"
        >
          <RefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
          {busy ? "Recherche…" : "Actualiser"}
        </button>
      </div>
      {error ? <p className="text-sm text-loss">{error}</p> : null}
      {report?.limited ? (
        <p className="text-sm text-muted">
          Windows masque les adresses MAC des autres bornes. Active la localisation, puis autorise les applications de bureau, pour les voir toutes.
        </p>
      ) : null}
      {report && report.adapters.length === 0 ? <p className="text-sm text-muted">Aucune carte Wi-Fi.</p> : null}
      {report?.adapters.map((adapter) => (
        <div key={adapter.name} className="flex flex-col gap-3">
          <p className="text-sm text-muted">{adapter.name}</p>
          {adapter.connected ? (
            <div className="rounded-xl border border-signal bg-signal-dim px-4 py-3">
              <p className="text-xs text-signal">Borne connectée</p>
              <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-base font-semibold">{adapter.connected.ssid}</p>
                  <p className="font-mono text-sm text-muted">{adapter.connected.bssid}</p>
                </div>
                <Signal rssi={adapter.connected.rssiDbm} quality={adapter.connected.quality} />
              </div>
              {adapter.connected.rxMbps != null || adapter.connected.txMbps != null ? (
                <p className="mt-2 text-xs text-muted">
                  Réception {adapter.connected.rxMbps ?? "—"} Mbit/s · émission {adapter.connected.txMbps ?? "—"} Mbit/s
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted">Aucune borne connectée sur cette carte.</p>
          )}
          {adapter.networks.length ? (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead className="font-mono text-xs text-muted">
                  <tr>
                    <th className="px-3 py-2 font-normal">Réseau</th>
                    <th className="px-3 py-2 font-normal">Borne</th>
                    <th className="px-3 py-2 font-normal">Signal</th>
                    <th className="px-3 py-2 font-normal">Canal</th>
                    <th className="px-3 py-2 font-normal">Accès</th>
                  </tr>
                </thead>
                <tbody>
                  {adapter.networks.map((network) => (
                    <tr key={`${network.ssid}-${network.bssid ?? "ssid"}`} className={`border-t border-line ${network.connected ? "bg-signal-dim" : ""}`}>
                      <td className="px-3 py-2">
                        {network.ssid}
                        {network.connected ? <span className="ml-2 text-xs text-signal">Connecté</span> : null}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-muted">{network.bssid ?? "—"}</td>
                      <td className="px-3 py-2">
                        <Signal rssi={network.rssiDbm} quality={network.quality} />
                      </td>
                      <td className="px-3 py-2 font-mono text-muted">
                        {network.channel == null ? "—" : `${network.channel}${network.frequencyMhz ? ` · ${band(network.frequencyMhz)}` : ""}`}
                      </td>
                      <td className="px-3 py-2 text-muted">{network.secured ? "Chiffré" : "Ouvert"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted">Aucun réseau visible.</p>
          )}
        </div>
      ))}
      {!report && !error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-muted">
          <Wifi className="size-6 text-signal" aria-hidden="true" />
          <p className="text-sm">{busy ? "Recherche des réseaux…" : "La sonde se lance à l’ouverture de l’onglet."}</p>
        </div>
      ) : null}
    </section>
  );
}

function Signal({ rssi, quality }: { rssi: number; quality: number }) {
  const level = Math.max(0, Math.min(100, quality));
  const color = signalColor(level);
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-line">
        <div className="h-full" style={{ width: `${level}%`, backgroundColor: color }} />
      </div>
      <span className="font-mono text-xs" style={{ color }}>
        {rssi} dBm · {quality} %
      </span>
    </div>
  );
}

function signalColor(quality: number): string {
  const stops = [
    { at: 0, color: [225, 90, 74] },
    { at: 30, color: [224, 122, 42] },
    { at: 55, color: [224, 177, 90] },
    { at: 80, color: [126, 184, 72] },
    { at: 100, color: [52, 176, 104] },
  ];
  const next = stops.findIndex((stop) => stop.at >= quality);
  const to = stops[Math.max(next, 1)];
  const from = stops[Math.max(next - 1, 0)];
  const span = to.at - from.at || 1;
  const mix = (quality - from.at) / span;
  const channel = (index: number) => Math.round(from.color[index] + (to.color[index] - from.color[index]) * mix);
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
}

function band(mhz: number): string {
  if (mhz < 3000) return "2,4 GHz";
  if (mhz < 5900) return "5 GHz";
  return "6 GHz";
}
