import {isHex, verifyMessage, type Address} from "viem";
import {address, authenticated, body, cookieName, handleError, json, origin, textValue, token} from "../../../lib/team-http";
import {RequestError, sharedWorkspacesEnabled, teams} from "../../../lib/team-store";

export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!sharedWorkspacesEnabled()) return json({available: false, wallet: null, teams: []});
  try {
    const store = teams();
    const wallet = store.session(token(request));
    if (!wallet) return json({wallet: null, teams: []});
    const id = new URL(request.url).searchParams.get("id");
    return json({wallet, teams: store.list(wallet), detail: id ? store.team(id, wallet) : null});
  } catch (error) {return handleError(error);}
}

export async function POST(request: Request) {
  try {
    const site = origin(request, true);
    const input = await body(request);
    const store = teams();
    const cookie = (value: string, maxAge: number) =>
      cookieName + "=" + value + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" + maxAge + (site.startsWith("https:") ? "; Secure" : "");
    if (input.action === "challenge") return json(store.createChallenge(address(input.address), site));
    if (input.action === "signin") {
      const nonce = textValue(input.nonce, 48, "Challenge");
      const challenge = store.challenge(nonce, site);
      if (!challenge || typeof input.signature !== "string" || input.signature.length !== 132 || !isHex(input.signature) ||
        !await verifyMessage({address: challenge.address as Address, message: challenge.message, signature: input.signature}).catch(() => false)) {
        throw new RequestError(401, "The challenge or wallet signature is invalid.");
      }
      const session = store.acceptChallenge(nonce, site, challenge.address);
      return json({wallet: challenge.address}, 200, {"Set-Cookie": cookie(session, 86400)});
    }
    if (input.action === "signout") {
      const session = token(request);
      if (session) store.endSession(session);
      return json({}, 200, {"Set-Cookie": cookie("", 0)});
    }
    const wallet = authenticated(request);
    if (input.action === "create") return json({id: store.createTeam(wallet, textValue(input.name, 60, "Workspace name"))}, 201);
    const id = textValue(input.teamId, 36, "Workspace");
    const target = address(input.address);
    if (input.action === "member") {
      const role = input.role;
      if (role !== "editor" && role !== "viewer" && role !== "remove") throw new RequestError(400, "Choose a valid role.");
      store.setMember(id, wallet, target, role);
    } else if (input.action === "wallet") {
      store.setWallet(id, wallet, target, input.label === null ? null : textValue(input.label, 48, "Wallet label"));
    } else throw new RequestError(400, "Unknown workspace action.");
    return json(store.team(id, wallet));
  } catch (error) {return handleError(error);}
}
