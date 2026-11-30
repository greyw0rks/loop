import {isAddress, parseAbi, parseGwei} from "viem";
import {privateKeyToAccount} from "viem/accounts";
import {checked, clients, serialize} from "./runtime.mjs";

const loop = process.env.LOOP_MAINNET_LOOP;
const raw = JSON.parse(process.env.LOOP_SIGNAL_POLICIES || "[]");
const maxPriorityOrderedPolicies = 64;
if (!isAddress(loop ?? "") || !Array.isArray(raw) || raw.length === 0 || raw.length > maxPriorityOrderedPolicies || raw.some((item) =>
  !item || !isAddress(item.owner ?? "") || !isAddress(item.market ?? ""))) {
  throw new Error("Set LOOP_MAINNET_LOOP and a bounded LOOP_SIGNAL_POLICIES JSON array with owner and market addresses.");
}

const broadcast = process.argv.includes("--broadcast");
const key = process.env.LOOP_SIGNAL_PRIVATE_KEY;
if (broadcast && !/^0x[0-9a-fA-F]{64}$/.test(key ?? "")) throw new Error("Set a dedicated keeper key for broadcast mode.");
const net = clients(8453, process.env.LOOP_MAINNET_BASE_RPC || "https://mainnet.base.org",
  broadcast ? privateKeyToAccount(key) : undefined);
if (await net.public.getChainId() !== 8453) throw new Error("The keeper requires Base mainnet.");
const abi = parseAbi([
  "struct Quote { uint8 status; uint256 amount; uint256 health; }",
  "function preview(address market, address owner) view returns (Quote)",
  "function signal(address market, address owner)",
  "event RiskSignal(address indexed market, address indexed owner, uint64 indexed sequence, uint64 policyVersion, uint256 observedHealth, uint256 userThreshold, uint256 observedAt)",
]);
const selectedOwners = new Set();
const maxGasPrice = parseGwei(process.env.LOOP_SIGNAL_MAX_FEE_GWEI || "0.1");
const maxBroadcasts = 4;
let broadcastCount = 0;

for (const {owner, market} of raw) {
  const ownerKey = owner.toLowerCase();
  if (selectedOwners.has(ownerKey)) continue;
  const args = [market, owner];
  try {
    const quote = await net.public.readContract({address: loop, abi, functionName: "preview", args});
    console.log(serialize({owner, market, status: quote.status, reserveUnitsNeeded: quote.amount, health: quote.health}));
    if (quote.status !== 0 || quote.amount === 0n) continue;
    selectedOwners.add(ownerKey);
    if (!broadcast || broadcastCount >= maxBroadcasts) continue;
    const fees = await net.public.estimateFeesPerGas();
    if (fees.maxFeePerGas > maxGasPrice) throw new Error("Estimated fee is above the keeper cap.");
    const {request} = await net.public.simulateContract({address: loop, abi, functionName: "signal", args, account: net.wallet.account});
    const gas = await net.public.estimateContractGas(request);
    if (gas > 300000n) throw new Error("Signal transaction exceeds the keeper gas limit.");
    const hash = await net.wallet.writeContract({...request, ...fees, gas: gas + gas / 8n});
    broadcastCount++;
    const receipt = await checked(net.public, hash);
    console.log(serialize({owner, market, transaction: hash, block: receipt.blockNumber}));
  } catch (error) {
    console.error(serialize({owner, market, error: error.shortMessage || error.message}));
    process.exitCode = 1;
  }
}
