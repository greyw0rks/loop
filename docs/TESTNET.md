# Loop public testnet evidence

## Buildathon demo run

The recorded walkthrough uses a dedicated Base Sepolia wallet and the public Reactive Omni subscription. The wallet deposited 2,500 test dUSD, activated a 1.25 health-factor trigger, then applied a 25% price drop in the simulated market. The callback repaid 1,000 dUSD and moved health from 1.20 to 1.50. The origin and callback were six Base blocks and two Base timestamp seconds apart.

| Step | Public transaction |
| --- | --- |
| Base Sepolia `RiskSignal`, log index 2 and sequence 2 | [0xfeed…8e7c](https://sepolia.basescan.org/tx/0xfeed5cb54d149ce8f7efb90bfcdab34b5d9d9e28bb0757d7d5f3a201a02c8e7c) |
| Lasna `CallbackRequested`, matching origin hash and log index | [0xb47e…36b2](https://lasna.reactscan.net/tx/0xb47e4657b002a7ace2b48356b7c4c4aaa6f9be30295be7f9bcd207ddc1af36b2) |
| Base Sepolia `RescueReceipt`, sequence 2 and status 0 | [0xcfba…995d](https://sepolia.basescan.org/tx/0xcfbad4603cb6cbbfaf8a688f38c31a524cec618a43d08332451d3d25bac7995d) |

[Narrated demo video](https://cdn.jsdelivr.net/gh/greyw0rks/loop@demo-narrated/docs/evidence/loop-buildathon-demo.mp4) · [Wallet setup and receipt evidence JSON](evidence/buildathon-run.json)

## First public run

Loop completed an automated rescue on November 30, 2026. A simulated collateral price change on Base Sepolia emitted a risk signal. Reactive Lasna requested the callback. The official Omni proxy delivered it to Loop on Base Sepolia.

| Step | Network | Transaction |
| --- | --- | --- |
| Risk signal | Base Sepolia (84532) | [0xf4bd…7701](https://sepolia.basescan.org/tx/0xf4bd89d75ff662fa3f59785f38e7163c50380e2cefada561ab964fdcd90f7701) |
| Reactive request | Lasna (5318007) | [0x4eaa…c2d0](https://lasna.reactscan.net/tx/0x4eaaba270dbacec90bd72ba3307530315caa3bd21fd6eeb9cc89d0b62b52c2d0) |
| Callback and repayment | Base Sepolia (84532) | [0xc067…8328](https://sepolia.basescan.org/tx/0xc067307020f31882d3065ffc3e495606a57b508eaba2aa4e2490ad0547768328) |

The callback spent **1,000 dUSD** from the emergency reserve. Debt fell from 5,000 to 4,000 dUSD, health recovered from **1.20 to 1.50**, and the reserve ended at 1,500 dUSD. The repayment used simulated lending positions and a test token.

## How to verify

1. Find the `RiskSignal` log on Base Sepolia. It has sequence 1 and log index 1.
2. Find the `CallbackRequested` log on Lasna. Its origin transaction and log index match the risk signal.
3. On Base Sepolia, look for the `RescueReceipt` log from Loop and the corresponding `Repayment` log from the demo market. The transaction was addressed to the official Omni callback proxy. Sequence 1 has status 0 and a repayment of 1,000 dUSD.

Origin and callback were included six Base Sepolia blocks apart. Their Base block timestamps differ by **1 second**. This is one block-inclusion measurement. The Lasna timestamp is from a separate chain clock, so use the Base timestamps for the end-to-end comparison.

## Contracts

| Contract | Network | Address |
| --- | --- | --- |
| Loop protection | Base Sepolia | [0xf3da…c2bf](https://sepolia.basescan.org/address/0xf3da943097a138f4facbbc2473ef381dbf56c2bf) |
| Demo lending market | Base Sepolia | [0x43ed…3a](https://sepolia.basescan.org/address/0x43ed64a3c6566b46305c44faf4cd8cea6fd5eb3a) |
| dUSD | Base Sepolia | [0x2f58…6164](https://sepolia.basescan.org/address/0x2f584d92bea2c81153f446920694f06f63056164) |
| LoopReactive | Lasna | [0x1de7…9935](https://lasna.reactscan.net/address/0x1de74a3144759266e4e53213b3a5329529ff9935) |

[Receipt evidence JSON](evidence/reactive-live.json) · [Deployment manifest](evidence/testnet-deployment.json) · [Lasna activation](https://lasna.reactscan.net/tx/0x85836803daf6189e133baf74461d0bb6262fe332e7a11ae2ebe2c63e18d5710b)
