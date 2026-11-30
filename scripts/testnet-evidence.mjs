import {readFile} from "node:fs/promises";
import {setTimeout as sleep} from "node:timers/promises";
import {decodeEventLog, isAddressEqual, parseEther} from "viem";
import {privateKeyToAccount} from "viem/accounts";
import {BASE_RPC, LASNA_RPC, DATA, clients, contracts, manifest, persist, serialize, write, checked} from "./runtime.mjs";

const state = JSON.parse(await readFile(manifest("testnet"), "utf8"));
if (!state.ready || state.chainId !== 84532 || state.reactiveChainId !== 5318007) throw new Error("Deploy Loop on testnet first.");
const account = privateKeyToAccount(process.env.LOOP_BASE_PRIVATE_KEY);
const borrower = clients(84532, BASE_RPC, account);
const reactive = clients(5318007, LASNA_RPC).public;
if (await borrower.public.getChainId() !== 84532 || await reactive.getChainId() !== 5318007) throw new Error("Unexpected chain.");
const all = await contracts();
const read = (name, functionName, args) => borrower.public.readContract({address: state[name], abi: all[name].abi, functionName, args});
const transact = (name, functionName, args) => write(borrower, state[name], all[name], functionName, args);
const path = new URL("testnet-evidence.json", DATA);
let evidence = await readFile(path, "utf8").then(JSON.parse).catch((error) => {
  if (error.code !== "ENOENT") throw error;
  return undefined;
});
if (evidence && (!isAddressEqual(evidence.protection, state.loop) || !isAddressEqual(evidence.owner, account.address))) {
  throw new Error("The existing evidence references a different deployment or borrower.");
}
if (evidence?.callback && evidence.reactive) {
  console.log(serialize(evidence));
  process.exit(evidence.outcome === 0 && BigInt(evidence.debtRepaid ?? 0) > 0n ? 0 : 1);
}
const event = (artifact, name) => artifact.abi.find((item) => item.type === "event" && item.name === name);

if (!evidence) {
  const initial = await read("market", "position", [account.address]);
  if (initial.collateral === 0n) await transact("market", "open");
  else if (initial.debt !== parseEther("5000")) throw new Error("Use a fresh borrower for the self-contained evidence run.");
  if (!await read("token", "faucetUsed", [account.address])) await transact("token", "faucet");
  const amount = parseEther("2500");
  const reserve = await read("loop", "reserves", [account.address, state.token]);
  if (reserve < amount) {
    await transact("token", "approve", [state.loop, amount - reserve]);
    await transact("loop", "deposit", [state.token, amount - reserve]);
  }
  const block = await borrower.public.getBlock();
  await transact("loop", "configure", [state.market, {
    trigger: parseEther("1.25"), target: parseEther("1.5"), maxPerRescue: parseEther("1250"), maxTotal: amount,
    maxDaily: parseEther("2000"), minimumReserve: 0n, cooldown: 15n, expiry: block.timestamp + 86400n, allowPartial: false,
  }]);
  const reactiveFromBlock = await reactive.getBlockNumber({cacheTime: 0});
  const {request} = await borrower.public.simulateContract({
    address: state.market, abi: all.market.abi, functionName: "setPrice", args: [parseEther("1500")], account,
  });
  const hash = await borrower.wallet.writeContract(request);
  evidence = {
    environment: "Base Sepolia + Reactive Lasna", protection: state.loop, owner: account.address,
    origin: hash, reactiveFromBlock: reactiveFromBlock.toString(),
  };
  await persist(path, evidence);
}

if (!evidence.originBlock) {
  const origin = await checked(borrower.public, evidence.origin);
  const [signal] = origin.logs.flatMap((log) => {
    if (log.address.toLowerCase() !== state.loop.toLowerCase()) return [];
    try {
      return [{...log, args: decodeEventLog({abi: [event(all.loop, "RiskSignal")], topics: log.topics, data: log.data}).args}];
    } catch {return [];}
  });
  if (!signal) throw new Error("The origin transaction emitted no risk signal.");
  if (!isAddressEqual(signal.args.owner, account.address) || !isAddressEqual(signal.args.market, state.market)) {
    throw new Error("The origin signal does not match the Loop market and borrower.");
  }
  Object.assign(evidence, {
    originBlock: origin.blockNumber.toString(), logIndex: signal.logIndex,
    sequence: signal.args.sequence.toString(), observedAt: Number(signal.args.observedAt),
  });
  await persist(path, evidence);
}

const cutoff = Date.now() + 165_000;
let baseCursor = BigInt(evidence.nextBaseBlock ?? evidence.originBlock);
let reactiveCursor = BigInt(evidence.nextReactiveBlock ?? evidence.reactiveFromBlock ?? state.reactiveFirstBlock);
const lastBlockInPage = (first, head) => head < first + 255n ? head : first + 255n;
while (Date.now() < cutoff && (!evidence.callback || !evidence.reactive)) {
  const [baseHead, reactiveHead] = await Promise.all([borrower.public.getBlockNumber(), reactive.getBlockNumber()]);
  const baseBlock = lastBlockInPage(baseCursor, baseHead);
  const reactiveBlock = lastBlockInPage(reactiveCursor, reactiveHead);
  const [callbacks, requests] = await Promise.all([
    evidence.callback || baseBlock < baseCursor ? [] : borrower.public.getLogs({address: state.loop, event: event(all.loop, "RescueReceipt"),
      args: {owner: account.address, sequence: BigInt(evidence.sequence)}, fromBlock: baseCursor, toBlock: baseBlock}),
    evidence.reactive || reactiveBlock < reactiveCursor ? [] : reactive.getLogs({address: state.reactive, event: event(all.reactive, "CallbackRequested"),
      args: {sequence: BigInt(evidence.sequence), originTx: evidence.origin}, fromBlock: reactiveCursor, toBlock: reactiveBlock}),
  ]);
  const callback = callbacks.find(({args}) => args.originTx === evidence.origin && Number(args.originLog) === evidence.logIndex);
  const requested = requests.find(({args}) => Number(args.originLog) === evidence.logIndex && Number(args.observedAt) === evidence.observedAt);
  if (callback) Object.assign(evidence, {
    callback: callback.transactionHash, callbackTime: Number((await borrower.public.getBlock({blockNumber: callback.blockNumber})).timestamp),
    outcome: callback.args.status, debtRepaid: callback.args.amount.toString(),
  });
  if (requested) Object.assign(evidence, {
    reactive: requested.transactionHash, reactiveTime: Number((await reactive.getBlock({blockNumber: requested.blockNumber})).timestamp),
  });
  if (baseBlock >= baseCursor) baseCursor = baseBlock + 1n;
  if (reactiveBlock >= reactiveCursor) reactiveCursor = reactiveBlock + 1n;
  evidence.nextBaseBlock = baseCursor.toString();
  evidence.nextReactiveBlock = reactiveCursor.toString();
  if (evidence.callbackTime !== undefined && evidence.observedAt !== undefined) {
    evidence.baseInclusionSeconds = evidence.callbackTime - evidence.observedAt;
  }
  await persist(path, evidence);
  const caughtUp = (evidence.callback || baseBlock >= baseHead) && (evidence.reactive || reactiveBlock >= reactiveHead);
  if ((!evidence.callback || !evidence.reactive) && caughtUp) await sleep(2200);
}
console.log(serialize(evidence));
if (!evidence.callback || !evidence.reactive || evidence.outcome !== 0 || BigInt(evidence.debtRepaid ?? 0) === 0n) process.exitCode = 1;
