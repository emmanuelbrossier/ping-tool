export type Sample = {
  t: number;
  rttMs: number | null;
  loss: boolean;
};

export type Summary = {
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
  const cutoff = focusMs === 0 ? Number.NEGATIVE_INFINITY : now - focusMs;
  let count = 0;
  let losses = 0;
  let sum = 0;
  let ok = 0;
  let min = Number.POSITIVE_INFINITY;
  let max = 0;
  let drift = 0;
  let previous: number | null = null;
  let last: Sample | undefined;
  for (const sample of samples) {
    if (sample.t < cutoff) continue;
    count += 1;
    last = sample;
    if (sample.loss || sample.rttMs == null) {
      if (sample.loss) losses += 1;
      continue;
    }
    ok += 1;
    sum += sample.rttMs;
    if (sample.rttMs < min) min = sample.rttMs;
    if (sample.rttMs > max) max = sample.rttMs;
    if (previous != null) drift += Math.abs(sample.rttMs - previous);
    previous = sample.rttMs;
  }
  return {
    count,
    lossPct: count ? (losses / count) * 100 : null,
    avg: ok ? sum / ok : null,
    min: ok ? min : null,
    max: ok ? max : null,
    cur: last && !last.loss ? last.rttMs : null,
    curLoss: Boolean(last?.loss),
    jitter: ok > 1 ? drift / (ok - 1) : null,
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
