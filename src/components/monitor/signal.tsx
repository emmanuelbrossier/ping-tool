import { useEffect, useRef, useState } from "react";
import { Pause, Play, Wifi } from "lucide-react";
import type { LiveLink } from "@/lib/probe-types";
import { useProbes } from "@/lib/use-probes";

const KEEP = 180;

type Sample = { quality: number; rssi: number };

export function SignalPanel({ active }: { active: boolean }) {
  const { wifiLive } = useProbes();
  const [links, setLinks] = useState<LiveLink[] | null>(null);
  const [history, setHistory] = useState<Record<string, Sample[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(true);
  const flying = useRef(false);

  async function refresh() {
    if (flying.current) return;
    flying.current = true;
    try {
      const report = await wifiLive();
      setLinks(report.links);
      setHistory((current) => {
        const next = { ...current };
        for (const link of report.links) {
          if (!link.connected) continue;
          const key = link.name;
          const previous = next[key] ?? [];
          next[key] = [...previous, { quality: link.quality, rssi: link.rssiDbm }].slice(-KEEP);
        }
        return next;
      });
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : typeof caught === "string" ? caught : "Lecture du signal impossible.");
    } finally {
      flying.current = false;
    }
  }

  useEffect(() => {
    if (!active || !running) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1000);
    return () => window.clearInterval(timer);
  }, [active, running]);

  const connected = links?.filter((link) => link.connected) ?? [];

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] tracking-widest text-muted">SIGNAL</p>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Réseau auquel ce poste est connecté, relu chaque seconde. −50 dBm vaut 100 %, −100 dBm vaut 0 %.
          </p>
        </div>
        <button type="button" onClick={() => setRunning((value) => !value)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-sm">
          {running ? <Pause className="size-3.5" aria-hidden="true" /> : <Play className="size-3.5" aria-hidden="true" />}
          {running ? "Pause" : "Suivre"}
        </button>
      </div>
      {error ? <p className="text-sm text-loss">{error}</p> : null}
      {links && connected.length === 0 ? <p className="text-sm text-muted">Aucune connexion Wi-Fi.</p> : null}
      {connected.map((link) => (
        <LinkCard key={link.name} link={link} samples={history[link.name] ?? []} />
      ))}
      {!links && !error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-muted">
          <Wifi className="size-6 text-signal" aria-hidden="true" />
          <p className="text-sm">Lecture du signal.</p>
        </div>
      ) : null}
    </section>
  );
}

function LinkCard({ link, samples }: { link: LiveLink; samples: Sample[] }) {
  const color = signalColor(link.quality);
  const place = [link.band, link.channel ? `canal ${link.channel}` : ""].filter(Boolean).join(" · ");
  return (
    <article className="rounded-xl border border-line bg-surface p-4">
      <p className="text-xs text-muted">{link.name}</p>
      <div className="mt-1 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xl font-semibold">{link.ssid}</p>
          <p className="font-mono text-sm text-muted">{link.bssid || "—"}</p>
          {place ? <p className="mt-1 text-sm text-muted">{place}</p> : null}
        </div>
        <p className="font-mono text-3xl font-semibold tabular-nums" style={{ color }}>
          {link.rssiDbm} <span className="text-base font-medium">dBm</span>
          <span className="ml-3 text-xl">{link.quality} %</span>
        </p>
      </div>
      <div className="mt-4 h-3 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full" style={{ width: `${link.quality}%`, backgroundColor: color }} />
      </div>
      <Trace samples={samples} color={color} />
      {link.rxMbps != null || link.txMbps != null ? (
        <p className="mt-3 text-sm text-muted">
          Réception {link.rxMbps ?? "—"} Mbit/s · émission {link.txMbps ?? "—"} Mbit/s
        </p>
      ) : null}
      <p className="mt-1 text-xs text-muted">Les trois dernières minutes. Un creux est une baisse de signal.</p>
    </article>
  );
}

function Trace({ samples, color }: { samples: Sample[]; color: string }) {
  const width = 640;
  const height = 120;
  if (samples.length < 2) {
    return <p className="mt-4 text-sm text-muted">La courbe apparaît après quelques secondes.</p>;
  }
  const step = width / (KEEP - 1);
  const start = KEEP - samples.length;
  const points = samples
    .map((sample, index) => {
      const x = (start + index) * step;
      const y = height - (Math.max(0, Math.min(100, sample.quality)) / 100) * (height - 8) - 4;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const area = `${start * step},${height} ${points} ${(start + samples.length - 1) * step},${height}`;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="mt-4 h-32 w-full" role="img" aria-label="Signal des trois dernières minutes">
      {[25, 50, 75].map((mark) => (
        <line key={mark} x1="0" x2={width} y1={height - (mark / 100) * (height - 8) - 4} y2={height - (mark / 100) * (height - 8) - 4} stroke="var(--tg-line)" strokeDasharray="3 4" />
      ))}
      <polygon points={area} fill={color} opacity="0.18" />
      <polyline points={points} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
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
