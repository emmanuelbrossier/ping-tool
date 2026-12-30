import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatMs, type Sample } from "@/lib/stats";
import { useI18n } from "@/lib/i18n";

const MAX_POINTS = 400;

type Point = {
  label: string;
  rtt: number | null;
  lossBar: number | null;
};

export function TimelineChart({ samples, focusMs }: { samples: Sample[]; focusMs: number }) {
  const { t, locale } = useI18n();
  const shown = decimate(samples, focusMs);
  const peak = shown.reduce((max, sample) => Math.max(max, sample.rttMs ?? 0), 0);
  const yMax = Math.max(10, Math.ceil((peak || 1) * 1.4));
  const showBands = yMax >= 80;
  const data: Point[] = shown.map((sample) => ({
    label: new Date(sample.t).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }),
    rtt: sample.rttMs,
    lossBar: sample.loss ? yMax : null,
  }));

  if (data.length < 2) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-muted">
        {t("En attente des premiers échantillons…", "Waiting for the first samples…")}
      </div>
    );
  }

  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 12, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--color-line)" vertical={false} />
          {showBands ? (
            <ReferenceArea y1={0} y2={Math.min(100, yMax)} fill="var(--color-signal)" fillOpacity={0.08} />
          ) : null}
          {showBands && yMax > 100 ? (
            <ReferenceArea
              y1={100}
              y2={Math.min(200, yMax)}
              fill="var(--color-warn)"
              fillOpacity={0.08}
            />
          ) : null}
          <XAxis
            dataKey="label"
            tick={{ fill: "var(--color-muted)", fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            minTickGap={48}
          />
          <YAxis
            domain={[0, yMax]}
            width={44}
            tick={{ fill: "var(--color-muted)", fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            unit=" ms"
          />
          <Tooltip
            cursor={{ stroke: "var(--color-line)" }}
            contentStyle={{
              background: "var(--color-surface)",
              border: "1px solid var(--color-line)",
              borderRadius: 8,
              color: "var(--color-fg)",
              fontSize: 12,
            }}
            formatter={(value, name) => {
              if (name === "lossBar") return [t("Perte", "Loss"), t("Paquet", "Packet")];
              return [`${formatMs(typeof value === "number" ? value : null)} ms`, t("Latence", "Latency")];
            }}
            labelFormatter={(label) => String(label)}
          />
          <Bar dataKey="lossBar" fill="var(--color-loss)" barSize={3} isAnimationActive={false} />
          <Line
            type="monotone"
            dataKey="rtt"
            stroke="var(--color-signal)"
            strokeWidth={2}
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function decimate(samples: Sample[], focusMs: number, now = Date.now()): Sample[] {
  const cutoff = focusMs === 0 ? Number.NEGATIVE_INFINITY : now - focusMs;
  let start = 0;
  while (start < samples.length && samples[start].t < cutoff) start += 1;
  const count = samples.length - start;
  if (count <= MAX_POINTS) return samples.slice(start);
  const size = count / MAX_POINTS;
  const out: Sample[] = [];
  for (let bucket = 0; bucket < MAX_POINTS; bucket += 1) {
    const from = start + Math.floor(bucket * size);
    const to = Math.max(from + 1, start + Math.floor((bucket + 1) * size));
    let loss = false;
    let peak = -1;
    let at = samples[from].t;
    for (let index = from; index < to && index < samples.length; index += 1) {
      const sample = samples[index];
      if (sample.loss) loss = true;
      if (!sample.loss && sample.rttMs != null && sample.rttMs >= peak) {
        peak = sample.rttMs;
        at = sample.t;
      }
    }
    out.push({ t: at, rttMs: peak >= 0 ? peak : null, loss });
  }
  return out;
}
