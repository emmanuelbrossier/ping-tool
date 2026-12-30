export type Point = {
  t: number;
  rttMs: number | null;
  loss: boolean;
};

export type Series = {
  host: string;
  samples: Point[];
};

export type Scope = "simultanee" | "isolee" | "partielle" | "aucune";

export type Cell = {
  host: string;
  seen: boolean;
  loss: boolean;
  rttMs: number | null;
};

export type Bucket = {
  t: number;
  cells: Cell[];
};

export type Incident = {
  start: number;
  end: number;
  scope: Exclude<Scope, "aucune">;
  losers: string[];
  healthy: string[];
};

export function alignBuckets(series: Series[], focusMs: number, bucketMs: number, now = Date.now()): Bucket[] {
  const bucket = Math.max(1000, bucketMs);
  let from = now - focusMs;
  if (focusMs === 0) {
    let earliest = Number.POSITIVE_INFINITY;
    for (const serie of series) {
      for (const sample of serie.samples) if (sample.t < earliest) earliest = sample.t;
    }
    from = earliest === Number.POSITIVE_INFINITY ? now : earliest;
  }
  const rows = new Map<number, Bucket>();

  for (const serie of series) {
    for (const sample of serie.samples) {
      if (sample.t < from) continue;
      const key = Math.floor(sample.t / bucket) * bucket;
      let row = rows.get(key);
      if (!row) {
        row = {
          t: key,
          cells: series.map((item) => ({ host: item.host, seen: false, loss: false, rttMs: null })),
        };
        rows.set(key, row);
      }
      const cell = row.cells.find((item) => item.host === serie.host);
      if (!cell) continue;
      cell.seen = true;
      if (sample.loss) cell.loss = true;
      else if (sample.rttMs != null) cell.rttMs = sample.rttMs;
    }
  }

  return [...rows.values()].sort((left, right) => left.t - right.t);
}

function bucketScope(bucket: Bucket): { scope: Scope; losers: string[]; healthy: string[] } {
  const seen = bucket.cells.filter((cell) => cell.seen);
  const losers = seen.filter((cell) => cell.loss).map((cell) => cell.host);
  const healthy = seen.filter((cell) => !cell.loss).map((cell) => cell.host);
  if (!losers.length) return { scope: "aucune", losers, healthy };
  if (losers.length === 1) return { scope: "isolee", losers, healthy };
  if (!healthy.length) return { scope: "simultanee", losers, healthy };
  return { scope: "partielle", losers, healthy };
}

function sameHosts(current: Set<string>, next: string[]): boolean {
  if (current.size !== next.length) return false;
  return next.every((host) => current.has(host));
}

export function lossIncidents(buckets: Bucket[], bucketMs: number): Incident[] {
  const gap = Math.max(1000, bucketMs) * 3;
  const incidents: Incident[] = [];
  let open: {
    start: number;
    end: number;
    scopes: Set<Exclude<Scope, "aucune">>;
    losers: Set<string>;
    healthy: Set<string>;
  } | null = null;

  const close = () => {
    if (!open) return;
    const scopes = [...open.scopes];
    const scope = scopes.length === 1 ? scopes[0] : "partielle";
    incidents.push({
      start: open.start,
      end: open.end,
      scope,
      losers: [...open.losers],
      healthy: [...open.healthy].filter((host) => !open?.losers.has(host)),
    });
    open = null;
  };

  for (const bucket of buckets) {
    const info = bucketScope(bucket);
    if (info.scope === "aucune") {
      close();
      continue;
    }
    if (!open || bucket.t > open.end + gap || !open.scopes.has(info.scope) || open.scopes.size > 1 || !sameHosts(open.losers, info.losers)) {
      close();
      open = {
        start: bucket.t,
        end: bucket.t,
        scopes: new Set([info.scope]),
        losers: new Set(info.losers),
        healthy: new Set(info.healthy),
      };
      continue;
    }
    open.end = bucket.t;
    open.scopes.add(info.scope);
    for (const host of info.losers) open.losers.add(host);
    for (const host of info.healthy) open.healthy.add(host);
  }
  close();
  return incidents;
}

export function interpret(incidents: Incident[], lang: "fr" | "en" = "fr"): string {
  const en = lang === "en";
  if (!incidents.length) {
    return en
      ? "No loss on the chosen targets in this window."
      : "Aucune perte sur les cibles choisies dans cette fenêtre.";
  }
  const simultaneous = incidents.filter((incident) => incident.scope === "simultanee").length;
  const isolated = incidents.filter((incident) => incident.scope === "isolee").length;
  const partial = incidents.filter((incident) => incident.scope === "partielle").length;
  const parts: string[] = [];
  if (simultaneous) {
    parts.push(
      en
        ? `${simultaneous} simultaneous episode${simultaneous > 1 ? "s" : ""}: every measured target drops at the same time. That points to a shared stretch (gateway, WAN, upstream switch).`
        : `${simultaneous} épisode${simultaneous > 1 ? "s" : ""} simultané${simultaneous > 1 ? "s" : ""} : toutes les cibles mesurées perdent en même temps. Ça pointe vers un tronçon commun (box, WAN, switch amont).`,
    );
  }
  if (isolated) {
    parts.push(
      en
        ? `${isolated} isolated episode${isolated > 1 ? "s" : ""}: one target drops while the others reply. More likely a port, a cable, or that device.`
        : `${isolated} épisode${isolated > 1 ? "s" : ""} isolé${isolated > 1 ? "s" : ""} : une seule cible perd pendant que les autres répondent. Plutôt un port, un câble ou cet équipement.`,
    );
  }
  if (partial) {
    parts.push(
      en
        ? `${partial} partial episode${partial > 1 ? "s" : ""}: several targets, but not all of them. The affected group may share one device.`
        : `${partial} épisode${partial > 1 ? "s" : ""} partiel${partial > 1 ? "s" : ""} : plusieurs cibles, mais pas toutes. Le groupe touché partage peut-être un même équipement.`,
    );
  }
  return parts.join(" ");
}

export function scopeLabel(scope: Scope, lang: "fr" | "en" = "fr"): string {
  if (lang === "en") {
    if (scope === "simultanee") return "Simultaneous";
    if (scope === "isolee") return "Isolated";
    if (scope === "partielle") return "Partial";
    return "None";
  }
  if (scope === "simultanee") return "Simultanée";
  if (scope === "isolee") return "Isolée";
  if (scope === "partielle") return "Partielle";
  return "Aucune";
}
