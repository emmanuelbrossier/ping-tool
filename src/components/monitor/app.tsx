import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Pause, Play, Plus, Radio, Route, Trash2 } from "lucide-react";
import { PROBE_LIMIT } from "@/lib/hosts";
import { useMonitor, type Target } from "@/lib/monitor-store";
import { formatMs, formatPct, summarize } from "@/lib/stats";
import { useProbes } from "@/lib/use-probes";
import { LossReport } from "./report";
import { TimelineChart } from "./timeline";

const INTERVALS = [
  { label: "1 s", value: 1000 },
  { label: "2 s", value: 2000 },
  { label: "5 s", value: 5000 },
];

const WINDOWS = [
  { label: "5 min", value: 5 * 60 * 1000 },
  { label: "10 min", value: 10 * 60 * 1000 },
  { label: "30 min", value: 30 * 60 * 1000 },
  { label: "1 h", value: 60 * 60 * 1000 },
  { label: "2 h", value: 2 * 60 * 60 * 1000 },
];

const MIN_FOCUS_MS = 60 * 1000;
const MAX_FOCUS_MS = 24 * 60 * 60 * 1000;

const PRESETS = [
  { host: "1.1.1.1", label: "Cloudflare" },
  { host: "8.8.8.8", label: "Google DNS" },
  { host: "google.com", label: "Google" },
  { host: "github.com", label: "GitHub" },
];

function methodLabel(target: Target): string {
  if (!target.method) return "en attente";
  if (target.method === "icmp") return "ICMP";
  return target.port ? `TCP ${target.port}` : "TCP";
}

function Sparkline({ target }: { target: Target }) {
  const samples = target.samples.slice(-36);
  if (samples.length < 2) return <div className="h-8" />;
  const max = Math.max(1, ...samples.map((sample) => sample.rttMs ?? 0));
  const width = 140;
  const height = 32;
  const path = samples
    .map((sample, index) => {
      const x = (index / (samples.length - 1)) * width;
      const y =
        sample.loss || sample.rttMs == null ? height - 1 : height - 2 - (sample.rttMs / max) * (height - 4);
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="mt-2 h-8 w-full" aria-hidden="true">
      <path d={path} fill="none" stroke="var(--color-signal)" strokeWidth="1.5" />
    </svg>
  );
}

export function MonitorApp() {
  const { probe, discover } = useProbes();
  const targets = useMonitor((state) => state.targets);
  const selectedId = useMonitor((state) => state.selectedId);
  const intervalMs = useMonitor((state) => state.intervalMs);
  const focusMs = useMonitor((state) => state.focusMs);
  const capacity = useMonitor((state) => state.capacity);
  const setCapacity = useMonitor((state) => state.setCapacity);
  const addTarget = useMonitor((state) => state.addTarget);
  const removeTarget = useMonitor((state) => state.removeTarget);
  const toggle = useMonitor((state) => state.toggle);
  const select = useMonitor((state) => state.select);
  const setIntervalMs = useMonitor((state) => state.setIntervalMs);
  const setFocusMs = useMonitor((state) => state.setFocusMs);
  const [draft, setDraft] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [customUnit, setCustomUnit] = useState<"min" | "h">("min");
  const discovering = useRef(0);
  const [theme, setThemeState] = useState<"dark" | "light">("dark");

  useLayoutEffect(() => {
    const saved = window.localStorage.getItem("tracegrid.theme") === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = saved;
    setThemeState(saved);
  }, []);

  function setTheme(next: "dark" | "light") {
    document.documentElement.dataset.theme = next;
    window.localStorage.setItem("tracegrid.theme", next);
    setThemeState(next);
  }

  useEffect(() => {
    useMonitor.getState().hydrate();
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      if (!alive) return;
      const running = useMonitor.getState().targets.filter((target) => target.running);
      const started = Date.now();
      if (running.length) {
        try {
          const hosts = running.map((target) => target.host);
          const results = [];
          for (let index = 0; index < hosts.length; index += 20) {
            const part = await probe(hosts.slice(index, index + 20));
            results.push(...part);
          }
          if (alive) useMonitor.getState().applyProbes(results);
        } catch {
          /* next tick retries */
        }
      }
      if (!alive) return;
      const wait = Math.max(250, useMonitor.getState().intervalMs - (Date.now() - started));
      timer = setTimeout(loop, wait);
    };
    void loop();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [probe]);

  const hostKey = targets.map((target) => `${target.host}:${target.running ? 1 : 0}`).join("|");

  useEffect(() => {
    let alive = true;
    const run = async () => {
      const ticket = discovering.current + 1;
      discovering.current = ticket;
      const hosts = useMonitor
        .getState()
        .targets.filter((target) => target.running)
        .map((target) => target.host);
      if (!hosts.length) return;
      try {
        const paths = [];
        for (let index = 0; index < hosts.length; index += 20) {
          const part = await discover(hosts.slice(index, index + 20));
          paths.push(...part);
        }
        if (alive && discovering.current === ticket) useMonitor.getState().applyPaths(paths);
      } catch {
        /* path is optional */
      }
    };
    void run();
    const id = setInterval(run, 30000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [discover, hostKey]);

  const customFocus = !WINDOWS.some((item) => item.value === focusMs);
  const customAmount = customUnit === "h" ? Math.max(1, Math.round(focusMs / (60 * 60 * 1000))) : Math.max(1, Math.round(focusMs / (60 * 1000)));

  function applyCustom(amount: number, unit: "min" | "h") {
    if (!Number.isFinite(amount) || amount <= 0) return;
    const ms = unit === "h" ? amount * 60 * 60 * 1000 : amount * 60 * 1000;
    setFocusMs(Math.min(MAX_FOCUS_MS, Math.max(MIN_FOCUS_MS, Math.round(ms))));
  }

  const selected = targets.find((target) => target.id === selectedId) ?? null;
  const summary = selected ? summarize(selected.samples, focusMs) : null;

  function submit(host: string) {
    const error = addTarget(host);
    setFormError(error);
    if (!error) setDraft("");
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col gap-4 p-4 lg:p-6">
      <header className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-signal">
              <svg className="size-5 shrink-0" viewBox="0 0 64 64" aria-hidden="true">
                <rect x="27" y="33" width="10" height="22" rx="3" fill="#d6b06e" />
                <ellipse cx="30" cy="24" rx="20" ry="19" fill="#e24e42" />
                <circle cx="48" cy="49" r="8" fill="#ece4d6" />
              </svg>
              <p className="font-mono text-xs tracking-widest uppercase">Pingouille</p>
            </div>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">Latence et pertes</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted">
              {import.meta.env.VITE_DESKTOP === "1"
                ? `Jusqu’à ${PROBE_LIMIT} cibles, mesurées depuis ce PC. Ping ICMP et tracert sont utilisés dès qu’ils sont disponibles.`
                : `Le nombre de cibles se règle ici, jusqu’à ${PROBE_LIMIT}. Les mesures partent du serveur de l’application. Le traceroute s’active là où il est installé.`}
            </p>
            {import.meta.env.VITE_DESKTOP === "1" ? null : (
              <a href="/telecharger" className="mt-2 inline-flex text-sm text-signal underline">
                Télécharger le programme Windows
              </a>
            )}
          </div>
          <fieldset className="shrink-0">
            <legend className="sr-only">Thème</legend>
            <div className="flex rounded-full border border-line p-1">
              <button type="button" onClick={() => setTheme("dark")} className={segment(theme === "dark")}>
                Foncé
              </button>
              <button type="button" onClick={() => setTheme("light")} className={segment(theme === "light")}>
                Clair
              </button>
            </div>
          </fieldset>
        </div>

        <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-[auto_minmax(0,1fr)_12rem]">
          <fieldset className="rounded-xl border border-line bg-surface p-3">
            <legend className="px-1 text-xs text-muted">Intervalle</legend>
            <div className="flex flex-wrap gap-2">
              {INTERVALS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setIntervalMs(item.value)}
                  className={chip(intervalMs === item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="min-w-0 rounded-xl border border-line bg-surface p-3">
            <legend className="px-1 text-xs text-muted">Fenêtre affichée</legend>
            <div className="flex flex-wrap gap-2">
              {WINDOWS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => setFocusMs(item.value)}
                  className={chip(focusMs === item.value)}
                >
                  {item.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  if (!customFocus) applyCustom(15, "min");
                }}
                className={chip(customFocus)}
              >
                Personnalisée
              </button>
              {customFocus ? (
                <label className="flex h-11 items-center gap-2 rounded-full border border-line px-3 text-sm">
                  <input
                    type="number"
                    min={1}
                    max={customUnit === "h" ? 24 : 1440}
                    value={customAmount}
                    aria-label="Durée personnalisée"
                    onChange={(event) => applyCustom(Number(event.target.value), customUnit)}
                    className="w-14 bg-transparent font-mono text-fg outline-none"
                  />
                  <select
                    value={customUnit}
                    aria-label="Unité de durée"
                    onChange={(event) => {
                      const unit = event.target.value === "h" ? "h" : "min";
                      setCustomUnit(unit);
                      const amount =
                        unit === "h"
                          ? Math.max(1, Math.round(focusMs / (60 * 60 * 1000)))
                          : Math.max(1, Math.round(focusMs / (60 * 1000)));
                      applyCustom(amount, unit);
                    }}
                    className="bg-transparent text-fg outline-none"
                  >
                    <option value="min">min</option>
                    <option value="h">h</option>
                  </select>
                </label>
              ) : null}
            </div>
          </fieldset>

          <fieldset className="rounded-xl border border-line bg-surface p-3">
            <legend className="px-1 text-xs text-muted">Nombre de cibles</legend>
            <label className="flex h-11 items-center gap-2 rounded-full border border-line px-3 text-sm">
              <input
                type="number"
                min={1}
                max={PROBE_LIMIT}
                value={capacity}
                aria-label="Nombre de cibles"
                onChange={(event) => setCapacity(Number(event.target.value))}
                className="w-14 bg-transparent font-mono text-fg outline-none"
              />
              <span className="text-muted">/ {PROBE_LIMIT}</span>
            </label>
          </fieldset>
        </div>
      </header>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <aside className="flex w-full shrink-0 flex-col gap-3 lg:w-80">
          <form
            className="flex flex-col gap-2 sm:flex-row lg:flex-col xl:flex-row"
            onSubmit={(event) => {
              event.preventDefault();
              submit(draft);
            }}
          >
            <label className="sr-only" htmlFor="target">
              Cible
            </label>
            <input
              id="target"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="exemple.com ou 1.1.1.1"
              className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 text-sm text-fg outline-none placeholder:text-muted focus:border-signal"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
            <button
              type="submit"
              className="inline-flex h-11 items-center justify-center gap-1 rounded-xl bg-signal px-3 text-sm font-medium text-bg"
            >
              <Plus className="size-4" aria-hidden="true" />
              Ajouter
            </button>
          </form>
          {formError ? <p className="text-sm text-loss">{formError}</p> : null}
          <div className="grid grid-cols-2 gap-2">
            {PRESETS.map((preset) => (
              <button
                key={preset.host}
                type="button"
                onClick={() => submit(preset.host)}
                className="h-11 rounded-xl border border-line px-3 text-sm text-muted"
              >
                {preset.label}
              </button>
            ))}
          </div>
          <p className="font-mono text-xs text-muted">
            {targets.length} / {capacity} cibles
            {targets.length > capacity ? " — retirez-en ou augmentez le nombre" : ""}
          </p>
          <ul className="flex flex-col gap-2">
            {targets.map((target) => {
              const card = summarize(target.samples, focusMs);
              const active = target.id === selected?.id;
              return (
                <li key={target.id}>
                  <div
                    className={`rounded-xl border bg-surface p-3 ${active ? "border-signal" : "border-line"}`}
                  >
                    <button type="button" onClick={() => select(target.id)} className="w-full text-left">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-medium">{target.host}</p>
                          <p className="truncate font-mono text-xs text-muted">
                            {target.ip ?? "résolution…"} · {methodLabel(target)}
                          </p>
                        </div>
                        <span
                          className={`mt-1 size-2.5 shrink-0 rounded-full ${
                            !target.running ? "bg-muted" : card.curLoss ? "bg-loss" : "bg-signal"
                          }`}
                        />
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-sm">
                        <span>{card.cur != null ? `${formatMs(card.cur)} ms` : card.curLoss ? "perte" : "—"}</span>
                        <span className="text-right text-loss">{formatPct(card.lossPct)}</span>
                      </div>
                      <Sparkline target={target} />
                      {target.error ? <p className="mt-1 text-xs text-loss">{target.error}</p> : null}
                    </button>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={() => toggle(target.id)}
                        className="inline-flex h-11 flex-1 items-center justify-center gap-1 rounded-lg border border-line text-sm"
                      >
                        {target.running ? <Pause className="size-4" /> : <Play className="size-4" />}
                        {target.running ? "Pause" : "Reprendre"}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeTarget(target.id)}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-line text-muted"
                        aria-label={`Retirer ${target.host}`}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </aside>

        <section className="min-w-0 flex-1">
          {!selected || !summary ? (
            <div className="flex min-h-56 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line px-4 text-center sm:min-h-80">
              <Radio className="size-6 text-signal" aria-hidden="true" />
              <p className="font-medium">Aucune cible sélectionnée</p>
              <p className="max-w-sm text-sm text-muted">
                Ajoutez une adresse pour lancer le suivi de latence et de pertes.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="rounded-xl border border-line bg-surface p-4">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-semibold">{selected.host}</h2>
                    <p className="font-mono text-xs text-muted">
                      {selected.ip ?? "—"} · sonde {methodLabel(selected)}
                      {selected.running ? "" : " · en pause"}
                    </p>
                  </div>
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  <Stat label="Actuelle" value={summary.curLoss ? "perte" : formatMs(summary.cur)} unit={summary.curLoss ? "" : "ms"} />
                  <Stat label="Moyenne" value={formatMs(summary.avg)} unit="ms" />
                  <Stat label="Min" value={formatMs(summary.min)} unit="ms" />
                  <Stat label="Max" value={formatMs(summary.max)} unit="ms" />
                  <Stat label="Pertes" value={formatPct(summary.lossPct)} warn={(summary.lossPct ?? 0) > 0} />
                  <Stat label="Gigue" value={formatMs(summary.jitter)} unit="ms" />
                </dl>
              </div>

              <div className="rounded-xl border border-line bg-surface p-4">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <h3 className="text-sm font-medium">Chronologie</h3>
                  <p className="flex items-center gap-3 font-mono text-xs text-muted">
                    <span className="text-signal">latence</span>
                    <span className="text-loss">perte</span>
                  </p>
                </div>
                <TimelineChart samples={summary.windowed} />
              </div>

              <div className="rounded-xl border border-line bg-surface p-4">
                <div className="mb-3 flex items-center gap-2">
                  <Route className="size-4 text-signal" aria-hidden="true" />
                  <h3 className="text-sm font-medium">Chemin</h3>
                  <span className="font-mono text-xs text-muted">
                    {selected.pathMode === "traceroute"
                      ? "traceroute, rafraîchi toutes les 30 s"
                      : "destination uniquement"}
                  </span>
                </div>
                {selected.pathError ? <p className="mb-3 text-sm text-warn">{selected.pathError}</p> : null}
                <HopTable target={selected} summaryLoss={summary.lossPct} summaryAvg={summary.avg} summaryCur={summary.cur} />
              </div>
            </div>
          )}
        </section>
      </div>
      {targets.length ? <LossReport targets={targets} focusMs={focusMs} intervalMs={intervalMs} /> : null}
    </main>
  );
}

function chip(active: boolean): string {
  return `h-11 rounded-full border px-3 text-sm ${
    active ? "border-signal bg-signal-dim text-signal" : "border-line bg-bg text-muted"
  }`;
}

function segment(active: boolean): string {
  return `h-9 rounded-full px-3 text-sm ${active ? "bg-signal-dim text-signal" : "text-muted"}`;
}

function Stat({
  label,
  value,
  unit,
  warn,
}: {
  label: string;
  value: string;
  unit?: string;
  warn?: boolean;
}) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`font-mono text-lg ${warn ? "text-loss" : "text-fg"}`}>
        {value}
        {unit && value !== "—" ? <span className="ml-1 text-xs text-muted">{unit}</span> : null}
      </dd>
    </div>
  );
}

function HopTable({
  target,
  summaryLoss,
  summaryAvg,
  summaryCur,
}: {
  target: Target;
  summaryLoss: number | null;
  summaryAvg: number | null;
  summaryCur: number | null;
}) {
  const hops = target.hops.length
    ? target.hops
    : target.ip
      ? [{ hop: 1, ip: target.ip, name: target.host, rttMs: summaryCur, loss: false }]
      : [];
  if (!hops.length) {
    return <p className="text-sm text-muted">Cartographie en cours…</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-xl text-left text-sm">
        <thead className="font-mono text-xs text-muted">
          <tr>
            <th className="py-2 pr-3 font-normal">Saut</th>
            <th className="py-2 pr-3 font-normal">Adresse</th>
            <th className="py-2 pr-3 font-normal">Nom</th>
            <th className="py-2 pr-3 font-normal">RTT</th>
            <th className="py-2 font-normal">Pertes</th>
          </tr>
        </thead>
        <tbody>
          {hops.map((hop) => {
            const isDest = hop.hop === hops[hops.length - 1].hop && target.pathMode !== "traceroute";
            const rtt = isDest ? summaryCur : hop.rttMs;
            return (
              <tr key={hop.hop} className="border-t border-line">
                <td className="py-2 pr-3 font-mono">{hop.hop}</td>
                <td className="py-2 pr-3 font-mono">{hop.ip}</td>
                <td className="py-2 pr-3">{hop.name}</td>
                <td className={`py-2 pr-3 font-mono ${hop.loss ? "text-loss" : ""}`}>
                  {hop.loss ? "perte" : `${formatMs(isDest && summaryAvg != null ? summaryAvg : rtt)} ms`}
                </td>
                <td className="py-2 font-mono text-loss">
                  {isDest ? formatPct(summaryLoss) : hop.loss ? "oui" : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
