import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Download, Info, Pause, Play, Plus, Radio, Trash2 } from "lucide-react";
import { PROBE_LIMIT } from "@/lib/hosts";
import { downloadBytes, downloadText, exportNames, timelineCsv, timelineHtml, timelinePdf } from "@/lib/export-report";
import { lossIncidents, interpret, alignBuckets, type Series } from "@/lib/correlation";
import { I18nProvider, useI18n } from "@/lib/i18n";
import { useMonitor, type Target } from "@/lib/monitor-store";
import { formatMs, formatPct, summarize } from "@/lib/stats";
import { useProbes } from "@/lib/use-probes";
import { APP_VERSION } from "@/lib/version";
import { LossReport } from "./report";
import { TimelineChart } from "./timeline";
import { DiscoverPanel } from "./discover";
import { DiskPanel } from "./disk";
import { SignalPanel } from "./signal";
import { SwitchPanel } from "./switches";
import { TermPanel } from "./term";
import { WifiPanel } from "./wifi";

type Translate = (fr: string, en: string) => string;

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
const RATE_WARNING_EN =
  "Some devices limit replies at this rate: the losses shown may increase.";

const WINDOWS = [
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

function methodLabel(target: Target, t: Translate): string {
  if (!target.method) return t("en attente", "waiting");
  if (target.method === "icmp") return "ICMP";
  return target.port ? `TCP ${target.port}` : "TCP";
}

function ageCaption(target: Target, t: Translate): string {
  const last = target.samples.at(-1);
  if (!last) return t("en attente", "waiting");
  const seconds = Math.max(0, (Date.now() - last.t) / 1000);
  if (seconds < 1) return t("à l’instant", "just now");
  const shown = seconds < 10 ? seconds.toFixed(1) : Math.round(seconds);
  return t(`il y a ${shown} s`, `${shown} s ago`);
}

export function MonitorApp() {
  return (
    <I18nProvider>
      <MonitorView />
    </I18nProvider>
  );
}

function MonitorView() {
  const { t, msg, lang, setLang } = useI18n();
  const { probe, discover } = useProbes();
  const targets = useThrottledTargets();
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
  const [page, setPage] = useState<"sondes" | "discover" | "switches" | "wifi" | "signal" | "disk" | "term">("sondes");
  const [sshTarget, setSshTarget] = useState<{ host: string; port: number; token: number } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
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
    return error;
  }

  function addMany(hosts: string[]) {
    let added = 0;
    let skipped = 0;
    for (const host of hosts) {
      const error = addTarget(host);
      if (!error) added += 1;
      else if (error.includes("déjà")) skipped += 1;
      else return msg(error);
    }
    if (!added && skipped) return t("Ces équipements sont déjà dans Sondes.", "These devices are already in Probes.");
    const fr = `${added} équipement${added > 1 ? "s" : ""} suivi${added > 1 ? "s" : ""} dans Sondes.`;
    const en = `${added} device${added > 1 ? "s" : ""} watched in Probes.`;
    if (!skipped) return t(fr, en);
    return t(`${fr} ${skipped} déjà présent${skipped > 1 ? "s" : ""}.`, `${en} ${skipped} already there.`);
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

  async function exportView(kind: "html" | "csv" | "pdf") {
    const chosen = view === "compare" ? targets.filter((target) => target.inReport) : selected ? [selected] : targets;
    const list = chosen.length ? chosen : targets;
    const series: Series[] = list.map((target) => ({ host: target.host, samples: target.samples }));
    const buckets = alignBuckets(series, focusMs, intervalMs);
    const incidents = lossIncidents(buckets, intervalMs);
    const names = exportNames();
    const light = document.documentElement.dataset.theme === "light";
    try {
      if (kind === "csv") {
        await downloadText(names.csv, "text/csv;charset=utf-8", timelineCsv(series, focusMs, intervalMs, Date.now(), lang));
      } else if (kind === "pdf") {
        await downloadBytes(names.pdf, timelinePdf(series, focusMs, intervalMs, incidents, interpret(incidents, lang), Date.now(), lang));
      } else {
        await downloadText(
          names.html,
          "text/html;charset=utf-8",
          timelineHtml(series, focusMs, intervalMs, incidents, interpret(incidents, lang), Date.now(), light, lang),
        );
      }
      setExportError(null);
    } catch (caught) {
      setExportError(caught instanceof Error && caught.message ? msg(caught.message) : t("Export impossible.", "Export failed."));
    }
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <header className="relative z-20 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <svg className="size-5 shrink-0" viewBox="0 0 64 64" aria-hidden="true">
              <rect x="27" y="33" width="10" height="22" rx="3" fill="#d6b06e" />
              <ellipse cx="30" cy="24" rx="20" ry="19" fill="#e24e42" />
              <circle cx="48" cy="49" r="8" fill="#ece4d6" />
            </svg>
            <p className="text-sm font-semibold tracking-tight">Pingouille</p>
          </div>
          <div className="flex items-center rounded-xl border border-line bg-surface p-1" role="tablist" aria-label={t("Outils", "Tools")}>
            <button type="button" role="tab" aria-selected={page === "sondes"} onClick={() => setPage("sondes")} className={toolTab(page === "sondes")}>
              {t("Sondes", "Probes")}
            </button>
            <button type="button" role="tab" aria-selected={page === "discover"} onClick={() => setPage("discover")} className={toolTab(page === "discover")}>
              {t("Scan réseau", "Network scan")}
            </button>
            <button type="button" role="tab" aria-selected={page === "term"} onClick={() => setPage("term")} className={toolTab(page === "term")}>
              SSH
            </button>
            <button type="button" role="tab" aria-selected={page === "wifi"} onClick={() => setPage("wifi")} className={toolTab(page === "wifi")}>
              {t("Scan Wi-Fi", "Wi-Fi scan")}
            </button>
            <button type="button" role="tab" aria-selected={page === "signal"} onClick={() => setPage("signal")} className={toolTab(page === "signal")}>
              {t("Signal Wi-Fi", "Wi-Fi signal")}
            </button>
            <button type="button" role="tab" aria-selected={page === "switches"} onClick={() => setPage("switches")} className={toolTab(page === "switches")}>
              {t("Switchs", "Switches")}
            </button>
            <button type="button" role="tab" aria-selected={page === "disk"} onClick={() => setPage("disk")} className={toolTab(page === "disk")}>
              {t("Scan disque", "Disk scan")}
            </button>
            <ToolsMenu />
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <p className="inline-flex items-center gap-2 rounded-full border border-line px-2.5 py-1 text-xs text-muted">
          <span className={`size-1.5 rounded-full ${anyRunning ? "bg-signal" : "bg-muted"}`} />
          {import.meta.env.VITE_DESKTOP === "1" ? t("Mesures depuis ce poste", "Measurements from this PC") : t("Mesures depuis le serveur", "Measurements from the server")}
        </p>
          <div className="flex rounded-lg border border-line p-0.5" role="group" aria-label={t("Thème", "Theme")}>
            <button type="button" onClick={() => setTheme("dark")} className={segment(theme === "dark")}>
              {t("Foncé", "Dark")}
            </button>
            <button type="button" onClick={() => setTheme("light")} className={segment(theme === "light")}>
              {t("Clair", "Light")}
            </button>
          </div>
          <div className="flex rounded-lg border border-line p-0.5" role="group" aria-label={t("Langue", "Language")}>
            <button type="button" onClick={() => setLang("fr")} className={segment(lang === "fr")}>
              FR
            </button>
            <button type="button" onClick={() => setLang("en")} className={segment(lang === "en")}>
              EN
            </button>
          </div>
          <VersionMark />
        </div>
      </header>

      <div className={page === "discover" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
        <DiscoverPanel
          onAdd={submit}
          onAddMany={addMany}
          onOpenProbes={() => setPage("sondes")}
          onOpenSsh={(host, port) => {
            setSshTarget({ host, port, token: Date.now() });
            setPage("term");
          }}
        />
      </div>
      <div className={page === "switches" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
        <SwitchPanel active={page === "switches"} />
      </div>
      <div className={page === "wifi" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
        <WifiPanel active={page === "wifi"} />
      </div>
      <div className={page === "signal" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
        <SignalPanel active={page === "signal"} />
      </div>
      <div className={page === "term" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
        <TermPanel active={page === "term"} light={theme === "light"} target={sshTarget} />
      </div>
      <div className={page === "disk" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
        <DiskPanel active={page === "disk"} light={theme === "light"} />
      </div>
      {page === "sondes" ? (
        <>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <form
          className="flex min-w-0 flex-1 basis-full gap-2 sm:basis-auto sm:flex-none"
          onSubmit={(event) => {
            event.preventDefault();
            submit(draft);
          }}
        >
          <label className="sr-only" htmlFor="target">
            {t("Cible", "Target")}
          </label>
          <input
            id="target"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={t("Nom, IPv4 ou IPv6…", "Name, IPv4 or IPv6…")}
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
            {t("Ajouter", "Add")}
          </button>
        </form>
        <FavoritesMenu onPick={submit} />
        <div className="flex rounded-lg border border-line p-0.5" role="tablist" aria-label={t("Vue", "View")}>
          <button type="button" role="tab" aria-selected={view === "detail"} onClick={() => setView("detail")} className={segment(view === "detail")}>
            {t("Détail", "Detail")}
          </button>
          <button type="button" role="tab" aria-selected={view === "compare"} onClick={() => setView("compare")} className={segment(view === "compare")}>
            {t("Comparer", "Compare")}
          </button>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 lg:ml-auto">
          <span className="px-1 text-xs text-muted">{t("Période", "Period")}</span>
          <IntervalPicker value={intervalMs} onChange={setIntervalMs} />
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
            {t("Personnalisée", "Custom")}
          </button>
          {customFocus ? (
            <label className="flex h-8 items-center gap-1 rounded-lg border border-line px-2 text-xs">
              <input
                type="number"
                min={1}
                max={customUnit === "h" ? 24 : 1440}
                value={customAmount}
                aria-label={t("Durée personnalisée", "Custom duration")}
                onChange={(event) => applyCustom(Number(event.target.value), customUnit)}
                className="w-12 bg-transparent font-mono text-fg outline-none"
              />
              <select
                value={customUnit}
                aria-label={t("Unité de durée", "Duration unit")}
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
            onClick={() => void exportView("html")}
            disabled={!targets.length}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs disabled:opacity-40"
          >
            <Download className="size-3.5" aria-hidden="true" />
            HTML
          </button>
          <button
            type="button"
            onClick={() => void exportView("csv")}
            disabled={!targets.length}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs disabled:opacity-40"
          >
            CSV
          </button>
          <button
            type="button"
            onClick={() => void exportView("pdf")}
            disabled={!targets.length}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs disabled:opacity-40"
          >
            PDF
          </button>
          <button
            type="button"
            onClick={() => setRunning(!anyRunning)}
            disabled={!targets.length}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs disabled:opacity-40"
          >
            {anyRunning ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
            {anyRunning ? t("Tout suspendre", "Pause all") : t("Tout reprendre", "Resume all")}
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
            {t("Programme Windows", "Windows program")}
          </a>
        )}
      </div>
      {formError ? <p className="px-4 pb-2 text-sm text-loss">{msg(formError)}</p> : null}
      {exportError ? <p className="px-4 pb-2 text-sm text-loss">{msg(exportError)}</p> : null}

      <div className="grid min-h-0 flex-1 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <aside className="flex max-h-72 flex-col overflow-hidden border-b border-line lg:max-h-none lg:border-r lg:border-b-0">
          <div className="flex shrink-0 items-center justify-between px-3 py-2">
            <p className="text-[11px] tracking-widest text-muted">{t("CIBLES", "TARGETS")}</p>
            <label className="flex items-center gap-1 font-mono text-xs text-muted">
              {targets.length}
              <span>/</span>
              <input
                type="number"
                min={1}
                max={PROBE_LIMIT}
                value={capacity}
                aria-label={t("Nombre de cibles", "Number of targets")}
                onChange={(event) => setCapacity(Number(event.target.value))}
                className="w-10 bg-transparent text-right text-fg outline-none"
              />
            </label>
          </div>
          {targets.length > capacity ? (
            <p className="shrink-0 px-3 pb-2 text-xs text-loss">{t("Retirez des cibles ou augmentez le nombre.", "Remove targets or raise the limit.")}</p>
          ) : null}
          <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
            {targets.map((target) => {
              const last = target.samples.at(-1);
              const visible = last && (focusMs === 0 || last.t >= Date.now() - focusMs) ? last : undefined;
              const active = target.id === selected?.id;
              const down = target.running && Boolean(visible?.loss);
              return (
                <li key={target.id}>
                  <div
                    className={`flex items-start gap-1 rounded-xl border px-2 py-2 ${
                      active ? "border-signal bg-signal-dim" : "border-line bg-surface"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        select(target.id);
                        setView("detail");
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className={`size-2 shrink-0 rounded-full ${!target.running ? "bg-muted" : down ? "bg-loss" : "bg-signal"}`} />
                        <span className="truncate text-sm font-semibold">{target.host}</span>
                      </span>
                      <span className={`block pl-4 font-mono text-sm ${down ? "text-loss" : "text-fg"}`}>
                        {!target.running ? t("en pause", "paused") : down ? t("perte", "loss") : visible?.rttMs != null ? `${formatMs(visible.rttMs)} ms` : t("en attente", "waiting")}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => toggle(target.id)}
                      className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-line text-muted"
                      aria-label={target.running ? t(`Mettre ${target.host} en pause`, `Pause ${target.host}`) : t(`Reprendre ${target.host}`, `Resume ${target.host}`)}
                    >
                      {target.running ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeTarget(target.id)}
                      className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-line text-muted"
                      aria-label={t(`Retirer ${target.host}`, `Remove ${target.host}`)}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </aside>

        <section className="min-h-0 min-w-0 overflow-y-auto p-4">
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
              <div className="grid gap-4 xl:grid-cols-[22rem_minmax(0,1fr)]">
                <div className="rounded-xl border border-line bg-surface p-5">
                  <div className="min-w-0">
                    <p className="text-[11px] tracking-widest text-muted">{t("CIBLE", "TARGET")}</p>
                    <h2 className="mt-1 truncate text-2xl font-semibold">{selected.host}</h2>
                    <p className="mt-1 font-mono text-xs text-muted">
                      {selected.ip ?? t("résolution…", "resolving…")} · {methodLabel(selected, t)}
                      {selected.running ? "" : t(" · en pause", " · paused")}
                    </p>
                  </div>
                  <p className="mt-6 text-[11px] tracking-widest text-muted">{t("LATENCE ACTUELLE", "CURRENT LATENCY")}</p>
                  <p className={`mt-1 font-mono text-6xl font-semibold tracking-tight ${summary.curLoss ? "text-loss" : ""}`}>
                    {summary.curLoss ? t("perte", "loss") : formatMs(summary.cur)}
                    {!summary.curLoss && summary.cur != null ? <span className="ml-2 text-2xl font-normal text-muted">ms</span> : null}
                  </p>
                  <p className="mt-2 font-mono text-xs text-muted">{ageCaption(selected, t)}</p>
                  <dl className="mt-6 grid grid-cols-3 gap-x-3 gap-y-4">
                    <Stat label={t("Moyenne", "Average")} value={formatMs(summary.avg)} unit="ms" />
                    <Stat label="Min" value={formatMs(summary.min)} unit="ms" />
                    <Stat label="Max" value={formatMs(summary.max)} unit="ms" />
                    <Stat label={t("Pertes", "Loss")} value={formatPct(summary.lossPct)} hot={(summary.lossPct ?? 0) > 0} />
                    <Stat label={t("Gigue", "Jitter")} value={formatMs(summary.jitter)} unit="ms" />
                  </dl>
                </div>
                <div className="rounded-xl border border-line bg-surface p-4">
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <h3 className="text-sm font-medium">{t("Chronologie", "Timeline")}</h3>
                    <p className="flex items-center gap-3 font-mono text-xs text-muted">
                      <span className="text-signal">{t("réponse", "reply")}</span>
                      <span className="text-loss">{t("perte", "loss")}</span>
                    </p>
                  </div>
                  <TimelineChart samples={selected.samples} focusMs={focusMs} />
                </div>
              </div>

              <div className="rounded-xl border border-line bg-surface p-4">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <p className="text-[11px] tracking-widest text-muted">{t("CHEMIN", "PATH")}</p>
                  <span className="font-mono text-xs text-muted">
                    {selected.pathMode === "traceroute"
                      ? t(
                          `${selected.hops.length} sauts · rafraîchi toutes les 30 s`,
                          `${selected.hops.length} hop${selected.hops.length > 1 ? "s" : ""} · refreshed every 30 s`,
                        )
                      : t("destination uniquement", "destination only")}
                  </span>
                  <button
                    type="button"
                    onClick={() => void retrace()}
                    disabled={retracing}
                    className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs disabled:opacity-40"
                  >
                    {t("Retracer", "Trace again")}
                  </button>
                </div>
                {selected.pathError ? <p className="mb-3 text-sm text-warn">{msg(selected.pathError)}</p> : null}
                <HopCards target={selected} summaryLoss={summary.lossPct} summaryCur={summary.cur} />
              </div>
            </div>
          )}
        </section>
      </div>
        </>
      ) : null}
    </div>
  );
}

function FavoritesMenu({ onPick }: { onPick: (host: string) => void }) {
  const { t, msg } = useI18n();
  const folders = useMonitor((state) => state.folders);
  const addFolder = useMonitor((state) => state.addFolder);
  const removeFolder = useMonitor((state) => state.removeFolder);
  const addFavorite = useMonitor((state) => state.addFavorite);
  const removeFavorite = useMonitor((state) => state.removeFavorite);
  const toggleFolder = useMonitor((state) => state.toggleFolder);
  const [open, setOpen] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [hostDrafts, setHostDrafts] = useState<Record<string, { host: string; label: string }>>({});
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
        onClick={() => setOpen((current) => !current)}
        className="inline-flex h-9 items-center gap-2 rounded-lg border border-line bg-surface px-3 text-sm"
      >
        {t("Favoris", "Favorites")}
        <ChevronDown className="size-3.5 text-muted" aria-hidden="true" />
      </button>
      {open ? (
        <div className="absolute left-0 z-30 mt-1 w-96 rounded-xl border border-line bg-surface p-3 shadow-lg">
          <p className="text-xs text-muted">{t("Dossiers repliables. Un clic sur une adresse l’ajoute.", "Collapsible folders. A click on an address adds it.")}</p>
          <div className="mt-2 max-h-96 space-y-2 overflow-y-auto">
            {folders.length === 0 ? <p className="text-sm text-muted">{t("Aucun dossier.", "No folder.")}</p> : null}
            {folders.map((folder) => {
              const draft = hostDrafts[folder.id] ?? { host: "", label: "" };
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
                      <span className="font-mono text-xs text-muted">{folder.hosts.length}</span>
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
                        {folder.hosts.map((item) => (
                          <li key={item.host} className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onPick(item.host)}
                              className="min-w-0 flex-1 rounded-md px-2 py-1 text-left hover:bg-bg"
                            >
                              <span className="block truncate text-xs">{item.label || item.host}</span>
                              {item.label ? <span className="block truncate font-mono text-[11px] text-muted">{item.host}</span> : null}
                            </button>
                            <button
                              type="button"
                              onClick={() => removeFavorite(folder.id, item.host)}
                              className="px-1 text-xs text-muted"
                              aria-label={t(`Retirer ${item.host} des favoris`, `Remove ${item.host} from favorites`)}
                            >
                              ×
                            </button>
                          </li>
                        ))}
                      </ul>
                      <form
                        className="mt-2 grid grid-cols-[1fr_1fr_auto] gap-1"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const message = addFavorite(folder.id, draft.host, draft.label);
                          setError(message);
                          if (!message) setHostDrafts((current) => ({ ...current, [folder.id]: { host: "", label: "" } }));
                        }}
                      >
                        <input
                          value={draft.host}
                          onChange={(event) =>
                            setHostDrafts((current) => ({ ...current, [folder.id]: { ...draft, host: event.target.value } }))
                          }
                          placeholder={t("IP ou hôte", "IP or host")}
                          aria-label={t(`Adresse dans ${folder.name}`, `Address in ${folder.name}`)}
                          className="h-8 min-w-0 rounded-lg border border-line bg-bg px-2 text-xs outline-none focus:border-signal"
                        />
                        <input
                          value={draft.label}
                          onChange={(event) =>
                            setHostDrafts((current) => ({ ...current, [folder.id]: { ...draft, label: event.target.value } }))
                          }
                          placeholder={t("Nom", "Name")}
                          aria-label={t(`Nom dans ${folder.name}`, `Name in ${folder.name}`)}
                          className="h-8 min-w-0 rounded-lg border border-line bg-bg px-2 text-xs outline-none focus:border-signal"
                        />
                        <button type="submit" className="h-8 rounded-lg border border-line px-2 text-xs">
                          {t("Ajouter", "Add")}
                        </button>
                      </form>
                    </>
                  )}
                </section>
              );
            })}
          </div>
          <form
            className="mt-3 flex gap-1 border-t border-line pt-3"
            onSubmit={(event) => {
              event.preventDefault();
              const message = addFolder(folderName);
              setError(message);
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
            <button type="submit" className="h-8 rounded-lg bg-signal px-2 text-xs font-medium text-bg">
              {t("Dossier", "Folder")}
            </button>
          </form>
          {error ? <p className="mt-2 text-xs text-loss">{msg(error)}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

function formatInterval(ms: number, locale: string): string {
  if (ms >= 1000 && ms % 1000 === 0) return `${ms / 1000} s`;
  if (ms > 1000) return `${(ms / 1000).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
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
  const { t, locale } = useI18n();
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
        aria-label={t("Intervalle", "Interval")}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((current) => !current)}
        className="inline-flex h-8 items-center gap-2 rounded-lg border border-line bg-surface px-2.5 text-sm"
      >
        {formatInterval(value, locale)}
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
                {item.hint ? <span className="pl-6 text-xs text-muted">{t("par défaut", "default")}</span> : null}
                {item.warn ? <span className="pl-6 text-xs text-warn">{t(RATE_WARNING, RATE_WARNING_EN)}</span> : null}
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
            <p className="text-xs text-muted">{t("Autre valeur (10 ms à 60 s)", "Other value (10 ms to 60 s)")}</p>
            <input
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setError(null);
              }}
              placeholder={t("ex. 50 ms, 1,5 s", "e.g. 50 ms, 1.5 s")}
              aria-label={t("Intervalle personnalisé", "Custom interval")}
              className="mt-2 h-9 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none placeholder:text-muted focus:border-signal"
            />
            {error ? <p className="mt-1 text-xs text-loss">{t("Entre 10 ms et 60 s.", "Between 10 ms and 60 s.")}</p> : null}
          </form>
          <p className="px-3 pb-2 text-xs text-warn">{t(`Sous 100 ms : ${RATE_WARNING}`, `Below 100 ms: ${RATE_WARNING_EN}`)}</p>
        </div>
      ) : null}
    </div>
  );
}

function useThrottledTargets() {
  const [targets, setTargets] = useState(() => useMonitor.getState().targets);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let waiting = false;
    const publish = () => {
      waiting = false;
      setTargets(useMonitor.getState().targets);
    };
    const unsub = useMonitor.subscribe((state, previous) => {
      if (state.targets === previous.targets) return;
      const structural =
        state.targets.length !== previous.targets.length ||
        state.targets.some((target, index) => {
          const before = previous.targets[index];
          return (
            !before ||
            before.id !== target.id ||
            before.host !== target.host ||
            before.running !== target.running ||
            before.inReport !== target.inReport
          );
        });
      if (structural) {
        if (timer) clearTimeout(timer);
        waiting = false;
        setTargets(state.targets);
        return;
      }
      if (waiting) return;
      waiting = true;
      timer = setTimeout(publish, 250);
    });
    return () => {
      unsub();
      if (timer) clearTimeout(timer);
    };
  }, []);
  return targets;
}

function Empty() {
  const { t } = useI18n();
  return (
    <div className="flex min-h-56 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line px-4 text-center sm:min-h-80">
      <Radio className="size-6 text-signal" aria-hidden="true" />
      <p className="font-medium">{t("Aucune cible sélectionnée", "No target selected")}</p>
      <p className="max-w-sm text-sm text-muted">{t("Ajoutez une adresse pour lancer le suivi de latence et de pertes.", "Add an address to start tracking latency and loss.")}</p>
    </div>
  );
}

function toolbarChip(active: boolean): string {
  return `h-8 rounded-lg border px-2.5 text-xs ${
    active ? "border-signal bg-signal-dim text-signal" : "border-line bg-surface text-muted"
  }`;
}

function VersionMark() {
  const { t, msg } = useI18n();
  const { checkUpdate, installUpdate } = useProbes();
  const [current, setCurrent] = useState(APP_VERSION);
  const [latest, setLatest] = useState<string | null>(null);
  const [available, setAvailable] = useState(false);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [about, setAbout] = useState(false);
  const [pageNote, setPageNote] = useState<string | null>(null);
  const aboutRoot = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    checkUpdate()
      .then((status) => {
        if (!alive) return;
        setCurrent(status.current || APP_VERSION);
        setLatest(status.latest);
        setAvailable(status.available);
        setReason(null);
        setChecked(true);
      })
      .catch((caught) => {
        if (!alive) return;
        setReason(typeof caught === "string" ? caught : "Vérification impossible.");
        setChecked(true);
      });
    return () => {
      alive = false;
    };
  }, [checkUpdate]);

  useEffect(() => {
    if (!about) return;
    function onPointer(event: PointerEvent) {
      if (!aboutRoot.current?.contains(event.target as Node)) setAbout(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setAbout(false);
    }
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [about]);

  async function openPage(page: "readme" | "license") {
    setPageNote(null);
    try {
      if (import.meta.env.VITE_DESKTOP === "1") {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("open_page", { page });
        return;
      }
      const url =
        page === "license"
          ? "https://github.com/emmanuelbrossier/ping-tool/blob/main/LICENSE"
          : "https://github.com/emmanuelbrossier/ping-tool";
      window.open(url, "_blank", "noopener");
    } catch (caught) {
      const message = caught instanceof Error && caught.message ? caught.message : "Impossible d'ouvrir la page.";
      setPageNote(message);
    }
  }

  async function update() {
    setBusy(true);
    setNote(null);
    try {
      await installUpdate();
    } catch (caught) {
      const message =
        typeof caught === "string"
          ? caught
          : caught instanceof Error
            ? caught.message
            : "Mise à jour impossible.";
      setNote(message);
      setBusy(false);
    }
  }

  function explain(message: string): string {
    if (message === "Vérification impossible.") return t("Vérification impossible.", "Could not check for updates.");
    if (message === "Mise à jour impossible.") return t("Mise à jour impossible.", "Update failed.");
    return msg(message);
  }

  return (
    <div className="flex items-center gap-2">
      <div ref={aboutRoot} className="relative">
        <div className="flex items-center gap-1">
          <p
            className="font-mono text-xs text-muted"
            title={
              available && latest
                ? t(`La version ${latest} est disponible`, `Version ${latest} is available`)
                : latest
                  ? t(`Version ${current}, à jour`, `Version ${current}, up to date`)
                  : t("Version installée", "Installed version")
            }
          >
            {current}
          </p>
          <button
            type="button"
            aria-expanded={about}
            aria-haspopup="dialog"
            aria-label={t("À propos", "About")}
            title={t("À propos", "About")}
            onClick={() => setAbout((open) => !open)}
            className="inline-flex size-7 items-center justify-center rounded-lg border border-line text-muted hover:text-fg"
          >
            <Info className="size-3.5" aria-hidden="true" />
          </button>
        </div>
        {about ? (
          <div className="absolute right-0 z-40 mt-2 w-72 rounded-xl border border-line bg-surface p-3 text-sm shadow-xl" role="dialog" aria-label={t("À propos", "About")}>
            <p className="font-semibold">Pingouille</p>
            <p className="mt-2 text-muted">
              {t("Version", "Version")} <span className="font-mono text-fg">{current}</span>
            </p>
            <p className="text-muted">
              {t("Auteur", "Author")} <span className="text-fg">Emmanuel Brossier</span>
            </p>
            <button type="button" onClick={() => void openPage("readme")} className="mt-2 block text-left text-signal hover:underline">
              {t("Lire le README", "Read the README")}
            </button>
            <p className="mt-3 text-xs leading-5 text-muted">
              {t(
                "Licence MIT, avec la Commons Clause. La copie, la modification et l’usage sont permis, y compris dans un cadre professionnel. La vente du programme ne l’est pas. Toute copie mentionne Emmanuel Brossier.",
                "MIT licence, with the Commons Clause. Copying, modification and use are allowed, including for professional work. Selling the program is not. Every copy credits Emmanuel Brossier.",
              )}
            </p>
            <button type="button" onClick={() => void openPage("license")} className="mt-1 block text-left text-xs text-signal hover:underline">
              {t("Lire la licence", "Read the licence")}
            </button>
            {pageNote ? <p className="mt-2 text-xs text-loss">{msg(pageNote)}</p> : null}
          </div>
        ) : null}
      </div>
      {available && latest ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void update()}
          className="inline-flex h-7 items-center rounded-lg bg-signal px-2.5 text-xs font-medium text-bg disabled:opacity-60"
        >
          {busy ? t("Téléchargement…", "Downloading…") : t(`Mettre à jour ${latest}`, `Update to ${latest}`)}
        </button>
      ) : checked && !latest ? (
        <button
          type="button"
          onClick={() => {
            setChecked(false);
            checkUpdate()
              .then((status) => {
                setCurrent(status.current || APP_VERSION);
                setLatest(status.latest);
                setAvailable(status.available);
                setReason(null);
                setChecked(true);
              })
              .catch((caught) => {
                setReason(typeof caught === "string" ? caught : "Vérification impossible.");
                setChecked(true);
              });
          }}
          className="h-7 rounded-lg border border-line px-2 text-xs text-muted"
          title={reason ? explain(reason) : t("La vérification GitHub n'a pas abouti", "The GitHub check did not succeed")}
        >
          {t("Vérifier", "Check")}
        </button>
      ) : null}
      {note ? <p className="text-xs text-loss">{explain(note)}</p> : null}
    </div>
  );
}

function ToolsMenu() {
  const { t, msg } = useI18n();
  const { openTool } = useProbes();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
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

  if (import.meta.env.VITE_DESKTOP !== "1") return null;

  const items = [
    { id: "resmon", label: t("Moniteur de ressources", "Resource Monitor"), command: "resmon" },
    { id: "perfmon-rel", label: t("Historique de fiabilité", "Reliability Monitor"), command: "perfmon /rel" },
    { id: "appwiz", label: t("Programmes et fonctionnalités", "Programs and Features"), command: "appwiz.cpl" },
    { id: "ncpa", label: t("Connexions réseau", "Network Connections"), command: "ncpa.cpl" },
    { id: "lusrmgr", label: t("Utilisateurs et groupes locaux", "Local Users and Groups"), command: "lusrmgr.msc" },
    { id: "msinfo32", label: t("Informations système", "System Information"), command: "msinfo32" },
    { id: "devmgmt", label: t("Gestionnaire de périphériques", "Device Manager"), command: "devmgmt.msc" },
    { id: "sysdm", label: t("Propriétés système", "System Properties"), command: "sysdm.cpl" },
  ];

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((current) => !current)}
        className="ml-1 inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-signal"
      >
        {t("Outils", "Tools")}
        <svg className="size-3.5" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4 6.5 8 10.5 12 6.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open ? (
        <div className="absolute left-0 z-30 mt-1 w-[28rem] rounded-xl border border-line bg-surface py-1 text-sm shadow-xl" role="menu">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-4 px-3 py-2 text-left hover:bg-bg"
              onClick={() => {
                setNote(null);
                void openTool(item.id).then(
                  () => setOpen(false),
                  (caught) => setNote(caught instanceof Error && caught.message ? caught.message : "Impossible d'ouvrir l'outil."),
                );
              }}
            >
              <span className="min-w-0 flex-1">{item.label}</span>
              <span className="shrink-0 font-mono text-xs text-muted">({item.command})</span>
            </button>
          ))}
          {note ? <p className="px-3 py-2 text-xs text-loss">{msg(note)}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

function toolTab(active: boolean): string {
  return `h-9 rounded-lg px-3 text-sm font-semibold ${active ? "bg-signal text-bg" : "text-muted"}`;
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

function HopCards({
  target,
  summaryLoss,
  summaryCur,
}: {
  target: Target;
  summaryLoss: number | null;
  summaryCur: number | null;
}) {
  const { t } = useI18n();
  const hops = target.hops.length
    ? target.hops
    : target.ip
      ? [{ hop: 1, ip: target.ip, name: target.host, rttMs: summaryCur, loss: false }]
      : [];
  if (!hops.length) {
    return <p className="text-sm text-muted">{t("Cartographie en cours…", "Mapping in progress…")}</p>;
  }
  const peak = Math.max(1, ...hops.map((hop) => hop.rttMs ?? 0), summaryCur ?? 0);
  return (
    <div className="flex gap-3 overflow-x-auto pb-1">
      {hops.map((hop) => {
        const isDest = hop.hop === hops[hops.length - 1].hop && target.pathMode !== "traceroute";
        const rtt = isDest ? summaryCur : hop.rttMs;
        const width = hop.loss || rtt == null ? 0 : Math.max(8, Math.min(100, (rtt / peak) * 100));
        return (
          <article
            key={hop.hop}
            className={`flex w-44 shrink-0 flex-col rounded-xl border bg-bg p-3 ${hop.loss ? "border-loss" : "border-line"}`}
          >
            <p className="text-[11px] tracking-widest text-muted">{t(`SAUT ${hop.hop}`, `HOP ${hop.hop}`)}</p>
            <p className={`mt-2 truncate font-mono text-sm ${hop.loss ? "text-loss" : ""}`}>{hop.ip}</p>
            <p className={`mt-2 text-sm ${hop.loss ? "text-loss" : "text-signal"}`}>
              {hop.loss ? t("ne répond pas", "no reply") : `${formatMs(rtt)} ms`}
            </p>
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-line">
              <span className={`block h-full rounded-full ${hop.loss ? "bg-loss" : "bg-signal"}`} style={{ width: hop.loss ? "100%" : `${width}%` }} />
            </div>
            {isDest && (summaryLoss ?? 0) > 0 ? (
              <p className="mt-2 font-mono text-[11px] text-loss">{t(`${formatPct(summaryLoss)} de pertes`, `${formatPct(summaryLoss)} loss`)}</p>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}
