# Loop

**Automatic debt repayment for DeFi borrowers.**

Loop lets you authorize a repayment before your loan is at risk of liquidation. You fund an emergency reserve, choose when Loop should act, and set how much it can spend. When a price change puts your position below your trigger, Reactive Omni requests a callback that rechecks your loan and repays debt within your limits.

[Try Loop on Base Sepolia](https://loop-protect.vercel.app) · [Watch the narrated demo](https://cdn.jsdelivr.net/gh/greyw0rks/loop@demo-narrated/docs/evidence/loop-buildathon-demo.mp4) · [View the on-chain receipts](docs/TESTNET.md)

## How it works

1. **Connect your wallet.** Approve the switch to Base Sepolia and open a simulated borrowing position. You’ll need Base Sepolia ETH for gas.
2. **Set up protection.** Fund your reserve with test dUSD and choose a health-factor trigger, a recovery target, and spending caps.
3. **Test a price drop.** Use the simulator to lower the collateral price until the loan’s health factor falls below your trigger. Reactive Omni receives the risk event on Lasna and requests the repayment on Base Sepolia.
4. **Check the receipt.** Activity links the risk event, Reactive request, and repayment. You can pause or revoke protection and withdraw unused reserves.

## Where it is today

In the recorded run, Loop repaid **1,000 test dUSD** and raised the position’s health factor from **1.20 to 1.50**. The origin and callback Base Sepolia block timestamps were **two seconds apart** in that run. The demo uses a simulated lending market. Aave repayment and collateral top-up have passed Base fork tests.

[Run locally or redeploy](docs/SETUP.md) · [Buildathon submission kit](docs/SUBMISSION.md) · [Release status](docs/RELEASE.md)

Built for **Every Second Counts** at the Reactive Omni Buildathon. [MIT license](LICENSE)
