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

type Point = {
  label: string;
  rtt: number | null;
  lossBar: number | null;
};

export function TimelineChart({ samples }: { samples: Sample[] }) {
  const peak = samples.reduce((max, sample) => Math.max(max, sample.rttMs ?? 0), 0);
  const yMax = Math.max(10, Math.ceil((peak || 1) * 1.4));
  const showBands = yMax >= 80;
  const data: Point[] = samples.map((sample) => ({
    label: new Date(sample.t).toLocaleTimeString("fr-FR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }),
    rtt: sample.loss ? null : sample.rttMs,
    lossBar: sample.loss ? yMax : null,
  }));

  if (data.length < 2) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-muted">
        En attente des premiers échantillons…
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
              if (name === "lossBar") return ["Perte", "Paquet"];
              return [`${formatMs(typeof value === "number" ? value : null)} ms`, "Latence"];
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
