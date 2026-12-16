import {
  alignBuckets,
  lossIncidents,
  scopeLabel,
  type Bucket,
  type Incident,
  type Scope,
  type Series,
} from "./correlation";

function stamp(time: number): string {
  const date = new Date(time);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function fileStamp(time: number): string {
  return stamp(time).replace(/[: ]/g, "-");
}

function csvField(value: string): string {
  if (/[;"\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function bucketScope(bucket: Bucket): { scope: Scope; losers: string[] } {
  const seen = bucket.cells.filter((cell) => cell.seen);
  const losers = seen.filter((cell) => cell.loss).map((cell) => cell.host);
  const healthy = seen.filter((cell) => !cell.loss);
  if (!losers.length) return { scope: "aucune", losers };
  if (losers.length === 1) return { scope: "isolee", losers };
  if (!healthy.length) return { scope: "simultanee", losers };
  return { scope: "partielle", losers };
}

export function timelineCsv(series: Series[], focusMs: number, bucketMs: number, now = Date.now()): string {
  const buckets = alignBuckets(series, focusMs, bucketMs, now);
  const hosts = series.map((serie) => serie.host);
  const header = [
    "horodatage",
    "portee",
    "cibles_en_perte",
    ...hosts.flatMap((host) => [`${host} latence_ms`, `${host} perte`]),
  ];
  const lines = [header.map(csvField).join(";")];
  for (const bucket of buckets) {
    const info = bucketScope(bucket);
    const cells = hosts.flatMap((host) => {
      const cell = bucket.cells.find((item) => item.host === host);
      if (!cell?.seen) return ["", ""];
      return [cell.loss || cell.rttMs == null ? "" : String(cell.rttMs), cell.loss ? "PERTE" : ""];
    });
    lines.push(
      [stamp(bucket.t), scopeLabel(info.scope), info.losers.join(" | "), ...cells].map(csvField).join(";"),
    );
  }
  return `\uFEFF${lines.join("\n")}\n`;
}

function esc(value: string): string {
  return value
    .replace(/&/g, "&" + "amp;")
    .replace(/</g, "&" + "lt;")
    .replace(/>/g, "&" + "gt;")
    .replace(/"/g, "&" + "quot;");
}

export function timelineHtml(
  series: Series[],
  focusMs: number,
  bucketMs: number,
  incidents: Incident[],
  summary: string,
  now = Date.now(),
  light = false,
): string {
  const buckets = alignBuckets(series, focusMs, bucketMs, now);
  const hosts = series.map((serie) => serie.host);
  const head = hosts
    .map((host) => `<th>${esc(host)} ms</th><th>${esc(host)} perte</th>`)
    .join("");
  const body = buckets
    .map((bucket) => {
      const info = bucketScope(bucket);
      const lossRow = info.scope !== "aucune";
      const cells = hosts
        .map((host) => {
          const cell = bucket.cells.find((item) => item.host === host);
          if (!cell?.seen) return "<td></td><td></td>";
          const latency = cell.loss || cell.rttMs == null ? "" : String(cell.rttMs);
          const flag = cell.loss ? "PERTE" : "";
          return `<td>${latency}</td><td class="${cell.loss ? "loss" : ""}">${flag}</td>`;
        })
        .join("");
      return `<tr class="${lossRow ? "hit" : ""}"><td>${esc(stamp(bucket.t))}</td><td>${esc(scopeLabel(info.scope))}</td><td>${esc(info.losers.join(", "))}</td>${cells}</tr>`;
    })
    .join("");
  const episodes = incidents.length
    ? incidents
        .map(
          (incident) =>
            `<li><strong>${esc(scopeLabel(incident.scope))}</strong> · ${esc(stamp(incident.start))} – ${esc(stamp(incident.end))} · ${esc(incident.losers.join(", "))}${incident.healthy.length ? ` · les autres OK : ${esc(incident.healthy.join(", "))}` : ""}</li>`,
        )
        .join("")
    : "<li>Aucun épisode de perte.</li>";

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8"/>
<title>Pingouille — chronologie</title>
<style>
  body { font-family: IBM Plex Sans, sans-serif; background: ${light ? "#f4f7fb" : "#060b16"}; color: ${light ? "#152033" : "#e7eef8"}; margin: 24px; }
  h1 { font-size: 22px; margin-bottom: 4px; }
  p, li { line-height: 1.5; }
  .muted { color: ${light ? "#5d7090" : "#8fa0b8"}; }
  table { border-collapse: collapse; width: 100%; margin-top: 16px; font-size: 13px; }
  th, td { border-bottom: 1px solid ${light ? "#d5e1ef" : "#24344d"}; text-align: left; padding: 6px 8px; white-space: nowrap; }
  th { color: ${light ? "#5d7090" : "#8fa0b8"}; font-weight: 500; }
  tr.hit { background: ${light ? "#f8e8e6" : "#3a2220"}; }
  td.loss { color: ${light ? "#c5342c" : "#ef6b5a"}; font-weight: 600; }
</style>
</head>
<body>
<h1>Pingouille — chronologie superposée</h1>
<p class="muted">Cibles : ${esc(hosts.join(", ") || "aucune")} · exporté le ${esc(stamp(now))}</p>
<p>${esc(summary)}</p>
<h2>Épisodes</h2>
<ul>${episodes}</ul>
<h2>Historique</h2>
<p class="muted">Les lignes en rouge sont des pertes. La colonne Portée dit si elles touchent une cible, plusieurs, ou toutes celles mesurées à cet instant.</p>
<table>
<thead><tr><th>Horodatage</th><th>Portée</th><th>Cibles en perte</th>${head}</tr></thead>
<tbody>${body}</tbody>
</table>
</body>
</html>`;
}

export async function downloadText(filename: string, mime: string, body: string) {
  if (import.meta.env.VITE_DESKTOP === "1") {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("save_export", { filename, body });
    return;
  }
  const blob = new Blob([body], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  window.setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

export function exportNames(now = Date.now()) {
  const stampName = fileStamp(now);
  return {
    csv: `pingouille-chronologie-${stampName}.csv`,
    html: `pingouille-chronologie-${stampName}.html`,
  };
}
