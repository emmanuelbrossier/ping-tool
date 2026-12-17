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

export type WifiNetwork = {
  ssid: string;
  bssid: string | null;
  rssiDbm: number;
  quality: number;
  channel: number | null;
  frequencyMhz: number | null;
  secured: boolean;
  connected: boolean;
};

export type WifiLink = {
  ssid: string;
  bssid: string;
  rssiDbm: number;
  quality: number;
  rxMbps: number | null;
  txMbps: number | null;
};

export type WifiAdapter = {
  name: string;
  connected: WifiLink | null;
  networks: WifiNetwork[];
};

export type WifiReport = {
  adapters: WifiAdapter[];
  limited: boolean;
};

export type MachineAddress = {
  address: string;
  mask: string;
  prefix: number;
};

export type MachineAdapter = {
  name: string;
  description: string;
  kind: string;
  mac: string;
  up: boolean;
  dhcp: boolean;
  dhcpServer: string;
  leaseObtained: number | null;
  leaseExpires: number | null;
  addresses: MachineAddress[];
  gateways: string[];
  dns: string[];
  speedMbps: number | null;
};

export type MachineReport = {
  name: string;
  domain: string;
  adapters: MachineAdapter[];
};

export type JournalEvent = {
  at: string;
  channel: string;
  level: number;
  provider: string;
  eventId: number;
  message: string;
  title: string;
  meaning: string;
  check: string;
};

export type JournalReport = {
  events: JournalEvent[];
  denied: string[];
};

export type Volume = {
  letter: string;
  label: string;
  kind: string;
  total: number;
  free: number;
};

export type DiskNode = {
  name: string;
  path: string;
  bytes: number;
  files: number;
  kind: "dir" | "file" | "other" | "free" | string;
  children: DiskNode[];
};

export type DiskReport = {
  root: string;
  total: number;
  free: number;
  scanned: number;
  files: number;
  denied: number;
  tree: DiskNode;
};

export type DiskProgress = {
  files: number;
  path: string;
};
