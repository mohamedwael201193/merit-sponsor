# Merit

A sponsor policy for Pharos Atlantic native sponsored transactions (type `0x53`, chain `688689`).

Your paying customers' next transactions are free, funded by the fees they already paid. Bots that never pay are declined inside `willPay` and pay their own gas. No signer, no admin grants.

## Reproduce

```
forge test
```

Needs Foundry only. Solidity 0.8.24, EVM `paris`, no external libraries (no forge-std).

## Why the check has to be in `willPay`

An in-app limit runs in the app body. When it rejects a bot, the body reverts, but the sponsorship was already approved: the `willPay` writes are kept and the payer pays for the reverted call. Only a decision made inside `willPay` moves the cost of a rejected call onto the sender (a decline gives a failed receipt and the sender pays). Merit is the smallest on-chain channel that carries the app's own knowledge ("this address paid us") into `willPay`, with no off-chain signer.

## Policy summary

1. A tenant (any app owner) calls `registerApp(app, paidSelector, spendSelectors, perTxGasCap, perUserCap)` with a prepaid budget (`msg.value >= minPrepaid`). The budget becomes the app's first-try pool.
2. Inside its paid action, the app calls `sponsor.cashback{value: x}(user)`. The app picks the fraction. `MeritPass` sends half the fee.
3. `cashback` does three things in order:
   1. repays the user's outstanding first-try cost into the app's first-try pool;
   2. credits the user, up to `perUserCap`;
   3. sends any excess to the first-try pool.
4. `willPay` approves a call when it passes every gate (table below) and one of these holds:
   - the user's credit for that app covers `reserve = gasLimit * maxFeePerGas`; the credit is debited by exactly `reserve`;
   - it is the user's first try for that app, the selector is the app's `paidSelector`, and the pool covers `reserve`; the pool is debited, the amount is recorded as owed, and the user's first try is marked used.
5. Anything else is declined (`return false`, nothing written).

Because the cashback is a fraction of a fee the user paid, earning credit costs at least as much as the credit is worth. Creating many addresses to farm credit loses money. There are no strikes.

### Reason codes

`checkPayment(ctx)` returns `(bool ok, uint8 reason, uint256 reserve, uint8 source)`. Gates are evaluated in this order and the first failure is returned. `source`: 0 none, 1 credit, 2 first try.

| Code | Name | Meaning |
|---|---|---|
| 0 | `OK` | Approved |
| 1 | `SENDER_MISMATCH` | `ctx.sender != msg.sender` (`willPay` only; the view skips it) |
| 2 | `PAUSED` | Owner paused the sponsor |
| 3 | `WRONG_CHAIN` | `ctx.chainId != block.chainid` |
| 4 | `NOT_SINGLE_CALL` | `ctx.calls.length != 1` |
| 5 | `NOT_REGISTERED` | Target is not a registered app |
| 6 | `APP_INACTIVE` | Tenant admin switched the app off |
| 7 | `SELECTOR_NOT_ALLOWED` | Selector is neither the paid selector nor a spend selector (also short or empty calldata) |
| 8 | `VALUE_NOT_ZERO` | A spend selector carries value (the paid selector may carry value; the sender supplies it) |
| 9 | `GAS_LIMIT_TOO_HIGH` | `gasLimit` is 0 or above the tenant's `perTxGasCap` |
| 10 | `FEE_TOO_HIGH` | `maxFeePerGas` above the sponsor cap |
| 11 | `NO_CREDIT` | Credit below `reserve`, and the call is not the paid selector |
| 12 | `FIRST_TRY_USED` | Credit below `reserve`, paid selector, but this user already used the first try |
| 13 | `POOL_EMPTY` | First try is available, but the pool is below `reserve` |

`willPay` reads no time, no block number, and makes no external call.

### Parallelism

- Credit path: one storage write, to the slot of `(app, sender)`. Different users never share a slot.
- First-try path: that slot plus the app's pool slot (`firstTry[app]`). Tenants do not share slots with each other.
- There is no global counter. `cashback` writes the user's slot and, only when something goes to the pool, the app's pool slot.
- Everything else `willPay` reads (config, pause flag, selector kinds) is read-only.
- Events do not join the write set. `willPay` emits `Sponsored`.

### Gas cap: clients must sign `maxFeePerGas <= 2 gwei`

The sponsor cap is an immutable set at deployment (the demo uses 2 gwei) and is also the registry gas-price cap. A transaction with a higher `maxFeePerGas` is declined (`FEE_TOO_HIGH`) and the registry also rejects it before inclusion. The starter kit's gas sizer signs 10 gwei by default, so the client must be forced to `maxFeePerGas <= 2 gwei`. Also give the transaction a `gasLimit` high enough for `willPay` plus the app body (at least about 150k for the demo).

The reservation `gasLimit * maxFeePerGas` is taken from the user's credit up front and is never refunded to the credit. The registry settles `gasUsed * effectiveGasPrice` from the locked balance. The unused part stays in the vault. So credit is consumed faster than real gas is spent; a lower cap and a tight `gasLimit` reduce the gap.

## Contracts

- `src/MeritSponsor.sol`: the policy, tenant registry, cashback ledger, vault plumbing.
- `src/MeritPass.sol`: a small demo app. `buy()` takes `fee`, sends `fee / 2` to `cashback`, keeps the rest in its treasury (the app owner withdraws it). `use(n)` writes a counter, emits an event, and reverts for `n == 0`. `msg.sender` is the user; there is no router.
- `src/ISponsor.sol`: the kit's 8-field `PaymentContext` interface (selector `0x1e0cf379`) and registry interface.

Views: `creditOf(app, user)`, `userInfo(app, user)`, `appInfo(app)`, `firstTryPool(app)`, `selectorKind(app, selector)`, `vaultStatus()`, `checkPayment(ctx)`.

## Honest limits

**Custody.** All funds (prepaid budgets, cashback, overflow) sit in this contract and are locked into the SponsorRegistry through `lockPending()`, which anyone can call. The registry only supports a full-balance exit, so per-tenant balances are accounting entries inside this contract, not separate vaults. Nobody can withdraw a tenant's prepaid budget except through the owner's whole-vault exit (below). Prepaid funds are non-refundable by design. Credits and pools are not individually redeemable.

**Owner powers.** This is the complete list.

| Power | Limit |
|---|---|
| `setPaused(bool)` | Pause and unpause. While paused every call is declined. |
| `setVaultMaxGasPrice()` | One-shot; sets the registry gas cap to the immutable `maxFeeCap`. Must precede the first lock. The owner cannot choose another value. |
| `announceExit()`, `cancelExit()` | Announcing starts a 3-day timer and blocks new tenant registrations. Cancel is possible until the exit is requested. |
| `requestVaultExit()` | Only after the 3-day timer. Starts the registry's full exit. Sponsorship stops while the exit is pending. |
| `claimVaultExit()` | After the registry delay. Sends only the claimed amount to the owner. Idle, not-yet-locked balance is not swept. |
| `transferOwnership(address)` | Transfers all of the above. |

The owner cannot change any tenant's config, credit or pool, cannot mint credit, and cannot change the fee cap. The owner can still exit the entire vault after the timelock, which includes tenant prepaid funds. Tenants should treat prepaid funds as spent.

Tenant admin powers: `fundApp(app)` (anyone can add funds), and `setAppActive(app, bool)` for its own app. A tenant admin cannot withdraw. A deactivated app is declined, and its `cashback` reverts. Credits already issued stay until it is reactivated.

**Registration.** `registerApp` is open to any app owner, but the caller must be the app contract itself or the address its `owner()` returns (so nobody can register someone else's contract first). One registration per app address, permanent. An app needs an `owner()` view or must call `registerApp` itself.

**First-try pool.** Anyone with a fresh address can take one capped first try at the paid selector until the pool is empty, so bots can race the pool. Each address gets one call only, and it is capped by `perTxGasCap` and the fee cap. A first-try address that then buys has its first try repaid into the pool by the `cashback`, so each real purchase refills a slot. A first-try address that never buys leaves its cost owed and does not refill. Under a flood, the first `floor(pool / reserve)` addresses are served and the next one is declined with `POOL_EMPTY`, until a customer pays.

**Approved reverts.** `willPay` writes are kept when the target reverts. If an approved call reverts (for example `use(0)`), the user's credit has still been debited. A first-try call that reverts still counts as used and leaves its cost owed. There is no refund and there are no strikes.

**Cashback trust.** The app decides when and how much to pay through `cashback`. A tenant whose app pays out more than it collects is spending its own money only (the cashback value is sent with the call). The app's admin and code are the authority for credit in that app, and nothing else.

**Idle balance.** Cashback arrives as native balance and is only locked when someone calls `lockPending()`. Until then it does not count toward the registry water level. Spendable credit (`creditOf`) is accounting only; the sponsor can still decline a call the registry would reject (for example below the water level).

**Water level.** The registry requires a locked balance above (max transactions per block x per-transaction gas limit x gas-price cap) before it will sponsor anything. At a 10 gwei cap the kit notes about 200 PROS; the figure scales with the cap, so about 40 PROS at 2 gwei. Organizer funding through `registry.lockFor(sponsor)` is needed. The sponsor stays paused until that is in place.

**Not audited.** v1, written for a testnet. The tests below are all there is.

## Tests

`forge test` runs unit tests for every gate and reason code, earn then spend (credit drops by exactly the reserve), never-paid declines, first try exactly-K then `POOL_EMPTY`, first purchase repaying the first try, the flood-then-refill sequence, tenant isolation, rogue and unregistered `cashback`, decline-writes-nothing (zero SSTOREs), the per-user slot property, the timelocked exit, and fuzz tests that `checkPayment` matches `willPay`. Invariants check that credits plus pools never exceed the funds received and are backed by the real balance.

## Deploy

`scripts/deploy.mjs` (ethers 6) reads `PRIVATE_KEY_DEPLOYER` from `.env` (copy `.env.example`). Run `npm install && forge build && node scripts/deploy.mjs` for a dry run; add `--send` to broadcast. It deploys the sponsor, sets the registry cap, deploys `MeritPass`, registers it with a prepaid budget, and locks it. It leaves the sponsor paused. It refuses to run on any chain except 688689 and never prints the key.

After funding: `setPaused(false)` as the owner.
