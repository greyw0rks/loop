import {test} from "node:test";
import assert from "node:assert/strict";
import {percentile, simulate} from "../lib/model.ts";

test("a 25% shock moves the sample to 1.20 and repayment restores 1.50", () => {
  const result = simulate(1500, 5, 5000, 1.5, 1250);
  assert.deepEqual(result, {health: 1.2, required: 1000, repayment: 1000, healthAfter: 1.5});
});

test("underfunded strategies expose the remaining risk", () => {
  const result = simulate(1500, 5, 5000, 1.5, 500);
  assert.ok(result.healthAfter! < 1.5);
  assert.equal(result.repayment, 500);
});

test("nearest-rank percentiles leave empty samples undefined in the UI", () => {
  assert.equal(percentile([], 0.95), null);
  assert.equal(percentile([5, 1, 3, 8, 2], 0.5), 3);
  assert.equal(percentile([5, 1, 3, 8, 2], 0.95), 8);
});
