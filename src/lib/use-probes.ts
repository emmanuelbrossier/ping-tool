import { useMemo } from "react";
import { useServerFn } from "@tanstack/react-start";
import { discoverPaths, localRanges, probeTargets, scanRange } from "./probe.functions";
import type { DiskReport, LiveReport, LocalRange, PathResult, ProbeResult, ScanReport, SwitchReport, Volume, WifiReport } from "./probe-types";
import { APP_VERSION } from "./version";

export type TermFile = {
  name: string;
  path: string;
  dir: boolean;
  size: number;
};

export type UpdateStatus = {
  current: string;
  latest: string | null;
  available: boolean;
};

export type ProbeClient = {
  probe: (hosts: string[]) => Promise<ProbeResult[]>;
  discover: (hosts: string[]) => Promise<PathResult[]>;
  scan: (range: string) => Promise<ScanReport>;
  localRanges: () => Promise<LocalRange[]>;
  openHost: (ip: string, kind: string, port?: number) => Promise<void>;
  openTool: (id: string) => Promise<void>;
  checkUpdate: () => Promise<UpdateStatus>;
  installUpdate: () => Promise<void>;
  wifiScan: () => Promise<WifiReport>;
  wifiLive: () => Promise<LiveReport>;
  diskVolumes: () => Promise<Volume[]>;
  diskScan: (root: string) => Promise<DiskReport>;
  diskDelete: (path: string) => Promise<void>;
  diskOpen: (path: string) => Promise<void>;
  diskProperties: (path: string) => Promise<void>;
  switchRead: (host: string, vendor: string, user: string, password: string, site?: string) => Promise<SwitchReport>;
  termOpen: (host: string, port: number, user: string, password: string) => Promise<number>;
  termTrust: (id: number, accept: boolean) => Promise<void>;
  termWrite: (id: number, data: number[]) => Promise<void>;
  termResize: (id: number, cols: number, rows: number) => Promise<void>;
  termClose: (id: number) => Promise<void>;
  termList: (id: number, path: string) => Promise<TermFile[]>;
  termMkdir: (id: number, path: string) => Promise<void>;
  termRemove: (id: number, path: string, dir: boolean) => Promise<void>;
  termRename: (id: number, from: string, to: string) => Promise<void>;
  termDownload: (id: number, remote: string) => Promise<void>;
  termUpload: (id: number, directory: string) => Promise<void>;
};

export function useProbes(): ProbeClient {
  const probe = useServerFn(probeTargets);
  const discover = useServerFn(discoverPaths);
  const scan = useServerFn(scanRange);
  const ranges = useServerFn(localRanges);
  return useMemo(
    () => ({
      probe: (hosts) => probe({ data: { hosts } }),
      discover: (hosts) => discover({ data: { hosts } }),
      scan: (range) => scan({ data: { range } }),
      localRanges: () => ranges(),
      openHost: async (ip, kind, port) => {
        if (kind === "web" || kind === "secure") {
          const url =
            kind === "secure"
              ? port && port !== 443
                ? `https://${ip}:${port}`
                : `https://${ip}`
              : port && port !== 80
                ? `http://${ip}:${port}`
                : `http://${ip}`;
          window.open(url, "_blank", "noopener");
          return;
        }
        throw new Error("Cet outil s’ouvre depuis le programme Windows.");
      },
      openTool: async () => {
        throw new Error("Ces outils s’ouvrent depuis le programme Windows.");
      },
      checkUpdate: async () => ({ current: APP_VERSION, latest: null, available: false }),
      installUpdate: async () => {
        throw new Error("La mise à jour s’installe depuis le programme Windows.");
      },
      wifiScan: async () => {
        throw new Error("La sonde Wi-Fi fonctionne sur le programme Windows.");
      },
      wifiLive: async () => {
        throw new Error("Le signal Wi-Fi se lit depuis le programme Windows.");
      },
      diskVolumes: async () => [],
      diskScan: async () => {
        throw new Error("L'analyse de disque fonctionne sur le programme Windows.");
      },
      diskDelete: async () => {
        throw new Error("La suppression se fait depuis le programme Windows.");
      },
      diskOpen: async () => {
        throw new Error("L'ouverture se fait depuis le programme Windows.");
      },
      diskProperties: async () => {
        throw new Error("Les propriétés s'ouvrent depuis le programme Windows.");
      },
      switchRead: async () => {
        throw new Error("La lecture des switchs se fait depuis le programme Windows.");
      },
      termOpen: async () => {
        throw new Error("Le terminal SSH s’ouvre depuis le programme Windows.");
      },
      termTrust: async () => {
        throw new Error("Le terminal SSH s’ouvre depuis le programme Windows.");
      },
      termWrite: async () => {
        throw new Error("Le terminal SSH s’ouvre depuis le programme Windows.");
      },
      termResize: async () => undefined,
      termClose: async () => undefined,
      termList: async () => [],
      termMkdir: async () => {
        throw new Error("Le terminal SSH s’ouvre depuis le programme Windows.");
      },
      termRemove: async () => {
        throw new Error("Le terminal SSH s’ouvre depuis le programme Windows.");
      },
      termRename: async () => {
        throw new Error("Le terminal SSH s’ouvre depuis le programme Windows.");
      },
      termDownload: async () => {
        throw new Error("Le terminal SSH s’ouvre depuis le programme Windows.");
      },
      termUpload: async () => {
        throw new Error("Le terminal SSH s’ouvre depuis le programme Windows.");
      },
    }),
    [probe, discover, scan, ranges],
  );
}
