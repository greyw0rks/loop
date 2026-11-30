# Loop submission kit

## Form fields

| Field | Entry |
| --- | --- |
| Project name | Loop |
| Tagline | Automatic debt repayment with Reactive Omni |
| Event and track | Reactive Omni Buildathon · Every Second Counts |
| Networks | Base Sepolia (84532) and Reactive Lasna (5318007) |
| License | MIT |
| Built with | Solidity, Reactive Omni, Base Sepolia, Foundry, Next.js, TypeScript, viem |
| Source URL | [github.com/greyw0rks/loop](https://github.com/greyw0rks/loop) |
| Demo video URL | [77-second public testnet demo with narration and captions](https://cdn.jsdelivr.net/gh/greyw0rks/loop@demo-narrated/docs/evidence/loop-buildathon-demo.mp4) · [MP4 in the repository](evidence/loop-buildathon-demo.mp4) |
| Live app URL | [loop-protect.vercel.app](https://loop-protect.vercel.app) |

## Short description

Loop lets borrowers set a debt-repayment policy and fund an emergency reserve. When a risk event fires, Reactive Omni triggers a bounded repayment on Base Sepolia and leaves a receipt that traces the full rescue.

## Project story

### Inspiration

A borrower can go offline while a collateral price keeps moving. As the position nears liquidation, each block can matter. We built Loop so a borrower can authorize a bounded repayment in advance and have the risk event trigger it automatically.

### What it does

The borrower connects a wallet, funds a reserve, and sets a health-factor trigger, a recovery target, and spending limits. In the demo, a price change pushes a simulated borrowing position below its trigger. Reactive Omni receives that risk event on Lasna and requests a Base Sepolia callback. The callback checks the position and current policy before it spends the reserve to repay debt.

Users can pause or revoke a policy and withdraw unused funds. The activity view connects the risk event, Reactive request, and repayment receipt.

### How we built it

Loop’s Solidity contracts on Base Sepolia hold per-user reserves and enforce policy limits. The Lasna contract subscribes to `RiskSignal` and requests a callback through Reactive Omni. The destination contract authenticates the official proxy and the originating reactive contract. It also checks event freshness, replay protection, reserve availability, and live position health. The Next.js interface uses viem for wallet connections and chain reads.

### Challenges

We had to handle the possibility that a position could recover, a user could revoke the policy, or a callback could arrive late. We kept the final spending decision on Base Sepolia so those changes can stop a repayment. The two networks report timestamps using separate clocks, so we compare the origin and callback block timestamps on Base Sepolia for the inclusion measurement.

### What worked

In the recorded public run, the callback repaid **1,000 dUSD**. Debt fell from **5,000 to 4,000 dUSD**, and the health factor rose from **1.20 to 1.50**. The origin and callback were six Base Sepolia blocks apart, with a **two-second block timestamp difference**. The demo uses a simulated market and test tokens.

### What’s next

Measure more public runs across network conditions and test the repayment path with supported lending markets. The Aave V3 USDC repayment and WETH top-up paths have passed fork tests. Mainnet rollout still needs market configuration, funding, and verification.

## Public proof for judges

Match the origin transaction hash and log index 2 to the Lasna request. In the repayment transaction, find the `RescueReceipt` for sequence 2.

| Step | Network | Public transaction |
| --- | --- | --- |
| Risk signal | Base Sepolia | [0xfeed…8e7c](https://sepolia.basescan.org/tx/0xfeed5cb54d149ce8f7efb90bfcdab34b5d9d9e28bb0757d7d5f3a201a02c8e7c) |
| Reactive callback request | Lasna | [0xb47e…36b2](https://lasna.reactscan.net/tx/0xb47e4657b002a7ace2b48356b7c4c4aaa6f9be30295be7f9bcd207ddc1af36b2) |
| Authenticated repayment | Base Sepolia | [0xcfba…995d](https://sepolia.basescan.org/tx/0xcfbad4603cb6cbbfaf8a688f38c31a524cec618a43d08332451d3d25bac7995d) |

| Contract | Network | Address |
| --- | --- | --- |
| Loop protection | Base Sepolia | `0xf3da943097a138f4facbbc2473ef381dbf56c2bf` |
| Demo lending market | Base Sepolia | `0x43ed64a3c6566b46305c44faf4cd8cea6fd5eb3a` |
| dUSD test token | Base Sepolia | `0x2f584d92bea2c81153f446920694f06f63056164` |
| LoopReactive | Lasna | `0x1de74a3144759266e4e53213b3a5329529ff9935` |

The [judge verification guide](TESTNET.md) describes both public runs. The [recorded run receipts](evidence/buildathon-run.json) and [deployment manifest](evidence/testnet-deployment.json) contain the full hashes, block numbers, and results.

## Demo walkthrough

The walkthrough uses a dedicated Base Sepolia recording wallet and includes English narration and on-screen captions. It shows the wallet connection and network switch, a 2,500 dUSD reserve deposit, a 1.25 trigger and 1.50 recovery target, and a 25% simulated price drop. The Activity screen opens the actual repayment receipt and shows the three linked transactions. The final frame lists their full hashes.

## Before sending

- Confirm the organizer’s submission page and cutoff. The event brief lists December 5, 2026. The platform, exact time, and timezone are unconfirmed.
- Paste the public source and demo URLs into the form. If the form requires a specific video host, upload the MP4 there and use that URL.
- Paste the track, deployed addresses, and three public transaction links. Confirm eligibility of the published code under the event’s build-window rule.
