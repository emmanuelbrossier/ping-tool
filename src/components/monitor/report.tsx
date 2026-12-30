import { useState } from "react";
import { Download, GitCompare } from "lucide-react";
import {
  alignBuckets,
  interpret,
  lossIncidents,
  scopeLabel,
  type Series,
} from "@/lib/correlation";
import { downloadBytes, downloadText, exportNames, timelineCsv, timelineHtml, timelinePdf } from "@/lib/export-report";
import { useI18n } from "@/lib/i18n";
import { useMonitor, type Target } from "@/lib/monitor-store";

export function LossReport({ targets, focusMs, intervalMs }: { targets: Target[]; focusMs: number; intervalMs: number }) {
  const { t, msg, locale, lang } = useI18n();
  const toggleReport = useMonitor((state) => state.toggleReport);
  const setAllReport = useMonitor((state) => state.setAllReport);
  const chosen = targets.filter((target) => target.inReport);
  const series: Series[] = chosen.map((target) => ({ host: target.host, samples: target.samples }));
  const buckets = alignBuckets(series, focusMs, intervalMs);
  const incidents = lossIncidents(buckets, intervalMs);
  const summary = interpret(incidents, lang);
  const shown = incidents.slice(-12).reverse();
  const isolated = incidents.filter((incident) => incident.scope === "isolee").length;
  const simultaneous = incidents.filter((incident) => incident.scope === "simultanee").length;
  const [exportError, setExportError] = useState<string | null>(null);
  const partial = incidents.filter((incident) => incident.scope === "partielle").length;

  async function exportFile(kind: "csv" | "html" | "pdf") {
    const names = exportNames();
    try {
      if (kind === "csv") {
        await downloadText(names.csv, "text/csv;charset=utf-8", timelineCsv(series, focusMs, intervalMs, Date.now(), lang));
      } else if (kind === "pdf") {
        await downloadBytes(names.pdf, timelinePdf(series, focusMs, intervalMs, incidents, summary, Date.now(), lang));
      } else {
        await downloadText(
          names.html,
          "text/html;charset=utf-8",
          timelineHtml(
            series,
            focusMs,
            intervalMs,
            incidents,
            summary,
            Date.now(),
            document.documentElement.dataset.theme === "light",
            lang,
          ),
        );
      }
      setExportError(null);
    } catch (caught) {
      setExportError(caught instanceof Error && caught.message ? caught.message : "Export impossible.");
    }
  }

  return (
    <section>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <GitCompare className="size-4 text-signal" aria-hidden="true" />
          <h2 className="text-sm font-medium">{t("Rapport entre cibles", "Report across targets")}</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void exportFile("html")} disabled={!chosen.length} className={exportButton(true)}>
            <Download className="size-4" aria-hidden="true" />
            {t("Rapport HTML", "HTML report")}
          </button>
          <button type="button" onClick={() => void exportFile("csv")} disabled={!chosen.length} className={exportButton(false)}>
            CSV
          </button>
          <button type="button" onClick={() => void exportFile("pdf")} disabled={!chosen.length} className={exportButton(false)}>
            PDF
          </button>
        </div>
      </div>
      {exportError ? <p className="mt-2 text-sm text-loss">{exportError === "Export impossible." ? t("Export impossible.", "Export failed.") : msg(exportError)}</p> : null}
      <p className="mt-2 max-w-3xl text-sm text-muted">
        {t(
          "Cochez les cibles à superposer. Une perte isolée, pendant que les autres répondent, incrimine plutôt le port, le câble ou l’équipement. Une perte simultanée pointe vers un tronçon commun.",
          "Tick the targets to overlay. An isolated loss, while the others reply, points to the port, the cable, or the device. A simultaneous loss points to a shared stretch.",
        )}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setAllReport(true)} className="h-11 rounded-full border border-line px-3 text-sm text-muted">
          {t("Toutes", "All")}
        </button>
        <button type="button" onClick={() => setAllReport(false)} className="h-11 rounded-full border border-line px-3 text-sm text-muted">
          {t("Aucune", "None")}
        </button>
        {targets.map((target) => (
          <label key={target.id} className="inline-flex h-11 items-center gap-2 rounded-full border border-line px-3 text-sm">
            <input
              type="checkbox"
              checked={target.inReport}
              onChange={() => toggleReport(target.id)}
              className="size-4 accent-signal"
            />
            {target.host}
          </label>
        ))}
      </div>

      {chosen.length < 2 ? (
        <p className="mt-4 text-sm text-muted">{t("Choisissez au moins deux cibles pour distinguer une panne isolée d’une panne commune.", "Choose at least two targets to tell an isolated fault from a shared one.")}</p>
      ) : (
        <>
          <dl className="mt-4 grid grid-cols-3 gap-3">
            <Count label={t("Isolées", "Isolated")} value={isolated} hot={isolated > 0} />
            <Count label={t("Partielles", "Partial")} value={partial} hot={partial > 0} />
            <Count label={t("Simultanées", "Simultaneous")} value={simultaneous} hot={simultaneous > 0} />
          </dl>
          <p className="mt-3 text-sm">{summary}</p>
          <LossLanes series={series} focusMs={focusMs} />
          <ul className="mt-4 flex max-h-80 flex-col gap-2 overflow-y-auto">
            {shown.length === 0 ? (
              <li className="text-sm text-muted">{t("Aucun épisode de perte dans cette fenêtre.", "No loss episode in this window.")}</li>
            ) : (
              shown.map((incident) => (
                <li key={`${incident.start}-${incident.end}-${incident.scope}`} className="rounded-lg border border-line px-3 py-2 text-sm">
                  <span className="font-medium text-loss">{scopeLabel(incident.scope, lang)}</span>
                  <span className="font-mono text-muted">
                    {" "}
                    · {formatClock(incident.start, locale)} – {formatClock(incident.end, locale)}
                  </span>
                  <p>
                    {t("En perte :", "In loss:")} {incident.losers.join(", ")}
                    {incident.healthy.length ? t(` · toujours OK : ${incident.healthy.join(", ")}`, ` · still OK: ${incident.healthy.join(", ")}`) : ""}
                  </p>
                </li>
              ))
            )}
          </ul>
          {incidents.length > shown.length ? (
            <p className="mt-2 text-sm text-muted">
              {t(
                `${shown.length} derniers épisodes sur ${incidents.length}. L’historique complet est dans l’export HTML, CSV ou PDF.`,
                `${shown.length} latest ${shown.length === 1 ? "episode" : "episodes"} of ${incidents.length}. The full history is in the HTML, CSV or PDF export.`,
              )}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

function exportButton(primary: boolean): string {
  return `inline-flex h-11 items-center gap-2 rounded-xl px-3 text-sm disabled:opacity-40 ${
    primary ? "bg-signal font-medium text-bg" : "border border-line text-fg"
  }`;
}

function Count({ label, value, hot }: { label: string; value: number; hot: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`font-mono text-lg ${hot ? "text-loss" : "text-fg"}`}>{value}</dd>
    </div>
  );
}

function LossLanes({ series, focusMs }: { series: Series[]; focusMs: number }) {
  const { t } = useI18n();
  const now = Date.now();
  let earliest = Number.POSITIVE_INFINITY;
  let latest = Number.NEGATIVE_INFINITY;
  let count = 0;
  for (const serie of series) {
    for (const sample of serie.samples) {
      count += 1;
      if (sample.t < earliest) earliest = sample.t;
      if (sample.t > latest) latest = sample.t;
    }
  }
  if (count < 2) return <p className="mt-4 text-sm text-muted">{t("Pas encore assez de mesures pour superposer.", "Not enough samples to overlay yet.")}</p>;
  const start = focusMs === 0 ? earliest : Math.max(earliest, now - focusMs);
  const end = Math.max(latest, now);
  const span = Math.max(1, end - start);
  const width = 640;
  const columns = 180;
  const columnWidth = width / columns;

  return (
    <div className="mt-4 flex flex-col gap-2">
      {series.map((serie) => {
        const bins = Array.from({ length: columns }, () => ({ loss: false, ok: false }));
        for (const sample of serie.samples) {
          if (sample.t < start) continue;
          const index = Math.min(columns - 1, Math.max(0, Math.floor(((sample.t - start) / span) * columns)));
          if (sample.loss) bins[index].loss = true;
          else bins[index].ok = true;
        }
        return (
          <div key={serie.host} className="flex items-center gap-2">
            <p className="w-24 shrink-0 truncate font-mono text-xs text-muted sm:w-36">{serie.host}</p>
            <svg viewBox={`0 0 ${width} 18`} className="h-5 w-full" role="img" aria-label={t(`Pertes de ${serie.host}`, `Losses for ${serie.host}`)}>
              {bins.map((bin, index) => {
                if (!bin.loss && !bin.ok) return null;
                return (
                  <rect
                    key={index}
                    x={index * columnWidth}
                    y={bin.loss ? 2 : 7}
                    width={Math.max(1, columnWidth - 0.4)}
                    height={bin.loss ? 14 : 4}
                    fill={bin.loss ? "var(--color-loss)" : "var(--color-signal)"}
                  />
                );
              })}
            </svg>
          </div>
        );
      })}
      <p className="font-mono text-xs text-muted">
        <span className="text-signal">{t("trait bleu", "blue line")}</span> {t("réponse", "reply")} · <span className="text-loss">{t("barre rouge", "red bar")}</span> {t("perte", "loss")}
      </p>
    </div>
  );
}

function formatClock(time: number, locale: string): string {
  return new Date(time).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
