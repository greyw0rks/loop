import {getAddress, isAddress} from "viem";
import {readSnapshot} from "../../../lib/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const address = params.get("address");
  const network = params.get("network");
  if (network !== null && network !== "testnet") return Response.json({error: "Unsupported network."}, {status: 400});
  if (address && !isAddress(address)) return Response.json({error: "Enter a valid EVM address."}, {status: 400});
  try {
    return Response.json(await readSnapshot(address ? getAddress(address) : null, network ?? undefined), {headers: {"Cache-Control": "no-store"}});
  } catch {
    return Response.json({error: "Chain data is temporarily unavailable."}, {status: 503});
  }
}
