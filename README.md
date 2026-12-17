# Merit

**A Pharos gas sponsor that never approves more gas than has been paid in for that user.**

Track 1, custom `willPay` policy contract. Pharos Atlantic testnet (chain 688689). PROS here is a testnet token.

Apps that cover gas usually protect themselves with limits inside the app. That is too late: the sponsor has already approved the transaction, so when the app reverts, [the sponsor still pays](https://atlantic.pharosscan.xyz/tx/0x20d429f34a8dc0c962211b43156a1730f1c345de766d734afb1984e82b477bcc). The decision has to happen in `willPay`, before the app runs, and `willPay` has to know who is a real customer.

Merit gives it that knowledge without a signing server or an allowlist:

1. **Pay.** A user pays the app. While handling the payment, the app forwards part of the fee to the sponsor: `sponsor.cashback{value: x}(user)`.
2. **Use.** That user's next calls to the app are sponsored, as long as their credit covers `gasLimit × maxFeePerGas`.
3. **Never paid.** `willPay` returns `false`. The app never runs, and the caller pays for the declined transaction.

Integrating an app takes one line in its payment function. There is nothing to register and nobody to ask.

## Try it

```bash
git clone https://github.com/mohamedwael201193/merit-sponsor && cd merit-sponsor
forge test                # policy tests, no external libraries
npm ci && npm run verify  # re-checks the on-chain evidence from the public RPC, no key needed
```

## The bound

> The sum of approved reservations never exceeds the sum of `cashback` payments.

The registry charges a sponsor at most the reservation, so whoever locks the registry's required minimum balance is providing collateral, not a budget to spend. Three invariants in [`test/Invariant.t.sol`](test/Invariant.t.sol) check this with random users and hostile apps, settling every approval at its worst-case cost:

- approved gas ≤ money paid in
- locked balance + cashback not yet locked ≥ the original collateral
- outstanding credit + approvals = payments, to the wei

## What it checks

`checkPayment(ctx)` previews the decision and returns one of these reasons.

| Code | Reason | Meaning |
|---|---|---|
| 0 | `OK` | Approved; the reservation is subtracted from the user's credit |
| 1 | `WRONG_CHAIN` | The context is for another chain |
| 2 | `NOT_SINGLE_CALL` | The transaction must contain exactly one call |
| 3 | `FEE_TOO_HIGH` | `maxFeePerGas` is above the sponsor's 2 gwei cap |
| 4 | `ZERO_RESERVATION` | Gas limit or fee is zero |
| 5 | `NOT_ENOUGH_CREDIT` | The user's credit for this app does not cover the reservation |

`willPay` also declines when the sender named in the context is not the caller. It reads no time and no block number and makes no external call. An approval writes one storage slot, specific to that user and app, so different users' transactions can run in parallel.

## Evidence

**On chain, against the challenge's ChallengeSponsor**

| Check | Result | Transaction |
|---|---|---|
| Boundary 1: wallet C, with no budget, tries to name A as the budget holder | Declined, C pays | [0xc801…9355](https://atlantic.pharosscan.xyz/tx/0xc801fe6abcafeac2273dac7a9c40098c3f20566ea55016f21c27fbdcac829355) |
| Boundary 2: wallet A calls a function the sponsor does not allow | Declined, A pays | [0x77c2…593a](https://atlantic.pharosscan.xyz/tx/0x77c24f09343b487bf83cd3f3784b626d405bfc957682e0b08b00f7627a42593a) |
| Boundary 3: an approved call reverts | Sponsor pays, A's quota is still spent | [0x20d4…7bcc](https://atlantic.pharosscan.xyz/tx/0x20d429f34a8dc0c962211b43156a1730f1c345de766d734afb1984e82b477bcc) |
| Control: wallet B, clean call | Sponsored, B's balance unchanged | [0xcb7a…cde4](https://atlantic.pharosscan.xyz/tx/0xcb7a99fd6da140f1e48903fe04ff5ae921365c87dae315e67a409d250d96cde4) |

Details and raw files: [`evidence/kit/`](evidence/kit/).

**On chain, against Merit: not run yet.** A sponsor needs a minimum balance locked in the registry before the network lets it pay, and Merit does not have one yet. Until then Merit's own behaviour is shown only by the tests.

## Deployment

| Contract | Address | Source |
|---|---|---|
| `MeritSponsor` | [`0xB7c288651E6B1261D7b9Ec0Ba6f01986fe982Ae0`](https://atlantic.pharosscan.xyz/address/0xB7c288651E6B1261D7b9Ec0Ba6f01986fe982Ae0) | [exact match](https://repo.sourcify.dev/688689/0xB7c288651E6B1261D7b9Ec0Ba6f01986fe982Ae0) |
| `MeritPass` (demo app) | [`0x8f08264BdF9A999fC60424A2560D4d7192d64B55`](https://atlantic.pharosscan.xyz/address/0x8f08264BdF9A999fC60424A2560D4d7192d64B55) | [exact match](https://repo.sourcify.dev/688689/0x8f08264BdF9A999fC60424A2560D4d7192d64B55) |

In the demo app a pass costs 0.002 PROS and half becomes gas credit, which covers six calls at an 80,000 gas limit and 2 gwei.

An earlier version is kept in [`deployments/v1-retired/`](deployments/v1-retired/). It gave each new address one sponsored first call. Review showed that a caller who never paid could use that call, make it revert, and leave the sponsor with the bill, so the feature was removed.

## Add it to your app

```solidity
function buy() external payable {
    require(msg.value == FEE);
    // ... deliver what was bought ...
    sponsor.cashback{value: FEE / 2}(msg.sender);
}
```

The user then sends a type `0x53` transaction to the app with `payer` set to the sponsor and `maxFeePerGas` at or below 2 gwei. The app can also credit someone other than the payer, which is how `buyFor(user)` in [`MeritPass`](src/MeritPass.sol) gives a wallet its first sponsored calls.

## Limits you should know

- **Credit is spent by reservation, not by gas used.** The contract cannot see the final gas cost. Unused reservation stays in the vault, so set a tight `gasLimit`.
- **An approved call that reverts still costs the user their credit.** The sponsor pays the gas, from money already paid in for that user.
- **The first payment is not sponsored** unless someone else pays for the user.
- **Cashback sits in the contract until someone calls `lockPending()`.** Anyone can. Until then, sponsored calls draw on the collateral.
- **A vault exit ends sponsorship for everyone, including users with credit left.** It takes a public announcement, a three-day wait, and the registry's own delay. The money can only go to `exitRecipient`, fixed at deployment. On Atlantic that is the challenge's Event Treasury, `0xAD03fE9B8b61a5b8a840F092E993370e214cEC6B`. While an exit is announced, `cashback` reverts, so an app that calls it directly cannot sell.
- **The deployer and `exitRecipient` can run that exit and have no other power.** Nobody can pause the sponsor, change the cap, or edit credit.
- **Not audited.** Testnet only.

## Compared with the starter kit

The kit's sponsors hold a budget that an operator grants to each wallet. Merit has no grants: credit is created only by a payment, inside the app's own transaction. The `ISponsor` interface and the `0x53` encoder in `client/` come from the [starter kit](https://github.com/code-tsao/pharos-sponsored-tx-challenge-starter-kit); see [NOTICE](NOTICE).

## Layout

`src/` contracts · `test/` tests · `scripts/deploy.mjs` deployment (dry run by default) · `client/` command-line client · `web/` proof page · `evidence/` transaction records

Licensed under Apache-2.0.
