import {createWalletClient, http, parseEther, type Hash} from "viem";
import {mnemonicToAccount} from "viem/accounts";
import {foundry} from "viem/chains";
import {marketAbi, protectionAbi, tokenAbi} from "../../../lib/abi";
import {loopClient, readDeployment} from "../../../lib/server";

export const dynamic = "force-dynamic";
const borrower = mnemonicToAccount("test test test test test test test test test test test junk", {addressIndex: 1});
let writing = false;

export async function POST(request: Request) {
  const origin = URL.canParse(request.headers.get("origin") ?? "") ? new URL(request.headers.get("origin")!) : null;
  if (process.env.LOOP_MODE !== "local" || !origin || origin.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(origin.hostname) || request.headers.get("host") !== origin.host) {
    return Response.json({error: "Local demo only."}, {status: 404});
  }
  if (writing) return Response.json({error: "Wait for the current transaction."}, {status: 409});

  const deployment = await readDeployment();
  if (!deployment || deployment.chainId !== 31337 || deployment.demoAccount?.toLowerCase() !== borrower.address.toLowerCase()) {
    return Response.json({error: "Local chain unavailable."}, {status: 503});
  }
  writing = true;
  try {
    const body = await request.json();
    const account = borrower;
    const client = loopClient(deployment);
    if (await client.getChainId() !== 31337) throw new Error("Unexpected demo chain.");
    const wallet = createWalletClient({account, chain: foundry, transport: http("http://127.0.0.1:8559")});
    const confirm = async (pending: Promise<Hash>) => {
      const tx = await pending;
      const receipt = await client.waitForTransactionReceipt({hash: tx});
      if (receipt.status !== "success") throw new Error("Transaction reverted.");
      return tx;
    };
    const {loop, market, token} = deployment;
    const [kind, value] = [body.action, body.value];
    const positive = (input: unknown) => {
      if (typeof input !== "string" || !/^\d{1,9}(\.\d{1,18})?$/.test(input)) throw new Error("Enter a valid amount.");
      const amount = parseEther(input);
      if (!amount) throw new Error("Enter a positive amount.");
      return amount;
    };
    let hash: Hash;
    switch (kind) {
      case "open": hash = await confirm(wallet.writeContract({address: market, abi: marketAbi, functionName: "open"})); break;
      case "faucet": hash = await confirm(wallet.writeContract({address: token, abi: tokenAbi, functionName: "faucet"})); break;
      case "price": hash = await confirm(wallet.writeContract({address: market, abi: marketAbi, functionName: "setPrice", args: [positive(value)]})); break;
      case "deposit": {
        const amount = positive(value);
        await confirm(wallet.writeContract({address: token, abi: tokenAbi, functionName: "approve", args: [loop, amount]}));
        hash = await confirm(wallet.writeContract({address: loop, abi: protectionAbi, functionName: "deposit", args: [token, amount]}));
        break;
      }
      case "withdraw": hash = await confirm(wallet.writeContract({address: loop, abi: protectionAbi, functionName: "withdraw", args: [token, positive(value)]})); break;
      case "pause":
      case "resume": hash = await confirm(wallet.writeContract({address: loop, abi: protectionAbi, functionName: "setActive", args: [market, kind === "resume"]})); break;
      case "revoke": hash = await confirm(wallet.writeContract({address: loop, abi: protectionAbi, functionName: "revoke", args: [market]})); break;
      case "manual": hash = await confirm(wallet.writeContract({address: loop, abi: protectionAbi, functionName: "executeNow", args: [market]})); break;
      case "configure": {
        const block = await client.getBlock();
        const {trigger, target, maxPerRescue, maxTotal, maxDaily, minimumReserve, cooldown, duration, allowPartial} = value;
        const config = {
          trigger: positive(trigger), target: positive(target), maxPerRescue: positive(maxPerRescue), maxTotal: positive(maxTotal),
          maxDaily: positive(maxDaily), minimumReserve: minimumReserve === "0" ? 0n : positive(minimumReserve),
          cooldown: BigInt(cooldown), expiry: block.timestamp + BigInt(duration) * 86400n, allowPartial: allowPartial === true,
        };
        hash = await confirm(wallet.writeContract({address: loop, abi: protectionAbi, functionName: "configure", args: [market, config]}));
        break;
      }
      default: return Response.json({error: "Unknown demo action."}, {status: 400});
    }
    return Response.json({hash});
  } catch (error) {
    const detail = error as {shortMessage?: string; message?: string};
    return Response.json({error: detail.shortMessage || detail.message || "Transaction failed."}, {status: 400});
  } finally {
    writing = false;
  }
}
