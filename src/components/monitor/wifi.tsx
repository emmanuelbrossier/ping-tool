import { useEffect, useRef, useState } from "react";
import { Pause, Play, RefreshCw, Wifi } from "lucide-react";
import type { WifiReport } from "@/lib/probe-types";
import { useProbes } from "@/lib/use-probes";
import { useI18n } from "@/lib/i18n";

type Translate = (fr: string, en: string) => string;

export function WifiPanel({ active }: { active: boolean }) {
  const { wifiScan } = useProbes();
  const { t, msg } = useI18n();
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
      setError(caught instanceof Error && caught.message ? msg(caught.message) : typeof caught === "string" ? msg(caught) : t("Lecture Wi-Fi impossible.", "Could not read Wi-Fi."));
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
          <p className="text-[11px] tracking-widest text-muted">{t("SCAN WI-FI", "WI-FI SCAN")}</p>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            {t("Réseaux visibles, signal en dBm et en %. −50 dBm vaut 100 %, −100 dBm vaut 0 %. L’adresse MAC est celle de la borne.", "Visible networks, signal in dBm and %. −50 dBm is 100%, −100 dBm is 0%. The MAC address is the access point's.")}
          </p>
        </div>
        <button type="button" onClick={() => setFollow((value) => !value)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-sm">
          {follow ? <Pause className="size-3.5" aria-hidden="true" /> : <Play className="size-3.5" aria-hidden="true" />}
          {follow ? "Pause" : t("Suivre", "Watch")}
        </button>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={busy}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-signal px-3 text-sm font-medium text-bg disabled:opacity-60"
        >
          <RefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
          {busy ? t("Recherche…", "Searching…") : t("Actualiser", "Refresh")}
        </button>
      </div>
      {error ? <p className="text-sm text-loss">{error}</p> : null}
      {report?.limited ? (
        <p className="text-sm text-muted">
          {t("Windows masque les adresses MAC des autres bornes. Active la localisation, puis autorise les applications de bureau, pour les voir toutes.", "Windows hides the MAC addresses of other access points. Turn on location, then allow desktop apps, to see them all.")}
        </p>
      ) : null}
      {report && report.adapters.length === 0 ? <p className="text-sm text-muted">{t("Aucune carte Wi-Fi.", "No Wi-Fi adapter.")}</p> : null}
      {report?.adapters.map((adapter) => (
        <div key={adapter.name} className="flex flex-col gap-3">
          <p className="text-sm text-muted">{adapter.name}</p>
          {adapter.connected ? (
            <div className="rounded-xl border border-signal bg-signal-dim px-4 py-3">
              <p className="text-xs text-signal">{t("Borne connectée", "Connected access point")}</p>
              <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-base font-semibold">{adapter.connected.ssid}</p>
                  <p className="font-mono text-sm text-muted">{adapter.connected.bssid}</p>
                </div>
                <Signal rssi={adapter.connected.rssiDbm} quality={adapter.connected.quality} />
              </div>
              {adapter.connected.rxMbps != null || adapter.connected.txMbps != null ? (
                <p className="mt-2 text-xs text-muted">
                  {t(`Réception ${adapter.connected.rxMbps ?? "—"} Mbit/s · émission ${adapter.connected.txMbps ?? "—"} Mbit/s`, `Receive ${adapter.connected.rxMbps ?? "—"} Mbit/s · transmit ${adapter.connected.txMbps ?? "—"} Mbit/s`)}
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted">{t("Aucune borne connectée sur cette carte.", "No access point is connected on this adapter.")}</p>
          )}
          {adapter.networks.length ? (
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead className="font-mono text-xs text-muted">
                  <tr>
                    <th className="px-3 py-2 font-normal">{t("Réseau", "Network")}</th>
                    <th className="px-3 py-2 font-normal">{t("Borne", "Access point")}</th>
                    <th className="px-3 py-2 font-normal">{t("Signal", "Signal")}</th>
                    <th className="px-3 py-2 font-normal">{t("Canal", "Channel")}</th>
                    <th className="px-3 py-2 font-normal">{t("Accès", "Access")}</th>
                  </tr>
                </thead>
                <tbody>
                  {adapter.networks.map((network) => (
                    <tr key={`${network.ssid}-${network.bssid ?? "ssid"}`} className={`border-t border-line ${network.connected ? "bg-signal-dim" : ""}`}>
                      <td className="px-3 py-2">
                        {network.ssid}
                        {network.connected ? <span className="ml-2 text-xs text-signal">{t("Connecté", "Connected")}</span> : null}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-muted">{network.bssid ?? "—"}</td>
                      <td className="px-3 py-2">
                        <Signal rssi={network.rssiDbm} quality={network.quality} />
                      </td>
                      <td className="px-3 py-2 font-mono text-muted">
                        {network.channel == null ? "—" : `${network.channel}${network.frequencyMhz ? ` · ${band(network.frequencyMhz, t)}` : ""}`}
                      </td>
                      <td className="px-3 py-2 text-muted">{network.secured ? t("Chiffré", "Encrypted") : t("Ouvert", "Open")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted">{t("Aucun réseau visible.", "No visible network.")}</p>
          )}
        </div>
      ))}
      {!report && !error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-muted">
          <Wifi className="size-6 text-signal" aria-hidden="true" />
          <p className="text-sm">{busy ? t("Recherche des réseaux…", "Searching for networks…") : t("La sonde se lance à l’ouverture de l’onglet.", "The scan starts when the tab opens.")}</p>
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

function band(mhz: number, t: Translate): string {
  if (mhz < 3000) return t("2,4 GHz", "2.4 GHz");
  if (mhz < 5900) return "5 GHz";
  return "6 GHz";
}
