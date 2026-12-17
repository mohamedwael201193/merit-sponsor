# Merit client and evidence harness

Node >= 20.11, ESM, ethers 6. Tools to preview, size, send and audit type `0x53` sponsored transactions against `MeritSponsor`, and to re-check every claim in the evidence files without any key.

```
npm ci                       # in client/ (or `npm ci` in the repo root: `npm run verify` only needs the root install)
npm test                     # node:test, 68 tests
node bin/merit.mjs --help
```

From a fresh clone, with no environment variables and no keys, these work: `merit verify`, `merit inspect`, `merit preview`, `merit balances`, `merit katas --dry-run`. Only `merit try`, `merit send` and `merit katas --live --broadcast` need a key. `merit katas --local` needs `forge build` and `anvil` (Foundry).

Addresses come from the committed [`deployments/atlantic.json`](../deployments/atlantic.json) (`contracts.MeritSponsor.address`, `contracts.MeritPass.address`). `MERIT_SPONSOR`, `MERIT_APP`, `MERIT_RPC_URL` and `MERIT_DEPLOYMENTS` override them. The wallet slots A, B and C resolve to their public addresses in [`evidence/kit/`](../evidence/kit/) when no key is configured.

## Status

The live program ran on 17 December 2026. Its ten evidence files are in [`evidence/merit/`](../evidence/merit/), and `merit verify` re-checks every transaction in them. The five transactions in `evidence/kit/` were paid by the starter kit's ChallengeSponsor, so they prove nothing about Merit; `merit verify` checks them separately.

To see Merit pay for a call from your own wallet, use `merit try`. `merit katas --live --broadcast` skips every recorded kata, so in this repository it has nothing left to run.

## Commands

```
merit verify   [dir] [--strict]
merit try      [--broadcast]
merit inspect  <txHash>
merit preview  --from <0xaddr|A|B|C> --call use[:N]|buy|buyFor:<address>
merit send     --as <A|B|C> --call ... [--force] [--broadcast]
merit balances [--user <0xaddr|A|B|C>]
merit katas    [--local | --dry-run | --live --broadcast] [--only 1,2]
```

- `verify` (also `npm run verify` in the repo root) re-checks the 5 kit transactions: type, status, payer, `gasUsed x effectiveGasPrice`, sender balance change, the `QuotaReserved` amount, and the sponsor's `remainingBudgetWei` before and after at the stated blocks. A field the RPC cannot answer prints `not checked` (never `PASS`); `--strict` makes that fail too. Any mismatch exits 1. It then verifies `evidence/merit/*.json`: the sponsor is pinned to `deployments/atlantic.json`, every claim must be present, and the decision is re-derived from chain data (type, payer, status, fee, sender balance at block-1 and block, the `Sponsored` event, credit at both blocks). A file naming another sponsor, a missing claim, a reused hash, or a 0x53 transaction marked `context` fails.
- `try` needs `MERIT_TRY_KEY` (a testnet key, read from the environment, never printed or stored) and about 0.003 PROS. It sends one call that should be declined, buys a pass, and sends the call again for Merit to pay. If the wallet already has credit it sends one sponsored call. It is a dry run unless `--broadcast` is present.
- `inspect` says who paid and what the receipt proves. A ChallengeSponsor receipt is labelled as that sponsor's evidence, not Merit's.
- `preview` calls `checkPayment`. `buy` and `buyFor` read the price from `fee()` unless `--value` is given. When sizing is refused (no credit) it still shows the decision for fixed fields and says so.
- `send` is a dry run unless `--broadcast` is present. `--broadcast`, `--force`, `--live` take no value; `--broadcast false` is a usage error (exit 2). A preview decline is not sent without `--force`. `maxFeePerGas` above the 2 gwei cap is refused even with `--force`. A JSON-RPC error reply is `REJECTED_BEFORE_INCLUSION`. A timeout or network error is looked up by the locally computed hash and reported `INCONCLUSIVE_TIMEOUT` if not found; nothing is ever resent automatically.

Sizing (`src/size.mjs`): the estimate is made with `payer` set and a gas cap of `min(credit / maxFee, 1,000,000)`, then multiplied by 1.05 and clamped to what the credit can reserve. `maxFeePerGas` is the current base fee times 1.1, at most 2 gwei. Both margins are small because credit is spent by reservation. If the base fee rises above `maxFeePerGas`, the transaction waits. If the estimate fails, sizing says so and no gas value is guessed.

Classes. Evidence: `SPONSORED_SUCCESS`, `SPONSORED_REVERT` (approved, status 0, payer paid, credit still spent), `DECLINED_SENDER_PAID` (status 0, no approval, credit unchanged, sender paid the fee). Not evidence: `PREVIEW_ONLY`, `REJECTED_BEFORE_INCLUSION`, `INCONCLUSIVE_TIMEOUT`, `NOT_SPONSORED`, `OTHER_PAYER`, `HISTORY_UNAVAILABLE`, `UNRESOLVED_ATTRIBUTION`. Fee attribution never rests on vault deltas.

## Katas

`merit katas --live --broadcast` runs these in order, one evidence file each, and stops at the first unexpected result:

| # | Kata |
|---|---|
| 1 | Flip: C's `use(1)` is declined and C pays. A calls `buyFor(C)`. The same call is sponsored, C's balance changes by exactly 0 and credit falls by exactly the reservation. |
| 2 | Exact credit boundary: a reservation of credit + 1 unit of gas is declined; the largest reservation that fits is approved. |
| 3 | Revert: an approved `buy()` with value 0 reverts; the payer pays, C pays nothing, the credit is still spent. |
| 4 | Isolation: with credit on MeritPass, C's call to the kit's ReferenceApp is declined. |
| 5 | Spoof: A names C in `payerData` and is declined; C's credit is untouched. |
| 6 | Parallel: C and A send sponsored calls in one batched JSON-RPC request. Blocks are reported, not asserted. |
| 7 | Control: B buys for itself once, then one clean `use(1)`. B is used for nothing else. |
| 8 | Running out: A's single purchase covers exactly six calls at 80,000 gas and 2 gwei, and the seventh is declined. Then, over the whole program: approved reservations <= cashback paid in; credit + approved = paid in to the wei; locked + unlocked balance >= the starting collateral. |
| 9 | Second app: C deploys a Guestbook that was never registered. C's call there is declined although C has credit in MeritPass. C pays to sign, and its next call there is sponsored. |
| 10 | Sizing: A sends one call with the client's default sizing. Its reservation is small enough for one purchase to cover at least 15 calls. |

Live runs print a cost plan (upper bounds per wallet) and refuse if the wallets cannot cover it or the sponsor is not funded above the registry water level. Files go to `evidence/merit/NN-slug.json` and are never overwritten. A rerun skips recorded steps. A step that was started but not recorded leaves `.pending-NN-slug`; the run refuses to repeat it until you have checked its transactions and deleted the marker. Errors go to `evidence/merit/errors/`.

`--local` runs the same sequence on anvil with the real contract bytecode: sponsor decisions are exercised by calling `willPay` from the sender as an ordinary transaction (anvil has no type `0x53`), so it tests the policy, not the node; checks that need a 0x53 receipt are recorded as "not run live". `--dry-run` previews on the live RPC, for an address nobody has paid for, and sends nothing. Both write to `client/evidence-local/` (gitignored) and never touch committed files.

## Tests

`npm test` runs offline. The local kata test starts an `anvil` process; each step has a 60-second limit, and `anvil` is stopped on any failure.

## Layout

`src/` library (`inspect`, `kit`, `evidence`, `send`, `size`, `preview`, `config`) · `bin/merit.mjs` CLI · `katas/` the ten katas and the runner · `test/` · `src/encoder.mjs` is the kit's 0x53 encoder, copied at kit commit `1f17005` (Apache-2.0, notice kept; see [NOTICE](../NOTICE)).
