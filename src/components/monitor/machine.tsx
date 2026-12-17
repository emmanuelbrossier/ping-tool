import { useEffect, useRef, useState } from "react";
import { RefreshCw, Server } from "lucide-react";
import type { MachineAdapter, MachineReport } from "@/lib/probe-types";
import { useProbes } from "@/lib/use-probes";

const KINDS: Record<string, string> = {
  ethernet: "Ethernet",
  wifi: "Wi-Fi",
  loopback: "Bouclage",
  tunnel: "Tunnel",
  autre: "Autre",
};

export function MachinePanel({ active }: { active: boolean }) {
  const { machineInfo } = useProbes();
  const [report, setReport] = useState<MachineReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDown, setShowDown] = useState(false);
  const flying = useRef(false);
  const started = useRef(false);

  async function refresh() {
    if (flying.current) return;
    flying.current = true;
    setBusy(true);
    setError(null);
    try {
      setReport(await machineInfo());
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : typeof caught === "string" ? caught : "Lecture impossible.");
    } finally {
      flying.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!active || started.current) return;
    started.current = true;
    void refresh();
  }, [active]);

  const visible = (report?.adapters ?? []).filter((adapter) => showDown || (adapter.up && adapter.kind !== "loopback"));
  const hidden = (report?.adapters.length ?? 0) - visible.length;

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] tracking-widest text-muted">CETTE MACHINE</p>
          <p className="mt-1 text-lg font-semibold">
            {report?.name || "—"}
            {report?.domain ? <span className="ml-2 text-sm font-normal text-muted">{report.domain}</span> : null}
          </p>
        </div>
        <label className="inline-flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-sm">
          <input type="checkbox" checked={showDown} onChange={(event) => setShowDown(event.target.checked)} />
          Déconnectées{hidden > 0 && !showDown ? ` (${hidden})` : ""}
        </label>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={busy}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-signal px-3 text-sm font-medium text-bg disabled:opacity-60"
        >
          <RefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
          {busy ? "Lecture…" : "Actualiser"}
        </button>
      </div>
      {error ? <p className="text-sm text-loss">{error}</p> : null}
      {report && visible.length === 0 ? <p className="text-sm text-muted">Aucune carte connectée.</p> : null}
      <div className="grid gap-3 xl:grid-cols-2">
        {visible.map((adapter) => (
          <AdapterCard key={`${adapter.name}-${adapter.mac}`} adapter={adapter} />
        ))}
      </div>
      {!report && !busy && !error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-muted">
          <Server className="size-6 text-signal" aria-hidden="true" />
          <p className="text-sm">Lecture des cartes de cette machine.</p>
        </div>
      ) : null}
    </section>
  );
}

function AdapterCard({ adapter }: { adapter: MachineAdapter }) {
  const ipv4 = adapter.addresses.filter((item) => item.address.includes("."));
  const ipv6 = adapter.addresses.filter((item) => item.address.includes(":"));
  return (
    <article className={`rounded-xl border bg-surface p-4 ${adapter.up ? "border-line" : "border-line opacity-80"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-base font-semibold">{adapter.name}</p>
          <p className="truncate text-xs text-muted">
            {KINDS[adapter.kind] ?? "Autre"}
            {adapter.description ? ` · ${adapter.description}` : ""}
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${adapter.up ? "bg-signal-dim text-signal" : "bg-bg text-muted"}`}>
          {adapter.up ? "Connectée" : "Déconnectée"}
        </span>
      </div>
      <dl className="mt-3 grid gap-x-4 gap-y-2 sm:grid-cols-2">
        <Fact label="Adresse MAC" value={adapter.mac || "—"} mono />
        <Fact label="Débit" value={adapter.speedMbps ? `${adapter.speedMbps.toLocaleString("fr-FR")} Mbit/s` : "—"} />
        {ipv4.length === 0 ? <Fact label="Adresse" value="—" mono /> : null}
        {ipv4.map((item) => (
          <Fact key={item.address} label="Adresse" value={item.mask ? `${item.address}  /  ${item.mask}` : item.address} mono />
        ))}
        <Fact label="Passerelle" value={adapter.gateways.filter((item) => item.includes(".")).join(" · ") || "—"} mono />
        <Fact label="DNS" value={adapter.dns.join(" · ") || "—"} mono />
        <Fact label="DHCP" value={adapter.dhcp ? "Oui" : "Non"} />
        <Fact label="Serveur DHCP" value={adapter.dhcp ? adapter.dhcpServer || "—" : "—"} mono />
        <Fact label="Bail obtenu" value={when(adapter.leaseObtained)} />
        <Fact label="Bail jusqu'au" value={when(adapter.leaseExpires)} />
        {ipv6.length > 0 ? <Fact label="IPv6" value={ipv6.map((item) => item.address).join(" · ")} mono /> : null}
      </dl>
    </article>
  );
}

function Fact({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className={`truncate text-sm ${mono ? "font-mono" : ""}`} title={value}>
        {value}
      </dd>
    </div>
  );
}

function when(value: number | null): string {
  if (!value) return "—";
  return new Date(value * 1000).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}
