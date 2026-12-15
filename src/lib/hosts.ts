const HOSTNAME =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/i;

const METADATA_HOSTS = new Set([
  "metadata.google.internal",
  "metadata.google.internal.",
]);

export const PROBE_LIMIT = 100;

export function parseIpv4(host: string): [number, number, number, number] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const parts = match.slice(1).map(Number) as [number, number, number, number];
  if (parts.some((part) => part > 255)) return null;
  return parts;
}

export function isPrivateIpv4(parts: [number, number, number, number]): boolean {
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

export function isBlockedAddress(address: string): boolean {
  const lower = address.toLowerCase();
  if (METADATA_HOSTS.has(lower) || lower === "169.254.169.254") return true;
  if (lower === "::1" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
    return true;
  }
  return false;
}

export function normalizeHost(raw: string): string {
  const host = raw.trim().replace(/\.$/, "").toLowerCase();
  if (!host || host.length > 253 || METADATA_HOSTS.has(host)) {
    throw new Error("Indiquez un nom de domaine ou une IPv4.");
  }
  if (parseIpv4(host) || HOSTNAME.test(host)) return host;
  throw new Error("Indiquez un nom de domaine ou une IPv4.");
}

export function assertHosts(hosts: string[]): string[] {
  if (!Array.isArray(hosts) || hosts.length === 0) {
    throw new Error("Aucune cible à mesurer.");
  }
  if (hosts.length > PROBE_LIMIT) {
    throw new Error(`${PROBE_LIMIT} cibles maximum par mesure.`);
  }
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of hosts) {
    const host = normalizeHost(raw);
    if (seen.has(host)) continue;
    seen.add(host);
    cleaned.push(host);
  }
  return cleaned;
}
