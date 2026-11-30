import {getAddress, isAddress, type Address} from "viem";
import {RequestError, teams} from "./team-store";

export const cookieName = "loop_session";

export function json(data: unknown, status = 200, headers?: HeadersInit) {
  const result = new Headers(headers);
  result.set("Cache-Control", "no-store");
  return Response.json(data, {status, headers: result});
}

export function origin(request: Request, requireSameOrigin: boolean) {
  const allowed = new URL(process.env.LOOP_APP_URL || request.url).origin;
  if (requireSameOrigin && request.headers.get("origin") !== allowed) throw new RequestError(403, "Request origin did not match Loop.");
  return allowed;
}

export function handleError(error: unknown) {
  if (error instanceof RequestError) return json({error: error.message}, error.status);
  console.error(error instanceof Error ? error.name : "Unknown error");
  return json({error: "Request failed. Try again."}, 500);
}

export function token(request: Request) {
  return request.headers.get("cookie")?.match(/(?:^|;\s*)loop_session=([0-9a-f]{64})(?=;|$)/)?.[1];
}

export function authenticated(request: Request) {
  const wallet = teams().session(token(request));
  if (!wallet) throw new RequestError(401, "Sign in with your wallet.");
  return wallet;
}

export function address(value: unknown): Address {
  if (typeof value !== "string" || !isAddress(value)) throw new RequestError(400, "Enter a valid EVM address.");
  return getAddress(value);
}

export function textValue(value: unknown, limit: number, label: string) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > limit) {
    throw new RequestError(400, label + " is required (up to " + limit + " characters).");
  }
  return value.trim();
}

export async function body(request: Request) {
  const raw = await request.text();
  if (raw.length > 8192) throw new RequestError(413, "Request is too large.");
  try {
    const obj: unknown = JSON.parse(raw);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error();
    return obj as Record<string, unknown>;
  } catch {
    throw new RequestError(400, "A JSON object is required.");
  }
}
