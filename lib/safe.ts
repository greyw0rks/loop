import {encodeFunctionData, parseEther, type Address} from "viem";
import {protectionAbi, tokenAbi} from "./abi.ts";
import type {Deployment} from "./model.ts";

export function safePolicyBatch(deployment: Deployment, safe: Address, amount: bigint, timestamp: number) {
  if (amount <= 0n || amount > parseEther("10000")) throw new Error("Use a reserve between 0 and 10,000 dUSD.");
  const policy = {
    trigger: parseEther("1.25"),
    target: parseEther("1.5"),
    maxPerRescue: parseEther("1250"),
    maxDaily: parseEther("2000"),
    maxTotal: parseEther("2500"),
    minimumReserve: 0n,
    cooldown: 15n,
    expiry: BigInt(timestamp) + 7n * 86400n,
    allowPartial: false,
  };
  const transaction = (to: Address, data: string) => ({to, value: "0", data, contractMethod: null, contractInputsValues: null});
  return {
    version: "1.0",
    chainId: String(deployment.chainId),
    createdAt: timestamp * 1000,
    meta: {
      name: "Loop reserve and repayment policy",
      description: "Authorize the specified dUSD reserve and enable bounded repayment for this Safe’s existing demo position.",
      txBuilderVersion: "1.17.0",
      createdFromSafeAddress: safe,
      createdFromOwnerAddress: "",
    },
    transactions: [
      transaction(deployment.token, encodeFunctionData({abi: tokenAbi, functionName: "approve", args: [deployment.loop, amount]})),
      transaction(deployment.loop, encodeFunctionData({abi: protectionAbi, functionName: "deposit", args: [deployment.token, amount]})),
      transaction(deployment.loop, encodeFunctionData({abi: protectionAbi, functionName: "configure", args: [deployment.market, policy]})),
    ],
  };
}
