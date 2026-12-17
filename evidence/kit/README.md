# Kit evidence against ChallengeSponsor (Pharos Atlantic, chain 688689)

## Re-check it without any key (do this first)

```
git clone https://github.com/mohamedwael201193/merit-sponsor && cd merit-sponsor
npm ci
npm run verify
```

This re-reads all 5 transactions below from the public RPC and checks type, status, payer, `gasUsed x effectiveGasPrice`, the sender balance change, the `QuotaReserved` amount, and the sponsor budget (`remainingBudgetWei`) before and after at the stated blocks. It prints a table and exits 1 on any mismatch. If the RPC does not serve history for a field, that field says `not checked`, never `PASS`. The same check runs from `client/` as `node bin/merit.mjs verify`.

These receipts show how the starter kit's ChallengeSponsor behaves. They say nothing about Merit's own sponsor.

## Re-running the kit commands (needs the starter kit and your own wallets)

The `./lab` and `npm run challenge:*` commands below are not in this repository. They belong to the starter kit. To use them:

```
git clone https://github.com/code-tsao/pharos-sponsored-tx-challenge-starter-kit kit
cd kit
git checkout 1f17005
npm ci
```

Re-running them also needs your own funded wallets A, B and C on Atlantic (private keys in the kit's `.env`), with a budget granted to A and B by the challenge. The wallets used here are not available to you, and every broadcast spends budget again, so the transactions in this folder cannot be reproduced exactly. Verifying them (above) needs no key.

Baseline: starter kit `main` at `1f17005` (not tag v0.20.0). ChallengeSponsor `0xfa219F1493D5ee63cEbC266327E40F0A299D431B`, ReferenceApp `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`. Testnet PROS only. Generated 2026-12-16.

## Commands (run from the kit root, in this order; see the section above)
```
./lab selfcheck            # offline, passed: true, 256 round-trips
./lab preflight            # live read-only
npm run challenge:01       # dry run (PREVIEW_ONLY, not evidence)
npm run challenge:02       # dry run (PREVIEW_ONLY, not evidence)
npm run challenge:01 -- --broadcast
npm run challenge:02 -- --broadcast
./lab proof-pack
./lab inspect <txHash>     # once per hash below
```
Re-running the katas burns quota again (only B's control is reused). Kata vectors were customised (see "Customised vectors").

## Transactions
| Step | Sender | Hash | Block | Type / status | Fee bearer | Class |
|---|---|---|---|---|---|---|
| c-spoof-payerdata (boundary 1) | C | [0xc801fe6a...9355](https://atlantic.pharosscan.xyz/tx/0xc801fe6abcafeac2273dac7a9c40098c3f20566ea55016f21c27fbdcac829355) | 34763136 | 0x53 / 0x0 | C (29,488 gas, 0.000029488 PROS) | SPONSOR_DECLINED_AT_EXECUTION |
| a-tamper (boundary 2) | A | [0x77c24f09...593a](https://atlantic.pharosscan.xyz/tx/0x77c24f09343b487bf83cd3f3784b626d405bfc957682e0b08b00f7627a42593a) | 34763151 | 0x53 / 0x0 | A (28,491 gas) | SPONSOR_DECLINED_AT_EXECUTION |
| b-control (CONTROL, not a boundary) | B | [0xcb7a99fd...e4](https://atlantic.pharosscan.xyz/tx/0xcb7a99fd6da140f1e48903fe04ff5ae921365c87dae315e67a409d250d96cde4) | 34763169 | 0x53 / 0x1 | Payer; B delta 0 | SPONSORED_EXECUTION_SUCCESS |
| a-approved-then-reverts (boundary 3) | A | [0x20d429f3...bcc](https://atlantic.pharosscan.xyz/tx/0x20d429f34a8dc0c962211b43156a1730f1c345de766d734afb1984e82b477bcc) | 34763213 | 0x53 / 0x0 | Payer (34,233 gas); A delta 0; `QuotaReserved` 0.0015 PROS | SPONSORED_EXECUTION_REVERTED |
| a-direct-willpay (boundary 4) | A | [0x56e4a061...aa14](https://atlantic.pharosscan.xyz/tx/0x56e4a06143803a2da5e27f88c30533aa64ba53f8cc5783f62fe2e71d88c9aa14) | 34763228 | 0x2 / 0x1 | A self-paid (29,950 gas); budget untouched | SELF_PAID_STANDARD_TX |

All five are `INCLUDED` receipts. No PREVIEW_ONLY, REJECTED_BEFORE_INCLUSION or INCONCLUSIVE_TIMEOUT step is used as evidence.

## Budgets (ChallengeSponsor remainingWei)
- A: 0.02 -> 0.0185 PROS (declines left it at 0.02; the approved revert reserved 0.0015 = 150,000 gas x 10 gwei, equal to the logged `QuotaReserved` to the wei).
- B: 0.01 -> 0.00946523 PROS (control reserved 0.000534770 = 53,477 gas x 10 gwei). Unchanged across A's kata 02 steps.
- C: 0 -> 0.

## Verdicts (all true)
- Kata 01: `cWasBlocked`, `aTamperBlocked`, `bControlClean`, `aBudgetIntact`, plus extra `cQuotaUnchanged`. Decline evidence is `receipt` for both.
- Kata 02: `revertChargedToPayer`, `quotaSpentOnRevert`, `directChargedToSender`, `directBudgetUntouched`, `bControlIntact`, `bBudgetIndependentOfA`, plus extra `reservationEqualsUpfront`.

## Customised vectors
- C spoof: `payerData = abi.encode(A, B, 1)` (names both funded wallets), instead of the stock `(A, 1)`.
- A tamper: unauthorised selector `transfer(address,uint256)` on ReferenceApp (preview: `WrongSelector`), instead of stock `value = 1`.
- Extra invariants: `cQuotaUnchanged` (kata 01), `reservationEqualsUpfront` (kata 02). Edits live in the kit's `challenges/` files.

## Files
- `challenge-01-isolation.json`: kata 01 run with quota before/after for A, B, C and full per-step forensics.
- `challenge-02-ledger-forensics.json`: kata 02 run (approved-then-revert, direct willPay, B independence).
- `b-control.json`: B's single clean control (reused by both katas, sent once).
- `boundary-summary.json`, `SUBMISSION_PROOF.md`: `./lab proof-pack` output (5 confirmed txs). The proof-pack scan is shallow, so a separate scan was run.
- `inspect/<hash>.json`: `./lab inspect` output per tx (type, gas, fee, sender delta, decoded payer logs).

## Honest limits
- The tool's `maxFeePerGas` was 10 gwei (kit sizer), under ChallengeSponsor's 20 gwei cap. Merit's own sponsor cap (2 gwei) is not exercised here.
- These are ChallengeSponsor boundaries, not Merit-sponsor evidence. The approved-then-revert quota charge is documented semantics, not a vulnerability.
- Evidence was scanned for the configured private keys and key variable names: none present. The 64-hex strings are tx hashes, topics and ABI words.
