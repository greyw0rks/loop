import {ArrowDown, ArrowDownRight, ArrowUpRight, Check, CircleAlert, ExternalLink, HeartPulse, Link2, ShieldCheck} from "lucide-react";
import type {Snapshot, TimelineEntry} from "../lib/model";

const n = new Intl.NumberFormat("en-US", {maximumFractionDigits: 2});
export const number = (value: number) => n.format(value);
export const money = (value: number) => "$" + number(value);
export const factor = (value?: number | null) => value == null ? "—" : value.toFixed(2);
export const short = (value: string) => value.slice(0, 6) + "…" + value.slice(-4);
export const date = (value: number) => new Date(value * 1000).toLocaleString(undefined, {month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"});
export const clock = (value: number) => new Date(value * 1000).toLocaleTimeString(undefined, {hour: "2-digit", minute: "2-digit", second: "2-digit"});

export function policyLabel(s: Snapshot | null) {
  if (!s?.policy) return "Unconfigured";
  if (s.policy.revoked) return "Revoked";
  if ((s.updatedAt ?? 0) >= s.policy.expiry) return "Expired";
  if (!s.policy.active || s.funding?.paused) return "Paused";
  if (s.reserve <= s.policy.minimumReserve || s.quote?.status === "Insufficient reserve or budget") return "Underfunded";
  if (s.quote?.status === "Stale price") return "Stale price";
  if (s.deployment?.mode === "testnet" && (!s.funding?.callback || !s.funding?.reactive)) return "Funding unavailable";
  return "Armed";
}

export function HealthChart({snapshot, compact = false}: {snapshot: Snapshot | null; compact?: boolean}) {
  const data = (snapshot?.history ?? []).filter((p): p is typeof p & {health: number} => p.health !== null).slice(-24);
  const last = snapshot?.position?.health;
  const threshold = snapshot?.policy?.trigger ?? 1.25;
  if (last != null && data.at(-1)?.health !== last) data.push({time: snapshot?.updatedAt ?? 0, health: last, price: snapshot?.position?.price ?? 0});
  let low = Math.min(0.75, ...data.map((point) => Math.floor(point.health * 4) / 4));
  let high = Math.max(1.75, Math.ceil(Math.max(threshold, ...data.map((p) => p.health)) * 4) / 4);
  if (high - low > 10) low = 0;
  if (high === low) high += 1;
  const height = compact ? 96 : 185;
  const floor = height + 17;
  const width = compact ? 300 : 730;
  const top = 17;
  const start = compact ? 33 : 44;
  const stop = width - (compact ? 11 : 20);
  const y = (v: number) => top + height * (high - Math.max(low, v)) / (high - low);
  const sampleCount = data.length;
  const x = (i: number) => sampleCount > 1 ? start + i * (stop - start) / (sampleCount - 1) : start + (stop - start) / 2;
  const points = data.map((p, i) => [x(i), y(p.health)]);
  const path = points.map(([a, b], i) => (i === 0 ? "M" : "L") + a + " " + b).join(" ");
  const ticks = [low, 1, threshold, high].sort((a, b) => a - b).filter((v, i, all) => i === 0 || y(all[i - 1]) - y(v) > (compact ? 14 : 18));
  return <div className="chart-wrap">
    <svg viewBox={`0 0 ${width} ${floor + 25}`} role="img" aria-label={last == null ? "Health chart awaiting market data" : "Health history, current health factor " + factor(last)}>
      <defs><linearGradient id="area" x2="0" y2="1"><stop stopColor="var(--chart-ink)" stopOpacity=".18"/><stop offset="1" stopColor="var(--chart-ink)" stopOpacity=".015"/></linearGradient></defs>
      {ticks.map((tick) => <g key={tick}><line x1={start} x2={stop} y1={y(tick)} y2={y(tick)} stroke="var(--chart-line)" strokeDasharray="3 4"/>
        <text x="9" y={y(tick) + 4} className="chart-text" fontSize={compact ? 9 : 11}>{factor(tick)}</text></g>)}
      <line x1={start} x2={stop} y1={y(threshold)} y2={y(threshold)} stroke="var(--warning)" strokeDasharray="6 5"/>
      {points.length > 1 && <path d={path + ` L${stop} ${floor} L${start} ${floor} Z`} fill="url(#area)"/>}
      {points.length > 1 && <path d={path} fill="none" stroke="var(--chart-ink)" strokeWidth="2.5" strokeLinejoin="round" />}
      {points.map(([a, b], i) => <circle key={i} cx={a} cy={b} r={i === points.length - 1 ? 4.5 : 2.5} fill="var(--chart-ink)"><title>{clock(data[i].time)} · HF {factor(data[i].health)}</title></circle>)}
      {sampleCount > 0 && <text x={start} y={floor + 20} className="chart-text" fontSize={compact ? 9 : 11}>{clock(data[0].time)}</text>}
      {sampleCount > 1 && <text x={stop} y={floor + 20} textAnchor="end" className="chart-text" fontSize={compact ? 9 : 11}>{clock(data.at(-1)!.time)}</text>}
    </svg>
    {!points.length && <div className="chart-empty"><HeartPulse size={22}/><span>Open a position to start recording health.</span></div>}
  </div>;
}

export function HashLink({hash, chain, local, label}: {hash?: string; chain: "base" | "reactive"; local: boolean; label: string}) {
  if (!hash) return <span className="trace-unavailable">Waiting for trace</span>;
  if (local) return <button className="mono text-button tx-hash" title={hash} onClick={() => {
    void navigator.clipboard?.writeText(hash).catch(() => undefined);
  }} aria-label={"Copy " + label + " hash"}>{short(hash)}</button>;
  const root = chain === "base" ? "https://sepolia.basescan.org/tx/" : "https://lasna.reactscan.net/tx/";
  return <a className="mono tx-hash" href={root + hash} target="_blank" rel="noreferrer" aria-label={label + " transaction " + short(hash)}>{short(hash)} <ExternalLink size={12}/></a>;
}

export function Receipt({entry, local}: {entry: TimelineEntry; local: boolean}) {
  const repaid = entry.status === "Repaid";
  const debtless = entry.after == null && repaid;
  return <details className="receipt">
    <summary><span className={repaid ? "receipt-icon success" : "receipt-icon"}>{repaid ? <ArrowDownRight size={17}/> : <Link2 size={16}/>}</span>
      <span className="receipt-title"><strong>{entry.status}</strong><small>{date(entry.completedAt ?? entry.observedAt)} · {entry.txOrigin ? "Signal #" + entry.sequence : "Manual repayment"}</small></span>
      {repaid && <span className="receipt-amount">{number(entry.amount)} dUSD</span>}<ArrowDown size={14} className="disclosure-arrow"/></summary>
    <div className="receipt-details">
      <div className="trace">
        {entry.txOrigin && <div><span>Origin event</span><HashLink hash={entry.txOrigin} chain="base" local={local} label="Origin"/></div>}
        {entry.txOrigin && <div><span>Reactive request</span><HashLink hash={entry.txReactive} chain="reactive" local={local} label="Reactive"/></div>}
        <div><span>{entry.txOrigin ? "Base callback" : "Base execution"}</span><HashLink hash={entry.txCallback} chain="base" local={local} label="Execution"/></div>
      </div>
      <dl className="line-items"><div><dt>Health factor</dt><dd>{factor(entry.before)} → {debtless ? "Debt closed" : factor(entry.after)}</dd></div>
        <div><dt>Reserve after</dt><dd>{entry.reserveAfter === undefined ? "—" : number(entry.reserveAfter) + " dUSD"}</dd></div>
        <div><dt>Policy version</dt><dd>{entry.version ?? "—"}</dd></div>
        <div><dt>Origin to inclusion</dt><dd>{entry.txOrigin && entry.completedAt !== undefined ? (entry.completedAt - entry.observedAt) + " s" : "—"}</dd></div></dl>
    </div>
  </details>;
}

export function ProtectionState({snapshot}: {snapshot: Snapshot | null}) {
  const label = policyLabel(snapshot);
  return <span className={label === "Armed" ? "badge good" : label === "Unconfigured" ? "badge" : "badge warning"}>
    {label === "Armed" ? <ShieldCheck size={15}/> : label === "Unconfigured" ? <Check size={14}/> : <CircleAlert size={14}/>} {label}
  </span>;
}

export const Jump = () => <ArrowUpRight size={16}/>;
