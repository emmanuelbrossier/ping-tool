import { execFile } from "node:child_process";
import dns from "node:dns/promises";
import net from "node:net";
import os from "node:os";
import { isBlockedAddress, isPrivateIpv4, parseIpv4 } from "./hosts";
import type { HopResult, LocalRange, PathResult, ProbeResult, ScanHost, ScanReport, ScanService } from "./probe-types";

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

export function localRanges(): LocalRange[] {
  const found: LocalRange[] = [];
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      const address = parseIpv4(entry.address);
      if (!address || address[0] === 0 || address[0] === 127 || address[0] >= 224) continue;
      if (address[0] === 169 && address[1] === 254) continue;
      const prefix = maskPrefix(entry.netmask);
      const range = rangeOf(address, prefix);
      if (!range || found.some((item) => item.range === range)) continue;
      found.push({ name, address: entry.address, range, preferred: false });
    }
  }
  const index = found.findIndex((item) => !/bluetooth|hotspot|vpn|virtual|hyper-v|vethernet|loopback|tunnel|wintun|wireguard|tailscale/i.test(item.name));
  if (index >= 0) found[index].preferred = true;
  return found;
}

function maskPrefix(mask: string): number {
  const parts = parseIpv4(mask);
  if (!parts) return 24;
  const bits = parts.reduce((count, part) => count + (part.toString(2).match(/1/g)?.length ?? 0), 0);
  return bits === 0 || bits > 30 ? 24 : Math.max(24, bits);
}

function rangeOf(octets: [number, number, number, number], prefix: number): string | null {
  const ip = (octets[0] * 16777216 + octets[1] * 65536 + octets[2] * 256 + octets[3]) >>> 0;
  const mask = prefix === 0 ? 0 : ((0xffffffff << (32 - prefix)) >>> 0);
  const network = (ip & mask) >>> 0;
  const start = network + 1;
  const end = (network | ((~mask) >>> 0)) - 1;
  if (end <= start || end - start + 1 > 512) return null;
  const text = (value: number) => `${(value >>> 24) & 255}.${(value >>> 16) & 255}.${(value >>> 8) & 255}.${value & 255}`;
  return `${text(start)}-${text(end)}`;
}

const SCAN_SERVICES: ScanService[] = [
  { port: 80, kind: "web", label: "Web" },
  { port: 443, kind: "secure", label: "Web sécurisé" },
  { port: 8080, kind: "web", label: "Web 8080" },
  { port: 8443, kind: "secure", label: "Web 8443" },
  { port: 3389, kind: "rdp", label: "Bureau à distance" },
  { port: 22, kind: "ssh", label: "SSH" },
  { port: 445, kind: "share", label: "Partage" },
  { port: 5900, kind: "screen", label: "Écran" },
];

function parseRange(spec: string): string[] {
  const match = /^(\d{1,3}(?:\.\d{1,3}){3})\s*-\s*(\d{1,3}(?:\.\d{1,3}){3}|\d{1,3})$/.exec(spec.trim());
  if (!match) throw new Error("Indique une plage, par exemple 192.168.1.1-254.");
  const start = parseIpv4(match[1]);
  if (!start) throw new Error("Début de plage invalide.");
  const end = match[2].includes(".")
    ? parseIpv4(match[2])
    : ([start[0], start[1], start[2], Number(match[2])] as [number, number, number, number]);
  if (!end || end.some((part) => part > 255)) throw new Error("Fin de plage invalide.");
  const from = ((start[0] << 24) >>> 0) + (start[1] << 16) + (start[2] << 8) + start[3];
  const to = ((end[0] << 24) >>> 0) + (end[1] << 16) + (end[2] << 8) + end[3];
  if (to < from) throw new Error("La fin de la plage est avant le début.");
  if (to - from + 1 > 512) throw new Error("512 adresses maximum.");
  if (start[0] >= 224 || end[0] >= 224) throw new Error("Les adresses de diffusion ne se sondent pas.");
  const ips: string[] = [];
  for (let value = from; value <= to; value += 1) {
    ips.push(`${(value >>> 24) & 255}.${(value >>> 16) & 255}.${(value >>> 8) & 255}.${value & 255}`);
  }
  return ips;
}

function connectPort(ip: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: ip, port });
    const done = (open: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(180);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

export async function scanRange(spec: string): Promise<ScanReport> {
  const ips = parseRange(spec);
  const hosts: ScanHost[] = [];
  let cursor = 0;
  async function worker() {
    while (cursor < ips.length) {
      const ip = ips[cursor];
      cursor += 1;
      const services = (
        await Promise.all(SCAN_SERVICES.map(async (service) => ((await connectPort(ip, service.port)) ? service : null)))
      ).filter((service): service is ScanService => service != null);
      let name: string | null = null;
      try {
        const looked = await dns.reverse(ip);
        name = looked.find((item) => item && item !== ip) ?? null;
      } catch {
        name = null;
      }
      if (!services.length && !name) continue;
      hosts.push({ ip, rttMs: null, name, mac: null, vendor: null, services });
    }
  }
  await Promise.all(Array.from({ length: Math.min(32, ips.length) }, () => worker()));
  hosts.sort((a, b) => a.ip.localeCompare(b.ip, undefined, { numeric: true }));
  return { scanned: ips.length, hosts };
}
