import { useMemo } from "react";
import type { PathResult, ProbeResult } from "./probe-types";
import type { ProbeClient } from "./use-probes";

async function post<T>(url: string, hosts: string[]): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ hosts }),
  });
  if (!response.ok) throw new Error("Mesure impossible");
  return response.json() as Promise<T>;
}

export function useProbes(): ProbeClient {
  return useMemo(
    () => ({
      probe: (hosts) => post<ProbeResult[]>("/api/probe", hosts),
      discover: (hosts) => post<PathResult[]>("/api/paths", hosts),
    }),
    [],
  );
}
