import { useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { DiskReport, LiveReport, LocalRange, PathResult, ProbeResult, ScanReport, SwitchReport, Volume, WifiReport } from "./probe-types";
import type { ProbeClient, UpdateStatus } from "./use-probes";

export function useProbes(): ProbeClient {
  return useMemo(
    () => ({
      probe: (hosts) => invoke<ProbeResult[]>("probe", { hosts }),
      discover: (hosts) => invoke<PathResult[]>("discover", { hosts }),
      scan: (range) => invoke<ScanReport>("scan", { range }),
      localRanges: () => invoke<LocalRange[]>("local_ranges"),
      openHost: (ip, kind, port) => invoke("open_host", { ip, kind, port: port ?? null }),
      openTool: (id) => invoke("open_tool", { id }),
      checkUpdate: () => invoke<UpdateStatus>("check_update"),
      installUpdate: () => invoke("install_update"),
      wifiScan: () => invoke<WifiReport>("wifi_scan"),
      wifiLive: () => invoke<LiveReport>("wifi_live"),
      diskVolumes: () => invoke<Volume[]>("disk_volumes"),
      diskScan: (root) => invoke<DiskReport>("disk_scan", { root }),
      diskDelete: (path) => invoke("disk_delete", { path }),
      diskOpen: (path) => invoke("disk_open", { path }),
      diskProperties: (path) => invoke("disk_properties", { path }),
      switchRead: (host, vendor, user, password, site) => invoke<SwitchReport>("switch_read", { host, vendor, user, password, site: site ?? null }),
    }),
    [],
  );
}
