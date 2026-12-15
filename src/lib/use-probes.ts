import { useMemo } from "react";
import { useServerFn } from "@tanstack/react-start";
import { discoverPaths, probeTargets } from "./probe.functions";
import type { PathResult, ProbeResult } from "./probe-types";

export type ProbeClient = {
  probe: (hosts: string[]) => Promise<ProbeResult[]>;
  discover: (hosts: string[]) => Promise<PathResult[]>;
};

export function useProbes(): ProbeClient {
  const probe = useServerFn(probeTargets);
  const discover = useServerFn(discoverPaths);
  return useMemo(
    () => ({
      probe: (hosts) => probe({ data: { hosts } }),
      discover: (hosts) => discover({ data: { hosts } }),
    }),
    [probe, discover],
  );
}
