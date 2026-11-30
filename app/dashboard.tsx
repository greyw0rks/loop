"use client";

import {useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode} from "react";
import Overview from "./overview";
import TeamWorkspace from "./team-workspace";
import {
  Activity, ArrowDownToLine, ArrowRight, ArrowUpRight, Bell, Code2, FlaskConical, Grid2X2, Layers3, Link2,
  Moon, Radio, Search, Settings, Shield, ShieldCheck, Sun, Wallet, X,
} from "lucide-react";
import {getAddress, isAddress, parseEther, type Address, type EIP1193Provider} from "viem";
import {defaultPolicy, percentile, simulate, type PolicyInput, type Snapshot, type TimelineEntry} from "../lib/model";
import {connect, ensureBaseSepolia, policyError, transact, type Action, type ActionValue} from "../lib/wallet";
import {safePolicyBatch} from "../lib/safe";
import {LoopClient} from "../lib/sdk";
import {date, factor, money, number, policyLabel, ProtectionState, Receipt, short} from "./visuals";

const client = new LoopClient("");
const links = [
  ["Overview", Grid2X2], ["Protection", Shield], ["Simulator", FlaskConical], ["Activity", Activity],
  ["Workspace", Layers3], ["Developer", Code2],
] as const;
type View = typeof links[number][0];
type Theme = "light" | "dark";
const topLinks = [["Dashboard", "Overview", Grid2X2], ["Workflows", "Protection", Shield], ["Integrations", "Developer", Link2]] as const;
const description: Record<View, string> = {
  Overview: "Borrowing positions and the reserves that protect them.",
  Protection: "Set the conditions and spending limits for automatic repayment.",
  Simulator: "Preview a price shock or run it against your on-chain demo position.",
  Activity: "Trace each risk signal through Reactive Omni to the final settlement.",
  Workspace: "Monitor other wallets and export protection activity.",
  Developer: "Inspect deployment addresses, funding, and the public API.",
};

type Watched = {address: Address; label: string};
const loadStore = <T,>(key: string, fallback: T): T => {
  try {return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;} catch {return fallback;}
};

function initialView(): View {
  if (typeof window === "undefined") return "Overview";
  return links.find(([name]) => name.toLowerCase() === location.hash.slice(1))?.[0] ?? "Overview";
}

export default function Dashboard() {
  const [view, setView] = useState<View>("Overview");
  const [theme, setTheme] = useState<Theme>("light");
  const [owner, setOwner] = useState<Address>();
  const [watch, setWatch] = useState<Address>();
  const [lastViewed, setLastViewed] = useState<Address>();
  const [demoAccount, setDemoAccount] = useState<Address>();
  const [connecting, setConnecting] = useState(false);
  const [provider, setProvider] = useState<EIP1193Provider | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [fault, setFault] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [stale, setStale] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<Action>();
  const [watched, setWatched] = useState<Watched[]>([]);
  const busy = useRef(false);
  const activeRead = useRef<AbortController | null>(null);
  const activeOwner = watch ?? owner;
  const network = provider ? "testnet" : undefined;

  useEffect(() => {
    setView(initialView());
    const onHash = () => setView(initialView());
    window.addEventListener("hashchange", onHash);
    setWatched(loadStore("loop.watch", []));
    setTheme(loadStore<Theme>("loop.theme", "light") === "dark" ? "dark" : "light");
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const changeTheme = (next: Theme) => {
    setTheme(next);
    try {localStorage.setItem("loop.theme", JSON.stringify(next));} catch {}
  };

  const cachePrefix = network ? "loop.last.testnet." : "loop.last.";
  useEffect(() => {
    setLastViewed(loadStore(cachePrefix + "owner", undefined));
  }, [cachePrefix]);

  const refresh = useCallback(async (address?: Address) => {
    activeRead.current?.abort();
    const request = new AbortController();
    activeRead.current = request;
    try {
      const result = await client.protection(address, request.signal, network);
      const demo = !address && result.deployment?.mode === "local" ? result.deployment.demoAccount : undefined;
      const reading = demo ? await client.protection(demo, request.signal).catch(() => result) : result;
      if (request.signal.aborted) return;
      if (result.deployment?.demoAccount) setDemoAccount(result.deployment.demoAccount);
      setSnapshot(reading);
      setFault("");
      setStale(false);
      if (address) {
        try {
          localStorage.setItem(cachePrefix + address, JSON.stringify(result));
          localStorage.setItem(cachePrefix + "owner", JSON.stringify(address));
          setLastViewed(address);
        } catch {}
      }
    } catch (error) {
      if (request.signal.aborted) return;
      const cached = address ? loadStore<Snapshot | null>(cachePrefix + address, null) : null;
      setSnapshot(cached);
      setStale(!!cached);
      setFault((error as Error).message);
    } finally {
      if (activeRead.current === request) activeRead.current = null;
      if (!request.signal.aborted) setLoaded(true);
    }
  }, [cachePrefix, network]);

  useEffect(() => {
    setSnapshot((previous) => previous && previous.owner === activeOwner && (!network || previous.deployment?.mode === network) ? previous : null);
    void refresh(activeOwner);
    const id = window.setInterval(() => { if (!document.hidden && !activeRead.current) void refresh(activeOwner); }, 4500);
    return () => {clearInterval(id); activeRead.current?.abort();};
  }, [activeOwner, network, refresh]);

  useEffect(() => {
    if (!provider) return;
    const onAccount = (accounts: unknown) => {
      const address = Array.isArray(accounts) ? accounts[0] : undefined;
      setOwner(typeof address === "string" && isAddress(address) ? getAddress(address) : undefined);
      setWatch(undefined);
    };
    provider.on?.("accountsChanged", onAccount);
    return () => {provider.removeListener?.("accountsChanged", onAccount);};
  }, [provider]);

  const navigate = (next: View) => {
    setView(next);
    if (next !== view) window.scrollTo({top: 0});
    if (location.hash !== "#" + next.toLowerCase()) history.replaceState(null, "", "#" + next.toLowerCase());
  };

  const attachWallet = async (wallet: EIP1193Provider) => {
    const address = await connect(wallet);
    const {deployment} = await client.protection(undefined, undefined, "testnet");
    if (!deployment) throw new Error("The Base Sepolia deployment is unavailable.");
    await ensureBaseSepolia(wallet);
    activeRead.current?.abort();
    setSnapshot(null);
    setProvider(wallet);
    setOwner(address);
    setWatch(undefined);
    setMessage("");
  };

  const useWallet = async () => {
    setConnecting(true);
    setMessage("");
    try {
      const wallet = window.ethereum;
      if (!wallet) throw new Error("Open Loop in a browser with an EVM wallet extension.");
      await attachWallet(wallet);
    } catch (error) {setMessage((error as Error).message);}
    finally {setConnecting(false);}
  };

  const useWalletConnect = async () => {
    const deployment = snapshot?.deployment;
    if (!deployment?.walletConnectProjectId || deployment.mode === "local") return;
    setConnecting(true);
    setMessage("");
    try {
      const {EthereumProvider} = await import("@walletconnect/ethereum-provider");
      const wallet = await EthereumProvider.init({
        projectId: deployment.walletConnectProjectId, chains: [84532], showQrModal: true,
        rpcMap: {84532: "https://sepolia.base.org"},
        metadata: {name: "Loop", description: "DeFi borrowing protection", url: location.origin, icons: [location.origin + "/loop.svg"]},
      });
      await wallet.connect();
      await attachWallet(wallet as EIP1193Provider);
    } catch (error) {setMessage((error as Error).message);}
    finally {setConnecting(false);}
  };

  const disconnect = () => {
    const wallet = provider as (EIP1193Provider & {disconnect?: () => Promise<void>}) | null;
    void wallet?.disconnect?.().catch(() => undefined);
    setOwner(undefined);setProvider(null);setWatch(undefined);
  };

  const useDemo = () => {
    if (!demoAccount) return;
    activeRead.current?.abort();
    if (snapshot?.deployment?.mode !== "local") setSnapshot(null);
    setProvider(null);
    setOwner(demoAccount);
    setWatch(undefined);
    setMessage("Local demo account connected.");
  };

  const run = async (action: Action, value?: ActionValue) => {
    if (busy.current || !owner || !snapshot?.deployment || !acting) return;
    busy.current = true;
    setPending(action);
    setMessage("");
    try {
      await transact(snapshot.deployment, owner, provider, action, value);
      setMessage(action === "price" ? "Price update confirmed. Follow the callback in Activity." : "Transaction confirmed.");
      await refresh(owner);
    } catch (error) {
      const detail = error as {shortMessage?: string; message: string};
      setMessage(detail.shortMessage || detail.message);
    } finally {busy.current = false; setPending(undefined);}
  };

  const updateWatched = (value: Watched[]) => {
    setWatched(value);
    localStorage.setItem("loop.watch", JSON.stringify(value));
  };
  const acting = !!owner && !watch && !stale && snapshot?.owner === owner && (
    provider ? snapshot?.deployment?.mode === "testnet" : snapshot?.deployment?.mode === "local" && owner === demoAccount
  );
  const disabled = !acting || !!pending;
  const local = snapshot?.deployment?.mode === "local";
  const position = snapshot?.position;
  const hasPosition = !!position?.collateral;

  const previewing = local && !activeOwner && snapshot?.owner != null;

  return <div className="app-scene">
    <div className="shell">
      <aside className="sidebar">
        <nav aria-label="Main navigation">{links.map(([name, Icon]) => <button key={name} aria-label={name} title={name}
          aria-current={view === name ? "page" : undefined} className={view === name ? "nav-item selected" : "nav-item"}
          onClick={() => navigate(name)}><Icon size={20}/><span>{name}</span></button>)}</nav>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="topbar-left">
            <a href="#overview" className="brand" onClick={() => navigate("Overview")} aria-label="Loop home"><img src="/loop.svg" width="28" height="28" alt=""/><span>Loop</span></a>
            <nav className="top-links" aria-label="Quick navigation">
              {topLinks.map(([label, target, Icon]) => <button key={target} className={view === target ? "top-link current" : "top-link"} aria-current={view === target ? "page" : undefined}
                onClick={() => navigate(target)}><Icon size={13}/>{label}</button>)}
            </nav>
            <CommandSearch navigate={navigate}/>
          </div>
          <div className="topbar-right">
            <div className="theme-switch" role="group" aria-label="Appearance">
              <button type="button" aria-label="Light" aria-pressed={theme === "light"} onClick={() => changeTheme("light")}><Sun size={13}/><span>Light</span></button>
              <button type="button" aria-label="Dark" aria-pressed={theme === "dark"} onClick={() => changeTheme("dark")}><Moon size={13}/><span>Dark</span></button>
            </div>
            <button className="icon-button top-icon" title="Recent activity" aria-label="Recent activity" onClick={() => navigate("Activity")}><Bell size={17}/></button>
            <button className="icon-button top-icon" title="Policy settings" aria-label="Policy settings" onClick={() => navigate("Protection")}><Settings size={17}/></button>
            <button className="button export-button" aria-label="Export data" title="Export receipts as CSV" disabled={!snapshot?.timeline.length} onClick={() => exportReceipts(snapshot?.timeline ?? [])}>
              <ArrowDownToLine size={14}/><span>Export data</span><small>CSV</small>
            </button>
            <div className="wallets">
              {demoAccount && (!owner || provider) && <button disabled={connecting || !!pending} className="button wallet-demo" onClick={useDemo}>Use demo account</button>}
              {!owner && !local && snapshot?.deployment?.walletConnectProjectId && <button className="button outline" disabled={connecting} onClick={() => void useWalletConnect()}>WalletConnect</button>}
              {owner ? <button className="button wallet-primary" aria-label="Disconnect wallet" onClick={disconnect}>
                <Wallet size={15}/><span className="mono">{short(owner)}</span><X size={12}/></button> :
                <button className={local ? "icon-button connect-icon" : "button wallet-primary"} aria-label="Connect wallet" title="Connect wallet" disabled={connecting} onClick={() => void useWallet()}>
                  <Wallet size={16}/><span>Connect wallet</span></button>}
            </div>
          </div>
        </header>
        <main>
          {view !== "Overview" && <header className="page-head"><div><h1>{view}</h1><p>{description[view]}</p></div></header>}
          {watch && <div className="notice"><span>Watching <strong className="mono">{short(watch)}</strong> · read only</span><button className="text-button" onClick={() => setWatch(undefined)}>Close</button></div>}
          {fault && <div className="notice warning" role="status">{stale && snapshot?.updatedAt ? "Cached data from " + date(snapshot.updatedAt) + ". " : ""}{fault}</div>}
          {loaded && snapshot && !snapshot.deployment && <div className="notice warning"><span>No testnet deployment configured. The simulator is available.</span><button className="text-button" onClick={() => navigate("Simulator")}>Open simulator <ArrowRight size={15}/></button></div>}
          {fault && !activeOwner && lastViewed && <button className="button outline" onClick={() => setWatch(lastViewed)}>View last saved position</button>}
          {(message || pending) && <div className="notice feedback" role="status"><span>{pending ? "Waiting for transaction confirmation…" : message}</span>
            {!pending && <button className="icon-button" aria-label="Dismiss message" onClick={() => setMessage("")}><X size={16}/></button>}</div>}

          {view === "Overview" && <Overview snapshot={snapshot} owner={!!activeOwner} canOpen={acting}
            disabled={disabled} onOpen={() => void run("open")} navigate={navigate}/>}
        {view === "Protection" && <Protection key={activeOwner ?? "none"} snapshot={snapshot} run={run} disabled={disabled}/>}
        {view === "Simulator" && <Simulator snapshot={snapshot} disabled={disabled || !hasPosition} run={run} showActivity={() => navigate("Activity")}/>}
        {view === "Activity" && <ActivityPanel snapshot={snapshot}/>}
        {view === "Workspace" && <>
          <Workspace watched={watched} update={updateWatched} watch={(entry) => {setWatch(entry);navigate("Overview");}} snapshot={snapshot}/>
          <TeamWorkspace provider={provider} watch={(entry) => {setWatch(entry);navigate("Overview");}}/>
        </>}
        {view === "Developer" && <Developer snapshot={snapshot}/>}
          <footer><span className="network"><span className={snapshot?.deployment && !stale ? "net-dot online" : "net-dot"}/>
            {previewing ? "Read-only demo preview" : local ? "Anvil simulation" : "Base Sepolia testnet"}</span>
            <span>{stale ? "Cached readings" : "Loop · Reactive Omni"}</span></footer>
        </main>
      </div>
    </div>
  </div>;
}

function CommandSearch({navigate}: {navigate: (view: View) => void}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const matches = links.filter(([name]) => [name, description[name], topLinks.find(([, view]) => view === name)?.[0]].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        input.current?.focus();
        setOpen(true);
      }
    };
    document.addEventListener("keydown", keyboard);
    return () => document.removeEventListener("keydown", keyboard);
  }, []);
  const choose = (destination: View) => {
    navigate(destination);
    setQuery("");
    setOpen(false);
    input.current?.blur();
  };
  return <form className="command-search" role="search" onSubmit={(event) => {
    event.preventDefault();
    if (matches[0]) choose(matches[0][0]);
  }} onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={(event) => {
    if (event.key === "Escape") {input.current?.focus();setOpen(false);}
  }}>
    <label className="search-field"><Search size={15}/><input type="search" ref={input} value={query} placeholder="Search or type command"
      aria-label="Search Loop" onFocus={() => setOpen(true)} onChange={(event) => {setQuery(event.target.value);setOpen(true);}}/></label>
    {open && <div className="search-results">
      {matches.length ? matches.map(([name, Icon]) => <button key={name} type="button" onClick={() => choose(name)}>
        <Icon size={15}/>{name}<ArrowUpRight size={13}/></button>) : <p>No matching views</p>}
    </div>}
  </form>;
}

function download(payload: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([payload], {type}));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportReceipts(timeline: TimelineEntry[]) {
  const fields = ["sequence", "status", "amount", "before", "after", "observedAt", "completedAt", "txOrigin", "txReactive", "txCallback"] as const;
  const lines = timeline.map((entry) => fields.map((field) =>
    "\"" + String(entry[field] ?? "").replaceAll("\"", "\"\"") + "\"").join(","));
  download([fields.join(","), ...lines].join("\n"), "loop-receipts.csv", "text/csv");
}

function Metric({label, value, unit}: {label: string; value: string; unit?: string}) {
  return <div className="metric"><span>{label}</span><strong>{value} {unit && <small>{unit}</small>}</strong></div>;
}

function Field({label, children}: {label: string; children: ReactNode}) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

type Run = (action: Action, value?: ActionValue) => Promise<void>;
function Protection({snapshot, disabled, run}: {snapshot: Snapshot | null; disabled: boolean; run: Run}) {
  const [input, setInput] = useState<PolicyInput>(defaultPolicy);
  const edited = useRef(false);
  const [reserveAmount, setReserveAmount] = useState("2500");
  const policy = snapshot?.policy;
  useEffect(() => {
    if (!policy || edited.current) return;
    setInput({
      trigger: String(policy.trigger), target: String(policy.target), maxPerRescue: String(policy.maxPerRescue),
      maxTotal: String(policy.maxTotal), maxDaily: String(policy.maxDaily), minimumReserve: String(policy.minimumReserve),
      cooldown: String(policy.cooldown), duration: String(Math.max(1, Math.ceil((policy.expiry - (snapshot.updatedAt ?? 0)) / 86400))),
      allowPartial: policy.allowPartial,
    });
  }, [policy, snapshot?.updatedAt]);
  const fields = [
    ["trigger", "Trigger health factor"], ["target", "Target health factor"], ["maxPerRescue", "Max per rescue (dUSD)"],
    ["maxDaily", "Daily cap (dUSD)"], ["maxTotal", "Total cap (dUSD)"], ["minimumReserve", "Minimum reserve (dUSD)"],
    ["cooldown", "Cooldown (seconds)"], ["duration", "Expires in (days)"],
  ] as const;
  const error = policyError(input);
  const numericReserve = Number(reserveAmount);
  const amountValid = /^\d{1,9}(\.\d{1,18})?$/.test(reserveAmount) && numericReserve > 0;
  const wallet = snapshot?.walletBalance ?? 0;
  const reserve = snapshot?.reserve ?? 0;
  return <div className="two-col">
    <section className="panel"><div className="panel-head"><h2>Repayment policy</h2><ProtectionState snapshot={snapshot}/></div>
      <form onSubmit={(event) => {event.preventDefault(); if (!error) void run("configure", input);}} className="panel-body">
        <div className="field-grid">{fields.map(([key, label]) => <Field key={key} label={label}>
          <input inputMode={key === "cooldown" || key === "duration" ? "numeric" : "decimal"} value={input[key]} onChange={(event) => {
            edited.current = true;setInput({...input, [key]: event.target.value});
          }}/></Field>)}</div>
        <label className="check"><input type="checkbox" checked={input.allowPartial} onChange={(event) => {
          edited.current = true;setInput({...input, allowPartial: event.target.checked});
        }}/>Allow repayment below the target if the spending limit is reached</label>
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button className="button primary" disabled={disabled || !!error || !snapshot?.position?.collateral} type="submit"><ShieldCheck size={16}/>{policy && !policy.revoked ? "Save policy" : "Activate policy"}</button>
          {policy && !policy.revoked && <>
            <button className="button outline" disabled={disabled || (!policy.active && (snapshot?.updatedAt ?? 0) >= policy.expiry)} type="button" onClick={() => void run(policy.active ? "pause" : "resume")}>{policy.active ? "Pause" : "Resume"}</button>
            <button className="button danger" disabled={disabled} type="button" onClick={() => void run("revoke")}>Revoke</button>
          </>}
        </div>
      </form>
    </section>
    <div className="stack">
      <section className="panel"><div className="panel-head"><h2>Emergency reserve</h2><Wallet size={18}/></div><div className="panel-body">
        <dl className="line-items"><div><dt>Vault balance</dt><dd>{number(reserve)} dUSD</dd></div><div><dt>Wallet balance</dt><dd>{number(wallet)} dUSD</dd></div>
          <div><dt>Spent on policy</dt><dd>{number(policy?.spent ?? 0)} dUSD</dd></div></dl>
        <Field label="Reserve amount (dUSD)"><input inputMode="decimal" value={reserveAmount} onChange={(event) => setReserveAmount(event.target.value)}/></Field>
        <div className="actions"><button className="button primary" disabled={disabled || !amountValid || numericReserve > wallet} onClick={() => void run("deposit", reserveAmount)}>Deposit</button>
          <button className="button outline" disabled={disabled || !amountValid || numericReserve > reserve} onClick={() => void run("withdraw", reserveAmount)}>Withdraw</button>
          {snapshot?.canFaucet && <button className="button outline" disabled={disabled} onClick={() => void run("faucet")}>Get demo tokens</button>}</div>
      </div></section>
      <section className="panel"><div className="panel-head"><h2>Live repayment quote</h2></div><div className="panel-body">
        <p>{snapshot?.quote?.status ?? "Connect a wallet to read a quote."}{snapshot?.quote?.amount ? " · " + number(snapshot.quote.amount) + " dUSD" : ""}</p>
        <button className="button outline" disabled={disabled || snapshot?.quote?.status !== "Ready"} onClick={() => void run("manual")}>Repay now</button></div></section>
    </div>
  </div>;
}

function Simulator({snapshot, disabled, run, showActivity}: {snapshot: Snapshot | null; disabled: boolean; run: Run; showActivity: () => void}) {
  const [shock, setShock] = useState(25);
  const p = snapshot?.position;
  const hasPosition = !!p?.collateral;
  const policy = snapshot?.policy;
  const currentPrice = hasPosition ? p.price : 2000;
  const debt = hasPosition ? p.debt : 5000;
  const collateral = hasPosition ? p.collateral : 5;
  const price = currentPrice * (1 - shock / 100);
  const limit = policy ? Math.min(
    Math.max(0, (snapshot?.reserve ?? 0) - policy.minimumReserve), policy.maxPerRescue,
    Math.max(0, policy.maxDaily - policy.spentToday), Math.max(0, policy.maxTotal - policy.spent),
  ) : 1000;
  const target = policy?.target ?? 1.5;
  const trigger = policy?.trigger ?? 1.25;
  const scenario = simulate(price, collateral, debt, target, limit);
  const authorized = (!hasPosition || (policy?.active && policyLabel(snapshot) === "Armed")) &&
    scenario.health !== null && scenario.health < trigger &&
    (policy?.allowPartial || scenario.required <= limit);
  return <div className="two-col">
    <section className="panel"><div className="panel-head"><div><h2>Collateral price shock</h2><p>{hasPosition ? "Based on your current demo position" : "Example position · 5 WETH, 5,000 dUSD debt"}</p></div><FlaskConical size={19}/></div><div className="panel-body">
      <div className="range-label"><label htmlFor="shock">Price decrease</label><output htmlFor="shock">{shock}%</output></div>
      <input id="shock" type="range" min="0" max="80" value={shock} onChange={(event) => setShock(Number(event.target.value))}/>
      <div className="range-ends"><span>0%</span><span>80%</span></div>
      <div className="scenario-chips">{[10, 25, 40, 60].map((value) => <button key={value} className={shock === value ? "button selected-chip" : "button outline"} onClick={() => setShock(value)}>{value}%</button>)}</div>
      <dl className="line-items"><div><dt>Current collateral price</dt><dd>{money(currentPrice)}</dd></div><div><dt>Simulated price</dt><dd>{money(price)}</dd></div>
        <div><dt>Trigger</dt><dd>{factor(trigger)}</dd></div><div><dt>Recovery target</dt><dd>{factor(target)}</dd></div></dl>
      <div className="actions"><button className="button primary" disabled={disabled} onClick={() => void run("price", price.toFixed(9))}>Apply price on-chain <ArrowRight size={16}/></button>
        <button className="button outline" disabled={disabled} onClick={() => void run("price", "2000")}>Reset to $2,000</button></div>
    </div></section>
    <section className="panel"><div className="panel-head"><h2>Projected outcome</h2></div><div className="panel-body">
      <dl className="line-items"><div><dt>Health after shock</dt><dd className={scenario.health !== null && scenario.health < 1 ? "error" : ""}>{factor(scenario.health)}</dd></div>
        <div><dt>Repayment needed</dt><dd>{number(scenario.required)} dUSD</dd></div>
        <div><dt>Equivalent collateral top-up</dt><dd>{number(Math.max(0, target * debt / (Math.max(price, 1) * 0.8) - collateral))} WETH</dd></div>
        <div><dt>Spending limit</dt><dd>{number(limit)} dUSD</dd></div>
        <div><dt>Authorized repayment</dt><dd>{number(authorized ? scenario.repayment : 0)} dUSD</dd></div>
        <div><dt>Projected health</dt><dd>{factor(authorized ? scenario.healthAfter : scenario.health)}</dd></div></dl>
      <p className="muted">Projection assumes an 80% liquidation threshold. The collateral comparison is illustrative. Loop currently executes debt repayment.</p>
      <button className="button outline" onClick={showActivity}>View activity <ArrowRight size={15}/></button>
    </div></section>
  </div>;
}

function ActivityPanel({snapshot}: {snapshot: Snapshot | null}) {
  const entries = snapshot?.timeline ?? [];
  const automatic = entries.filter((item) => item.txOrigin);
  const success = automatic.filter((item) => item.status === "Repaid");
  const elapsed = success.flatMap((item) => item.completedAt !== undefined && item.completedAt >= item.observedAt ?
    [item.completedAt - item.observedAt] : []);
  const p50 = percentile(elapsed, .5), p95 = percentile(elapsed, .95);
  return <>
    <div className="metric-band"><Metric label="Observed signals" value={number(automatic.length)}/><Metric label="Completed repayments" value={number(success.length)}/>
      <Metric label="Median inclusion time" value={p50 === null ? "—" : String(p50)} unit={p50 === null ? undefined : "s"}/>
      <Metric label="95th percentile" value={p95 === null ? "—" : String(p95)} unit={p95 === null ? undefined : "s"}/></div>
    <section className="panel"><div className="panel-head"><div><h2>Execution receipts</h2><p>{elapsed.length} timed successes · 1-second block timestamp resolution</p></div><Activity size={19}/></div>
      {snapshot?.traceAvailable === false && <p className="notice warning">Some chain traces are currently unavailable.</p>}
      {entries.length ? entries.map((entry) => <Receipt key={entry.txCallback ?? entry.txOrigin! + entry.sequence} entry={entry} local={snapshot?.deployment?.mode === "local"}/>) :
        <div className="empty"><Link2 size={20}/>Risk signals and repayment receipts appear here after execution.</div>}
    </section>
  </>;
}

function Workspace({watched, update, watch, snapshot}: {
  watched: Watched[]; update: (value: Watched[]) => void; watch: (address: Address) => void; snapshot: Snapshot | null;
}) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [stress, setStress] = useState<{positions: number; breaches: number; eligible: number; unavailable: number}>();
  const [testing, setTesting] = useState(false);
  const [safe, setSafe] = useState("");
  const exportSafe = () => {
    if (!snapshot?.deployment || !isAddress(safe)) return;
    const batch = safePolicyBatch(snapshot.deployment, getAddress(safe), parseEther("2500"), Math.floor(Date.now() / 1000));
    download(JSON.stringify(batch, null, 2), "loop-safe-policy.json", "application/json");
  };
  const runStress = async () => {
    setTesting(true);
    const addresses = [...new Set([...watched.map((entry) => entry.address), ...(snapshot?.owner ? [snapshot.owner] : [])])];
    const results = await Promise.allSettled(addresses.map((value) => client.protection(value, undefined, snapshot?.deployment?.mode === "testnet" ? "testnet" : undefined)));
    let positions = 0, breaches = 0, eligible = 0, unavailable = 0;
    for (const result of results) {
      if (result.status === "rejected" || !result.value.position) {unavailable++;continue;}
      const {policy, position} = result.value;
      if (!position.debt) continue;
      positions++;
      const outcome = simulate(position.price * 0.75, position.collateral, position.debt, policy?.target ?? 1.5, 0);
      if (outcome.health !== null && outcome.health < (policy?.trigger ?? 1.25)) breaches++;
      if (outcome.health !== null && outcome.health < 1) eligible++;
    }
    setStress({positions, breaches, eligible, unavailable});
    setTesting(false);
  };
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!isAddress(address)) return;
    const value = getAddress(address);
    if (watched.length >= 12 && !watched.some((item) => item.address === value)) return;
    setStress(undefined);
    update([...watched.filter((entry) => entry.address !== value), {address: value, label: name.trim() || short(value)}]);
    setName("");setAddress("");
  };
  return <div className="two-col">
    <section className="panel"><div className="panel-head"><h2>Watchlist</h2><Layers3 size={18}/></div>
      <form className="panel-body" onSubmit={add}><Field label="Wallet label"><input maxLength={48} value={name} onChange={(event) => setName(event.target.value)} placeholder="Treasury"/></Field>
        <Field label="EVM wallet address"><input spellCheck={false} value={address} onChange={(event) => setAddress(event.target.value)} placeholder="0x…"/></Field>
        <button className="button primary" disabled={!isAddress(address)}>Add address</button>
      </form>
      {watched.map((entry) => <div key={entry.address} className="workspace-row"><button className="text-button" onClick={() => watch(entry.address)}>{entry.label} <span className="mono">{short(entry.address)}</span><ArrowRight size={14}/></button>
        <button className="icon-button" aria-label={"Remove " + entry.label} onClick={() => update(watched.filter((item) => item.address !== entry.address))}><X size={15}/></button></div>)}
    </section>
    <section className="panel"><div className="panel-head"><h2>Activity export</h2><ArrowDownToLine size={18}/></div><div className="panel-body">
      <p>{snapshot?.owner ? "Export receipts for " + short(snapshot.owner) + "." : "Connect a wallet or select a watch address to export its receipts."}</p>
      <button className="button outline" disabled={!snapshot?.timeline.length} onClick={() => exportReceipts(snapshot?.timeline ?? [])}>Download CSV</button>
    </div><div className="panel-body shock-summary">
      <h2>Portfolio stress test</h2><p>Apply a 25% collateral price decline to your connected and watched positions.</p>
      <button className="button outline" disabled={testing || (!watched.length && !snapshot?.owner)} onClick={() => void runStress()}>{testing ? "Reading positions…" : "Run stress test"}</button>
      {stress && <p role="status">{stress.positions} open positions · {stress.breaches} below trigger · {stress.eligible} liquidation-eligible{stress.unavailable ? " · " + stress.unavailable + " unavailable" : ""}</p>}
    </div><div className="panel-body shock-summary">
      <h2>Safe transaction batch</h2><p>Prepare a 2,500 dUSD deposit and a 1.25 trigger for a position the Safe already owns. Import the batch into Safe Transaction Builder for signer approval.</p>
      <Field label="Safe address"><input value={safe} spellCheck={false} onChange={(event) => setSafe(event.target.value)} placeholder="0x…"/></Field>
      <button className="button outline" disabled={!snapshot?.deployment || !isAddress(safe)} onClick={exportSafe}>Download Safe batch</button>
    </div></section>
  </div>;
}

function Developer({snapshot}: {snapshot: Snapshot | null}) {
  const d = snapshot?.deployment;
  const query = new URLSearchParams();
  if (snapshot?.owner) query.set("address", snapshot.owner);
  if (d?.mode === "testnet") query.set("network", "testnet");
  const suffix = query.size ? "?" + query : "";
  return <div className="two-col">
    <section className="panel"><div className="panel-head"><h2>Deployment</h2><Radio size={18}/></div><div className="panel-body">
      <dl className="line-items address-lines">{[
        ["Protection contract", d?.loop], ["Lending market", d?.market], ["Reserve token", d?.token], ["Reactive contract", d?.reactive],
      ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="mono">{value ?? "—"}</dd></div>)}</dl>
      <dl className="line-items"><div><dt>Callback funding</dt><dd>{snapshot?.funding ? number(snapshot.funding.callback) + " ETH" : "—"}</dd></div>
        <div><dt>Reactive funding</dt><dd>{snapshot?.funding?.reactive === undefined ? "—" : number(snapshot.funding.reactive) + " lREACT"}</dd></div></dl>
    </div></section>
    <section className="panel"><div className="panel-head"><h2>Protection API</h2><Code2 size={19}/></div><div className="panel-body">
      <p>Read positions, policies, reserve balances, and receipts by address.</p>
      <pre><code>GET /api/protection?address=0x…</code></pre>
      <div className="actions">
        <a className="button outline" href={"/api/protection" + suffix} target="_blank" rel="noreferrer">Open JSON <ArrowUpRight size={15}/></a>
        {snapshot?.owner && <a className="button outline" href={"/widget" + suffix} target="_blank" rel="noreferrer">Open widget <ArrowUpRight size={15}/></a>}
      </div>
    </div></section>
  </div>;
}
