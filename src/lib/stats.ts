export type Sample = {
  t: number;
  rttMs: number | null;
  loss: boolean;
};

export type Summary = {
  windowed: Sample[];
  count: number;
  lossPct: number | null;
  avg: number | null;
  min: number | null;
  max: number | null;
  cur: number | null;
  curLoss: boolean;
  jitter: number | null;
};

export function summarize(samples: Sample[], focusMs: number, now = Date.now()): Summary {
  const windowed = focusMs === 0 ? samples : samples.filter((sample) => sample.t >= now - focusMs);
  const ok = windowed.filter((sample) => !sample.loss && sample.rttMs != null);
  const rtts = ok.map((sample) => sample.rttMs as number);
  const last = windowed.at(-1);
  let jitter: number | null = null;
  if (rtts.length > 1) {
    let total = 0;
    for (let i = 1; i < rtts.length; i += 1) total += Math.abs(rtts[i] - rtts[i - 1]);
    jitter = total / (rtts.length - 1);
  }
  return {
    windowed,
    count: windowed.length,
    lossPct: windowed.length ? (windowed.filter((sample) => sample.loss).length / windowed.length) * 100 : null,
    avg: rtts.length ? rtts.reduce((sum, value) => sum + value, 0) / rtts.length : null,
    min: rtts.length ? Math.min(...rtts) : null,
    max: rtts.length ? Math.max(...rtts) : null,
    cur: last && !last.loss ? last.rttMs : null,
    curLoss: Boolean(last?.loss),
    jitter,
  };
}

export function formatMs(value: number | null): string {
  if (value == null || Number.isNaN(value)) return "—";
  if (value < 10) return value.toFixed(1);
  return Math.round(value).toString();
}

export function formatPct(value: number | null): string {
  if (value == null || Number.isNaN(value)) return "—";
  return `${value.toFixed(value >= 10 || value === 0 ? 0 : 1)} %`;
}
