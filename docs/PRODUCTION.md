# Production rollout

## Web service

Loop runs as a Node.js 22 process with a persistent workspace database. The public web release uses the verified Base Sepolia and Lasna deployment from [the manifest](evidence/testnet-deployment.json).

1. Set `LOOP_APP_URL` to the public HTTPS origin. Configure a TLS reverse proxy to forward requests and the original host to `127.0.0.1:3094`.
2. Use `docker compose -f ops/compose.yaml up -d --build` on a single host with Docker. The named volume keeps workspace data across restarts. For a Node installation, use `npm ci`, `npm run build -- --webpack`, and `npm start -- --hostname 127.0.0.1 --port 3094`. Set `LOOP_TEAMS_DB` to a writable persistent path and place the public testnet manifest in `.data/testnet.json`.
3. Check `GET /api/health` and verify the public deployment via `GET /api/protection`. Back up the SQLite database using the online backup API or with the app stopped. Use a single service instance and a local disk for the workspace database.

Workspace sign-in requires an EOA wallet signature over a five-minute, single-use challenge scoped to the app origin. Owners manage members and billing, editors manage the shared watchlist, and viewers read it. Wallet membership gives no authority over funds or on-chain policies.

### Billing

Set `LOOP_STRIPE_SECRET_KEY`, `LOOP_STRIPE_PRICE_ID` (a recurring price), and `LOOP_STRIPE_WEBHOOK_SECRET`. Configure the Stripe customer portal and subscribe the webhook at `/api/billing/webhook` to subscription created, updated, and deleted events. The service uses hosted Checkout and the customer portal. Signed webhooks validate the billing customer and refresh subscription state from Stripe.

Local integration checks used a mock Stripe provider for Checkout, signed subscription events, and portal links. Check the flow in Stripe test mode before enabling live billing. The deployer chooses the recurring price. The existing watch and protection tools are available without a subscription.

## Aave protection

`AaveProtectionMarket` supports a WETH-collateral, variable-USDC-debt position on Base. One adapter is configured for USDC repayment and a second for WETH collateral top-up. Each uses the market interface and user-authorized limits in `Loop`. The `AaveAction` event distinguishes the selected strategy and identifies the asset spent. The testnet dashboard and receipts use the demo market, so it presents successful actions as repayments.

The adapter checks that the account configuration contains just the selected WETH and USDC reserves and has e-mode disabled. It requires current price data within the configured deviation of Aave's oracle, checks Base sequencer uptime, and waits one hour after a recovery. The existing settlement contract checks the post-action health factor and exact reserve spend.

1. Run `npm run preflight:mainnet` to check the official Base callback proxy, Reactive system, and Aave pool.
2. Select the official price and sequencer feeds on Base. Configure an independent USDC/USD feed. Aave's configured USDC price source returned a fixed price without Chainlink round data in the fork inspection.
3. Prepare a dedicated operator and fund it for the Base and Reactive mainnet deployments and provider escrows. Deploy and register the two adapters on the Base Loop contract, install the Reactive sender, and activate the subscription. Recheck the installed routing with `LOOP_MAINNET_LOOP`, `LOOP_MAINNET_REACTOR`, and `LOOP_MAINNET_MARKET`.
4. Set `LOOP_SIGNAL_POLICIES` to the enrolled `owner` and `market` pairs in preference order. Run `npm run signal:mainnet` to read quotes. Run the same command with `-- --broadcast` for a funded keeper with `LOOP_SIGNAL_PRIVATE_KEY` on its own host. The keeper evaluates one strategy per owner and bounds the number of transactions and gas per run.

Both strategies passed through Loop on a fork of Base block 64392047 using the real Aave pool and WETH feed, plus fork-only corroboration and sequencer fixtures. The test also covers a stale debt feed and sequencer downtime. Mainnet activation still needs selected feeds, funded production operators, and an independent review of the real-money path.

## Mobile

[Android and iOS app and build instructions](../mobile/README.md)
