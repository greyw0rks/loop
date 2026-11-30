# Run and deploy Loop

## Hosted testnet

Connect an EVM browser wallet and approve Base Sepolia. A small amount of Base Sepolia ETH covers gas. After you open a position, **Get demo tokens** in Protection provides test dUSD for the reserve. The public app uses the existing Base Sepolia and Lasna contracts. [Open Loop](https://loop-protect.vercel.app) · [Base Sepolia faucets](https://docs.base.org/base-chain/tools/network-faucets)

For serverless hosting, set `LOOP_DEPLOYMENT_JSON` to the public manifest and `LOOP_WORKSPACES_DISABLED=1` to disable shared workspaces and billing. The wallet flow, simulator, and on-chain activity run with the testnet contracts. Shared workspaces and billing use the persistent server configuration. [Deployment manifest](evidence/testnet-deployment.json) · [Persistent hosting](PRODUCTION.md)

## Local demo

Requires Node.js 22 and Foundry. Open two terminals from the repository root.

```sh
npm ci
forge build
npm run demo -- --anvil
```

```sh
LOOP_MODE=local npm run dev -- --port 3093
```

Open [Loop](http://localhost:3093). Choose **Use demo account**, open a position, then use **Protection** to mint demo tokens, deposit 2,500 dUSD, and activate the default policy. In **Simulator**, apply a 25% price drop from $2,000. **Activity** shows the three local transaction hashes and the repayment. The expected result is debt falling from 5,000 to 4,000 dUSD and health recovering from 1.20 to 1.50.

The local demo forwards a real Anvil event through Loop’s Reactive contract and a local proxy that injects the sender. The Base Sepolia deployment uses the official Omni system and callback proxy.

## Testnet

The Base Sepolia and Lasna deployment completed a public rescue of 1,000 dUSD. [Three-transaction trace and deployed addresses](TESTNET.md)

### Redeploy

1. Run `npm run prepare:testnet` to create dedicated wallets in an ignored local `.env` or check the wallets already configured there. The command prints public addresses and the current funding recommendation. For the default escrows, start with about 0.02 Base Sepolia ETH. [Base Sepolia faucets](https://docs.base.org/base-chain/tools/network-faucets)
2. Run `npm run fund:lasna` to request lREACT for the Lasna wallet through Reactive’s official Base Sepolia faucet. With empty wallets and the default budget, the request uses 0.011 Base Sepolia ETH for 1.1 lREACT. It records its transaction in `.data/lasna-funding.json`. Run `npm run prepare:testnet` again to check delivery. [Reactive faucet instructions](https://dev.reactive.network/reactive-mainnet#get-testnet-react)
3. Run `forge build` and `npm run deploy:testnet`. This checks both chain IDs, deploys the contracts, deposits callback and execution funds into the official provider contracts, and activates the subscription. It records addresses and activation in `.data/testnet.json`. The default provider deposits are 0.002 Base Sepolia ETH and 1 lREACT, plus transaction gas. Set `LOOP_BASE_FUND` and `LOOP_LASNA_FUND` to adjust the escrows.
4. Run `npm run verify:testnet` with a fresh demo borrower. The script records the origin transaction as soon as it is broadcast and resumes scanning both chains from stored block cursors. The evidence appears in `.data/testnet-evidence.json`.
5. Start the app without `LOOP_MODE=local`. Hosted deployments can use `LOOP_DEPLOYMENT_JSON` with the contents of the testnet manifest. Put any RPC URLs in server environment variables. A Reown project ID in `LOOP_WALLETCONNECT_ID` enables the WalletConnect option.

Lasna writes use legacy transaction fees. For a frontend using the existing deployment, copy the [public manifest](evidence/testnet-deployment.json) to `.data/testnet.json` or set `LOOP_DEPLOYMENT_JSON` to its JSON.

## Developer and treasury tools

- **API** · `GET /api/protection?address=0x…` provides the position, policy, funding, and recent receipts. [TypeScript client](../lib/sdk.ts)
- **Embed** · Embed `/widget?address=0x…` in an iframe for a read-only position panel.
- **Receipt webhooks** · Run `npm run webhooks` with `LOOP_WEBHOOK_URL` and `LOOP_WEBHOOK_SECRET`. Delivery resumes from a local cursor. Use the `Loop-Event-Id` header to deduplicate deliveries. Verify the exact body and timestamp with [the signature helper](../scripts/webhooks.mjs).
- **Workspace** · Watch wallets, run a portfolio price shock, and download receipts as CSV. Export a Safe Transaction Builder batch for an existing Safe-owned demo position. Signers review and execute the batch in Safe.

## Aave adapter

The USDC repayment and WETH top-up adapters passed on a fork of Base mainnet at block 64392047. The fork exercises the real Aave pool. Mainnet rollout needs the production feed configuration, funded operators, and independent review. [Production rollout](PRODUCTION.md)

```sh
LOOP_AAVE_FORK_RPC=https://mainnet.base.org LOOP_AAVE_FORK_BLOCK=64392047 \
  forge test --match-contract AaveRepayMarketForkTest
```

## Production and mobile

[Production rollout, Aave strategies, shared workspaces, and billing](PRODUCTION.md) · [Android and iOS app](../mobile/README.md)

## Verification

```sh
forge test
npm test
npm run typecheck
npm run build
npm run benchmark
```

With the local demo and app running, install Chromium via `npx playwright install chromium` and run `npm run verify:browser`. [28-second local demo](evidence/loop-local-demo.mp4) · [Local benchmark](evidence/local-benchmark.json) · [Example receipt](evidence/local-receipt.json) · [Release status](RELEASE.md)
