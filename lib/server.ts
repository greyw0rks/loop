import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {
  createPublicClient, defineChain, formatEther, http, isAddress, parseAbiItem, zeroHash,
  type Address, type Hash,
} from "viem";
import {baseSepolia, foundry} from "viem/chains";
import {marketAbi, protectionAbi, reactiveAbi, tokenAbi} from "./abi";
import {statusNames, type Deployment, type Snapshot, type TimelineEntry} from "./model";

export const deploymentMode = (): Deployment["mode"] => process.env.LOOP_MODE === "local" ? "local" : "testnet";
const localRpc = "http://127.0.0.1:8559";
const baserpc = () => process.env.LOOP_BASE_RPC ?? "https://sepolia.base.org";
const lasnaRpc = () => process.env.LOOP_LASNA_RPC ?? "https://lasna-rpc.rnk.dev";
const lasna = defineChain({
  id: 5318007, name: "Reactive Lasna", nativeCurrency: {name: "Lasna REACT", symbol: "lREACT", decimals: 18},
  rpcUrls: {default: {http: ["https://lasna-rpc.rnk.dev"]}},
});

export async function readDeployment(mode = deploymentMode()): Promise<Deployment | null> {
  try {
    const data = process.env.LOOP_DEPLOYMENT_JSON && mode === "testnet"
      ? JSON.parse(process.env.LOOP_DEPLOYMENT_JSON)
      : JSON.parse(await readFile(join(process.cwd(), ".data", mode + ".json"), "utf8"));
    if (data.ready !== true) return null;
    if (data.mode !== mode || data.chainId !== (mode === "local" ? 31337 : 84532) ||
      ![data.loop, data.market, data.token, data.reactive].every((value) => typeof value === "string" && isAddress(value))) {
      throw new Error("Invalid deployment manifest");
    }
    return {
      mode, chainId: data.chainId, reactiveChainId: data.reactiveChainId, loop: data.loop, market: data.market,
      token: data.token, reactive: data.reactive, firstBlock: data.firstBlock, reactiveFirstBlock: data.reactiveFirstBlock,
      demoAccount: mode === "local" ? data.demoAccount : undefined, walletConnectProjectId: process.env.LOOP_WALLETCONNECT_ID,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export function loopClient(deployment: Deployment) {
  return createPublicClient({chain: deployment.mode === "local" ? foundry : baseSepolia,
    transport: http(deployment.mode === "local" ? localRpc : baserpc(), {timeout: 8500, retryCount: 0}), cacheTime: 500});
}

export function reactiveClient(deployment: Deployment) {
  return deployment.mode === "local" ? loopClient(deployment)
    : createPublicClient({chain: lasna, transport: http(lasnaRpc(), {timeout: 8500, retryCount: 0}), cacheTime: 500});
}

const fmt = (value: bigint) => Number(formatEther(value));
const health = (value: bigint) => value > 1000000n * 10n ** 18n || value === 0n ? null : fmt(value);

function eventNamed<Abi extends readonly {type: string; name?: string}[], Name extends string>(abi: Abi, name: Name) {
  return abi.find((item): item is Extract<Abi[number], {type: "event"; name: Name}> => item.type === "event" && item.name === name)!;
}

const signalEvent = eventNamed(protectionAbi, "RiskSignal");
const receiptEvent = eventNamed(protectionAbi, "RescueReceipt");
const historyEvent = eventNamed(marketAbi, "MarketUpdated");
const requestEvent = eventNamed(reactiveAbi, "CallbackRequested");
const feeAbi = [parseAbiItem("function reserves(address client) view returns (uint256)")];

async function activity(d: Deployment, owner: Address, base: ReturnType<typeof loopClient>) {
  const network = reactiveClient(d);
  const [baseHead, reactiveHead] = await Promise.all([base.getBlockNumber(), network.getBlockNumber().catch(() => null)]);
  const recent = (start: string, head: bigint, isLocal: boolean) => {
    const requested = BigInt(start);
    return !isLocal && head > requested + 10000n ? head - 10000n : requested;
  };
  const fromBlock = recent(d.firstBlock, baseHead, d.mode === "local");
  const reactiveFrom = reactiveHead === null ? null : recent(d.reactiveFirstBlock, reactiveHead, d.mode === "local");
  const [signals, rescues, prices, requests] = await Promise.all([
    base.getLogs({address: d.loop, event: signalEvent, args: {owner}, fromBlock, toBlock: baseHead, strict: true}),
    base.getLogs({address: d.loop, event: receiptEvent, args: {owner}, fromBlock, toBlock: baseHead, strict: true}),
    base.getLogs({address: d.market, event: historyEvent, args: {owner}, fromBlock, toBlock: baseHead, strict: true}),
    reactiveFrom === null ? null : network.getLogs({address: d.reactive, event: requestEvent,
      fromBlock: reactiveFrom, toBlock: reactiveHead!, strict: true}).catch(() => null),
  ]);

  const entries = new Map<string, TimelineEntry>();
  const keyOf = (tx: Hash, index: bigint) => [tx.toLowerCase(), index].join("/");
  for (const log of signals.slice(-60)) {
    entries.set(keyOf(log.transactionHash, BigInt(log.logIndex)), {
      sequence: String(log.args.sequence), txOrigin: log.transactionHash, observedAt: Number(log.args.observedAt),
      status: "Awaiting callback", amount: 0, before: health(log.args.observedHealth), after: null,
      version: Number(log.args.policyVersion),
    });
  }

  const getTime = (client: {getBlock: (args: {blockNumber: bigint}) => Promise<{timestamp: bigint}>}, blockNumber: bigint) => client.getBlock({blockNumber})
    .then((block) => Number(block.timestamp)).catch(() => undefined);
  await Promise.all([
    ...(requests ?? []).flatMap((log) => {
      const entry = entries.get(keyOf(log.args.originTx, log.args.originLog));
      if (!entry) return [];
      entry.txReactive = log.transactionHash;
      entry.status = "Callback requested";
      return [getTime(network, log.blockNumber).then((time) => { entry.reactedAt = time; })];
    }),
    ...rescues.slice(-60).map(async (log) => {
      const {args} = log;
      const key = args.originTx === zeroHash ? log.transactionHash : keyOf(args.originTx, args.originLog);
      const existing = entries.get(key);
      const entry = existing?.txCallback
        ? {...existing}
        : existing ?? {sequence: String(args.sequence), observedAt: Number(args.observedAt), version: Number(args.policyVersion)};
      Object.assign(entry, {
        txOrigin: args.originTx === zeroHash ? undefined : args.originTx,
        txCallback: log.transactionHash, status: statusNames[args.status] ?? "Unknown outcome", amount: fmt(args.amount),
        before: health(args.healthBefore), after: health(args.healthAfter), reserveAfter: fmt(args.reserveAfter),
      });
      entries.set(existing?.txCallback && entry !== existing ? log.transactionHash : key, entry as TimelineEntry);
      (entry as TimelineEntry).completedAt = await getTime(base, log.blockNumber);
    }),
  ]);
  return {
    history: prices.slice(-60).map(({args}) => ({time: Number(args.timestamp), price: fmt(args.price), health: health(args.health)})),
    timeline: [...entries.values()].sort((a, b) => (b.completedAt ?? b.observedAt) - (a.completedAt ?? a.observedAt)),
    traceAvailable: requests !== null,
  };
}

export async function readSnapshot(owner: Address | null, mode?: "testnet"): Promise<Snapshot> {
  const deployment = await readDeployment(mode);
  const clean: Snapshot = {deployment, owner, reserve: 0, walletBalance: 0, canFaucet: false, history: [], timeline: []};
  if (!deployment || !owner) return clean;
  const d = deployment;
  const base = loopClient(d);
  const network = reactiveClient(d);
  const read = base.readContract;
  const [position, policy, reserve, walletBalance, used, quote, paused, block, callback, reactive, traces] = await Promise.all([
    read({address: d.market, abi: marketAbi, functionName: "position", args: [owner]}),
    read({address: d.loop, abi: protectionAbi, functionName: "policy", args: [d.market, owner]}),
    read({address: d.loop, abi: protectionAbi, functionName: "reserves", args: [owner, d.token]}),
    read({address: d.token, abi: tokenAbi, functionName: "balanceOf", args: [owner]}),
    read({address: d.token, abi: tokenAbi, functionName: "faucetUsed", args: [owner]}),
    read({address: d.loop, abi: protectionAbi, functionName: "preview", args: [d.market, owner]}),
    read({address: d.loop, abi: protectionAbi, functionName: "paused"}),
    base.getBlock(),
    base.getBalance({address: d.loop}),
    network.getBalance({address: d.reactive}).catch(() => undefined),
    activity(d, owner, base).catch(() => ({history: [], timeline: [], traceAvailable: false})),
  ]);
  const proxy = "0x476F44b11F5C942c58f4c8E3d0300E5710743585";
  const system = "0x8888888888888888888888888888888888888888";
  const [callbackEscrow, reactorEscrow] = d.mode === "local" ? [0n, 0n] : await Promise.all([
    base.readContract({address: proxy, abi: feeAbi, functionName: "reserves", args: [d.loop]}).catch(() => 0n),
    network.readContract({address: system, abi: feeAbi, functionName: "reserves", args: [d.reactive]}).catch(() => 0n),
  ]);
  const config = policy.config;
  return {
    ...clean,
    ...traces,
    reserve: fmt(reserve),
    walletBalance: fmt(walletBalance),
    canFaucet: !used,
    updatedAt: Number(block.timestamp),
    position: {
      collateral: fmt(position.collateral), debt: fmt(position.debt), health: health(position.health),
      adjustedCollateral: fmt(position.adjustedCollateral), price: fmt(position.price), priceUpdatedAt: Number(position.priceUpdatedAt),
    },
    policy: policy.version > 0n ? {
      trigger: fmt(config.trigger), target: fmt(config.target), maxPerRescue: fmt(config.maxPerRescue),
      maxTotal: fmt(config.maxTotal), maxDaily: fmt(config.maxDaily), minimumReserve: fmt(config.minimumReserve),
      cooldown: Number(config.cooldown), expiry: Number(config.expiry), allowPartial: config.allowPartial,
      spent: fmt(policy.spent), spentToday: policy.day === block.timestamp / 86400n ? fmt(policy.spentToday) : 0,
      version: Number(policy.version), active: policy.active, revoked: policy.revoked,
    } : undefined,
    quote: {status: quote.status === 0 ? "Ready" : statusNames[quote.status], amount: fmt(quote.amount)},
    funding: {callback: fmt(callback + callbackEscrow), reactive: reactive === undefined ? undefined : fmt(reactive + reactorEscrow), paused},
  };
}
