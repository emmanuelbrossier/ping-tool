import { createServerFn } from "@tanstack/react-start";
import { assertHosts } from "./hosts";

export const probeTargets = createServerFn({ method: "POST" })
  .validator((input: { hosts: string[] }) => ({ hosts: assertHosts(input?.hosts ?? []) }))
  .handler(async ({ data }) => {
    const { probeMany } = await import("./probe.server");
    return probeMany(data.hosts);
  });

export const discoverPaths = createServerFn({ method: "POST" })
  .validator((input: { hosts: string[] }) => ({ hosts: assertHosts(input?.hosts ?? []) }))
  .handler(async ({ data }) => {
    const { discoverMany } = await import("./probe.server");
    return discoverMany(data.hosts);
  });
