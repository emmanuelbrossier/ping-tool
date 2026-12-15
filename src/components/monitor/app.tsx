import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, Download, Pause, Play, Plus, Radio, Route, Trash2 } from "lucide-react";
import { PROBE_LIMIT } from "@/lib/hosts";
import { downloadText, exportNames, timelineHtml } from "@/lib/export-report";
import { lossIncidents, interpret, alignBuckets, type Series } from "@/lib/correlation";
import { useMonitor, type Target } from "@/lib/monitor-store";
import { formatMs, formatPct, summarize } from "@/lib/stats";
import { useProbes } from "@/lib/use-probes";
import { LossReport } from "./report";
import { TimelineChart } from "./timeline";

const INTERVALS: { label: string; value: number; hint?: string; warn?: boolean }[] = [
  { label: "50 ms", value: 50, warn: true },
  { label: "100 ms", value: 100, hint: "par défaut" },
  { label: "250 ms", value: 250 },
  { label: "500 ms", value: 500 },
  { label: "1 s", value: 1000 },
  { label: "2 s", value: 2000 },
  { label: "5 s", value: 5000 },
];

const RATE_WARNING =
  "Certains équipements limitent les réponses à cette cadence : les pertes affichées peuvent augmenter.";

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

function focusCaption(ms: number): string {
  const known = WINDOWS.find((item) => item.value === ms);
  if (known) return `sur ${known.label}`;
  if (ms >= 60 * 60 * 1000) return `sur ${Math.round(ms / (60 * 60 * 1000))} h`;
  return `sur ${Math.max(1, Math.round(ms / (60 * 1000)))} min`;
}

function ageCaption(target: Target): string {
  const last = target.samples.at(-1);
  if (!last) return "en attente";
  const seconds = Math.max(0, (Date.now() - last.t) / 1000);
  if (seconds < 1) return "à l’instant";
  return `il y a ${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s`;
}

function Sparkline({ target }: { target: Target }) {
  const samples = target.samples.slice(-28);
  if (samples.length < 2) return <span className="inline-block h-6 w-16" />;
  const max = Math.max(1, ...samples.map((sample) => sample.rttMs ?? 0));
  const width = 72;
  const height = 22;
  const path = samples
    .map((sample, index) => {
      const x = (index / (samples.length - 1)) * width;
      const y = sample.loss || sample.rttMs == null ? height - 1 : height - 2 - (sample.rttMs / max) * (height - 4);
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
  const loss = samples.at(-1)?.loss;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-6 w-16 shrink-0" aria-hidden="true">
      <path d={path} fill="none" stroke={loss ? "var(--color-loss)" : "var(--color-signal)"} strokeWidth="1.5" />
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
  const [view, setView] = useState<"detail" | "compare">("detail");
  const [retracing, setRetracing] = useState(false);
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
      const wait = Math.max(0, useMonitor.getState().intervalMs - (Date.now() - started));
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
  const customAmount =
    customUnit === "h" ? Math.max(1, Math.round(focusMs / (60 * 60 * 1000))) : Math.max(1, Math.round(focusMs / (60 * 1000)));

  function applyCustom(amount: number, unit: "min" | "h") {
    if (!Number.isFinite(amount) || amount <= 0) return;
    const ms = unit === "h" ? amount * 60 * 60 * 1000 : amount * 60 * 1000;
    setFocusMs(Math.min(MAX_FOCUS_MS, Math.max(MIN_FOCUS_MS, Math.round(ms))));
  }

  const selected = targets.find((target) => target.id === selectedId) ?? null;
  const summary = selected ? summarize(selected.samples, focusMs) : null;
  const anyRunning = targets.some((target) => target.running);

  function submit(host: string) {
    const error = addTarget(host);
    setFormError(error);
    if (!error) {
      setDraft("");
      setView("detail");
    }
  }

  function setRunning(running: boolean) {
    for (const target of useMonitor.getState().targets) {
      if (target.running !== running) useMonitor.getState().toggle(target.id);
    }
  }

  async function retrace() {
    if (!selected) return;
    setRetracing(true);
    try {
      const paths = await discover([selected.host]);
      useMonitor.getState().applyPaths(paths);
    } catch {
      /* path is optional */
    } finally {
      setRetracing(false);
    }
  }

  function exportView() {
    const chosen = view === "compare" ? targets.filter((target) => target.inReport) : selected ? [selected] : targets;
    const list = chosen.length ? chosen : targets;
    const series: Series[] = list.map((target) => ({ host: target.host, samples: target.samples }));
    const buckets = alignBuckets(series, focusMs, intervalMs);
    const incidents = lossIncidents(buckets, intervalMs);
    const names = exportNames();
    const light = document.documentElement.dataset.theme === "light";
    downloadText(names.html, "text/html;charset=utf-8", timelineHtml(series, focusMs, intervalMs, incidents, interpret(incidents), Date.now(), light));
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <svg className="size-5 shrink-0" viewBox="0 0 64 64" aria-hidden="true">
            <rect x="27" y="33" width="10" height="22" rx="3" fill="#d6b06e" />
            <ellipse cx="30" cy="24" rx="20" ry="19" fill="#e24e42" />
            <circle cx="48" cy="49" r="8" fill="#ece4d6" />
          </svg>
          <p className="text-sm font-semibold tracking-tight">Pingouille</p>
        </div>
        <p className="inline-flex items-center gap-2 rounded-full border border-line px-2.5 py-1 text-xs text-muted">
          <span className={`size-1.5 rounded-full ${anyRunning ? "bg-signal" : "bg-muted"}`} />
          {import.meta.env.VITE_DESKTOP === "1" ? "Mesures depuis ce poste" : "Mesures depuis le serveur"}
        </p>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <IntervalPicker value={intervalMs} onChange={setIntervalMs} />
          <button
            type="button"
            onClick={() => setRunning(!anyRunning)}
            disabled={!targets.length}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs disabled:opacity-40"
          >
            {anyRunning ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
            {anyRunning ? "Tout suspendre" : "Tout reprendre"}
          </button>
          <div className="flex rounded-lg border border-line p-0.5" role="group" aria-label="Thème">
            <button type="button" onClick={() => setTheme("dark")} className={segment(theme === "dark")}>
              Foncé
            </button>
            <button type="button" onClick={() => setTheme("light")} className={segment(theme === "light")}>
              Clair
            </button>
          </div>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <form
          className="flex min-w-0 flex-1 basis-full gap-2 sm:basis-auto sm:flex-none"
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
            placeholder="Nom, IPv4 ou IPv6…"
            className="h-9 w-full min-w-0 rounded-lg border border-line bg-surface px-3 text-sm text-fg outline-none placeholder:text-muted focus:border-signal sm:w-56"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          <button
            type="submit"
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-signal px-3 text-sm font-medium text-bg"
          >
            <Plus className="size-4" aria-hidden="true" />
            Ajouter
          </button>
        </form>
        <div className="flex rounded-lg border border-line p-0.5" role="tablist" aria-label="Vue">
          <button type="button" role="tab" aria-selected={view === "detail"} onClick={() => setView("detail")} className={segment(view === "detail")}>
            Détail
          </button>
          <button type="button" role="tab" aria-selected={view === "compare"} onClick={() => setView("compare")} className={segment(view === "compare")}>
            Comparer
          </button>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 lg:ml-auto">
          <span className="px-1 text-xs text-muted">Période</span>
          {WINDOWS.map((item) => (
            <button key={item.label} type="button" onClick={() => setFocusMs(item.value)} className={toolbarChip(focusMs === item.value)}>
              {item.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              if (!customFocus) applyCustom(15, "min");
            }}
            className={toolbarChip(customFocus)}
          >
            Personnalisée
          </button>
          {customFocus ? (
            <label className="flex h-8 items-center gap-1 rounded-lg border border-line px-2 text-xs">
              <input
                type="number"
                min={1}
                max={customUnit === "h" ? 24 : 1440}
                value={customAmount}
                aria-label="Durée personnalisée"
                onChange={(event) => applyCustom(Number(event.target.value), customUnit)}
                className="w-12 bg-transparent font-mono text-fg outline-none"
              />
              <select
                value={customUnit}
                aria-label="Unité de durée"
                onChange={(event) => {
                  const unit = event.target.value === "h" ? "h" : "min";
                  setCustomUnit(unit);
                  const amount =
                    unit === "h" ? Math.max(1, Math.round(focusMs / (60 * 60 * 1000))) : Math.max(1, Math.round(focusMs / (60 * 1000)));
                  applyCustom(amount, unit);
                }}
                className="bg-transparent text-fg outline-none"
              >
                <option value="min">min</option>
                <option value="h">h</option>
              </select>
            </label>
          ) : null}
          <button
            type="button"
            onClick={exportView}
            disabled={!targets.length}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs disabled:opacity-40"
          >
            <Download className="size-3.5" aria-hidden="true" />
            Exporter
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-4 py-2">
        {PRESETS.map((preset) => (
          <button
            key={preset.host}
            type="button"
            onClick={() => submit(preset.host)}
            className="h-7 rounded-full border border-line px-2.5 text-xs text-muted"
          >
            + {preset.label}
          </button>
        ))}
        {import.meta.env.VITE_DESKTOP === "1" ? null : (
          <a href="/telecharger" className="ml-auto text-xs text-muted underline">
            Programme Windows
          </a>
        )}
      </div>
      {formError ? <p className="px-4 pb-2 text-sm text-loss">{formError}</p> : null}

      <div className="grid min-h-0 flex-1 lg:grid-cols-[19rem_minmax(0,1fr)]">
        <aside className="max-h-80 overflow-y-auto border-b border-line lg:max-h-none lg:overflow-y-auto lg:border-r lg:border-b-0">
          <div className="sticky top-0 flex items-center justify-between bg-bg px-3 py-2">
            <p className="text-[11px] tracking-widest text-muted">CIBLES</p>
            <label className="flex items-center gap-1 font-mono text-xs text-muted">
              {targets.length}
              <span>/</span>
              <input
                type="number"
                min={1}
                max={PROBE_LIMIT}
                value={capacity}
                aria-label="Nombre de cibles"
                onChange={(event) => setCapacity(Number(event.target.value))}
                className="w-10 bg-transparent text-right text-fg outline-none"
              />
            </label>
          </div>
          {targets.length > capacity ? (
            <p className="px-3 pb-2 text-xs text-loss">Retirez des cibles ou augmentez le nombre.</p>
          ) : null}
          <ul>
            {targets.map((target) => {
              const card = summarize(target.samples, focusMs);
              const active = target.id === selected?.id;
              return (
                <li key={target.id}>
                  <button
                    type="button"
                    onClick={() => {
                      select(target.id);
                      setView("detail");
                    }}
                    className={`flex w-full items-center gap-3 border-l-2 px-3 py-2.5 text-left ${
                      active ? "border-signal bg-signal-dim" : "border-transparent hover:bg-surface"
                    }`}
                  >
                    <span
                      className={`size-2 shrink-0 rounded-full ${
                        !target.running ? "bg-muted" : card.curLoss ? "bg-loss" : "bg-signal"
                      }`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{target.host}</span>
                      <span className="block truncate font-mono text-[11px] text-muted">
                        {target.ip ?? "résolution…"}
                        {target.running ? "" : " · en pause"}
                      </span>
                    </span>
                    <Sparkline target={target} />
                    <span className="w-14 shrink-0 text-right">
                      <span className="block font-mono text-xs">
                        {!target.running ? "—" : card.curLoss ? "perte" : card.cur != null ? formatMs(card.cur) : "—"}
                      </span>
                      <span className={`block font-mono text-[11px] ${(card.lossPct ?? 0) > 0 ? "text-loss" : "text-muted"}`}>
                        {formatPct(card.lossPct)}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        <section className="min-w-0 p-4">
          {view === "compare" ? (
            targets.length ? (
              <LossReport targets={targets} focusMs={focusMs} intervalMs={intervalMs} />
            ) : (
              <Empty />
            )
          ) : !selected || !summary ? (
            <Empty />
          ) : (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`size-2 rounded-full ${!selected.running ? "bg-muted" : summary.curLoss ? "bg-loss" : "bg-signal"}`} />
                    <h2 className="truncate text-lg font-semibold">{selected.host}</h2>
                    <span className="rounded-md border border-line px-1.5 py-0.5 font-mono text-[11px] text-muted">
                      {methodLabel(selected)}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-xs text-muted">{selected.ip ?? "—"}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggle(selected.id)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs"
                  >
                    {selected.running ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                    {selected.running ? "Pause" : "Reprendre"}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeTarget(selected.id)}
                    className="inline-flex size-8 items-center justify-center rounded-lg border border-line text-muted"
                    aria-label={`Retirer ${selected.host}`}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
                <Stat label="Actuelle" hint={ageCaption(selected)} value={summary.curLoss ? "perte" : formatMs(summary.cur)} unit={summary.curLoss ? "" : "ms"} hot={summary.curLoss} />
                <Stat label="Moyenne" hint={focusCaption(focusMs)} value={formatMs(summary.avg)} unit="ms" />
                <Stat label="Min" value={formatMs(summary.min)} unit="ms" />
                <Stat label="Max" value={formatMs(summary.max)} unit="ms" />
                <Stat
                  label="Pertes"
                  hint={summary.count ? `${Math.round(((summary.lossPct ?? 0) / 100) * summary.count)} / ${summary.count}` : undefined}
                  value={formatPct(summary.lossPct)}
                  hot={(summary.lossPct ?? 0) > 0}
                />
                <Stat label="Gigue" hint="écart moyen" value={formatMs(summary.jitter)} unit="ms" />
              </dl>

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
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <Route className="size-4 text-signal" aria-hidden="true" />
                  <h3 className="text-sm font-medium">Chemin</h3>
                  <span className="font-mono text-xs text-muted">
                    {selected.pathMode === "traceroute"
                      ? `${selected.hops.length} sauts · rafraîchi toutes les 30 s`
                      : "destination uniquement"}
                  </span>
                  <button
                    type="button"
                    onClick={() => void retrace()}
                    disabled={retracing}
                    className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs disabled:opacity-40"
                  >
                    Retracer
                  </button>
                </div>
                {selected.pathError ? <p className="mb-3 text-sm text-warn">{selected.pathError}</p> : null}
                <HopTable target={selected} summaryLoss={summary.lossPct} summaryCur={summary.cur} />
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function formatInterval(ms: number): string {
  if (ms >= 1000 && ms % 1000 === 0) return `${ms / 1000} s`;
  if (ms > 1000) return `${(ms / 1000).toFixed(1).replace(".", ",")} s`;
  return `${ms} ms`;
}

function parseInterval(raw: string): number | null {
  const text = raw.trim().toLowerCase().replace(/\s+/g, "");
  const match = /^(\d+(?:[.,]\d+)?)(ms|s)?$/.exec(text);
  if (!match) return null;
  const amount = Number(match[1].replace(",", "."));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const asSeconds = match[2] === "s" || (!match[2] && amount < 10);
  const ms = Math.round(asSeconds ? amount * 1000 : amount);
  if (ms < 10 || ms > 60_000) return null;
  return ms;
}

function IntervalPicker({ value, onChange }: { value: number; onChange: (ms: number) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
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

  function choose(ms: number) {
    onChange(ms);
    setDraft("");
    setError(null);
    setOpen(false);
  }

  function applyDraft() {
    const parsed = parseInterval(draft);
    if (parsed == null) {
      setError("Entre 10 ms et 60 s.");
      return;
    }
    choose(parsed);
  }

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-label="Intervalle"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((current) => !current)}
        className="inline-flex h-8 items-center gap-2 rounded-lg border border-line bg-surface px-2.5 text-sm"
      >
        {formatInterval(value)}
        <ChevronDown className="size-3.5 text-muted" aria-hidden="true" />
      </button>
      {open ? (
        <div className="absolute right-0 z-30 mt-1 w-72 rounded-xl border border-line bg-surface p-1 shadow-lg" role="listbox">
          {INTERVALS.map((item) => {
            const active = value === item.value;
            return (
              <button
                key={item.value}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => choose(item.value)}
                className="flex w-full flex-col rounded-lg px-3 py-2 text-left hover:bg-bg"
              >
                <span className="flex items-center gap-2 text-sm">
                  {active ? <Check className="size-4 text-signal" aria-hidden="true" /> : <span className="size-4" />}
                  {item.label}
                </span>
                {item.hint ? <span className="pl-6 text-xs text-muted">{item.hint}</span> : null}
                {item.warn ? <span className="pl-6 text-xs text-warn">{RATE_WARNING}</span> : null}
              </button>
            );
          })}
          <form
            className="mt-1 border-t border-line px-3 py-2"
            onSubmit={(event) => {
              event.preventDefault();
              applyDraft();
            }}
          >
            <p className="text-xs text-muted">Autre valeur (10 ms à 60 s)</p>
            <input
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setError(null);
              }}
              placeholder="ex. 50 ms, 1,5 s"
              aria-label="Intervalle personnalisé"
              className="mt-2 h-9 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none placeholder:text-muted focus:border-signal"
            />
            {error ? <p className="mt-1 text-xs text-loss">{error}</p> : null}
          </form>
          <p className="px-3 pb-2 text-xs text-warn">Sous 100 ms : {RATE_WARNING}</p>
        </div>
      ) : null}
    </div>
  );
}

function Empty() {
  return (
    <div className="flex min-h-56 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line px-4 text-center sm:min-h-80">
      <Radio className="size-6 text-signal" aria-hidden="true" />
      <p className="font-medium">Aucune cible sélectionnée</p>
      <p className="max-w-sm text-sm text-muted">Ajoutez une adresse pour lancer le suivi de latence et de pertes.</p>
    </div>
  );
}

function toolbarChip(active: boolean): string {
  return `h-8 rounded-lg border px-2.5 text-xs ${
    active ? "border-signal bg-signal-dim text-signal" : "border-line bg-surface text-muted"
  }`;
}

function segment(active: boolean): string {
  return `h-7 rounded-md px-2.5 text-xs ${active ? "bg-signal-dim text-signal" : "text-muted"}`;
}

function Stat({
  label,
  hint,
  value,
  unit,
  hot,
}: {
  label: string;
  hint?: string;
  value: string;
  unit?: string;
  hot?: boolean;
}) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`font-mono text-2xl leading-tight ${hot ? "text-loss" : "text-fg"}`}>
        {value}
        {unit && value !== "—" ? <span className="ml-1 text-xs text-muted">{unit}</span> : null}
      </dd>
      {hint ? <p className="font-mono text-[11px] text-muted">{hint}</p> : null}
    </div>
  );
}

function HopTable({
  target,
  summaryLoss,
  summaryCur,
}: {
  target: Target;
  summaryLoss: number | null;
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
  const peak = Math.max(1, ...hops.map((hop) => hop.rttMs ?? 0), summaryCur ?? 0);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[36rem] text-left text-sm">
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
            const width = hop.loss || rtt == null ? 0 : Math.max(8, Math.min(100, (rtt / peak) * 100));
            return (
              <tr key={hop.hop} className="border-t border-line">
                <td className="py-2 pr-3 font-mono text-muted">{hop.hop}</td>
                <td className="py-2 pr-3 font-mono">{hop.ip}</td>
                <td className="max-w-48 truncate py-2 pr-3 text-muted">{hop.name}</td>
                <td className="py-2 pr-3">
                  <span className="flex items-center gap-2">
                    <span className="h-1.5 w-16 overflow-hidden rounded-full bg-bg">
                      <span
                        className={`block h-full rounded-full ${hop.loss ? "bg-loss" : "bg-signal"}`}
                        style={{ width: hop.loss ? "100%" : `${width}%` }}
                      />
                    </span>
                    <span className={`font-mono ${hop.loss ? "text-loss" : ""}`}>{hop.loss ? "—" : `${formatMs(rtt)} ms`}</span>
                  </span>
                </td>
                <td className={`py-2 font-mono ${hop.loss || (isDest && (summaryLoss ?? 0) > 0) ? "text-loss" : "text-muted"}`}>
                  {isDest ? formatPct(summaryLoss) : hop.loss ? "100 %" : "0 %"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
