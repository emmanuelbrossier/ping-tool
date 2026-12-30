import { create } from "zustand";
import { PROBE_LIMIT, normalizeHost } from "./hosts";
import type { HopResult, PathMode, ProbeMethod, ProbeResult, PathResult } from "./probe-types";
import type { Sample } from "./stats";

const STORAGE_KEY = "tracegrid.v2";
const MAX_SAMPLES = 90_000;

export type Target = {
  id: string;
  host: string;
  running: boolean;
  inReport: boolean;
  ip: string | null;
  method: ProbeMethod | null;
  port: number | null;
  error: string | null;
  samples: Sample[];
  hops: HopResult[];
  pathMode: PathMode | null;
  pathError: string | null;
};

type Persisted = {
  targets: Array<Pick<Target, "id" | "host" | "running" | "inReport">>;
  selectedId: string | null;
  intervalMs: number;
  focusMs: number;
  capacity: number;
  folders?: FavoriteFolder[];
  sshFolders?: SshFolder[];
};

export type FavoriteHost = {
  host: string;
  label: string;
};

export type FavoriteFolder = {
  id: string;
  name: string;
  collapsed: boolean;
  hosts: FavoriteHost[];
};

export type SshFavorite = {
  host: string;
  port: number;
  user: string;
  label: string;
};

export type SshFolder = {
  id: string;
  name: string;
  collapsed: boolean;
  entries: SshFavorite[];
};

type MonitorState = {
  targets: Target[];
  selectedId: string | null;
  intervalMs: number;
  focusMs: number;
  capacity: number;
  folders: FavoriteFolder[];
  sshFolders: SshFolder[];
  hydrated: boolean;
  hydrate: () => void;
  addTarget: (raw: string) => string | null;
  removeTarget: (id: string) => void;
  toggle: (id: string) => void;
  select: (id: string) => void;
  setIntervalMs: (intervalMs: number) => void;
  setFocusMs: (focusMs: number) => void;
  setCapacity: (capacity: number) => void;
  addFolder: (name: string) => string | null;
  removeFolder: (id: string) => void;
  addFavorite: (folderId: string, raw: string, label: string) => string | null;
  removeFavorite: (folderId: string, host: string) => void;
  toggleFolder: (id: string) => void;
  addSshFolder: (name: string) => string | null;
  removeSshFolder: (id: string) => void;
  addSshFavorite: (folderId: string, rawHost: string, rawPort: string, rawUser: string, label: string) => string | null;
  removeSshFavorite: (folderId: string, host: string, port: number, user: string) => void;
  toggleSshFolder: (id: string) => void;
  toggleReport: (id: string) => void;
  setAllReport: (included: boolean) => void;
  applyProbes: (results: ProbeResult[]) => void;
  applyPaths: (results: PathResult[]) => void;
};

function readFavorite(item: unknown): FavoriteHost | null {
  if (typeof item === "string" && item.trim()) return { host: item.trim(), label: "" };
  if (!item || typeof item !== "object" || !("host" in item)) return null;
  const host = String((item as { host?: unknown }).host ?? "").trim();
  if (!host) return null;
  const label = String((item as { label?: unknown }).label ?? "").trim().replace(/\s+/g, " ").slice(0, 48);
  return { host, label };
}

function sanitizeFolders(value: FavoriteFolder[] | undefined): FavoriteFolder[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 40).flatMap((folder) => {
    if (!folder || typeof folder.name !== "string" || typeof folder.id !== "string") return [];
    const name = folder.name.trim().slice(0, 48);
    if (!name) return [];
    const hosts = (Array.isArray(folder.hosts) ? folder.hosts : [])
      .map(readFavorite)
      .filter((item): item is FavoriteHost => item != null)
      .slice(0, 40);
    return [{ id: folder.id, name, collapsed: folder.collapsed !== false, hosts }];
  });
}

function readSshFavorite(item: unknown): SshFavorite | null {
  if (!item || typeof item !== "object") return null;
  const record = item as { host?: unknown; port?: unknown; user?: unknown; label?: unknown };
  let host: string;
  try {
    host = normalizeHost(String(record.host ?? ""));
  } catch {
    return null;
  }
  const port = Number(record.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  const user = String(record.user ?? "").trim();
  if (!user || user.length > 64 || /[\s\u0000-\u001f]/.test(user)) return null;
  const label = String(record.label ?? "").trim().replace(/\s+/g, " ").slice(0, 48);
  return { host, port, user, label };
}

function sanitizeSshFolders(value: SshFolder[] | undefined): SshFolder[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 40).flatMap((folder) => {
    if (!folder || typeof folder.name !== "string" || typeof folder.id !== "string") return [];
    const name = folder.name.trim().slice(0, 48);
    if (!name) return [];
    const entries = (Array.isArray(folder.entries) ? folder.entries : [])
      .map(readSshFavorite)
      .filter((item): item is SshFavorite => item != null)
      .slice(0, 40);
    return [{ id: folder.id, name, collapsed: folder.collapsed !== false, entries }];
  });
}

function clampCapacity(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 10;
  return Math.min(PROBE_LIMIT, Math.max(1, Math.round(value)));
}

function normalizeFocus(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 60 * 1000) return 60 * 60 * 1000;
  const rounded = Math.min(24 * 60 * 60 * 1000, Math.round(value));
  if (rounded === 5 * 60 * 1000 || rounded === 10 * 60 * 1000 || rounded === 30 * 60 * 1000) return 60 * 60 * 1000;
  return rounded;
}

function clampInterval(value: number | undefined, fallback = 100): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(60_000, Math.max(10, Math.round(value)));
}

function keepCount(intervalMs: number, focusMs: number): number {
  const windowMs = Math.min(Math.max(focusMs, 5 * 60 * 1000), 24 * 60 * 60 * 1000);
  return Math.min(MAX_SAMPLES, Math.ceil(windowMs / Math.max(intervalMs, 10)) + 120);
}

function blankTarget(host: string): Target {
  return {
    id: crypto.randomUUID(),
    host,
    running: true,
    inReport: true,
    ip: null,
    method: null,
    port: null,
    error: null,
    samples: [],
    hops: [],
    pathMode: null,
    pathError: null,
  };
}

function persist(state: MonitorState) {
  if (typeof window === "undefined") return;
  const payload: Persisted = {
    targets: state.targets.map(({ id, host, running, inReport }) => ({ id, host, running, inReport })),
    selectedId: state.selectedId,
    intervalMs: state.intervalMs,
    focusMs: state.focusMs,
    capacity: state.capacity,
    folders: state.folders,
    sshFolders: state.sshFolders,
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
}

export const useMonitor = create<MonitorState>((set, get) => ({
  targets: [],
  selectedId: null,
  intervalMs: 100,
  focusMs: 60 * 60 * 1000,
  capacity: 10,
  folders: [],
  sshFolders: [],
  hydrated: false,
  hydrate: () => {
    if (get().hydrated || typeof window === "undefined") return;
    try {
      const raw =
        window.localStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem("tracegrid.v1");
      if (!raw) {
        set({ hydrated: true });
        return;
      }
      const saved = JSON.parse(raw) as Persisted;
      const targets = (saved.targets ?? []).slice(0, PROBE_LIMIT).map((item) => ({
        ...blankTarget(item.host),
        id: item.id || crypto.randomUUID(),
        running: item.running !== false,
        inReport: item.inReport !== false,
      }));
      const selectedId = targets.some((target) => target.id === saved.selectedId)
        ? saved.selectedId
        : (targets[0]?.id ?? null);
      set({
        targets,
        selectedId,
        intervalMs: clampInterval(saved.intervalMs, 100),
        focusMs: normalizeFocus(saved.focusMs),
        capacity: clampCapacity(saved.capacity),
        folders: sanitizeFolders(saved.folders),
        sshFolders: sanitizeSshFolders(saved.sshFolders),
        hydrated: true,
      });
    } catch {
      set({ hydrated: true });
    }
  },
  addTarget: (raw) => {
    let host: string;
    try {
      host = normalizeHost(raw);
    } catch (error) {
      return error instanceof Error ? error.message : "Hôte invalide.";
    }
    const { targets, capacity } = get();
    if (targets.length >= capacity) return `${capacity} cibles : augmentez le nombre pour en ajouter.`;
    if (targets.some((target) => target.host === host)) return "Cette cible est déjà suivie.";
    const target = blankTarget(host);
    set({ targets: [...targets, target], selectedId: target.id });
    persist(get());
    return null;
  },
  removeTarget: (id) => {
    const targets = get().targets.filter((target) => target.id !== id);
    const selectedId = get().selectedId === id ? (targets[0]?.id ?? null) : get().selectedId;
    set({ targets, selectedId });
    persist(get());
  },
  toggle: (id) => {
    set({
      targets: get().targets.map((target) =>
        target.id === id ? { ...target, running: !target.running } : target,
      ),
    });
    persist(get());
  },
  select: (id) => set({ selectedId: id }),
  setIntervalMs: (intervalMs) => {
    set({ intervalMs: clampInterval(intervalMs, get().intervalMs) });
    persist(get());
  },
  setFocusMs: (focusMs) => {
    set({ focusMs });
    persist(get());
  },
  setCapacity: (value) => {
    set({ capacity: clampCapacity(value) });
    persist(get());
  },
  addFolder: (raw) => {
    const name = raw.trim().replace(/\s+/g, " ");
    if (name.length < 1 || name.length > 48) return "Nom de dossier : 1 à 48 caractères.";
    const folders = get().folders;
    if (folders.length >= 40) return "40 dossiers maximum.";
    if (folders.some((folder) => folder.name.toLowerCase() === name.toLowerCase())) return "Ce dossier existe déjà.";
    set({ folders: [...folders, { id: crypto.randomUUID(), name, collapsed: false, hosts: [] }] });
    persist(get());
    return null;
  },
  removeFolder: (id) => {
    set({ folders: get().folders.filter((folder) => folder.id !== id) });
    persist(get());
  },
  addFavorite: (folderId, raw, note) => {
    let host: string;
    try {
      host = normalizeHost(raw);
    } catch (error) {
      return error instanceof Error ? error.message : "Hôte invalide.";
    }
    const label = note.trim().replace(/\s+/g, " ").slice(0, 48);
    const folder = get().folders.find((item) => item.id === folderId);
    if (!folder) return "Dossier introuvable.";
    if (folder.hosts.some((item) => item.host === host)) return "Déjà dans ce dossier.";
    if (folder.hosts.length >= 40) return "40 adresses maximum dans ce dossier.";
    set({
      folders: get().folders.map((item) =>
        item.id === folderId ? { ...item, collapsed: false, hosts: [...item.hosts, { host, label }] } : item,
      ),
    });
    persist(get());
    return null;
  },
  removeFavorite: (folderId, host) => {
    set({
      folders: get().folders.map((folder) =>
        folder.id === folderId ? { ...folder, hosts: folder.hosts.filter((item) => item.host !== host) } : folder,
      ),
    });
    persist(get());
  },
  toggleFolder: (id) => {
    set({
      folders: get().folders.map((folder) => (folder.id === id ? { ...folder, collapsed: !folder.collapsed } : folder)),
    });
    persist(get());
  },
  addSshFolder: (raw) => {
    const name = raw.trim().replace(/\s+/g, " ");
    if (name.length < 1 || name.length > 48) return "Nom de dossier : 1 à 48 caractères.";
    const sshFolders = get().sshFolders;
    if (sshFolders.length >= 40) return "40 dossiers maximum.";
    if (sshFolders.some((folder) => folder.name.toLowerCase() === name.toLowerCase())) return "Ce dossier existe déjà.";
    set({ sshFolders: [...sshFolders, { id: crypto.randomUUID(), name, collapsed: false, entries: [] }] });
    persist(get());
    return null;
  },
  removeSshFolder: (id) => {
    set({ sshFolders: get().sshFolders.filter((folder) => folder.id !== id) });
    persist(get());
  },
  addSshFavorite: (folderId, rawHost, rawPort, rawUser, note) => {
    let host: string;
    try {
      host = normalizeHost(rawHost);
    } catch (error) {
      return error instanceof Error ? error.message : "Hôte invalide.";
    }
    const port = Number(rawPort.trim() || "22");
    if (!Number.isInteger(port) || port < 1 || port > 65535) return "Port : un nombre entre 1 et 65535.";
    const user = rawUser.trim();
    if (!user || user.length > 64 || /[\s\u0000-\u001f]/.test(user)) return "Indiquez l’identifiant.";
    const label = note.trim().replace(/\s+/g, " ").slice(0, 48);
    const folder = get().sshFolders.find((item) => item.id === folderId);
    if (!folder) return "Dossier introuvable.";
    if (folder.entries.some((item) => item.host === host && item.port === port && item.user === user)) return "Déjà dans ce dossier.";
    if (folder.entries.length >= 40) return "40 connexions maximum dans ce dossier.";
    set({
      sshFolders: get().sshFolders.map((item) =>
        item.id === folderId ? { ...item, collapsed: false, entries: [...item.entries, { host, port, user, label }] } : item,
      ),
    });
    persist(get());
    return null;
  },
  removeSshFavorite: (folderId, host, port, user) => {
    set({
      sshFolders: get().sshFolders.map((folder) =>
        folder.id === folderId
          ? { ...folder, entries: folder.entries.filter((item) => item.host !== host || item.port !== port || item.user !== user) }
          : folder,
      ),
    });
    persist(get());
  },
  toggleSshFolder: (id) => {
    set({
      sshFolders: get().sshFolders.map((folder) => (folder.id === id ? { ...folder, collapsed: !folder.collapsed } : folder)),
    });
    persist(get());
  },
  toggleReport: (id) => {
    set({
      targets: get().targets.map((target) =>
        target.id === id ? { ...target, inReport: !target.inReport } : target,
      ),
    });
    persist(get());
  },
  setAllReport: (included) => {
    set({ targets: get().targets.map((target) => ({ ...target, inReport: included })) });
    persist(get());
  },
  applyProbes: (results) => {
    const byHost = new Map(results.map((result) => [result.host, result]));
    set({
      targets: get().targets.map((target) => {
        const result = byHost.get(target.host);
        if (!result) return target;
        const sample: Sample = { t: result.at, rttMs: result.rttMs, loss: result.loss };
        const samples = target.samples;
        samples.push(sample);
        const keep = keepCount(get().intervalMs, get().focusMs);
        if (samples.length > keep) samples.splice(0, samples.length - keep);
        return {
          ...target,
          ip: result.ip ?? target.ip,
          method: result.method,
          port: result.port,
          error: result.error,
          samples,
        };
      }),
    });
  },
  applyPaths: (results) => {
    const byHost = new Map(results.map((result) => [result.host, result]));
    set({
      targets: get().targets.map((target) => {
        const result = byHost.get(target.host);
        if (!result) return target;
        return {
          ...target,
          ip: result.ip ?? target.ip,
          hops: result.hops,
          pathMode: result.mode,
          pathError: result.error,
        };
      }),
    });
  },
}));
