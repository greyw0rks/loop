import type {Address} from "viem";
import type {Snapshot} from "./model";

export class LoopClient {
  constructor(readonly baseUrl: string) {}

  async protection(address?: Address, signal?: AbortSignal, network?: "testnet"): Promise<Snapshot> {
    const query = new URLSearchParams();
    if (address) query.set("address", address);
    if (network) query.set("network", network);
    const url = this.baseUrl.replace(/\/$/, "") + "/api/protection" + (query.size ? "?" + query : "");
    const response = await fetch(url, {signal, cache: "no-store"});
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error ?? "Loop returned HTTP " + response.status);
    }
    return response.json();
  }
}
