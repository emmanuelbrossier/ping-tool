import { useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { LocalRange, PathResult, ProbeResult, ScanReport, WifiReport } from "./probe-types";
import type { ProbeClient, UpdateStatus } from "./use-probes";

export function useProbes(): ProbeClient {
  return useMemo(
    () => ({
      probe: (hosts) => invoke<ProbeResult[]>("probe", { hosts }),
      discover: (hosts) => invoke<PathResult[]>("discover", { hosts }),
      scan: (range) => invoke<ScanReport>("scan", { range }),
      localRanges: () => invoke<LocalRange[]>("local_ranges"),
      openHost: (ip, kind, port) => invoke("open_host", { ip, kind, port: port ?? null }),
      checkUpdate: () => invoke<UpdateStatus>("check_update"),
      installUpdate: () => invoke("install_update"),
      wifiScan: () => invoke<WifiReport>("wifi_scan"),
    }),
    [],
  );
}
