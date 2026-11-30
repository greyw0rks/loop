import {mkdir, readFile, rename, writeFile} from "node:fs/promises";
import {createPublicClient, createWalletClient, defineChain, http, decodeEventLog, parseAbi, parseEther, toHex} from "viem";
import {mnemonicToAccount, privateKeyToAccount} from "viem/accounts";

export const BASE_RPC = process.env.LOOP_BASE_RPC || "https://sepolia.base.org";
export const LASNA_RPC = process.env.LOOP_LASNA_RPC || "https://lasna-rpc.rnk.dev";
export const LOCAL_RPC = "http://127.0.0.1:8559";
export const LOCAL_CHAIN = 31337;
export const PROXY = "0x476F44b11F5C942c58f4c8E3d0300E5710743585";
const fundingAbi = parseAbi([
  "function reserves(address target) view returns (uint256)",
  "function debt(address target) view returns (uint256)",
  "function depositTo(address target) payable",
]);
export const SYSTEM = "0x8888888888888888888888888888888888888888";
export const LOCAL_OPERATOR = mnemonicToAccount("test test test test test test test test test test test junk");
export const LOCAL_BORROWER = mnemonicToAccount("test test test test test test test test test test test junk", {addressIndex: 1});
export const DATA = new URL("../.data/", import.meta.url);
export const manifest = (mode) => new URL(mode + ".json", DATA);
export const artifact = async (file, name = file) => JSON.parse(await readFile(new URL("../out/" + file + ".sol/" + name + ".json", import.meta.url)));
export const serialize = (value) => JSON.stringify(value, (_, x) => typeof x === "bigint" ? x.toString() : x, 2);

export async function persist(path, value) {
  await mkdir(DATA, {recursive: true});
  const temp = new URL(path.href + ".tmp");
  await writeFile(temp, serialize(value) + "\n");
  await rename(temp, path);
}

export function clients(id, url, account) {
  const chain = defineChain({id, name: id === 31337 ? "Local Anvil" : id === 84532 ? "Base Sepolia" : "Lasna",
    nativeCurrency: {name: id === 5318007 ? "lREACT" : "Ether", symbol: id === 5318007 ? "lREACT" : "ETH", decimals: 18},
    rpcUrls: {default: {http: [url]}}});
  return {public: createPublicClient({chain, transport: http(url, {timeout: 12000}), pollingInterval: id === 31337 ? 100 : 700}),
    wallet: account ? createWalletClient({account, chain, transport: http(url, {timeout: 12000})}) : undefined};
}

export async function checked(client, hash) {
  const receipt = await client.waitForTransactionReceipt({hash, timeout: 60000});
  if (receipt.status !== "success") throw new Error("Transaction reverted " + hash);
  return receipt;
}

async function transactionFees(client) {
  if (client.wallet.chain.id !== 5318007) return {};
  return {type: "legacy", gasPrice: await client.public.getGasPrice()};
}

export async function write(client, address, artifact, functionName, args = [], value) {
  const {request} = await client.public.simulateContract({address, abi: artifact.abi, functionName, args, account: client.wallet.account, value});
  return checked(client.public, await client.wallet.writeContract({...request, ...await transactionFees(client)}));
}

async function deploy(client, contract, args, value) {
  const hash = await client.wallet.deployContract({abi: contract.abi, bytecode: contract.bytecode.object, args, value, ...await transactionFees(client)});
  const receipt = await checked(client.public, hash);
  if (!receipt.contractAddress) throw new Error("Missing contract address for " + hash);
  return {address: receipt.contractAddress, hash, firstBlock: receipt.blockNumber.toString()};
}

export async function contracts() {
  const [loop, market, token, reactive, transport] = await Promise.all([
    artifact("Loop"), artifact("Markets", "DemoMarket"), artifact("Markets", "DemoUSD"),
    artifact("LoopReactive"), artifact("LocalReactiveSystem"),
  ]);
  return {loop, market, token, reactive, transport};
}

export async function deployLoop(mode, options = {}) {
  const local = mode === "local" || mode === "benchmark";
  const localRpc = options.rpc ?? LOCAL_RPC;
  const baseKey = process.env.LOOP_BASE_PRIVATE_KEY;
  const lasnaKey = process.env.LOOP_LASNA_PRIVATE_KEY;
  if (!local && (!baseKey || !lasnaKey)) throw new Error("Set LOOP_BASE_PRIVATE_KEY and LOOP_LASNA_PRIVATE_KEY for funded testnet accounts.");
  const base = clients(local ? LOCAL_CHAIN : 84532, local ? localRpc : BASE_RPC, local ? LOCAL_OPERATOR : privateKeyToAccount(baseKey));
  const reactive = local ? base : clients(5318007, LASNA_RPC, privateKeyToAccount(lasnaKey));
  for (const net of new Set([base, reactive])) {
    const id = await net.public.getChainId();
    if (id !== net.wallet.chain.id) throw new Error("RPC chain mismatch");
    const balance = await net.public.getBalance({address: net.wallet.account.address});
    if (balance === 0n) throw new Error(net.wallet.chain.name + " account has zero gas balance.");
  }
  if (!local) {
    const code = await Promise.all([base.public.getCode({address: PROXY}), reactive.public.getCode({address: SYSTEM})]);
    if (code.some((value) => !value || value === "0x")) throw new Error("Official Omni contracts unavailable.");
  }

  const all = await contracts();
  let state;
  try { state = JSON.parse(await readFile(manifest(mode), "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (local && state?.loop && !await base.public.getCode({address: state.loop})) state = undefined;
  state ??= {mode, chainId: base.wallet.chain.id, reactiveChainId: reactive.wallet.chain.id, deployments: {}};
  await persist(manifest(mode), state);

  const add = async (name, network, contract, args, value) => {
    if (state[name]) {
      if (!await network.public.getCode({address: state[name]})) throw new Error("Recorded address has no bytecode: " + name);
      return;
    }
    const record = await deploy(network, contract, args, value);
    state[name] = record.address;
    state.deployments[name] = record;
    await persist(manifest(mode), state);
  };

  if (local) await add("transport", base, all.transport, []);
  await add("token", base, all.token, []);
  await add("market", base, all.market, [state.token]);
  await add("loop", base, all.loop, [local ? state.transport : PROXY, 120n]);
  await add("reactive", reactive, all.reactive, [BigInt(state.chainId), state.loop, state.loop, 650000n,
    local ? state.transport : "0x0000000000000000000000000000000000000000"]);
  const read = (address, abi, functionName, args = []) => base.public.readContract({address, abi, functionName, args});
  if (await read(state.loop, all.loop.abi, "marketMaxAge", [state.market]) === 0n)
    await write(base, state.loop, all.loop, "registerMarket", [state.market, 86400n]);
  if (await read(state.market, all.market.abi, "signalDestination") === "0x0000000000000000000000000000000000000000")
    await write(base, state.market, all.market, "setSignalDestination", [state.loop]);
  const sender = await read(state.loop, all.loop.abi, "reactiveSender");
  if (sender === "0x0000000000000000000000000000000000000000")
    await write(base, state.loop, all.loop, "setReactiveSender", [state.reactive]);
  else if (sender.toLowerCase() !== state.reactive.toLowerCase()) throw new Error("Unexpected callback sender configuration");
  if (!local) {
    for (const [net, provider, target, budget] of [
      [base, PROXY, state.loop, parseEther(process.env.LOOP_BASE_FUND || "0.002")],
      [reactive, SYSTEM, state.reactive, parseEther(process.env.LOOP_LASNA_FUND || "1")],
    ]) {
      const [reserve, debt] = await Promise.all(["reserves", "debt"].map((functionName) =>
        net.public.readContract({address: provider, abi: fundingAbi, functionName, args: [target]})));
      const amount = debt + (reserve < budget ? budget - reserve : 0n);
      if (amount > 0n) await write(net, provider, {abi: fundingAbi}, "depositTo", [target], amount);
    }
  }
  if (!await reactive.public.readContract({address: state.reactive, abi: all.reactive.abi, functionName: "active"})) {
    const activation = await write(reactive, state.reactive, all.reactive, "activate");
    state.activationTx = activation.transactionHash;
  }
  state.ready = true;
  state.firstBlock = state.deployments.loop.firstBlock;
  state.reactiveFirstBlock = state.deployments.reactive.firstBlock;
  if (local) state.demoAccount = LOCAL_BORROWER.address;
  await persist(manifest(mode), state);
  return {state, all, base};
}

export async function relay(base, deployment, all, log) {
  const record = {
    chainId: BigInt(deployment.chainId), contractAddress: deployment.loop,
    topic0: BigInt(log.topics[0]), topic1: BigInt(log.topics[1]),
    topic2: BigInt(log.topics[2]), topic3: BigInt(log.topics[3]), data: log.data,
    blockNumber: log.blockNumber, opCode: 0n, blockHash: BigInt(log.blockHash),
    txHash: BigInt(log.transactionHash), logIndex: BigInt(log.logIndex),
  };
  const reactive = await write(base, deployment.transport, all.transport, "react", [deployment.reactive, record]);
  const queued = reactive.logs.find((entry) => entry.address.toLowerCase() === deployment.transport.toLowerCase());
  if (!queued) throw new Error("Callback was not requested.");
  const {args} = decodeEventLog({abi: all.transport.abi, data: queued.data, topics: queued.topics});
  const callback = await write(base, deployment.transport, all.transport, "deliver", [args.recipient, args.sender, args.payload]);
  const event = (receipt, type) => receipt.logs.flatMap((entry) => {
    if (entry.address.toLowerCase() !== deployment.loop.toLowerCase()) return [];
    try {
      const abi = all.loop.abi.filter((item) => item.type === "event" && item.name === type);
      return [decodeEventLog({abi, data: entry.data, topics: entry.topics}).args];
    } catch { return []; }
  })[0];
  const times = await Promise.all([log.blockNumber, reactive.blockNumber, callback.blockNumber].map(async (blockNumber) =>
    (await base.public.getBlock({blockNumber})).timestamp));
  return {sequence: toHex(record.topic3), origin: log.transactionHash, reactive: reactive.transactionHash,
    callback: callback.transactionHash, times, receipt: event(callback, "RescueReceipt")};
}
