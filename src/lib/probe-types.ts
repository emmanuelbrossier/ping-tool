export type ProbeMethod = "icmp" | "tcp";

export type ProbeResult = {
  host: string;
  ok: boolean;
  rttMs: number | null;
  loss: boolean;
  ip: string | null;
  method: ProbeMethod;
  port: number | null;
  error: string | null;
  at: number;
};

export type HopResult = {
  hop: number;
  ip: string;
  name: string;
  rttMs: number | null;
  loss: boolean;
};

export type PathMode = "traceroute" | "destination";

export type ScanService = {
  port: number;
  kind: "web" | "secure" | "rdp" | "ssh" | "share" | "screen" | string;
  label: string;
};

export type ScanHost = {
  ip: string;
  rttMs: number | null;
  name: string | null;
  mac: string | null;
  vendor?: string | null;
  services: ScanService[];
};

export type LocalRange = {
  name: string;
  address: string;
  range: string;
  preferred: boolean;
};

export type ScanReport = {
  scanned: number;
  hosts: ScanHost[];
};

export type PathResult = {
  host: string;
  ip: string | null;
  hops: HopResult[];
  mode: PathMode;
  error: string | null;
};
