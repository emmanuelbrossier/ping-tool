import {
  alignBuckets,
  lossIncidents,
  scopeLabel,
  type Bucket,
  type Incident,
  type Scope,
  type Series,
} from "./correlation";

type Lang = "fr" | "en";

function pick(lang: Lang, fr: string, en: string): string {
  return lang === "en" ? en : fr;
}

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

export function timelineCsv(series: Series[], focusMs: number, bucketMs: number, now = Date.now(), lang: Lang = "fr"): string {
  const buckets = alignBuckets(series, focusMs, bucketMs, now);
  const hosts = series.map((serie) => serie.host);
  const header = [
    pick(lang, "horodatage", "timestamp"),
    pick(lang, "portee", "scope"),
    pick(lang, "cibles_en_perte", "targets_in_loss"),
    ...hosts.flatMap((host) => [`${host} ${pick(lang, "latence_ms", "latency_ms")}`, `${host} ${pick(lang, "perte", "loss")}`]),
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
      [stamp(bucket.t), scopeLabel(info.scope, lang), info.losers.join(" | "), ...cells].map(csvField).join(";"),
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
  lang: Lang = "fr",
): string {
  const buckets = alignBuckets(series, focusMs, bucketMs, now);
  const hosts = series.map((serie) => serie.host);
  const head = hosts
    .map((host) => `<th>${esc(host)} ms</th><th>${esc(host)} ${esc(pick(lang, "perte", "loss"))}</th>`)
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
      return `<tr class="${lossRow ? "hit" : ""}"><td>${esc(stamp(bucket.t))}</td><td>${esc(scopeLabel(info.scope, lang))}</td><td>${esc(info.losers.join(", "))}</td>${cells}</tr>`;
    })
    .join("");
  const episodes = incidents.length
    ? incidents
        .map(
          (incident) =>
            `<li><strong>${esc(scopeLabel(incident.scope, lang))}</strong> · ${esc(stamp(incident.start))} – ${esc(stamp(incident.end))} · ${esc(incident.losers.join(", "))}${incident.healthy.length ? ` · ${esc(pick(lang, "les autres OK", "the others OK"))} : ${esc(incident.healthy.join(", "))}` : ""}</li>`,
        )
        .join("")
    : `<li>${esc(pick(lang, "Aucun épisode de perte.", "No loss episode."))}</li>`;

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8"/>
<title>${esc(pick(lang, "Pingouille — chronologie", "Pingouille — timeline"))}</title>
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
<h1>${esc(pick(lang, "Pingouille — chronologie superposée", "Pingouille — overlaid timeline"))}</h1>
<p class="muted">${esc(pick(lang, "Cibles", "Targets"))} : ${esc(hosts.join(", ") || pick(lang, "aucune", "none"))} · ${esc(pick(lang, "exporté le", "exported"))} ${esc(stamp(now))}</p>
<p>${esc(summary)}</p>
<h2>${esc(pick(lang, "Épisodes", "Episodes"))}</h2>
<ul>${episodes}</ul>
<h2>${esc(pick(lang, "Historique", "History"))}</h2>
<p class="muted">${esc(pick(lang, "Les lignes en rouge sont des pertes. La colonne Portée dit si elles touchent une cible, plusieurs, ou toutes celles mesurées à cet instant.", "Red rows are losses. The Scope column says whether they hit one target, several, or every target measured at that instant."))}</p>
<table>
<thead><tr><th>${esc(pick(lang, "Horodatage", "Time"))}</th><th>${esc(pick(lang, "Portée", "Scope"))}</th><th>${esc(pick(lang, "Cibles en perte", "Targets in loss"))}</th>${head}</tr></thead>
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
    pdf: `pingouille-chronologie-${stampName}.pdf`,
  };
}

const WIN: Record<string, number> = {
  "Ç": 0xc7,
  "É": 0xc9,
  "È": 0xc8,
  "Ê": 0xca,
  "À": 0xc0,
  "Â": 0xc2,
  "Î": 0xce,
  "Ô": 0xd4,
  "Ù": 0xd9,
  "Û": 0xdb,
  "ç": 0xe7,
  "é": 0xe9,
  "è": 0xe8,
  "ê": 0xea,
  "ë": 0xeb,
  "à": 0xe0,
  "â": 0xe2,
  "ä": 0xe4,
  "î": 0xee,
  "ï": 0xef,
  "ô": 0xf4,
  "ö": 0xf6,
  "ù": 0xf9,
  "û": 0xfb,
  "ü": 0xfc,
  "’": 0x92,
  "–": 0x96,
  "—": 0x97,
  "·": 0xb7,
};

function pdfLiteral(value: string): string {
  let out = "";
  for (const char of value.replace(/[\r\n\t]/g, " ")) {
    const code = char.charCodeAt(0) < 128 ? char.charCodeAt(0) : (WIN[char] ?? 0x3f);
    if (code === 0x28 || code === 0x29 || code === 0x5c) out += `\\${String.fromCharCode(code)}`;
    else if (code < 32 || code > 126) out += `\\${code.toString(8).padStart(3, "0")}`;
    else out += String.fromCharCode(code);
  }
  return out;
}

function clip(value: string, width: number, size: number): string {
  const max = Math.max(1, Math.floor(width / (size * 0.48)));
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(1, max - 3))}...`;
}

function wrap(value: string, width: number, size: number): string[] {
  const max = Math.max(8, Math.floor(width / (size * 0.48)));
  const lines: string[] = [];
  let line = "";
  for (const word of value.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > max && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

const PAGE_W = 842;
const PAGE_H = 595;
const MARGIN = 32;
const INK = "0.08 0.12 0.2";
const MUTED = "0.36 0.44 0.56";
const LOSS = "0.72 0.16 0.14";
const OK = "0.11 0.40 0.26";

export function timelinePdf(
  series: Series[],
  focusMs: number,
  bucketMs: number,
  incidents: Incident[],
  summary: string,
  now = Date.now(),
  lang: Lang = "fr",
): Uint8Array {
  const buckets = alignBuckets(series, focusMs, bucketMs, now);
  const hosts = series.map((serie) => serie.host);
  const shown = hosts.slice(0, 8);
  const doc = new PdfDoc();
  doc.heading(pick(lang, "Pingouille — chronologie", "Pingouille — timeline"));
  doc.muted(`${pick(lang, "Cibles", "Targets")} : ${hosts.join(", ") || pick(lang, "aucune", "none")} · ${pick(lang, "exporté le", "exported")} ${stamp(now)}`);
  for (const line of wrap(summary || pick(lang, "Aucune perte sur la fenêtre affichée.", "No loss in the visible window."), PAGE_W - MARGIN * 2, 9)) {
    doc.line(line, 9, INK);
  }
  doc.gap(6);
  doc.heading(pick(lang, "Épisodes", "Episodes"), 12);
  if (!incidents.length) doc.line(pick(lang, "Aucun épisode de perte.", "No loss episode."), 9, INK);
  for (const incident of incidents) {
    const text = `${scopeLabel(incident.scope, lang)} · ${stamp(incident.start)} – ${stamp(incident.end)} · ${incident.losers.join(", ")}${incident.healthy.length ? ` · ${pick(lang, "les autres OK", "the others OK")} : ${incident.healthy.join(", ")}` : ""}`;
    for (const line of wrap(text, PAGE_W - MARGIN * 2, 8)) doc.line(line, 8, INK);
  }
  doc.gap(6);
  doc.heading(pick(lang, "Déroulé", "Sequence"), 12);
  doc.muted(
    hosts.length > shown.length
      ? pick(
          lang,
          `Une période sans perte tient en une ligne. Seules les pertes sont détaillées, en rouge. ${shown.length} cibles détaillées sur ${hosts.length}. L'historique complet reste dans le CSV.`,
          `A stretch without loss is one line. Only losses are detailed, in red. ${shown.length} targets detailed out of ${hosts.length}. The full history stays in the CSV.`,
        )
      : pick(
          lang,
          "Une période sans perte tient en une ligne. Seules les pertes sont détaillées, en rouge. L'historique complet reste dans le CSV.",
          "A stretch without loss is one line. Only losses are detailed, in red. The full history stays in the CSV.",
        ),
  );
  const parts = stretches(buckets);
  if (!parts.length) doc.line(pick(lang, "Aucune mesure sur la fenêtre.", "No samples in the window."), 9, INK);
  for (const part of parts) {
    if (part.kind === "ok") {
      const when = part.start === part.end ? stamp(part.start) : `${stamp(part.start)} – ${stamp(part.end)}`;
      doc.line(`${when} · ${pick(lang, "correct", "clear")} · ${countLabel(part.count, pick(lang, "mesure", "sample"), pick(lang, "mesures", "samples"))}`, 9, OK);
      continue;
    }
    doc.gap(4);
    const first = part.buckets[0];
    const last = part.buckets[part.buckets.length - 1];
    const losers = [...new Set(part.buckets.flatMap((bucket) => bucketScope(bucket).losers))];
    const when = first.t === last.t ? stamp(first.t) : `${stamp(first.t)} – ${stamp(last.t)}`;
    doc.line(`${when} · ${countLabel(part.buckets.length, pick(lang, "perte", "loss"), pick(lang, "pertes", "losses"))} · ${losers.join(", ")}`, 9, LOSS);
    doc.table(
      [pick(lang, "Horodatage", "Time"), pick(lang, "Portée", "Scope"), pick(lang, "Cibles en perte", "Targets in loss"), ...shown.flatMap((host) => [host, pick(lang, "Perte", "Loss")])],
      part.buckets.map((bucket) => {
        const info = bucketScope(bucket);
        const cells = shown.flatMap((host) => {
          const cell = bucket.cells.find((item) => item.host === host);
          if (!cell?.seen) return ["", ""];
          return [cell.loss || cell.rttMs == null ? "" : String(Math.round(cell.rttMs)), cell.loss ? "PERTE" : ""];
        });
        return {
          loss: true,
          cells: [stamp(bucket.t), scopeLabel(info.scope, lang), info.losers.join(", "), ...cells],
        };
      }),
    );
  }
  return doc.finish();
}

type Stretch = { kind: "ok"; start: number; end: number; count: number } | { kind: "loss"; buckets: Bucket[] };

function stretches(buckets: Bucket[]): Stretch[] {
  const parts: Stretch[] = [];
  for (const bucket of buckets) {
    const loss = bucketScope(bucket).scope !== "aucune";
    const last = parts[parts.length - 1];
    if (!loss) {
      if (last?.kind === "ok") {
        last.end = bucket.t;
        last.count += 1;
      } else {
        parts.push({ kind: "ok", start: bucket.t, end: bucket.t, count: 1 });
      }
    } else if (last?.kind === "loss") {
      last.buckets.push(bucket);
    } else {
      parts.push({ kind: "loss", buckets: [bucket] });
    }
  }
  return parts;
}

function countLabel(count: number, one: string, many: string): string {
  return `${count.toLocaleString("fr-FR")} ${count > 1 ? many : one}`;
}

class PdfDoc {
  private pages: string[] = [];
  private commands = "";
  private y = 0;
  private pageNo = 0;
  private repeatHeader: (() => void) | null = null;

  constructor() {
    this.newPage(false);
  }

  heading(value: string, size = 16) {
    this.ensure(size + 8);
    this.commands += paint(MARGIN, this.y, size, value, INK);
    this.y -= size + 4;
  }

  muted(value: string) {
    for (const line of wrap(value, PAGE_W - MARGIN * 2, 8)) this.line(line, 8, MUTED);
  }

  line(value: string, size: number, color: string) {
    this.ensure(size + 3);
    this.commands += paint(MARGIN, this.y, size, value, color);
    this.y -= size + 3;
  }

  gap(amount: number) {
    this.y -= amount;
  }

  table(headers: string[], rows: { loss: boolean; cells: string[] }[]) {
    const widths = columnWidths(headers.length);
    const drawHeader = () => {
      this.y -= 2;
      headers.forEach((header, index) => {
        const x = MARGIN + widths.slice(0, index).reduce((sum, width) => sum + width, 0);
        this.commands += paint(x, this.y, 7, clip(header, widths[index] - 4, 7), MUTED);
      });
      this.y -= 4;
      this.commands += `${MUTED} RG\n0.4 w\n${MARGIN} ${this.y} m ${PAGE_W - MARGIN} ${this.y} l S\n`;
      this.y -= 11;
    };
    this.ensure(24);
    drawHeader();
    this.repeatHeader = drawHeader;
    for (const row of rows) {
      this.ensure(12);
      if (row.loss) {
        this.commands += `0.97 0.90 0.88 rg\n${MARGIN - 2} ${this.y - 3} ${PAGE_W - MARGIN * 2 + 4} 11 re f\n`;
      }
      row.cells.forEach((cell, index) => {
        const x = MARGIN + widths.slice(0, index).reduce((sum, width) => sum + width, 0);
        const lossCell = cell === "PERTE";
        this.commands += paint(x, this.y, 7, clip(cell, widths[index] - 4, 7), lossCell ? LOSS : INK);
      });
      this.y -= 12;
    }
    this.repeatHeader = null;
  }

  finish(): Uint8Array {
    this.pages.push(this.commands);
    return buildPdf(this.pages);
  }

  private ensure(height: number) {
    if (this.y - height < 28) this.newPage(true);
  }

  private newPage(keepTable: boolean) {
    if (this.pageNo > 0) this.pages.push(this.commands);
    this.pageNo += 1;
    this.commands = "";
    this.y = PAGE_H - 28;
    this.commands += paint(MARGIN, this.y, 8, "Pingouille", MUTED);
    this.commands += paint(PAGE_W - MARGIN - 42, this.y, 8, `Page ${this.pageNo}`, MUTED);
    this.commands += `${MUTED} RG\n0.4 w\n${MARGIN} ${this.y - 6} m ${PAGE_W - MARGIN} ${this.y - 6} l S\n`;
    this.y -= 20;
    if (keepTable) this.repeatHeader?.();
  }
}

function columnWidths(count: number): number[] {
  const usable = PAGE_W - MARGIN * 2;
  if (count <= 3) return [120, 70, Math.max(40, usable - 190)];
  const fixed = [112, 62, 120];
  const pairs = Math.max(1, (count - 3) / 2);
  const pair = (usable - fixed.reduce((sum, width) => sum + width, 0)) / pairs;
  const widths = [...fixed];
  for (let index = 0; index < pairs; index += 1) widths.push(pair * 0.58, pair * 0.42);
  return widths;
}

function paint(x: number, y: number, size: number, value: string, color: string): string {
  return `${color} rg\nBT /F1 ${size} Tf 1 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)} Tm (${pdfLiteral(value)}) Tj ET\n`;
}

function buildPdf(pages: string[]): Uint8Array {
  const total = 3 + pages.length * 2;
  const offsets = new Array<number>(total + 1).fill(0);
  let out = "%PDF-1.4\n";
  const put = (id: number, body: string) => {
    offsets[id] = out.length;
    out += `${id} 0 obj\n${body}\nendobj\n`;
  };
  const kids = pages.map((_, index) => `${4 + index * 2} 0 R`).join(" ");
  put(1, "<< /Type /Catalog /Pages 2 0 R >>");
  put(2, `<< /Type /Pages /Count ${pages.length} /Kids [${kids}] >>`);
  put(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  pages.forEach((commands, index) => {
    const pageId = 4 + index * 2;
    const streamId = pageId + 1;
    const data = commands.endsWith("\n") ? commands : `${commands}\n`;
    put(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Contents ${streamId} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
    );
    put(streamId, `<< /Length ${data.length} >>\nstream\n${data}endstream`);
  });
  const startxref = out.length;
  out += `xref\n0 ${total + 1}\n`;
  out += "0000000000 65535 f \n";
  for (let id = 1; id <= total; id += 1) {
    out += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${total + 1} /Root 1 0 R >>\nstartxref\n${startxref}\n%%EOF`;
  const bytes = new Uint8Array(out.length);
  for (let index = 0; index < out.length; index += 1) bytes[index] = out.charCodeAt(index);
  return bytes;
}

export async function downloadBytes(filename: string, bytes: Uint8Array) {
  if (import.meta.env.VITE_DESKTOP === "1") {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("save_export", { filename, body: toBase64(bytes), encoding: "base64" });
    return;
  }
  const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: "application/pdf" });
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

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  }
  return btoa(binary);
}
