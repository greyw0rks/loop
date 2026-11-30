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
| Demo video URL | [60-second captioned demo](https://cdn.jsdelivr.net/gh/greyw0rks/loop@main/docs/evidence/loop-submission-draft.mp4) · [MP4 in the repository](evidence/loop-submission-draft.mp4) |
| Live app URL | Optional if a public web deployment is available. The local preview is for recording and review. |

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

In a verified public run, the callback repaid **1,000 dUSD**. Debt fell from **5,000 to 4,000 dUSD**, and the health factor rose from **1.20 to 1.50**. The two Base Sepolia blocks were six blocks and **one timestamp second** apart. This was one observed inclusion interval using a simulated market and test tokens.

### What’s next

Measure more public runs across network conditions and test the repayment path with supported lending markets. The Aave V3 USDC repayment and WETH top-up paths have passed fork tests. Mainnet rollout still needs market configuration, funding, and verification.

## Public proof for judges

Match the origin transaction hash and log index 1 to the Lasna request. In the repayment transaction, find the `RescueReceipt` for sequence 1.

| Step | Network | Public transaction |
| --- | --- | --- |
| Risk signal | Base Sepolia | [0xf4bd…7701](https://sepolia.basescan.org/tx/0xf4bd89d75ff662fa3f59785f38e7163c50380e2cefada561ab964fdcd90f7701) |
| Reactive callback request | Lasna | [0x4eaa…c2d0](https://lasna.reactscan.net/tx/0x4eaaba270dbacec90bd72ba3307530315caa3bd21fd6eeb9cc89d0b62b52c2d0) |
| Authenticated repayment | Base Sepolia | [0xc067…8328](https://sepolia.basescan.org/tx/0xc067307020f31882d3065ffc3e495606a57b508eaba2aa4e2490ad0547768328) |

| Contract | Network | Address |
| --- | --- | --- |
| Loop protection | Base Sepolia | `0xf3da943097a138f4facbbc2473ef381dbf56c2bf` |
| Demo lending market | Base Sepolia | `0x43ed64a3c6566b46305c44faf4cd8cea6fd5eb3a` |
| dUSD test token | Base Sepolia | `0x2f584d92bea2c81153f446920694f06f63056164` |
| LoopReactive | Lasna | `0x1de74a3144759266e4e53213b3a5329529ff9935` |

The [judge verification guide](TESTNET.md) identifies the emitted logs and the official callback proxy. The [receipt records](evidence/reactive-live.json) and [deployment manifest](evidence/testnet-deployment.json) contain the full hashes, block numbers, and results.

## Demo narration

The 60-second draft is silent with on-screen captions. It shows a local walkthrough followed by the public testnet receipts.

> Loop protects a borrowing position while the borrower is away. The borrower funds a reserve and sets an upper limit on how much Loop can spend. In this local walkthrough, a price shock crosses the health-factor trigger. The public testnet proof is the same sequence on Base Sepolia and Lasna. Base Sepolia emits the risk signal. Reactive Omni requests the callback. Base Sepolia receives it and Loop repays one thousand test dUSD, moving health from 1.20 to 1.50. The origin and callback block timestamps differ by one second in this run. The three explorer receipts let you verify the result independently.

## Before sending

- Confirm the organizer’s submission page and cutoff. The event brief lists December 5, 2026. The platform, exact time, and timezone are unconfirmed.
- Paste the public source and demo URLs into the form. If the form requires a specific video host, upload the MP4 there and use that URL.
- Paste the track, deployed addresses, and three public transaction links. Confirm eligibility of the published code under the event’s build-window rule.
