import Image from "next/image";
import {ArrowRight, ArrowUpRight, Bell, ChevronRight, HeartPulse, Layers3, Plus, Radio, ShieldCheck, Wallet} from "lucide-react";
import type {Snapshot} from "../lib/model";
import {date, factor, HealthChart, money, number, ProtectionState} from "./visuals";

const shortcuts = [
  {route: "Protection", image: "protection", title: "Set protection", detail: "Fund a reserve and set limits"},
  {route: "Simulator", image: "simulator", title: "Test a price shock", detail: "Preview a repayment"},
  {route: "Activity", image: "activity", title: "Inspect receipts", detail: "Trace origin to callback"},
] as const;

export default function Overview({
  snapshot, owner, canOpen, disabled, onOpen, navigate,
}: {
  snapshot: Snapshot | null;
  owner: boolean;
  canOpen: boolean;
  disabled: boolean;
  onOpen: () => void;
  navigate: (view: typeof shortcuts[number]["route"]) => void;
}) {
  const position = snapshot?.position?.collateral ? snapshot.position : null;
  const policy = snapshot?.policy;
  const latest = snapshot?.timeline[0];
  const latestPrice = snapshot?.history.at(-1);
  const local = snapshot?.deployment?.mode === "local";
  const open = canOpen && !position;
  const recentStatus = latest?.status === "Repaid" ? (latest.txOrigin ? "Automatic repayment" : "Manual repayment") : latest?.status;
  const reserve = snapshot?.owner ? number(snapshot.reserve) + " dUSD" : "—";

  return <>
    <header className="overview-hero">
      <div className="overview-intro">
        <h1>Stay ahead of<br/>liquidation risk.</h1>
        <p>Monitor your borrowing positions and let Reactive Omni repay debt within your limits.</p>
      </div>
      <div className="overview-shortcuts">
        <button className="overview-add" disabled={open && disabled}
          onClick={open ? onOpen : () => navigate("Protection")}>
          <span className="overview-plus"><Plus size={16}/></span>
          <strong>{open ? "Open demo position" : "Manage protection"}</strong>
        </button>
        {shortcuts.map(({route, image, title, detail}) => <button key={route} className="shortcut-card" onClick={() => navigate(route)}>
          <Image src={"/illustrations/" + image + ".webp"} width={180} height={120} alt="" unoptimized/>
          <span className="shortcut-label"><strong>{title}</strong><small>{detail}</small></span>
          <ArrowUpRight className="shortcut-arrow" size={15}/>
        </button>)}
      </div>
    </header>

    <div className="overview-middle">
      <section className="panel overview-notifications">
        <div className="panel-head"><h2>Recent activity</h2><button className="text-button" onClick={() => navigate("Activity")}>View all <ChevronRight size={14}/></button></div>
        <div className="overview-events">
          {latest ? <button className="overview-event emphasized" onClick={() => navigate("Activity")}>
            <span className="event-icon"><ShieldCheck size={17}/></span>
            <span><strong>{recentStatus}</strong><small>{date(latest.completedAt ?? latest.observedAt)}</small></span>
            {latest.amount > 0 && <span className="event-amount">{number(latest.amount)} <small>dUSD</small></span>}
          </button> : <button className="overview-event emphasized" onClick={() => navigate("Activity")}>
            <span className="event-icon"><Bell size={16}/></span>
            <span><strong>No executions yet</strong><small>Rescue receipts appear here.</small></span>
          </button>}
          {latestPrice ? <button className="overview-event" onClick={() => navigate("Simulator")}>
            <span className="event-icon"><HeartPulse size={17}/></span>
            <span><strong>Collateral price updated</strong><small>{date(latestPrice.time)}</small></span>
            <span className="event-amount">{money(latestPrice.price)}</span>
          </button> : <button className="overview-event" onClick={() => navigate("Simulator")}>
            <span className="event-icon"><HeartPulse size={17}/></span>
            <span><strong>Try a price scenario</strong><small>See how a price change affects health.</small></span>
          </button>}
        </div>
      </section>
      <section className="panel overview-policy">
        <div className="panel-head"><h2>Protection policy</h2><ProtectionState snapshot={snapshot}/></div>
        <dl className="line-items">
          <div><dt>Risk trigger</dt><dd>{factor(policy?.trigger)}</dd></div>
          <div><dt>Recovery target</dt><dd>{factor(policy?.target)}</dd></div>
          <div><dt>Max per rescue</dt><dd>{policy ? number(policy.maxPerRescue) + " dUSD" : "—"}</dd></div>
        </dl>
        <button className="overview-policy-action" onClick={() => navigate("Protection")}><ShieldCheck size={15}/>View policy <ArrowRight size={14}/></button>
      </section>
      <section className="panel overview-health">
        <div className="panel-head"><div><h2>Position health</h2><p>WETH / dUSD</p></div><div className="legend"><i/> Trigger</div></div>
        <HealthChart snapshot={snapshot} compact/>
      </section>
    </div>

    <div className="overview-bottom">
      <section className="panel positions">
        <div className="panel-head"><h2>Borrowing positions</h2><span className="position-count">{position ? "1 position" : "0 positions"}</span></div>
        {position ? <>
          <div className="position-row">
            <div className="market-icon"><Layers3 size={19}/></div>
            <div><strong>WETH / dUSD</strong><small>Simulated lending market</small></div>
            <div><span className="mini-label">Collateral</span><strong>{number(position.collateral)} WETH</strong></div>
            <div><span className="mini-label">Health factor</span><strong>{factor(position.health)}</strong></div>
            <button className="icon-button" aria-label="Open protection settings" onClick={() => navigate("Protection")}><ArrowUpRight size={17}/></button>
          </div>
          <dl className="position-balances">
            <div><dt>Collateral value</dt><dd>{money(position.collateral * position.price)}</dd></div>
            <div><dt>Outstanding debt</dt><dd>{money(position.debt)}</dd></div>
          </dl>
        </> : <div className="empty"><HeartPulse size={21}/>{owner ? "No position is open for this address." : "Connect a wallet to view a borrowing position."}</div>}
      </section>
      <section className="automation-card">
        <Image src="/illustrations/automation.webp" width={180} height={120} alt="" unoptimized/>
        <h2>Reactive Omni</h2>
        <p>{local ? "Local callback transport" : "Base Sepolia · Lasna"}</p>
        <button className="button primary" onClick={() => navigate("Activity")}>View activity <ArrowRight size={14}/></button>
      </section>
      <div className="overview-balances">
        <div className="small-metrics">
          <div className="small-metric panel"><span className="metric-icon health"><HeartPulse size={19}/></span><div><span>Health factor</span><strong>{factor(position?.health)}</strong></div></div>
          <div className="small-metric panel"><span className="metric-icon debt"><Layers3 size={18}/></span><div><span>Debt</span><strong>{position ? money(position.debt) : "—"}</strong></div></div>
        </div>
        <section className="panel reserve-summary">
          <div className="panel-head"><h2>Emergency reserve</h2><Wallet size={17}/></div>
          <div className="reserve-overview"><strong>{reserve}</strong><button className="text-button" onClick={() => navigate("Protection")}>Manage <ChevronRight size={14}/></button></div>
          <div className="network"><Radio size={14}/>{local ? "Anvil test environment" : "Base Sepolia test network"}</div>
        </section>
      </div>
    </div>
  </>;
}
