# Merit

**A Pharos gas sponsor that never approves more gas than has been paid in for that user.**

Track 1: Custom willPay Policy Contract. Pharos Atlantic testnet (chain 688689); PROS here is a testnet token. [Live site](https://merit-sponsor.vercel.app) · [Submission proof](SUBMISSION_PROOF.md)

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

`npm run verify` takes about a minute. It ends with `23 PASS, 0 FAIL in 9 file(s)`.

**With your own wallet.** Any Atlantic testnet wallet with about 0.003 PROS works. Merit does not know it in advance.

```bash
export MERIT_TRY_KEY=0x...       # testnet key, read from the environment, never printed or stored
npm run try                      # dry run: shows the plan, sends nothing
npm run try -- --broadcast       # declined call, purchase, then the same call paid by Merit
```

## Evidence

**On chain, against Merit** (17 December 2026, three wallets: A, B and C)

| Check | Result | Transaction |
|---|---|---|
| C has never paid and calls `use(1)` | Declined, C pays | [0x4379…422e](https://atlantic.pharosscan.xyz/tx/0x4379f6708f4deb13601855dd6b0a97d46d6c91ea55447526923c9ae66f48422e) |
| A buys a pass for C | C gets 0.001 PROS of credit | [0xf865…3853](https://atlantic.pharosscan.xyz/tx/0xf8652d0074686b013239df0550b3134152c1e6657d3518cf6fd8355a505a3853) |
| C calls `use(1)` again | Sponsored, C's balance unchanged | [0xb1d9…6963](https://atlantic.pharosscan.xyz/tx/0xb1d97145e626822ad6a28fb02be0f252245fe8ef024385b04b2b1d476ea16963) |
| C reserves one unit of gas more than C's credit covers | Declined, C pays | [0xb70c…c796](https://atlantic.pharosscan.xyz/tx/0xb70c1b263e0ec01b0225158c20eb3bd31ea9af9acdddadc44528435eaf7ac796) |
| C reserves the most gas that fits the credit | Sponsored | [0x36f0…3821](https://atlantic.pharosscan.xyz/tx/0x36f0891a674dbcac9c8f8ed95e51004ea567d6ee29730bce25570cf4f65c3821) |
| An approved call reverts | Sponsor pays, from credit paid in for C | [0xe5d9…a2c2](https://atlantic.pharosscan.xyz/tx/0xe5d9a1e34bd2f8f07e0b78c5767c46c3281008f32c8761e6fde4baa9505fa2c2) |
| C has credit in MeritPass and calls a different app | Declined, credit untouched | [0xb01b…b3ac](https://atlantic.pharosscan.xyz/tx/0xb01b73f4e821504ca946d072d7f9de8206c4e2f8141beebec1e742238bbeb3ac) |
| A, with no credit, names C in `payerData` | Declined, C's credit untouched | [0x508b…5275](https://atlantic.pharosscan.xyz/tx/0x508bbb61a8a4b6ab8997c2382d45d1bd27c80ec48a74642bdb0ed3aadddb5275) |
| A and C send sponsored calls at the same time | Both sponsored, in one block | [0x52cc…a254](https://atlantic.pharosscan.xyz/tx/0x52cc918999d23159c52e73e11cefcd3e1b003b9788b203c11f5a8772c2eba254), [0x175f…e5c6](https://atlantic.pharosscan.xyz/tx/0x175fdc164c40064308bfcc4ea0bf0f1b1a726cadec0297c568b270a2e7bee5c6) |
| Control: B buys once and makes one clean call | Sponsored, B's balance unchanged | [0x2095…f54e](https://atlantic.pharosscan.xyz/tx/0x209537248c4fe7c183a9397ae63b7e50e3821f98d2fb01c869590ac80a68f54e) |
| A's one purchase covers six calls | Sixth call sponsored, seventh declined | [0x494d…8169](https://atlantic.pharosscan.xyz/tx/0x494d927b387f343abfb325b98c3acd4ac967d648e3d05f8bcdfb52c4d5338169), [0x4249…386c](https://atlantic.pharosscan.xyz/tx/0x4249cf945e9e51aed4ea1739d2ab517c1aa30a8f49e0c9eb687b5f53fde5386c) |
| C deploys a second app, a guestbook, and calls it before paying there | Declined, although C has credit in MeritPass | [0x7242…a14c](https://atlantic.pharosscan.xyz/tx/0x72422470743f56d47f93e57ad5d6901c048b104e12256c506db3a11e34e3a14c) |
| C pays to sign the guestbook, then edits its note | The edit is sponsored, C's balance unchanged | [0x9325…ea07](https://atlantic.pharosscan.xyz/tx/0x93251f748916cb3b62f0fae4c57871fe2003e733f00f34443f12a7628d76ea07) |

Across these runs, 12 calls were sponsored and 6 were declined. Apps forwarded 0.005 PROS of their customers' payments as credit, and approved reservations came to 0.002612878 PROS.

The organizers locked 45 PROS for Merit ([transaction](https://atlantic.pharosscan.xyz/tx/0x911132b9fdd4188d08f876977fd9f3581734a774bb72dca132db74e36db6b99a)). After the first eleven sponsored calls and one [`lockPending()`](https://atlantic.pharosscan.xyz/tx/0x68b0a1263775cc00b23eb9f605eb81511d874e47609766226d312c934344356f), at block 34833241, the locked balance was 45.003507582 PROS: the calls had cost the organizers nothing.

All three wallets belong to the author. This shows how the policy behaves; it is not user adoption. Every transaction with its blocks and credit: [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md). Raw records: [`evidence/merit/`](evidence/merit/).

**On chain, against the challenge's ChallengeSponsor**

| Check | Result | Transaction |
|---|---|---|
| Boundary 1: wallet C, with no budget, tries to name A as the budget holder | Declined, C pays | [0xc801…9355](https://atlantic.pharosscan.xyz/tx/0xc801fe6abcafeac2273dac7a9c40098c3f20566ea55016f21c27fbdcac829355) |
| Boundary 2: wallet A calls a function the sponsor does not allow | Declined, A pays | [0x77c2…593a](https://atlantic.pharosscan.xyz/tx/0x77c24f09343b487bf83cd3f3784b626d405bfc957682e0b08b00f7627a42593a) |
| Boundary 3: an approved call reverts | Sponsor pays, A's quota is still spent | [0x20d4…7bcc](https://atlantic.pharosscan.xyz/tx/0x20d429f34a8dc0c962211b43156a1730f1c345de766d734afb1984e82b477bcc) |
| Control: wallet B, clean call | Sponsored, B's balance unchanged | [0xcb7a…cde4](https://atlantic.pharosscan.xyz/tx/0xcb7a99fd6da140f1e48903fe04ff5ae921365c87dae315e67a409d250d96cde4) |

Details and raw files: [`evidence/kit/`](evidence/kit/).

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

The registry enforces the same 2 gwei cap, so the network refuses a transaction above it before inclusion. Reason 3 is a second guard.

## Add it to your app

```solidity
function buy() external payable {
    require(msg.value == FEE);
    // ... deliver what was bought ...
    try sponsor.cashback{value: FEE / 2}(msg.sender) {} catch {} // keep selling if cashback is closed
}
```

There is no registration: the calling contract is the app. The user then sends a type `0x53` transaction to the app with `payer` set to the sponsor and `maxFeePerGas` at or below 2 gwei. [`Guestbook`](src/examples/Guestbook.sol) is a complete example. An app can also credit someone other than the payer, as `buyFor(user)` does in [`MeritPass`](src/MeritPass.sol).

## Deployment

| Contract | Address | Source |
|---|---|---|
| `MeritSponsor` | [`0xB7c288651E6B1261D7b9Ec0Ba6f01986fe982Ae0`](https://atlantic.pharosscan.xyz/address/0xB7c288651E6B1261D7b9Ec0Ba6f01986fe982Ae0) | [exact match](https://repo.sourcify.dev/688689/0xB7c288651E6B1261D7b9Ec0Ba6f01986fe982Ae0) |
| `MeritPass` (demo app) | [`0x8f08264BdF9A999fC60424A2560D4d7192d64B55`](https://atlantic.pharosscan.xyz/address/0x8f08264BdF9A999fC60424A2560D4d7192d64B55) | [exact match](https://repo.sourcify.dev/688689/0x8f08264BdF9A999fC60424A2560D4d7192d64B55) |
| `Guestbook` (second app, deployed by wallet C) | [`0x61b5024F43Cb66f0e20b462419F2593cdDDacF0b`](https://atlantic.pharosscan.xyz/address/0x61b5024F43Cb66f0e20b462419F2593cdDDacF0b) | [exact match](https://repo.sourcify.dev/688689/0x61b5024F43Cb66f0e20b462419F2593cdDDacF0b) |

In the demo app a pass costs 0.002 PROS and half becomes gas credit, which covers six calls at an 80,000 gas limit and 2 gwei.

An earlier version is kept in [`deployments/v1-retired/`](deployments/v1-retired/). It gave each new address one sponsored first call. Review showed that a caller who never paid could use that call, make it revert, and leave the sponsor with the bill, so the feature was removed.

## Limits you should know

- **Credit is spent by reservation, not by gas used.** The contract cannot see the final gas cost. Unused reservation stays in the vault, so set a tight `gasLimit`.
- **An approved call that reverts still costs the user their credit.** The sponsor pays the gas, from money already paid in for that user.
- **The first payment is not sponsored** unless someone else pays for the user.
- **Cashback sits in the contract until someone calls `lockPending()`.** Anyone can. Until then, sponsored calls draw on the collateral.
- **Two addresses can close the sponsor: the deployer and `exitRecipient`.** One `announceExit()` stops all new cashback at once, has no time limit, and can be repeated. Existing credit keeps working until the withdrawal is requested, at least three days later. An app that calls `cashback` without `try`/`catch`, as `MeritPass` does, cannot sell during that time.
- **After a completed exit, unused credit has no money behind it.** The vault can only be paid to `exitRecipient`, fixed at deployment. On Atlantic that is the challenge's Event Treasury, `0xAD03fE9B8b61a5b8a840F092E993370e214cEC6B`. Do not lock new funds for a sponsor that has exited.
- **Those two addresses have no other power.** They cannot change the cap, edit credit, send the money anywhere except `exitRecipient`, or block one user or app.
- **The exit has been tested only locally,** not on chain.
- **Not audited.** Testnet only.

## Compared with the starter kit

The kit's sponsors hold a budget that an operator grants to each wallet. Merit has no grants: credit is created only by a payment, inside the app's own transaction. The `ISponsor` interface and the `0x53` encoder in `client/` come from the [starter kit](https://github.com/code-tsao/pharos-sponsored-tx-challenge-starter-kit) (`main` at `1f17005`); see [NOTICE](NOTICE).

## Layout

`src/` contracts · `test/` tests · `scripts/deploy.mjs` deployment (dry run by default) · `client/` command-line client · `web/` proof page · `evidence/` transaction records

Licensed under Apache-2.0. Pharos may merge this code into its examples with credit.
