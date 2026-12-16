import { createServerFn } from "@tanstack/react-start";
import { assertHosts } from "./hosts";

export const probeTargets = createServerFn({ method: "POST" })
  .validator((input: { hosts: string[] }) => ({ hosts: assertHosts(input?.hosts ?? []) }))
  .handler(async ({ data }) => {
    const { probeMany } = await import("./probe.server");
    return probeMany(data.hosts);
  });

export const localRanges = createServerFn({ method: "GET" }).handler(async () => {
  const { localRanges: ranges } = await import("./probe.server");
  return ranges();
});

export const scanRange = createServerFn({ method: "POST" })
  .validator((input: { range: string }) => {
    const range = String(input?.range ?? "").trim();
    if (range.length < 3 || range.length > 80) throw new Error("Plage invalide.");
    return { range };
  })
  .handler(async ({ data }) => {
    const { scanRange: scan } = await import("./probe.server");
    return scan(data.range);
  });

export const discoverPaths = createServerFn({ method: "POST" })
  .validator((input: { hosts: string[] }) => ({ hosts: assertHosts(input?.hosts ?? []) }))
  .handler(async ({ data }) => {
    const { discoverMany } = await import("./probe.server");
    return discoverMany(data.hosts);
  });
