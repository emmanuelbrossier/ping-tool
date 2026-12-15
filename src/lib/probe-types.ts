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

export type PathResult = {
  host: string;
  ip: string | null;
  hops: HopResult[];
  mode: PathMode;
  error: string | null;
};
