# Merit client and evidence harness

Node >= 18, ESM, ethers 6. Tools to preview, size, send and audit type `0x53` sponsored transactions against `MeritSponsor`, and to re-verify every claim in the evidence files without any key.

```
npm install
npm test            # node:test, no extra dependencies
node bin/merit.mjs --help
```

## Status (read first)

The sponsor is not funded yet, so **no live run exists**. Everything below that touches the chain is implemented and unit-tested, and the katas are exercised end to end on a local anvil chain, but every `evidence/*.local.json` file says **NOT RUN LIVE**. `merit verify` reports those files as `SKIP`, never `PASS`. The live run is pending funding.

## Library (`src/`)

| Function | What it does |
|---|---|
| `preview(ctx, {rpc, sponsor})` | `MeritSponsor.checkPayment` via `eth_call` from the real sender. Returns `{ok, reason, reasonName, reserve, source: credit\|firstTry\|none}`. Class is always `PREVIEW_ONLY`. A failed call is a decline (`PREVIEW_ERROR`), never an approval. |
| `size(call, opts)` | Payer-aware `eth_estimateGas`, then the smallest safe `gasLimit` (estimate x 1.15, clamped to the tenant `perTxGasCap`) and `maxFeePerGas` (about 2 x base fee, clamped to the 2 gwei sponsor cap). Reports the reservation saved against what the kit sizer would sign (estimate x 1.20 at max(1 gwei, `eth_gasPrice`, base fee), which is 10 gwei on Atlantic and would be declined `FEE_TOO_HIGH`). If the payer-aware estimate fails it falls back to a plain estimate plus an assumed 40,000 gas willPay overhead and says so (`estimateSource: plain+overhead`, `verified: false`). |
| `guardedSend(signer, call, opts)` | chain check, pending-tx check, `size`, `preview` of exactly the signed fields. A decline is not broadcast unless `force === true`. Sending needs `broadcast === true` (strict). Builds the `0x53` tx with the kit encoder (`src/encoder.mjs`, copied from kit `lib/sponsored_tx.js` at HEAD 1f17005, Apache-2.0, attribution kept in the header). Refuses any `maxFeePerGas` above the cap even with `force`. Node rejections throw `MeritSendError` (`REJECTED_BEFORE_INCLUSION`). |
| `inspect(hash, {rpc, sponsor})` | Receipt type, status, `gasUsed x effectiveGasPrice`, payer, decoded `Sponsored`/`Cashback` events, sender balance at block-1 and block, credit and pool at both heights, and a check that no other tx touches the sender in that block. |
| `verifyEvidence(dir, {rpc})` | Keyless. Re-fetches each hash of `evidence/*.json` and compares every claimed number to the wei. |

Classes. Evidence: `SPONSORED_SUCCESS` (type 0x53, status 1, `Sponsored` event, sender delta = -value), `SPONSORED_REVERT` (approved, status 0, sender delta 0), `DECLINED_SENDER_PAID` (status 0, no approval, sender delta = -fee). Not evidence: `PREVIEW_ONLY`, `REJECTED_BEFORE_INCLUSION`, `INCONCLUSIVE_TIMEOUT`, `NOT_SPONSORED`, `OTHER_PAYER`, `HISTORY_UNAVAILABLE`, `UNRESOLVED_ATTRIBUTION`. Fee attribution never rests on vault deltas.

## CLI

```
merit preview  --from <0xaddr|A|B|C> --call use[:N]|buy|withdraw:<to>
merit send     --as C --call use [--force] [--broadcast]
merit inspect  <txHash>
merit verify   [dir] [--strict]
merit balances [--user <0xaddr|A|B|C>]
merit katas    [--local | --dry-run | --live --broadcast] [--only 1,2]
```

`send` is a dry run unless `--broadcast` is present. The kit's `lab` treats the mere presence of `--broadcast` as authorisation, so `--broadcast false` still sends there. Here `--broadcast`, `--force`, `--live` are presence-only flags and a value (`--broadcast false`, `--broadcast=false`) is a usage error (exit 2). `verify` loads no wallet. `--strict` makes it fail when no live evidence was verified.

Config: `MERIT_SPONSOR`, `MERIT_APP`, `MERIT_APP2`, `MERIT_APP_K1`, `MERIT_RPC_URL`, or `merit/deployments/atlantic-688689.json`. Keys come from `PRIVATE_KEY_A/B/C` in the environment or `MERIT_ENV_FILE` (default `../../cohort_102.env`) and are never printed or written; evidence writing refuses a document containing a configured key.

## Katas (`katas/`)

| # | Kata | Local anvil | Live |
|---|---|---|---|
| 1 | C never paid: preview `NO_CREDIT`, forced live send is declined and C pays | done | pending funding |
| 2 | Earn then spend: C self-paid `buy()`, sponsored `use(1)` approved, credit drops by exactly the reserve, sender delta 0 | done | pending funding |
| 3 | First try exactly-K (K=3 of N=6, `POOL_EMPTY`, `FIRST_TRY_USED`, repayment on purchase) | done | blocked: see below |
| 4 | Wrong selector, empty data, unregistered target, gas cap, 10 gwei fee, value on a spend selector: reason codes; two forced live declines | done | pending funding |
| 5 | `cashback` from an EOA and from an unregistered contract reverts with `NotRegisteredApp` | done | pending funding |
| 6 | Tenant isolation: app1 credit cannot pay at app2, app2 state unchanged, deactivating app2 leaves app1 | done | pending funding (needs `MERIT_APP2`) |

Modes: `--local` (default) starts anvil with chain id 688689, a mock registry and the real contract bytecode from `merit/out` (`forge build` first). anvil has no type `0x53`, so the sponsor decision is exercised by calling `willPay` directly from the sender as an ordinary tx. That tests the policy, not the node, and is labelled so in every file. `--dry-run` runs read-only previews on the configured chain. `--live --broadcast` sends real `0x53` txs, and refuses unless the sponsor is deployed, unpaused, above the water level (`merit balances` shows it) and the wallets are configured.

Files: `evidence/merit-NN-<slug>.json` for live runs, `.local.json` and `.dryrun.json` otherwise. A live file lists each tx with `claims` (numbers as strings) and is re-checked by `merit verify`. Wallet use in live mode: C for katas 1, 2 and 6, A for 4 and 5, A and C for 3. B is never used.

### Live caveats

- Kata 3 with only wallets A/B/C can show K=1 at most (A approved, C `POOL_EMPTY`). It needs a tenant app whose first-try pool equals exactly one reservation (`MERIT_APP_K1`), and the contract's minimum prepaid makes that awkward. Without it the kata is written as `BLOCKED`, not faked. The K=3 proof is local only.
- Live paths of the katas are implemented but have not run against a funded sponsor.
- The `size` willPay overhead fallback (40,000 gas) is an assumption, used only when the payer-aware estimate fails.
