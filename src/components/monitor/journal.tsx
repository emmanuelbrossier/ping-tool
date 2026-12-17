import { useEffect, useState } from "react";
import { RefreshCw, ScrollText } from "lucide-react";
import type { JournalEvent, JournalReport } from "@/lib/probe-types";
import { useProbes } from "@/lib/use-probes";

const WINDOWS = [
  { label: "1 h", value: 1 },
  { label: "24 h", value: 24 },
  { label: "7 j", value: 168 },
];

const CHANNELS: Record<string, string> = {
  System: "Système",
  Application: "Applications",
  Security: "Sécurité",
};

export function JournalPanel({ active }: { active: boolean }) {
  const { journal } = useProbes();
  const [hours, setHours] = useState(24);
  const [warnings, setWarnings] = useState(false);
  const [report, setReport] = useState<JournalReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh(nextHours = hours, nextWarnings = warnings) {
    setBusy(true);
    setError(null);
    try {
      setReport(await journal(nextHours, nextWarnings));
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : typeof caught === "string" ? caught : "Lecture du journal impossible.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!active) return;
    void refresh(hours, warnings);
  }, [active, hours, warnings]);

  const critical = report?.events.filter((item) => item.level === 1).length ?? 0;
  const errors = report?.events.filter((item) => item.level === 2).length ?? 0;

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] tracking-widest text-muted">JOURNAL D'ERREURS</p>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Erreurs récentes de cette machine, lues en clair. Le texte Windows reste disponible sous chaque entrée.
          </p>
        </div>
        <div className="flex rounded-lg border border-line p-0.5" role="group" aria-label="Période">
          {WINDOWS.map((item) => (
            <button key={item.value} type="button" onClick={() => setHours(item.value)} className={segment(hours === item.value)}>
              {item.label}
            </button>
          ))}
        </div>
        <label className="inline-flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-sm">
          <input type="checkbox" checked={warnings} onChange={(event) => setWarnings(event.target.checked)} />
          Avertissements
        </label>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={busy}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-signal px-3 text-sm font-medium text-bg disabled:opacity-60"
        >
          <RefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
          {busy ? "Lecture…" : "Actualiser"}
        </button>
      </div>
      {error ? <p className="text-sm text-loss">{error}</p> : null}
      {report?.denied.length ? (
        <p className="text-sm text-muted">Journal non lisible : {report.denied.join(", ")}. Un compte administrateur est parfois nécessaire, surtout pour la Sécurité.</p>
      ) : null}
      {report ? (
        <p className="text-xs text-muted">
          {critical ? `${critical} critique${critical > 1 ? "s" : ""} · ` : ""}
          {errors} erreur{errors > 1 ? "s" : ""}
          {warnings ? ` · ${report.events.length - critical - errors} avertissement${report.events.length - critical - errors > 1 ? "s" : ""}` : ""}
        </p>
      ) : null}
      <div className="flex flex-col gap-2">
        {report?.events.map((item, index) => (
          <EventCard key={`${item.at}-${item.eventId}-${index}`} event={item} />
        ))}
      </div>
      {report && report.events.length === 0 && !busy ? <p className="text-sm text-muted">Aucune erreur sur cette période.</p> : null}
      {!report && !busy && !error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-muted">
          <ScrollText className="size-6 text-signal" aria-hidden="true" />
          <p className="text-sm">Lecture du journal de cette machine.</p>
        </div>
      ) : null}
    </section>
  );
}

function EventCard({ event }: { event: JournalEvent }) {
  const tone = event.level === 1 ? "Critique" : event.level === 3 ? "Avertissement" : "Erreur";
  const toneClass = event.level === 3 ? "bg-bg text-[#b5812d]" : "bg-loss/10 text-loss";
  return (
    <article className="rounded-xl border border-line bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <span className={`rounded-full px-2 py-0.5 font-medium ${toneClass}`}>{tone}</span>
        <span>{when(event.at)}</span>
        <span>{CHANNELS[event.channel] ?? event.channel}</span>
        <span className="font-mono">
          {event.provider} · {event.eventId}
        </span>
      </div>
      <h2 className="mt-2 text-base font-semibold">{event.title}</h2>
      <p className="mt-1 text-sm">{event.meaning}</p>
      <p className="mt-2 text-sm text-muted">
        <span className="text-fg">À vérifier. </span>
        {event.check}
      </p>
      {event.message && event.message !== event.meaning ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-muted">Message Windows</summary>
          <p className="mt-1 text-xs leading-relaxed text-muted">{event.message}</p>
        </details>
      ) : null}
    </article>
  );
}

function segment(active: boolean): string {
  return `h-8 rounded-md px-2.5 text-xs ${active ? "bg-signal text-bg" : "text-muted"}`;
}

function when(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || "—";
  return date.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}
