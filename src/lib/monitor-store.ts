import { create } from "zustand";
import { MAX_TARGETS, normalizeHost } from "./hosts";
import type { HopResult, PathMode, ProbeMethod, ProbeResult, PathResult } from "./probe-types";
import type { Sample } from "./stats";

const STORAGE_KEY = "tracegrid.v1";
const MAX_SAMPLES = 900;

export type Target = {
  id: string;
  host: string;
  running: boolean;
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
  targets: Array<Pick<Target, "id" | "host" | "running">>;
  selectedId: string | null;
  intervalMs: number;
  focusMs: number;
};

type MonitorState = {
  targets: Target[];
  selectedId: string | null;
  intervalMs: number;
  focusMs: number;
  hydrated: boolean;
  hydrate: () => void;
  addTarget: (raw: string) => string | null;
  removeTarget: (id: string) => void;
  toggle: (id: string) => void;
  select: (id: string) => void;
  setIntervalMs: (intervalMs: number) => void;
  setFocusMs: (focusMs: number) => void;
  applyProbes: (results: ProbeResult[]) => void;
  applyPaths: (results: PathResult[]) => void;
};

function blankTarget(host: string): Target {
  return {
    id: crypto.randomUUID(),
    host,
    running: true,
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
    targets: state.targets.map(({ id, host, running }) => ({ id, host, running })),
    selectedId: state.selectedId,
    intervalMs: state.intervalMs,
    focusMs: state.focusMs,
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
}

export const useMonitor = create<MonitorState>((set, get) => ({
  targets: [],
  selectedId: null,
  intervalMs: 2000,
  focusMs: 5 * 60 * 1000,
  hydrated: false,
  hydrate: () => {
    if (get().hydrated || typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        set({ hydrated: true });
        return;
      }
      const saved = JSON.parse(raw) as Persisted;
      const targets = (saved.targets ?? []).slice(0, MAX_TARGETS).map((item) => ({
        ...blankTarget(item.host),
        id: item.id || crypto.randomUUID(),
        running: item.running !== false,
      }));
      const selectedId = targets.some((target) => target.id === saved.selectedId)
        ? saved.selectedId
        : (targets[0]?.id ?? null);
      set({
        targets,
        selectedId,
        intervalMs: saved.intervalMs || 2000,
        focusMs: typeof saved.focusMs === "number" ? saved.focusMs : 5 * 60 * 1000,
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
    const { targets } = get();
    if (targets.length >= MAX_TARGETS) return `${MAX_TARGETS} cibles maximum.`;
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
    set({ intervalMs });
    persist(get());
  },
  setFocusMs: (focusMs) => {
    set({ focusMs });
    persist(get());
  },
  applyProbes: (results) => {
    const byHost = new Map(results.map((result) => [result.host, result]));
    set({
      targets: get().targets.map((target) => {
        const result = byHost.get(target.host);
        if (!result) return target;
        const sample: Sample = { t: result.at, rttMs: result.rttMs, loss: result.loss };
        return {
          ...target,
          ip: result.ip ?? target.ip,
          method: result.method,
          port: result.port,
          error: result.error,
          samples: [...target.samples, sample].slice(-MAX_SAMPLES),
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
