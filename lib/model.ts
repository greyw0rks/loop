import type {Address, Hash} from "viem";

export type Deployment = {
  mode: "local" | "testnet";
  chainId: number;
  reactiveChainId: number;
  loop: Address;
  market: Address;
  token: Address;
  reactive: Address;
  demoAccount?: Address;
  firstBlock: string;
  reactiveFirstBlock: string;
  walletConnectProjectId?: string;
};

export type Reading = {
  collateral: number;
  debt: number;
  health: number | null;
  adjustedCollateral: number;
  price: number;
  priceUpdatedAt: number;
};

export type Policy = {
  trigger: number;
  target: number;
  maxPerRescue: number;
  maxTotal: number;
  maxDaily: number;
  minimumReserve: number;
  cooldown: number;
  expiry: number;
  allowPartial: boolean;
  spent: number;
  spentToday: number;
  version: number;
  active: boolean;
  revoked: boolean;
};

export type TimelineEntry = {
  sequence: string;
  txOrigin?: Hash;
  txReactive?: Hash;
  txCallback?: Hash;
  observedAt: number;
  reactedAt?: number;
  completedAt?: number;
  status: string;
  amount: number;
  before: number | null;
  after: number | null;
  reserveAfter?: number;
  version?: number;
};

export type Snapshot = {
  deployment: Deployment | null;
  owner: Address | null;
  position?: Reading;
  reserve: number;
  walletBalance: number;
  canFaucet: boolean;
  policy?: Policy;
  quote?: {status: string; amount: number};
  history: {time: number; health: number | null; price: number}[];
  timeline: TimelineEntry[];
  updatedAt?: number;
  funding?: {callback: number; reactive?: number; paused: boolean};
  traceAvailable?: boolean;
};

export type PolicyInput = {
  trigger: string;
  target: string;
  maxPerRescue: string;
  maxTotal: string;
  maxDaily: string;
  minimumReserve: string;
  cooldown: string;
  duration: string;
  allowPartial: boolean;
};

export const defaultPolicy: PolicyInput = {
  trigger: "1.25", target: "1.5", maxPerRescue: "1250", maxTotal: "2500", maxDaily: "2000",
  minimumReserve: "0", cooldown: "15", duration: "7", allowPartial: false,
};

export const statusNames = ["Repaid", "Paused", "Recovered", "No debt", "Stale price", "Expired", "Cooldown",
  "Insufficient reserve or budget", "Superseded", "Duplicate event", "Execution failed"];

export function simulate(price: number, collateral: number, debt: number, target: number, limit: number, threshold = 0.8) {
  const adjusted = Math.max(0, price * collateral * threshold);
  const health = debt > 0 ? adjusted / debt : null;
  const required = target > 0 ? Math.max(0, debt - adjusted / target) : 0;
  const repayment = Math.min(required, Math.max(0, limit));
  return {health, required, repayment, healthAfter: debt > repayment ? adjusted / (debt - repayment) : null};
}

export function percentile(samples: number[], fraction: number) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1))];
}
