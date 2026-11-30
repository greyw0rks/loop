import {parseAbi} from "viem";

export const protectionAbi = parseAbi([
  "struct Config { uint128 trigger; uint128 target; uint128 maxPerRescue; uint128 maxTotal; uint128 maxDaily; uint128 minimumReserve; uint64 cooldown; uint64 expiry; bool allowPartial; }",
  "struct Policy { Config config; uint128 spent; uint128 spentToday; uint64 day; uint64 version; uint64 lastRescue; uint64 lastSignal; bool active; bool revoked; }",
  "struct Quote { uint8 status; uint256 amount; uint256 health; }",
  "function policy(address market, address owner) view returns (Policy)",
  "function preview(address market, address owner) view returns (Quote)",
  "function reserves(address owner, address asset) view returns (uint256)",
  "function paused() view returns (bool)",
  "function configure(address market, Config config)",
  "function setActive(address market, bool active)",
  "function revoke(address market)",
  "function deposit(address asset, uint256 amount)",
  "function withdraw(address asset, uint256 amount)",
  "function executeNow(address market)",
  "function signal(address market, address owner)",
  "event ReserveChanged(address indexed owner, address indexed asset, uint256 balance)",
  "event RiskSignal(address indexed market, address indexed owner, uint64 indexed sequence, uint64 policyVersion, uint256 observedHealth, uint256 userThreshold, uint256 observedAt)",
  "event ProtectionConfigured(address indexed market, address indexed owner, uint64 version, bool active, bool revoked)",
  "event RescueReceipt(address indexed market, address indexed owner, uint64 indexed sequence, bytes32 originTx, uint256 originLog, uint64 policyVersion, uint8 status, uint256 healthBefore, uint256 healthAfter, uint256 amount, uint256 reserveAfter, uint256 observedAt)",
]);

export const marketAbi = parseAbi([
  "struct Position { uint256 collateral; uint256 debt; uint256 health; uint256 adjustedCollateral; uint256 price; uint256 priceUpdatedAt; }",
  "function position(address owner) view returns (Position)",
  "function open()",
  "function setPrice(uint128 price)",
  "event MarketUpdated(address indexed owner, uint256 health, uint256 price, uint256 timestamp)",
]);

export const tokenAbi = parseAbi([
  "function faucet()",
  "function faucetUsed(address) view returns (bool)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address, address) view returns (uint256)",
  "function approve(address, uint256) returns (bool)",
]);

export const reactiveAbi = parseAbi([
  "event CallbackRequested(uint64 indexed sequence, bytes32 indexed originTx, uint256 originLog, uint256 observedAt)",
]);
