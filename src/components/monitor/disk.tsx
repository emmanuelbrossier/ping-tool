import { useEffect, useRef, useState, type ReactNode } from "react";
import { HardDrive, RefreshCw } from "lucide-react";
import type { DiskNode, DiskProgress, DiskReport, Volume } from "@/lib/probe-types";
import { useI18n } from "@/lib/i18n";
import { useProbes } from "@/lib/use-probes";

type Block = { node: DiskNode; x: number; y: number; w: number; h: number; depth: number };
type Menu = { x: number; y: number; node: DiskNode };
type Phrase = (fr: string, en: string) => string;

const FILLS = [
  ["#173e73", "#1d4e86", "#1a6280", "#1e5648", "#2a4678"],
  ["#214e8c", "#1a6d86", "#24624f", "#31548f", "#1b4570"],
  ["#2a5e9e", "#1f7c90", "#2c735c", "#3a62a0", "#245484"],
  ["#3a6eae", "#2a8a9a", "#36866c", "#4a72b0", "#2e6494"],
];

const FILLS_LIGHT = [
  ["#1a4f96", "#0c6670", "#166644", "#2e3f84", "#215ea8"],
  ["#215aab", "#127480", "#1c7550", "#3a4d96", "#286bb6"],
  ["#2868b8", "#1a8490", "#24845c", "#465aa6", "#3078c2"],
  ["#2f74c2", "#22929e", "#2c9268", "#5268b4", "#3884cc"],
];

export function DiskPanel({ active, light }: { active: boolean; light: boolean }) {
  const { t, msg, locale } = useI18n();
  const { diskVolumes, diskScan, diskDelete, diskOpen, diskProperties } = useProbes();
  const [volumes, setVolumes] = useState<Volume[]>([]);
  const [letter, setLetter] = useState("");
  const [report, setReport] = useState<DiskReport | null>(null);
  const [zoom, setZoom] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [showFree, setShowFree] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<DiskProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [properties, setProperties] = useState<DiskNode | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 520 });

  useEffect(() => {
    if (!active || volumes.length) return;
    diskVolumes()
      .then((found) => {
        setVolumes(found);
        const preferred = found.find((item) => item.letter === "C:") ?? found[0];
        if (preferred) setLetter(preferred.letter);
      })
      .catch(() => setError("Les lecteurs n'ont pas pu être lus."));
  }, [active, diskVolumes, volumes.length]);

  useEffect(() => {
    if (import.meta.env.VITE_DESKTOP !== "1") return;
    let stop = () => {};
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen<DiskProgress>("disk-progress", (event) => setProgress(event.payload)).then((unlisten) => {
        stop = unlisten;
      }),
    );
    return () => stop();
  }, []);

  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setSize({ w: node.clientWidth, h: node.clientHeight }));
    observer.observe(node);
    setSize({ w: node.clientWidth, h: node.clientHeight });
    return () => observer.disconnect();
  }, [report]);

  async function analyze(root = letter) {
    if (!root) return;
    setBusy(true);
    setError(null);
    setMenu(null);
    setProgress(null);
    try {
      const next = await diskScan(root.endsWith("\\") ? root : `${root}\\`);
      setReport(next);
      setZoom([next.tree.path]);
      setSelected(next.tree.path);
      setProperties(null);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  const current = report ? locate(report.tree, zoom) ?? report.tree : null;
  const blocks = current ? nest(visibleChildren(current, report, showFree), 0, 0, size.w, size.h, 0) : [];

  function zoomIn(node: DiskNode) {
    if (node.kind !== "dir" || node.children.length === 0) return;
    setZoom((path) => [...path, node.path]);
    setSelected(node.path);
    setMenu(null);
  }

  function zoomOut() {
    setZoom((path) => (path.length > 1 ? path.slice(0, -1) : path));
    setMenu(null);
  }

  function zoomFull() {
    if (!report) return;
    setZoom([report.tree.path]);
    setMenu(null);
  }

  async function remove(node: DiskNode) {
    if (!node.path) return;
    const size = formatBytes(node.bytes, locale, t);
    const accepted = window.confirm(t(`Supprimer définitivement\n${node.path}\n\n${size} ?`, `Permanently delete\n${node.path}\n\n${size}?`));
    if (!accepted || !report) return;
    setMenu(null);
    try {
      await diskDelete(node.path);
      setReport({ ...report, scanned: Math.max(0, report.scanned - node.bytes), tree: drop(report.tree, node.path) });
      setZoom((path) => path.filter((item) => item !== node.path));
      setProperties(null);
    } catch (caught) {
      setError(messageOf(caught));
    }
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3 p-4" onClick={() => setMenu(null)}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-56 flex-col gap-1 text-xs text-muted" id="disk-picker">
          {t("Lecteur", "Drive")}
          <select
            value={letter}
            onChange={(event) => setLetter(event.target.value)}
            className="h-9 rounded-lg border border-line bg-surface px-2 text-sm text-fg"
          >
            {volumes.length === 0 ? <option value="">{t("Aucun lecteur", "No drive")}</option> : null}
            {volumes.map((volume) => (
              <option key={volume.letter} value={volume.letter}>
                {volume.letter} · {diskLabel(volume.label, t)} · {t(`${formatBytes(volume.free, locale, t)} libres`, `${formatBytes(volume.free, locale, t)} free`)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={busy || !letter}
          onClick={() => void analyze()}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-signal px-3 text-sm font-medium text-bg disabled:opacity-60"
        >
          <RefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
          {busy ? t("Analyse…", "Scanning…") : t("Analyser", "Scan")}
        </button>
        {report ? (
          <p className="pb-1 text-xs text-muted">
            {t(
              `${formatBytes(report.scanned, locale, t)} analysés · ${formatBytes(report.free, locale, t)} libres · ${report.files.toLocaleString(locale)} fichiers`,
              `${formatBytes(report.scanned, locale, t)} scanned · ${formatBytes(report.free, locale, t)} free · ${report.files.toLocaleString(locale)} ${report.files === 1 ? "file" : "files"}`,
            )}
            {report.denied
              ? t(
                  ` · ${report.denied.toLocaleString(locale)} dossiers inaccessibles`,
                  ` · ${report.denied.toLocaleString(locale)} inaccessible ${report.denied === 1 ? "folder" : "folders"}`,
                )
              : ""}
          </p>
        ) : null}
      </div>
      {error ? <p className="text-sm text-loss">{diskError(error, t, msg)}</p> : null}
      {busy ? (
        <p className="truncate text-xs text-muted">
          {progress
            ? t(
                `${progress.files.toLocaleString(locale)} fichiers · ${progress.path}`,
                `${progress.files.toLocaleString(locale)} ${progress.files === 1 ? "file" : "files"} · ${progress.path}`,
              )
            : t("Lecture du disque…", "Reading the disk…")}
        </p>
      ) : null}
      {current ? (
        <div className="flex flex-wrap items-center gap-1 text-xs text-muted">
          {zoom.map((path, index) => (
            <button key={path} type="button" onClick={() => setZoom(zoom.slice(0, index + 1))} className="rounded-md px-1.5 py-1 hover:bg-surface hover:text-fg">
              {index === 0 ? report?.root.replace(/\\$/, "") : nameOf(path)}
              {index < zoom.length - 1 ? " /" : ""}
            </button>
          ))}
        </div>
      ) : null}
      <div ref={frame} className="relative min-h-80 flex-1 overflow-hidden rounded-xl border border-line bg-bg">
        {blocks.map((block) => {
          const activeBlock = selected === block.node.path && block.node.kind !== "free";
          return (
            <button
              key={`${block.node.kind}-${block.node.path || block.node.name}-${block.x}-${block.y}`}
              type="button"
              title={`${diskLabel(block.node.name, t)} · ${formatBytes(block.node.bytes, locale, t)}`}
              onClick={(event) => {
                event.stopPropagation();
                setSelected(block.node.path || null);
                setMenu(null);
              }}
              onDoubleClick={() => zoomIn(block.node)}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setSelected(block.node.path || null);
                setMenu({ x: event.clientX, y: event.clientY, node: block.node });
              }}
              className="absolute overflow-hidden text-left"
              style={{
                left: block.x + 1,
                top: block.y + 1,
                width: Math.max(0, block.w - 2),
                height: Math.max(0, block.h - 2),
                background: fill(block.node, block.depth, light),
                outline: activeBlock ? (light ? "2px solid #152033" : "2px solid #5aa7ff") : light ? "1px solid rgba(255,255,255,0.55)" : "1px solid rgba(8,14,24,0.35)",
                borderRadius: block.depth === 0 ? 6 : 3,
              }}
            >
              {caption(block, light, t, locale)}
            </button>
          );
        })}
        {!report && !busy ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-muted">
            <HardDrive className="size-6 text-signal" aria-hidden="true" />
            <p className="text-sm">{t("Choisis un lecteur, puis analyse-le.", "Choose a drive, then scan it.")}</p>
          </div>
        ) : null}
      </div>
      {properties ? (
        <div className="rounded-xl border border-line bg-surface px-4 py-3 text-sm">
          <p className="font-medium">{diskLabel(properties.name, t)}</p>
          <p className="mt-1 break-all font-mono text-xs text-muted">{properties.path || t("Regroupement de petits éléments", "Group of small items")}</p>
          <p className="mt-2 text-muted">
            {formatBytes(properties.bytes, locale, t)}
            {report ? ` · ${percent(properties.bytes, Math.max(report.total, report.scanned + report.free), locale, t)}` : ""}
            {properties.files
              ? t(
                  ` · ${properties.files.toLocaleString(locale)} fichiers`,
                  ` · ${properties.files.toLocaleString(locale)} ${properties.files === 1 ? "file" : "files"}`,
                )
              : ""}
          </p>
        </div>
      ) : null}
      {menu ? (
        <div
          className="fixed z-30 min-w-52 rounded-xl border border-line bg-surface py-1 text-sm shadow-xl"
          style={{ left: Math.min(menu.x, window.innerWidth - 230), top: Math.min(menu.y, window.innerHeight - 320) }}
          onClick={(event) => event.stopPropagation()}
        >
          <MenuButton disabled={menu.node.kind !== "dir" || menu.node.children.length === 0} onClick={() => zoomIn(menu.node)}>
            {t("Zoom avant", "Zoom in")}
          </MenuButton>
          <MenuButton disabled={!report || zoom.length < 2} onClick={zoomOut}>
            {t("Zoom arrière", "Zoom out")}
          </MenuButton>
          <MenuButton disabled={!report} onClick={zoomFull}>
            {t("Vue entière", "Full view")}
          </MenuButton>
          <div className="my-1 border-t border-line" />
          <MenuButton
            disabled={!menu.node.path}
            onClick={() => {
              setMenu(null);
              void diskOpen(menu.node.path).catch((caught) => setError(messageOf(caught)));
            }}
          >
            {t("Ouvrir", "Open")}
          </MenuButton>
          <MenuButton disabled={!menu.node.path} onClick={() => void remove(menu.node)}>
            {t("Supprimer", "Delete")}
          </MenuButton>
          <div className="my-1 border-t border-line" />
          <MenuButton
            onClick={() => {
              document.getElementById("disk-picker")?.scrollIntoView({ block: "nearest" });
              setMenu(null);
            }}
          >
            {t("Choisir un disque", "Choose a disk")}
          </MenuButton>
          <MenuButton disabled={busy || !letter} onClick={() => void analyze()}>
            {t("Réanalyser", "Scan again")}
          </MenuButton>
          <MenuButton
            onClick={() => {
              setShowFree((value) => !value);
              setMenu(null);
            }}
          >
            {`${showFree ? "✓ " : ""}${t("Afficher l'espace libre", "Show free space")}`}
          </MenuButton>
          <MenuButton
            onClick={() => {
              setProperties(menu.node);
              setMenu(null);
              if (menu.node.path) void diskProperties(menu.node.path).catch((caught) => setError(messageOf(caught)));
            }}
          >
            {t("Propriétés", "Properties")}
          </MenuButton>
        </div>
      ) : null}
    </section>
  );
}

function MenuButton({ children, disabled, onClick }: { children: ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="block w-full px-3 py-1.5 text-left hover:bg-signal-dim disabled:opacity-40">
      {children}
    </button>
  );
}

function visibleChildren(node: DiskNode, report: DiskReport | null, showFree: boolean): DiskNode[] {
  const children = node.children.filter((child) => child.bytes > 0);
  if (!showFree || !report || node.path !== report.tree.path || report.free <= 0) return children;
  return [
    ...children,
    { name: "Espace libre", path: "", bytes: report.free, files: 0, kind: "free", children: [] },
  ];
}

function locate(node: DiskNode, path: string[]): DiskNode | null {
  let current = node;
  for (const item of path.slice(1)) {
    const next = current.children.find((child) => child.path === item);
    if (!next) return current;
    current = next;
  }
  return current;
}

function drop(node: DiskNode, path: string): DiskNode {
  let removed = 0;
  let files = 0;
  const children = node.children.flatMap((child) => {
    if (child.path === path) {
      removed += child.bytes;
      files += child.files;
      return [];
    }
    const next = drop(child, path);
    if (next !== child) {
      removed += child.bytes - next.bytes;
      files += child.files - next.files;
    }
    return [next];
  });
  if (removed === 0) return node;
  return { ...node, bytes: Math.max(0, node.bytes - removed), files: Math.max(0, node.files - files), children };
}

function nest(nodes: DiskNode[], x: number, y: number, width: number, height: number, depth: number): Block[] {
  const placed = place(nodes, width, height);
  const out: Block[] = [];
  for (const block of placed) {
    const next = { ...block, x: block.x + x, y: block.y + y, depth };
    out.push(next);
    if (next.node.kind === "dir" && next.node.children.length > 0 && captionHeight(next) > 0 && depth < 6) {
      const header = captionHeight(next);
      out.push(...nest(next.node.children.filter((child) => child.bytes > 0), next.x + 2, next.y + header, next.w - 4, next.h - header - 2, depth + 1));
    }
  }
  return out;
}

function place(nodes: DiskNode[], width: number, height: number): Block[] {
  const total = nodes.reduce((sum, node) => sum + node.bytes, 0);
  if (total <= 0 || width < 8 || height < 8) return [];
  const items = nodes.map((node) => ({ node, area: (node.bytes / total) * width * height }));
  const out: Block[] = [];
  squarify(items, [], Math.min(width, height), { x: 0, y: 0, w: width, h: height }, out);
  return out.filter((block) => block.w >= 2 && block.h >= 2);
}

type RowItem = { node: DiskNode; area: number };
type Frame = { x: number; y: number; w: number; h: number };

function squarify(rest: RowItem[], row: RowItem[], side: number, frame: Frame, out: Block[]) {
  if (rest.length === 0) {
    paint(row, frame, out);
    return;
  }
  const next = rest[0];
  if (row.length === 0 || aspect(row, side) >= aspect([...row, next], side)) {
    squarify(rest.slice(1), [...row, next], side, frame, out);
  } else {
    const remaining = paint(row, frame, out);
    squarify(rest, [], Math.min(remaining.w, remaining.h), remaining, out);
  }
}

function paint(row: RowItem[], frame: Frame, out: Block[]): Frame {
  if (row.length === 0 || frame.w <= 0 || frame.h <= 0) return frame;
  const sum = row.reduce((total, item) => total + item.area, 0);
  const horizontal = frame.w >= frame.h;
  const length = horizontal ? frame.h : frame.w;
  const thickness = length === 0 ? 0 : sum / length;
  let offset = 0;
  for (const item of row) {
    const extent = thickness === 0 ? 0 : item.area / thickness;
    out.push(
      horizontal
        ? { node: item.node, x: frame.x, y: frame.y + offset, w: thickness, h: extent, depth: 0 }
        : { node: item.node, x: frame.x + offset, y: frame.y, w: extent, h: thickness, depth: 0 },
    );
    offset += extent;
  }
  return horizontal
    ? { x: frame.x + thickness, y: frame.y, w: Math.max(0, frame.w - thickness), h: frame.h }
    : { x: frame.x, y: frame.y + thickness, w: frame.w, h: Math.max(0, frame.h - thickness) };
}

function aspect(row: RowItem[], side: number): number {
  const sum = row.reduce((total, item) => total + item.area, 0);
  const areas = row.map((item) => item.area);
  const max = Math.max(...areas);
  const min = Math.min(...areas);
  const side2 = side * side;
  const sum2 = sum * sum;
  if (sum2 === 0 || min === 0) return Infinity;
  return Math.max((side2 * max) / sum2, sum2 / (side2 * min));
}

function captionHeight(block: { w: number; h: number; node: DiskNode }): number {
  if (block.node.kind !== "dir" || block.w < 52 || block.h < 30) return 0;
  return block.w > 140 && block.h > 56 ? 18 : 15;
}

function caption(block: Block, light: boolean, t: Phrase, locale: string) {
  const height = captionHeight(block);
  const pale = light && (block.node.kind === "free" || block.node.kind === "other");
  const ink = pale ? "text-[#152033]" : "text-white";
  const inkSoft = pale ? "text-[#152033]/70" : "text-white/80";
  const band = pale ? "rgba(255,255,255,0.78)" : light ? "rgba(8,16,32,0.34)" : "rgba(5, 10, 18, 0.62)";
  const name = diskLabel(block.node.name, t);
  const size = formatBytes(block.node.bytes, locale, t);
  if (height > 0) {
    return (
      <span className={`absolute inset-x-0 top-0 flex items-center gap-1 px-1.5 text-[11px] font-semibold leading-none ${ink}`} style={{ height, background: band }}>
        <span className="truncate">{name}</span>
        {block.w > 120 ? <span className={`shrink-0 text-[10px] font-normal ${inkSoft}`}>{size}</span> : null}
      </span>
    );
  }
  if (block.w > 72 && block.h > 34) {
    return (
      <span className={`flex h-full flex-col justify-center px-1.5 text-[11px] font-semibold leading-tight ${ink}`}>
        <span className="truncate">{name}</span>
        <span className={`truncate text-[10px] font-normal ${inkSoft}`}>{size}</span>
      </span>
    );
  }
  if (block.w > 40 && block.h > 16) {
    return <span className={`block truncate px-1 pt-0.5 text-[10px] font-medium leading-tight ${ink}`}>{name}</span>;
  }
  return null;
}

function fill(node: DiskNode, depth: number, light: boolean): string {
  if (node.kind === "free") return light ? "rgba(93,112,144,0.10)" : "rgba(143,160,184,0.16)";
  if (node.kind === "other") return light ? "rgba(93,112,144,0.20)" : "rgba(143,160,184,0.28)";
  const palette = light ? FILLS_LIGHT : FILLS;
  const row = palette[depth % palette.length];
  let hash = 0;
  for (let index = 0; index < node.name.length; index += 1) hash = (hash + node.name.charCodeAt(index) * (index + 1)) % row.length;
  return row[hash];
}

function nameOf(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function percent(part: number, total: number, locale: string, t: Phrase): string {
  if (total <= 0) return t("0 %", "0%");
  const text = ((part / total) * 100).toLocaleString(locale, { maximumFractionDigits: 1 });
  return t(`${text} %`, `${text}%`);
}

function formatBytes(value: number, locale: string, t: Phrase): string {
  const units = [t("o", "B"), t("Ko", "KB"), t("Mo", "MB"), t("Go", "GB"), t("To", "TB")];
  let size = value;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  const digits = index === 0 || size >= 100 ? 0 : 1;
  return `${size.toLocaleString(locale, { maximumFractionDigits: digits, minimumFractionDigits: digits })} ${units[index]}`;
}

function diskLabel(name: string, t: Phrase): string {
  if (name === "Espace libre") return t("Espace libre", "Free space");
  if (name === "Petits fichiers") return t("Petits fichiers", "Small files");
  if (name === "Autres") return t("Autres", "Other");
  if (name === "Disque amovible") return t("Disque amovible", "Removable disk");
  if (name === "Lecteur réseau") return t("Lecteur réseau", "Network drive");
  if (name === "Disque mémoire") return t("Disque mémoire", "RAM disk");
  if (name === "Disque local") return t("Disque local", "Local disk");
  return name;
}

function diskError(error: string, t: Phrase, msg: (message: string) => string): string {
  if (error === "Les lecteurs n'ont pas pu être lus.") return t("Les lecteurs n'ont pas pu être lus.", "The drives could not be read.");
  if (error === "Action impossible.") return t("Action impossible.", "Action failed.");
  return msg(error);
}

function messageOf(caught: unknown): string {
  if (typeof caught === "string" && caught) return caught;
  if (caught instanceof Error && caught.message) return caught.message;
  return "Action impossible.";
}
