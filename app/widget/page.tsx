import {getAddress, isAddress} from "viem";
import {readSnapshot} from "../../lib/server";
import {factor, number, ProtectionState} from "../visuals";

export const dynamic = "force-dynamic";

export default async function Widget({searchParams}: {searchParams: Promise<{address?: string; network?: string}>}) {
  const {address, network} = await searchParams;
  let snapshot = null;
  if (typeof address === "string" && isAddress(address)) {
    try {snapshot = await readSnapshot(getAddress(address), network === "testnet" ? "testnet" : undefined);} catch {}
  }
  return <main className="widget">
    <section className="panel">
      <div className="panel-head"><h2>Loop protection</h2>{snapshot?.deployment && <ProtectionState snapshot={snapshot}/>}</div>
      <div className="panel-body">
        {snapshot?.deployment ? <dl className="line-items">
          <div><dt>Health factor</dt><dd>{factor(snapshot.position?.health)}</dd></div>
          <div><dt>Reserve</dt><dd>{number(snapshot.reserve)} dUSD</dd></div>
          <div><dt>Network</dt><dd>{snapshot.deployment.mode === "local" ? "Anvil demo" : "Base Sepolia"}</dd></div>
        </dl> : <p>{address ? "Protection data is unavailable." : "Provide an EVM wallet address in the embed URL."}</p>}
        <a className="button outline" href="/" target="_blank" rel="noopener">Open Loop</a>
      </div>
    </section>
  </main>;
}
