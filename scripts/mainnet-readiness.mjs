import {formatEther, isAddress, isAddressEqual, parseAbi} from "viem";
import {clients, serialize} from "./runtime.mjs";

const proxy = "0xCc780DdE33f56f55dE778D42c930959374a4a068";
const system = "0x8888888888888888888888888888888888888888";
const pool = "0xA238Dd80C259a72e81d7e4664a9801593F98d1c5";
const base = clients(8453, process.env.LOOP_MAINNET_BASE_RPC || "https://mainnet.base.org").public;
const reactive = clients(1597, process.env.LOOP_MAINNET_REACTIVE_RPC || "https://mainnet-rpc.rnk.dev").public;
const abi = parseAbi([
  "function callbackProxy() view returns (address)", "function reactiveSender() view returns (address)",
  "function paused() view returns (bool)", "function marketMaxAge(address) view returns (uint256)",
  "function reserves(address) view returns (uint256)", "function debt(address) view returns (uint256)",
  "function originChain() view returns (uint256)", "function origin() view returns (address)",
  "function destination() view returns (address)", "function system() view returns (address)", "function active() view returns (bool)",
]);

async function inspect(net, expected, contracts) {
  const id = await net.getChainId();
  if (id !== expected) throw new Error("Unexpected RPC network " + id);
  const entries = await Promise.all(Object.entries(contracts).map(async ([label, address]) => {
    const code = await net.getCode({address});
    return [label, {address, hasCode: Boolean(code && code !== "0x")}];
  }));
  return Object.fromEntries(entries);
}

const [baseServices, reactiveServices] = await Promise.all([
  inspect(base, 8453, {callbackProxy: proxy, aavePool: pool}),
  inspect(reactive, 1597, {system}),
]);
const supplied = [process.env.LOOP_MAINNET_LOOP, process.env.LOOP_MAINNET_REACTOR, process.env.LOOP_MAINNET_MARKET];
if (supplied.some(Boolean) && !supplied.every((address) => address && isAddress(address))) {
  throw new Error("Set LOOP_MAINNET_LOOP, LOOP_MAINNET_REACTOR, and LOOP_MAINNET_MARKET to contract addresses.");
}
const read = (net, address, functionName, args = []) => net.readContract({address, abi, functionName, args});
let configuration = null;
if (supplied.every(Boolean)) {
  const [loop, reactor, market] = supplied;
  const [installedProxy, sender, paused, age, callbackEscrow, callbackDebt, originChain, emitter, receiver, provider,
    active, executionEscrow, executionDebt] = await Promise.all([
    read(base, loop, "callbackProxy"), read(base, loop, "reactiveSender"), read(base, loop, "paused"),
    read(base, loop, "marketMaxAge", [market]), read(base, proxy, "reserves", [loop]), read(base, proxy, "debt", [loop]),
    read(reactive, reactor, "originChain"), read(reactive, reactor, "origin"), read(reactive, reactor, "destination"),
    read(reactive, reactor, "system"), read(reactive, reactor, "active"),
    read(reactive, system, "reserves", [reactor]), read(reactive, system, "debt", [reactor]),
  ]);
  configuration = {
    loop, reactor, market, active, paused, marketMaxAge: age, callbackEscrowETH: formatEther(callbackEscrow),
    executionEscrowREACT: formatEther(executionEscrow), callbackDebtETH: formatEther(callbackDebt), executionDebtREACT: formatEther(executionDebt),
    routingMatches: isAddressEqual(proxy, installedProxy) && isAddressEqual(reactor, sender) &&
      originChain === 8453n && isAddressEqual(loop, emitter) && isAddressEqual(loop, receiver) && isAddressEqual(system, provider),
  };
}
console.log(serialize({base: baseServices, reactive: reactiveServices, configuredDeployment: configuration}));
