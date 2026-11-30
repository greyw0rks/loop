import {open, readFile, unlink} from "node:fs/promises";
import {setTimeout as sleep} from "node:timers/promises";
import {parseAbiItem} from "viem";
import {BASE_RPC, LOCAL_RPC, DATA, clients, manifest, persist, serialize} from "./runtime.mjs";
import {signWebhook} from "./webhooks.mjs";

const mode = process.env.LOOP_MODE === "local" ? "local" : "testnet";
const destination = new URL(process.env.LOOP_WEBHOOK_URL || "http://127.0.0.1");
const secret = process.env.LOOP_WEBHOOK_SECRET;
const loopback = ["127.0.0.1", "localhost"].includes(destination.hostname);
if (!process.env.LOOP_WEBHOOK_URL || !secret || secret.length < 32 || destination.username || destination.password ||
    (destination.protocol !== "https:" && !(mode === "local" && loopback && destination.protocol === "http:"))) {
  throw new Error("Set a webhook HTTPS URL and a secret of at least 32 characters.");
}

const deployment = JSON.parse(await readFile(manifest(mode), "utf8"));
const client = clients(deployment.chainId, mode === "local" ? LOCAL_RPC : BASE_RPC).public;
if (await client.getChainId() !== deployment.chainId) throw new Error("Webhook network mismatch.");
const start = BigInt(deployment.firstBlock);
const storage = new URL("webhook-" + mode + "-" + deployment.loop + ".json", DATA);
const lock = new URL("webhook-" + mode + ".lock", DATA);
const handle = await open(lock, "wx");
let stopped = false;
process.on("SIGINT", () => {stopped = true;});
process.on("SIGTERM", () => {stopped = true;});

const read = await readFile(storage, "utf8").then(JSON.parse).catch((error) => {
  if (error.code !== "ENOENT") throw error;
  return {nextBlock: (process.env.LOOP_WEBHOOK_FROM_BLOCK || String(start)), completedLog: -1};
});
let nextBlock = BigInt(read.nextBlock);
let completedLog = read.completedLog;
if (nextBlock < start) throw new Error("Webhook start precedes deployment.");
const receiptEvent = parseAbiItem("event RescueReceipt(address indexed market,address indexed owner,uint64 indexed sequence,bytes32 originTx,uint256 originLog,uint64 policyVersion,uint8 status,uint256 healthBefore,uint256 healthAfter,uint256 amount,uint256 reserveAfter,uint256 observedAt)");

const once = process.argv.includes("--once");
let backoff = 1000;
try {
  do {
    try {
      const head = await client.getBlock({blockTag: mode === "local" ? "latest" : "finalized"});
      if (head.number >= nextBlock) {
        const toBlock = head.number > nextBlock + 999n ? nextBlock + 999n : head.number;
        const logs = await client.getLogs({address: deployment.loop, event: receiptEvent,
          fromBlock: nextBlock, toBlock, strict: true});
        for (const log of logs) {
          if (stopped) break;
          if (log.blockNumber === nextBlock && log.logIndex <= completedLog) continue;
          const id = [deployment.chainId, log.transactionHash, log.logIndex].join(":");
          const timestamp = Math.floor(Date.now() / 1000);
          const body = serialize({id, type: "protection.receipt", environment: mode, chainId: deployment.chainId,
            txHash: log.transactionHash, blockNumber: log.blockNumber, data: log.args});
          const response = await fetch(destination, {method: "POST", body, redirect: "error", signal: AbortSignal.timeout(8000),
            headers: {"Content-Type": "application/json", "Loop-Event-Id": id, "Loop-Timestamp": String(timestamp),
              "Loop-Signature": signWebhook(secret, timestamp, body)}});
          await response.body?.cancel();
          if (!response.ok) throw new Error("Webhook returned HTTP " + response.status);
          nextBlock = log.blockNumber;
          completedLog = log.logIndex;
          await persist(storage, {nextBlock, completedLog});
          console.log("Delivered", id);
        }
        if (!stopped) {
          nextBlock = toBlock + 1n;
          completedLog = -1;
          await persist(storage, {nextBlock, completedLog});
        }
      }
      backoff = 1000;
    } catch (error) {
      if (once) throw error;
      console.warn("Webhook worker backing off:", error.name);
      backoff = Math.min(backoff * 2, 30000);
    }
    if (!once && !stopped) await sleep(backoff);
  } while (!once && !stopped);
} finally {
  await handle.close();
  await unlink(lock);
}
