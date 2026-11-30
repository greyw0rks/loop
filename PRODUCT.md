# Loop

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

DeFi borrowers configuring repayment protection, and builders verifying the event-to-callback path.

## Product Purpose

Use pre-funded reserves to repay a borrowing position within the owner’s limits when it becomes unsafe. Show policy, funding, and automation states independently.

## Operating Context

The buildathon uses a simulated lending market. The release target is Base Sepolia and Reactive Lasna. The local mode uses Anvil and a local callback transport. The app reads and links actual transactions in either environment.

## Product Principles

- Keep the borrower in control of funds and permissions.
- Show live risk and funding before asking for a signature.
- Surface skipped, delayed, and failed actions in the activity history.
