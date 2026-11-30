"use client";

import {useCallback, useEffect, useState, type FormEvent, type ReactNode} from "react";
import {ArrowUpRight, CreditCard, Layers3, Users, Wallet, X} from "lucide-react";
import {stringToHex, type Address, type EIP1193Provider} from "viem";
import {connect} from "../lib/wallet";
import {short} from "./visuals";

type Role = "owner" | "editor" | "viewer";
type Team = {id: string; name: string; role: Role; billing: string};
type Overview = {available?: boolean; wallet: Address | null; teams: Team[]; detail?: {
  members: {address: Address; role: Role}[]; wallets: {address: Address; label: string}[];
}};

async function api<T>(path: string, payload?: Record<string, unknown>): Promise<T> {
  const result = await fetch(path, payload ? {method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(payload)} : {cache:"no-store"});
  const data = await result.json();
  if (!result.ok) throw new Error(data.error ?? "Request was unsuccessful.");
  return data;
}

function Form({onSubmit, children}: {onSubmit: (data: FormData) => Promise<void>; children: ReactNode}) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    void onSubmit(new FormData(form)).then(() => form.reset()).catch(() => {});
  };
  return <form className="team-form" onSubmit={submit}>{children}</form>;
}

export default function TeamWorkspace({provider, watch}: {provider: EIP1193Provider | null; watch: (value: Address) => void}) {
  const [overview, setOverview] = useState<Overview>();
  const [teamId, setTeamId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [billing, setBilling] = useState(false);

  const refresh = useCallback(async (id?: string) => {
    const loaded = await api<Overview>("/api/teams" + (id ? "?id=" + encodeURIComponent(id) : ""));
    setOverview(loaded);
  }, []);

  useEffect(() => {
    void refresh().catch((error: Error) => setError(error.message));
    void api<{enabled: boolean}>("/api/billing").then((billing) => setBilling(billing.enabled)).catch(() => {});
  }, [refresh]);

  const run = async (operation: () => Promise<void>) => {
    setError(""); setBusy(true);
    try {await operation();}
    catch (error) {setError((error as Error).message); throw error;}
    finally {setBusy(false);}
  };
  const trigger = (operation: () => Promise<void>) => {void run(operation).catch(() => {});};
  const select = async (id: string) => {await refresh(id || undefined); setTeamId(id);};
  const update = (action: string, fields: Record<string, unknown>) => run(async () => {
    await api("/api/teams", {action, teamId, ...fields});
    await refresh(teamId);
  });
  const signIn = () => trigger(async () => {
    const wallet = provider ?? window.ethereum;
    if (!wallet) throw new Error("Open Loop in an EVM wallet browser or connect WalletConnect.");
    const address = await connect(wallet);
    const {nonce, message} = await api<{nonce: string; message: string}>("/api/teams", {action:"challenge", address});
    const signature = await wallet.request({method:"personal_sign", params:[stringToHex(message), address]});
    await api("/api/teams", {action:"signin", nonce, signature});
    await select("");
  });
  const billingAction = (action: "checkout" | "portal") => trigger(async () => {
    const {url} = await api<{url:string}>("/api/billing", {teamId, action});
    window.location.assign(url);
  });
  const team = overview?.teams.find((item) => item.id === teamId);
  const canEdit = team?.role === "owner" || team?.role === "editor";

  if (overview?.available === false) return null;

  return <section className="panel team-panel">
    <div className="panel-head"><div><h2>Shared workspaces</h2><p>Watch positions with a team.</p></div><Users size={19}/></div>
    <div className="panel-body">
      {error && <p role="alert" className="error">{error}</p>}
      {overview?.wallet ? <>
        <div className="row team-signed"><span>Signed in as <strong className="mono">{short(overview.wallet)}</strong></span>
          <button className="button outline" disabled={busy} onClick={() => trigger(async () => {
            await api("/api/teams",{action:"signout"}); await select("");
          })}>Sign out</button></div>
        <Form onSubmit={(data) => run(async () => {
          const created = await api<{id:string}>("/api/teams", {action:"create", name:data.get("name")});
          await select(created.id);
        })}>
          <label className="field"><span>New workspace name</span><input name="name" required maxLength={60} placeholder="Treasury team"/></label>
          <button className="button primary" type="submit" disabled={busy}><Layers3 size={15}/>Create workspace</button>
        </Form>
        {!!overview.teams.length && <label className="field"><span>Workspace</span>
          <select value={teamId} onChange={(event) => trigger(() => select(event.target.value))} disabled={busy}>
            <option value="">Select a workspace</option>
            {overview.teams.map((item) => <option value={item.id} key={item.id}>{item.name} · {item.role}</option>)}
          </select>
        </label>}
        {team && overview.detail && <div className="team-columns">
          <div className="team-section">
            <h3>Members</h3>
            {overview.detail.members.map((member) => <div className="team-row" key={member.address}>
              <span className="mono" title={member.address}>{short(member.address)}</span><span>{member.role}</span>
              {team.role === "owner" && member.role !== "owner" && <button type="button" className="icon-button"
                aria-label={"Remove " + short(member.address)} disabled={busy}
                onClick={() => void update("member",{address:member.address,role:"remove"}).catch(() => {})}><X size={16}/></button>}
            </div>)}
            {team.role === "owner" && <Form onSubmit={(data) => update("member", {address:data.get("address"),role:data.get("role")})}>
              <label className="field"><span>Member wallet</span><input name="address" required placeholder="0x…"/></label>
              <label className="field"><span>Role</span><select name="role"><option value="viewer">Viewer</option><option value="editor">Editor</option></select></label>
              <button className="button outline" disabled={busy}>Save member</button>
            </Form>}
          </div>
          <div className="team-section">
            <h3>Watched wallets</h3>
            {overview.detail.wallets.length === 0 && <p>No shared wallets yet.</p>}
            {overview.detail.wallets.map((item) => <div className="team-row" key={item.address}>
              <button type="button" className="text-button" onClick={() => watch(item.address)}>{item.label} <ArrowUpRight size={14}/></button>
              <span className="mono" title={item.address}>{short(item.address)}</span>
              {canEdit && <button type="button" className="icon-button" aria-label={"Remove shared wallet " + item.label} disabled={busy}
                onClick={() => void update("wallet",{address:item.address,label:null}).catch(() => {})}><X size={16}/></button>}
            </div>)}
            {canEdit && <Form onSubmit={(data) => update("wallet",{address:data.get("address"),label:data.get("label")})}>
              <label className="field"><span>Shared wallet address</span><input name="address" required placeholder="0x…"/></label>
              <label className="field"><span>Shared wallet label</span><input name="label" required maxLength={48} placeholder="Operating wallet"/></label>
              <button className="button outline" disabled={busy}>Save wallet</button>
            </Form>}
          </div>
        </div>}
        {team && <div className="team-section team-billing">
          <h3><CreditCard size={17}/> Workspace subscription</h3>
          <p>{team.billing === "free" ? "Free" : team.billing.replaceAll("_"," ")}</p>
          {team.role === "owner" && (billing ?
            <div className="actions">
              {["free","canceled","incomplete_expired"].includes(team.billing) && <button className="button primary" disabled={busy} onClick={() => billingAction("checkout")}>Subscribe</button>}
              {team.billing !== "free" && <button className="button outline" disabled={busy} onClick={() => billingAction("portal")}>Manage billing</button>}
            </div> : <p>Checkout is unavailable on this deployment.</p>)}
        </div>}
      </> : <button className="button primary" disabled={busy || !overview} onClick={signIn}><Wallet size={16}/>Sign in with wallet</button>}
    </div>
  </section>;
}
