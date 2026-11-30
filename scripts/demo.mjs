import {spawn} from "node:child_process";
import {setTimeout as sleep} from "node:timers/promises";
import {parseAbiItem} from "viem";
import {clients, deployLoop, LOCAL_CHAIN, LOCAL_RPC, persist, DATA, serialize} from "./runtime.mjs";

const testnet = process.argv.includes("--testnet");
const once = process.argv.includes("--once") || testnet;
let anvil;
if (!testnet && process.argv.includes("--anvil")) {
  try { await clients(LOCAL_CHAIN, LOCAL_RPC).public.getChainId(); }
  catch {
    anvil = spawn("anvil", ["--host", "127.0.0.1", "--port", "8559", "--chain-id", String(LOCAL_CHAIN)], {stdio: "ignore"});
    await sleep(1200);
  }
}
process.on("SIGINT", () => { anvil?.kill(); process.exit(0); });
process.on("SIGTERM", () => { anvil?.kill(); process.exit(0); });

try {
  const {state, all, base} = await deployLoop(testnet ? "testnet" : "local");
  console.log(serialize(state));
  if (!once) {
    const {relay} = await import("./runtime.mjs");
    const event = parseAbiItem("event RiskSignal(address indexed market, address indexed owner, uint64 indexed sequence, uint64 policyVersion, uint256 observedHealth, uint256 userThreshold, uint256 observedAt)");
    let cursor = (await base.public.getBlockNumber({cacheTime: 0})) + 1n;
    console.log("Local relay listening for new risk events.");
    for (;;) {
      const head = await base.public.getBlockNumber({cacheTime: 0});
      if (head >= cursor) {
        const logs = await base.public.getLogs({address: state.loop, event, fromBlock: cursor, toBlock: head});
        for (const log of logs) {
          try {
            const receipt = await relay(base, state, all, log);
            console.log(serialize(receipt));
            await persist(new URL("last-local-receipt.json", DATA), receipt);
          } catch (error) { console.error("Local callback failed", error.shortMessage || error.message); }
        }
        cursor = head + 1n;
      }
      await sleep(350);
    }
  }
} catch (error) {
  console.error(error.shortMessage || error.message);
  if (error.details) console.error(String(error.details).replace(/0x[0-9a-f]{48,}/gi, "[hex data]"));
  anvil?.kill();
  process.exitCode = 1;
}
