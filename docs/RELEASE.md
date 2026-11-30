# Loop release status

## Verified locally

- Borrower-owned demo position, demo token faucet, reserve deposits and withdrawals, policy activation, edits, pause, resume, and revocation.
- Exact allowances, per-action and daily and cumulative caps, retained balance, expiry, cooldown, and optional partial repayment.
- Destination proxy and sender checks, stale signal and oracle checks, sequence ordering, policy versioning, and live position revalidation.
- Origin transaction, Reactive request, and callback linked by origin transaction hash and log index.
- Browser wallet-to-receipt demo and a 28-second recording, portfolio watchlist, receipt export, mobile web layout, deterministic price shocks, Safe batch generation, and public API.
- Read-only embed resolves live demo data. Signed webhook receipt delivery and cursor resumption passed against a local receiver.
- Local benchmark with 20 successful repayments and five expected no-spend outcomes. Anvil runs the contracts with a local callback transport. The baseline adds modeled detection delay for a 2-second poller. Its data cannot establish public-network latency.
- The Aave V3 USDC repayment adapter passed a Base mainnet fork test at block 64392047. The test used the real pool and a newly created fork-only position.

## Verified on public testnet

- The Loop contracts are deployed on Base Sepolia and Lasna. The funded Lasna subscription is active.
- The official Omni proxy delivered two verified public callbacks that each repaid 1,000 dUSD and moved health from 1.20 to 1.50. The Base block timestamp differences were one and two seconds. [Public receipts and addresses](TESTNET.md)

## Outstanding for the buildathon

- Submit the [buildathon kit](SUBMISSION.md) when the organizer's submission page is confirmed.
- Collect more public timing samples before reporting a latency distribution.

## Production work

- The web release package includes a single-host deployment with persistent workspace storage and a health endpoint. Role-based workspaces and Stripe Checkout, portal, and signed webhook handling are included. Live hosting and Stripe configuration remain operator tasks.
- WETH collateral top-up and USDC repayment with oracle and sequencer checks passed on a Base mainnet fork. A bounded risk-signal keeper and routing preflight are included. The mainnet contracts, production feed bindings, and keeper signer are pending.
- The Expo app includes position monitoring, receipt detail, offline reading, and wallet handoff. Android and iOS bundle exports passed. Device validation, signed builds, and store submissions remain open.
- Deleveraging, collateral rotation, cross-chain funding, and yield reserves remain distinct strategy integrations.

[Production deployment and verification](PRODUCTION.md)

## Contract boundaries

Only a verified callback proxy with the expected Reactive origin can call the automated execution entry point. A callback checks the policy version and live health before attempting settlement. The borrower can revoke, pause, or withdraw without operator approval. The operator can register markets and pause the engine. New adapters require separate review for token behavior and oracle freshness.

The web app, receipt API, and notification worker do not authorize repayments. Demo markets can still consume shared testnet callback funding when users change prices repeatedly. Provider funding and risk materiality need per-market operational policies before a production rollout.
