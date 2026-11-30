import {createWalletClient, custom, getAddress, isAddress, parseEther, type Address, type EIP1193Provider, type Hash} from "viem";
import {baseSepolia} from "viem/chains";
import {marketAbi, protectionAbi, tokenAbi} from "./abi.ts";
import type {Deployment, PolicyInput} from "./model.ts";

declare global { interface Window { ethereum?: EIP1193Provider } }

export type Action = "open" | "faucet" | "price" | "deposit" | "withdraw" | "pause" | "resume" | "revoke" | "manual" | "configure";
export type ActionValue = string | PolicyInput;

function isUnknownChain(error: unknown) {
  type WalletError = {code?: number; message?: string};
  const outer = error as (WalletError & {cause?: WalletError; data?: {originalError?: WalletError}}) | null;
  return [outer, outer?.cause, outer?.data?.originalError].some((entry) =>
    entry?.code === 4902 || (typeof entry?.message === "string" && /unrecognized chain id/i.test(entry.message)));
}

export async function connect(provider: EIP1193Provider) {
  const addresses = await provider.request({method: "eth_requestAccounts"});
  if (!addresses[0] || !isAddress(addresses[0])) throw new Error("The wallet returned no usable account.");
  return getAddress(addresses[0]);
}

export async function ensureBaseSepolia(provider: EIP1193Provider) {
  const chainId = "0x14a34";
  const current = () => provider.request({method: "eth_chainId"});
  if (await current() === chainId) return;

  const switchNetwork = () => provider.request({method: "wallet_switchEthereumChain", params: [{chainId}]});
  try {
    await switchNetwork();
  } catch (error) {
    if (!isUnknownChain(error)) throw error;
    await provider.request({method: "wallet_addEthereumChain", params: [{
      chainId,
      chainName: baseSepolia.name,
      nativeCurrency: baseSepolia.nativeCurrency,
      rpcUrls: [...baseSepolia.rpcUrls.default.http],
      blockExplorerUrls: [baseSepolia.blockExplorers.default.url],
    }]});
    if (await current() !== chainId) await switchNetwork();
  }
  if (await current() !== chainId) throw new Error("The wallet did not switch to Base Sepolia.");
}

export function policyError(input: PolicyInput): string | null {
  const amounts = [input.trigger, input.target, input.maxPerRescue, input.maxTotal, input.maxDaily, input.minimumReserve];
  if (amounts.some((value) => !/^\d{1,9}(\.\d{1,18})?$/.test(value))) return "Enter a valid amount in every field.";
  if (!(Number(input.trigger) > 1 && Number(input.target) > Number(input.trigger) && Number(input.target) <= 10))
    return "Set a trigger above 1.00 and a target above the trigger, up to 10.00.";
  if (!(Number(input.maxPerRescue) > 0 && Number(input.maxPerRescue) <= Number(input.maxDaily) && Number(input.maxDaily) <= Number(input.maxTotal)))
    return "The per-rescue cap must be positive and no greater than the daily cap, which must be within the total cap.";
  if (!/^\d{1,7}$/.test(input.cooldown) || !/^\d{1,3}$/.test(input.duration) || Number(input.duration) < 1 || Number(input.duration) > 365)
    return "Enter cooldown seconds and an expiry between 1 and 365 days.";
  return null;
}

async function confirm(provider: EIP1193Provider, hash: Hash) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const receipt = await provider.request({method: "eth_getTransactionReceipt", params: [hash]});
    if (receipt?.status === "0x1") return hash;
    if (receipt?.status === "0x0") throw new Error("The transaction reverted.");
    await new Promise((resolve) => setTimeout(resolve, 1250));
  }
  throw new Error("Confirmation is taking longer than expected. Check your wallet before retrying.");
}

export async function transact(deployment: Deployment, owner: Address, provider: EIP1193Provider | null, action: Action, value?: ActionValue): Promise<Hash> {
  if (action === "configure") {
    const validation = policyError(value as PolicyInput);
    if (validation) throw new Error(validation);
  }
  if (!provider) {
    if (deployment.mode !== "local" || deployment.chainId !== 31337 || deployment.demoAccount !== owner) {
      throw new Error("Connect a wallet to continue.");
    }
    const response = await fetch("/api/demo", {method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({action, value})});
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error);
    return payload.hash;
  }
  if (deployment.mode !== "testnet" || deployment.chainId !== baseSepolia.id) {
    throw new Error("Connect your wallet to the Base Sepolia deployment.");
  }
  await ensureBaseSepolia(provider);
  const accounts = await provider.request({method: "eth_accounts"});
  if (!accounts.some((account) => account.toLowerCase() === owner.toLowerCase())) throw new Error("The connected account changed.");
  const wallet = createWalletClient({account: owner, chain: baseSepolia, transport: custom(provider)});
  const {market, loop, token} = deployment;
  let hash: Hash;
  switch (action) {
    case "open": hash = await wallet.writeContract({address: market, abi: marketAbi, functionName: "open"}); break;
    case "faucet": hash = await wallet.writeContract({address: token, abi: tokenAbi, functionName: "faucet"}); break;
    case "price": hash = await wallet.writeContract({address: market, abi: marketAbi, functionName: "setPrice", args: [parseEther(value as string)]}); break;
    case "deposit": {
      const amount = parseEther(value as string);
      await confirm(provider, await wallet.writeContract({address: token, abi: tokenAbi, functionName: "approve", args: [loop, amount]}));
      hash = await wallet.writeContract({address: loop, abi: protectionAbi, functionName: "deposit", args: [token, amount]});
      break;
    }
    case "withdraw": hash = await wallet.writeContract({address: loop, abi: protectionAbi, functionName: "withdraw", args: [token, parseEther(value as string)]}); break;
    case "pause":
    case "resume": hash = await wallet.writeContract({address: loop, abi: protectionAbi, functionName: "setActive", args: [market, action === "resume"]}); break;
    case "revoke": hash = await wallet.writeContract({address: loop, abi: protectionAbi, functionName: "revoke", args: [market]}); break;
    case "manual": hash = await wallet.writeContract({address: loop, abi: protectionAbi, functionName: "executeNow", args: [market]}); break;
    case "configure": {
      const input = value as PolicyInput;
      const block = await provider.request({method: "eth_getBlockByNumber", params: ["latest", false]});
      if (!block) throw new Error("The connected chain returned no block.");
      const config = {
        trigger: parseEther(input.trigger), target: parseEther(input.target), maxPerRescue: parseEther(input.maxPerRescue),
        maxTotal: parseEther(input.maxTotal), maxDaily: parseEther(input.maxDaily), minimumReserve: parseEther(input.minimumReserve),
        cooldown: BigInt(input.cooldown), expiry: BigInt(block.timestamp) + BigInt(input.duration) * 86400n, allowPartial: input.allowPartial,
      };
      hash = await wallet.writeContract({address: loop, abi: protectionAbi, functionName: "configure", args: [market, config]});
      break;
    }
  }
  return confirm(provider, hash);
}
