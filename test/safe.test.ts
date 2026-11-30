import {test} from "node:test";
import assert from "node:assert/strict";
import {decodeFunctionData, parseEther, type Hex} from "viem";
import {safePolicyBatch} from "../lib/safe.ts";
import {protectionAbi, tokenAbi} from "../lib/abi.ts";
import type {Deployment} from "../lib/model.ts";

test("Safe batch sets an exact allowance, deposits, and configures the stated market", () => {
  const deployment: Deployment = {
    mode:"testnet", chainId: 84532, reactiveChainId: 5318007, firstBlock: "1", reactiveFirstBlock: "1",
    loop: "0x0000000000000000000000000000000000000001", market: "0x0000000000000000000000000000000000000002",
    token: "0x0000000000000000000000000000000000000003", reactive: "0x0000000000000000000000000000000000000004",
  };
  const batch = safePolicyBatch(deployment, deployment.reactive, parseEther("2500"), 1_800_000_000);
  assert.equal(batch.chainId, "84532");
  assert.equal(batch.meta.createdFromSafeAddress, deployment.reactive);
  const [approval, deposit, configure] = batch.transactions;
  assert.equal(approval.to, deployment.token);
  assert.deepEqual(decodeFunctionData({abi: tokenAbi, data: approval.data as Hex}).args, [deployment.loop, parseEther("2500")]);
  assert.deepEqual(decodeFunctionData({abi: protectionAbi, data: deposit.data as Hex}).args, [deployment.token, parseEther("2500")]);
  const config = decodeFunctionData({abi: protectionAbi, data: configure.data as Hex});
  assert.equal(config.functionName, "configure");
  assert.equal(config.args![0], deployment.market);
  assert.equal(config.args![1].allowPartial, false);
});
