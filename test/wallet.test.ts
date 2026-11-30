import assert from "node:assert/strict";
import {test} from "node:test";
import type {Address, EIP1193Provider} from "viem";
import type {Deployment} from "../lib/model.ts";
import {ensureBaseSepolia, transact} from "../lib/wallet.ts";

const owner: Address = "0x1000000000000000000000000000000000000001";
const contract: Address = "0x1000000000000000000000000000000000000002";
const hash = "0x" + "ab".repeat(32);

function fixture(mode: Deployment["mode"], unknown: unknown, confirmSwitch = true) {
  const chainId = mode === "local" ? 31337 : 84532;
  const target = "0x" + chainId.toString(16);
  const deployment: Deployment = {
    mode, chainId, reactiveChainId: 5318007, loop: contract, market: contract, token: contract,
    reactive: contract, firstBlock: "1", reactiveFirstBlock: "1",
  };
  let current = "0x1";
  const methods: string[] = [];
  let added: unknown;
  const provider = {
    async request({method, params}: {method: string; params?: unknown[]}) {
      methods.push(method);
      switch (method) {
        case "eth_chainId": return current;
        case "wallet_switchEthereumChain":
          if (!added) throw unknown;
          if (confirmSwitch) current = target;
          return null;
        case "wallet_addEthereumChain": added = params?.[0]; return null;
        case "eth_accounts": return [owner];
        case "eth_sendTransaction":
          assert.equal(current, target);
          return hash;
        case "eth_getTransactionReceipt": return {status: "0x1"};
        default: throw new Error("Unexpected wallet method " + method);
      }
    },
  } as EIP1193Provider;
  return {deployment, provider, methods, get added() {return added;}};
}

test("wallet connection adds Base Sepolia with its HTTPS RPC and switches before any sends", async () => {
  const wallet = fixture("testnet", {code: -32603, data: {originalError: {code: 4902}}});
  await ensureBaseSepolia(wallet.provider);
  assert.deepEqual(wallet.added, {
    chainId: "0x14a34", chainName: "Base Sepolia",
    nativeCurrency: {name: "Sepolia Ether", symbol: "ETH", decimals: 18},
    rpcUrls: ["https://sepolia.base.org"],
    blockExplorerUrls: ["https://sepolia.basescan.org"],
  });
  assert.equal(wallet.methods.filter((method) => method === "wallet_switchEthereumChain").length, 2);
  assert.ok(!wallet.methods.includes("eth_sendTransaction"));
  assert.equal(await transact(wallet.deployment, owner, wallet.provider, "open"), hash);
});

test("a connected wallet never sends to the local Anvil deployment", async () => {
  const wallet = fixture("local", {code: 4902});
  await assert.rejects(transact(wallet.deployment, owner, wallet.provider, "open"), /Base Sepolia deployment/);
  assert.deepEqual(wallet.methods, []);
});

test("testnet actions cannot fall back to the demo wallet", async () => {
  const wallet = fixture("testnet", {code: 4902});
  await assert.rejects(transact(wallet.deployment, owner, null, "open"), /Connect a wallet/);
});

test("Base Sepolia still adds its explorer and blocks writes when switching fails", async () => {
  const wallet = fixture("testnet", Error('Unrecognized chain ID "0x14a34".'), false);
  await assert.rejects(transact(wallet.deployment, owner, wallet.provider, "open"), /did not switch to Base Sepolia/);
  assert.deepEqual((wallet.added as {blockExplorerUrls: string[]}).blockExplorerUrls, ["https://sepolia.basescan.org"]);
  assert.ok(!wallet.methods.includes("eth_sendTransaction"));
});

test("a rejected switch does not trigger an add-chain request", async () => {
  const rejected = {code: 4001, message: "User rejected the request."};
  const wallet = fixture("testnet", rejected);
  await assert.rejects(transact(wallet.deployment, owner, wallet.provider, "open"), (error) => error === rejected);
  assert.ok(!wallet.methods.includes("wallet_addEthereumChain"));
});
