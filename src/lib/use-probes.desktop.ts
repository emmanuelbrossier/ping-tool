import { useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { PathResult, ProbeResult } from "./probe-types";
import type { ProbeClient } from "./use-probes";

export function useProbes(): ProbeClient {
  return useMemo(
    () => ({
      probe: (hosts) => invoke<ProbeResult[]>("probe", { hosts }),
      discover: (hosts) => invoke<PathResult[]>("discover", { hosts }),
    }),
    [],
  );
}
