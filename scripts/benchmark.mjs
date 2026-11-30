import {spawn} from "node:child_process";
import {rm} from "node:fs/promises";
import {setTimeout as sleep} from "node:timers/promises";
import {formatEther, parseEther, toHex} from "viem";
import {mnemonicToAccount} from "viem/accounts";
import {clients, deployLoop, LOCAL_CHAIN, manifest, persist, DATA, relay, serialize, write} from "./runtime.mjs";

const rpc = "http://127.0.0.1:8561";
const observe = clients(LOCAL_CHAIN, rpc).public;
if (await observe.getChainId().catch(() => null) !== null) throw new Error("Benchmark port 8561 is already occupied.");
const anvil = spawn("anvil", ["--host", "127.0.0.1", "--port", "8561", "--chain-id", String(LOCAL_CHAIN)], {stdio: "ignore"});
process.on("SIGINT", () => {anvil.kill();process.exit(130);});
process.on("SIGTERM", () => {anvil.kill();process.exit(143);});

try {
  await sleep(800);
  await rm(manifest("benchmark"), {force: true});
  const {state, base, all} = await deployLoop("benchmark", {rpc});
  const events = all.loop.abi.filter((item) => item.type === "event" && item.name === "RiskSignal");
  const variants = [...Array(20).fill("repay"), "recovered", "revoked", "expired", "underfunded", "replay"];
  const rows = [];

  for (const [index, scenario] of variants.entries()) {
    const account = mnemonicToAccount("test test test test test test test test test test test junk", {addressIndex: index + 2});
    await observe.request({method: "anvil_setBalance", params: [account.address, toHex(parseEther("1"))]});
    const borrower = clients(LOCAL_CHAIN, rpc, account);
    const w = (target, fn, args) => write(borrower, state[target], all[target], fn, args);
    const m = (fn, args) => w("market", fn, args);
    const t = (fn, args) => w("token", fn, args);
    const l = (fn, args) => w("loop", fn, args);

    await m("open");
    await t("faucet");
    const reserve = parseEther(scenario === "underfunded" ? "50" : "2500");
    await t("approve", [state.loop, reserve]);
    await l("deposit", [state.token, reserve]);
    const head = await observe.getBlock();
    await l("configure", [state.market, {
      trigger: parseEther("1.25"), target: parseEther("1.5"),
      maxPerRescue: parseEther("1800"), maxTotal: parseEther("2500"), maxDaily: parseEther("2500"), minimumReserve: 0n,
      cooldown: 0n, expiry: head.timestamp + 86400n, allowPartial: false,
    }]);
    const price = scenario === "repay" ? String(1330 + (index % 5) * 44) : "1500";
    const origin = await m("setPrice", [parseEther(price)]);
    const start = performance.now();
    const [signal] = await observe.getLogs({address: state.loop, event: events[0], fromBlock: origin.blockNumber, toBlock: origin.blockNumber});
    if (!signal) throw new Error("Missing risk signal for " + scenario);
    if (scenario === "recovered") await m("setPrice", [parseEther("2000")]);
    if (scenario === "revoked") await l("revoke", [state.market]);
    if (scenario === "expired") {
      await observe.request({method: "evm_increaseTime", params: [121]});
      await observe.request({method: "evm_mine"});
    }
    if (scenario === "replay") await relay(base, state, all, signal);
    const trace = await relay(base, state, all, signal);
    const elapsedMs = Math.round(performance.now() - start);
    const actual = Number(trace.receipt.status);
    const expected = {repay: 0, recovered: 2, revoked: 8, expired: 5, underfunded: 7, replay: 9}[scenario];
    if (actual !== expected) throw new Error(scenario + " expected status " + expected + " but received " + actual);
    rows.push({
      scenario, outcome: actual, price, debtRepaid: formatEther(trace.receipt.amount),
      origin: trace.origin, reactive: trace.reactive, callback: trace.callback, elapsedMs,
      blockTimestamps: trace.times.map(Number),
    });
    console.log(scenario + " · " + elapsedMs + " ms · " + trace.callback);
  }

  const percentile = (values, fraction) => values.slice().sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1];
  const successes = rows.filter((row) => row.scenario === "repay");
  const observed = successes.map((row) => row.elapsedMs);
  // Uniform phase offsets across a fixed watch interval. This estimates scheduling overhead only.
  const baseline = observed.map((value, index) => value + Math.round(2000 * (index + 0.5) / observed.length));
  const stats = {
    environment: "Isolated Anvil. Local sender injection and callback transport. No public testnet timing.",
    resolution: "Wall-clock measured from receipt return for origin to confirmed callback. Block timestamps recorded separately.",
    baseline: "Modeled 2,000 ms polling delay with uniform phases added to the same measured processing time.",
    attempts: rows.length,
    expectedRepayments: successes.length,
    observedRepayments: successes.filter((row) => row.outcome === 0).length,
    eventRelay: {p50Ms: percentile(observed, .5), p95Ms: percentile(observed, .95)},
    pollingModel: {p50Ms: percentile(baseline, .5), p95Ms: percentile(baseline, .95)},
    cases: rows,
  };
  await persist(new URL("benchmark-evidence.json", DATA), stats);
  console.log(serialize({...stats, cases: undefined}));
} finally {
  anvil.kill();
}
