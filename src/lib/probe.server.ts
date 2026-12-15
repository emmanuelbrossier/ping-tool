import { execFile } from "node:child_process";
import dns from "node:dns/promises";
import net from "node:net";
import { isBlockedAddress, isPrivateIpv4, parseIpv4 } from "./hosts";
import type { HopResult, PathResult, ProbeResult } from "./probe-types";

function run(
  cmd: string,
  args: string[],
  timeout: number,
): Promise<{ stdout: string; code: number }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout) => {
      const code = err && "code" in err && typeof err.code === "number" ? err.code : err ? 1 : 0;
      resolve({ stdout: String(stdout ?? ""), code });
    });
  });
}

async function commandExists(name: string): Promise<boolean> {
  const which = process.platform === "win32" ? "where" : "which";
  const result = await run(which, [name], 2000);
  return result.code === 0;
}

let pingAvailable: boolean | null = null;
async function hasPing(): Promise<boolean> {
  if (pingAvailable == null) pingAvailable = await commandExists("ping");
  return pingAvailable;
}

type TraceTool = { cmd: string; args: (ip: string) => string[] };
let traceTool: TraceTool | null | undefined;

async function tracerouteTool(): Promise<TraceTool | null> {
  if (traceTool !== undefined) return traceTool;
  if (process.platform === "win32") {
    traceTool = (await commandExists("tracert"))
      ? { cmd: "tracert", args: (ip) => ["-d", "-h", "12", "-w", "800", ip] }
      : null;
    return traceTool;
  }
  if (await commandExists("traceroute")) {
    traceTool = {
      cmd: "traceroute",
      args: (ip) => ["-n", "-w", "1", "-q", "1", "-m", "12", ip],
    };
    return traceTool;
  }
  if (await commandExists("tracepath")) {
    traceTool = { cmd: "tracepath", args: (ip) => ["-n", "-m", "12", ip] };
    return traceTool;
  }
  traceTool = null;
  return null;
}

function assertReachable(address: string): void {
  if (isBlockedAddress(address)) {
    throw new Error("Adresse non autorisée.");
  }
  const parts = parseIpv4(address);
  if (parts && process.env.VERCEL && isPrivateIpv4(parts)) {
    throw new Error("Cette adresse privée n'est pas joignable depuis le serveur hébergé.");
  }
}

async function resolveAddress(host: string): Promise<string> {
  const ipv4 = parseIpv4(host);
  if (ipv4) {
    assertReachable(host);
    return host;
  }
  try {
    const looked = await dns.lookup(host);
    assertReachable(looked.address);
    return looked.address;
  } catch (error) {
    if (error instanceof Error && /non autorisée|privée/.test(error.message)) throw error;
    throw new Error("Nom introuvable.");
  }
}

function tcpConnect(ip: string, port: number, timeoutMs: number): Promise<number | null> {
  return new Promise((resolve) => {
    const started = performance.now();
    const socket = net.connect({ host: ip, port });
    const finish = (rtt: number | null) => {
      clearTimeout(timer);
      socket.removeAllListeners();
      socket.destroy();
      resolve(rtt);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    socket.once("connect", () => finish(Math.round((performance.now() - started) * 10) / 10));
    socket.once("error", () => finish(null));
  });
}

function parsePingRtt(stdout: string): number | null {
  const match = stdout.match(/(?:time|temps|dur[ée]e)\s*[=<]\s*(\d+(?:[.,]\d+)?)\s*ms/i);
  if (!match) return null;
  if (match[0].includes("<") && Number(match[1].replace(",", ".")) <= 1) return 0.5;
  return Number(match[1].replace(",", "."));
}

async function icmpPing(ip: string): Promise<{ ok: boolean; rttMs: number | null } | null> {
  if (!(await hasPing())) return null;
  const args =
    process.platform === "win32" ? ["-n", "1", "-w", "2000", ip] : ["-c", "1", "-W", "2", ip];
  const result = await run("ping", args, 4000);
  const rttMs = parsePingRtt(result.stdout);
  if (result.code === 0 && rttMs != null) return { ok: true, rttMs };
  return { ok: false, rttMs: null };
}

function baseResult(host: string, ip: string | null): ProbeResult {
  return {
    host,
    ok: false,
    rttMs: null,
    loss: true,
    ip,
    method: "tcp",
    port: null,
    error: null,
    at: Date.now(),
  };
}

export async function probeMany(hosts: string[]): Promise<ProbeResult[]> {
  return Promise.all(hosts.map(probeOne));
}

async function probeOne(host: string): Promise<ProbeResult> {
  try {
    const ip = await resolveAddress(host);
    const icmp = await icmpPing(ip);
    if (icmp) {
      return {
        ...baseResult(host, ip),
        ok: icmp.ok,
        loss: !icmp.ok,
        rttMs: icmp.rttMs,
        method: "icmp",
        error: icmp.ok ? null : "Pas de réponse ICMP",
      };
    }
    const via443 = await tcpConnect(ip, 443, 2500);
    if (via443 != null) {
      return { ...baseResult(host, ip), ok: true, loss: false, rttMs: via443, port: 443 };
    }
    const via80 = await tcpConnect(ip, 80, 2500);
    if (via80 != null) {
      return { ...baseResult(host, ip), ok: true, loss: false, rttMs: via80, port: 80 };
    }
    return { ...baseResult(host, ip), error: "Pas de réponse" };
  } catch (error) {
    return {
      ...baseResult(host, null),
      error: error instanceof Error ? error.message : "Échec de la mesure",
    };
  }
}

function parseHops(stdout: string): HopResult[] {
  const hops: HopResult[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const match = line.match(/^\s*(\d+)\s+(.*)$/);
    if (!match) continue;
    const hop = Number(match[1]);
    const rest = match[2].trim();
    if (!rest || rest.startsWith("*") || /timed out|épuis|expir/i.test(rest)) {
      hops.push({ hop, ip: "*", name: "*", rttMs: null, loss: true });
      continue;
    }
    const ipMatch = rest.match(/(\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]*:[0-9a-f:]+)/i);
    const timeMatch = rest.match(/(\d+(?:[.,]\d+)?)\s*ms/i);
    const belowOne = /<\s*1\s*ms/i.test(rest);
    const rttMs = belowOne ? 0.5 : timeMatch ? Number(timeMatch[1].replace(",", ".")) : null;
    const ip = ipMatch?.[1] ?? "?";
    hops.push({ hop, ip, name: ip, rttMs, loss: rttMs == null });
  }
  return hops.filter((hop) => hop.hop > 0);
}

export async function discoverMany(hosts: string[]): Promise<PathResult[]> {
  const tool = await tracerouteTool();
  const results: PathResult[] = [];
  for (const host of hosts) {
    results.push(await discoverOne(host, tool));
  }
  return results;
}

async function discoverOne(host: string, tool: TraceTool | null): Promise<PathResult> {
  try {
    const ip = await resolveAddress(host);
    if (!tool) {
      return {
        host,
        ip,
        mode: "destination",
        error: null,
        hops: [{ hop: 1, ip, name: host, rttMs: null, loss: false }],
      };
    }
    const result = await run(tool.cmd, tool.args(ip), 15000);
    const hops = parseHops(result.stdout);
    if (!hops.length) {
      return {
        host,
        ip,
        mode: "destination",
        error: "Chemin introuvable, mesure de la destination uniquement.",
        hops: [{ hop: 1, ip, name: host, rttMs: null, loss: false }],
      };
    }
    return { host, ip, mode: "traceroute", error: null, hops };
  } catch (error) {
    return {
      host,
      ip: null,
      mode: "destination",
      hops: [],
      error: error instanceof Error ? error.message : "Chemin indisponible",
    };
  }
}
