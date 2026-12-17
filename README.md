<p align="center">
  <img src="docs/art/banner.svg" width="100%" alt="Merit, a gas sponsor for Pharos. It only sponsors gas that has already been paid for. A receipt shows a real transaction paid by Merit.">
</p>

<p align="center">
  <a href="https://merit-sponsor.vercel.app"><b>Live site</b></a> ·
  <a href="https://youtu.be/hRceLFU5EJY"><b>2-minute film</b></a> ·
  <a href="#try-it"><b>Try it</b></a> ·
  <a href="SUBMISSION_PROOF.md"><b>Submission proof</b></a> ·
  <a href="https://atlantic.pharosscan.xyz/address/0xB7c288651E6B1261D7b9Ec0Ba6f01986fe982Ae0"><b>Contract</b></a>
</p>

# Merit

**A Pharos gas sponsor that never approves more gas than has been paid in for that user.**

When a user pays an app, the app forwards part of the payment to Merit. That part becomes the user's gas credit. Their next calls are sponsored until the credit runs out. Someone who never paid is declined before the app runs.

Track 1, custom `willPay` policy. Everything here runs on the Pharos Atlantic testnet (chain 688689), and PROS here is a testnet token.

<a href="https://github.com/mohamedwael201193/merit-sponsor/actions/workflows/live-card.yml"><img src="https://raw.githubusercontent.com/mohamedwael201193/merit-sponsor/status/live.svg" width="100%" alt="Live status card: whether Merit is sponsoring, the locked balance, and how many recorded transactions match the chain. The card shows the block and time it was read."></a>

<sub>A scheduled job reads the chain about once an hour and redraws this card. The date on it is the time of the last reading.</sub>

## Contents

| Understand it | Check it | Use it |
|---|---|---|
| [The film](#the-film) | [Live site](https://merit-sponsor.vercel.app) | [Contract source](src/MeritSponsor.sol) |
| [The problem](#the-problem) | [Try it](#try-it) | [Add it to your app](#add-it-to-your-app) |
| [How it works](#how-it-works) | [Evidence](#evidence) | [Deployment](#deployment) |
| [The bound](#the-bound) | [What it refuses](#what-it-refuses) | [Limits you should know](#limits-you-should-know) |
| [What sets it apart](#what-sets-it-apart) | [The site](#the-site) | [Repository layout](#repository-layout) |

## The film

<a href="https://youtu.be/hRceLFU5EJY"><img src="docs/art/film.svg" width="100%" alt="Watch the two-minute Merit film on YouTube: a wallet is declined before paying, then Merit pays for its call after one payment."></a>

## The problem

Apps that cover gas usually protect themselves with limits inside the app. That is too late. The sponsor has already approved the transaction, so when the app reverts, [the sponsor still pays](https://atlantic.pharosscan.xyz/tx/0x20d429f34a8dc0c962211b43156a1730f1c345de766d734afb1984e82b477bcc).

The decision has to happen in `willPay`, before the app runs. And `willPay` has to know who is a real customer. Merit tells it with the one signal that costs money to fake: a payment.

## How it works

<img src="docs/art/how.svg" width="100%" alt="A user pays an app 0.002 PROS. The app keeps half and half becomes the user's gas credit. On the next call Merit compares the credit with gasLimit times maxFeePerGas. If the credit covers it, the app runs and Merit pays the gas. If not, the app never runs and the caller pays.">

The order of events inside one sponsored transaction:

<img src="docs/art/sequence.svg" width="100%" alt="The user sends a type 0x53 call naming MeritSponsor as payer. The node calls willPay. Covered: Merit subtracts the reservation and returns true, the node runs the app and charges Merit for the gas used. Not covered: Merit returns false, the app never runs, and the caller pays for the attempt.">

## Try it

| You have | Do this | You see |
|---|---|---|
| 1 minute | Open the [live site](https://merit-sponsor.vercel.app) | The same evidence, re-checked by your browser |
| 5 minutes | Run the commands below | 30 contract tests, then 24 transactions compared with the chain |
| A testnet wallet | `npm run try` | Merit declines you, you pay once, then Merit pays for you |

**1. Run the tests and check the evidence.** No key needed. You need [Foundry](https://getfoundry.sh) and Node.js 22.

```bash
git clone https://github.com/mohamedwael201193/merit-sponsor && cd merit-sponsor
forge test
npm ci && npm run verify
```

`npm run verify` takes about a minute and ends with `24 PASS, 0 FAIL in 10 file(s)`.

**2. Use your own wallet.** Any Atlantic testnet wallet with about 0.003 PROS works. Merit does not know it in advance.

```bash
export MERIT_TRY_KEY=0x...       # testnet key, read from the environment, never printed or stored
npm run try                      # dry run: shows the plan, sends nothing
npm run try -- --broadcast       # sends the three calls
```

<img src="docs/art/try.svg" width="100%" alt="Saved output of npm run try. Step 1, a call before paying, is declined and the sender pays. Step 2 buys a pass. Step 3, the call after paying, is sponsored and the balance change is zero.">

## Evidence

On 17 December 2026 three wallets, A, B and C, ran these checks against Merit: 13 calls were sponsored and 6 were declined.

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
| A sends one call with the client's own sizing | Sponsored, reserving 0.0000615021 PROS instead of 0.00016 | [0x158a…95bf](https://atlantic.pharosscan.xyz/tx/0x158a44ceaa2be836efdaa85305b315de4c7ac49256a0a6070f879b9828c595bf) |

All three wallets belong to the author. This shows how the policy behaves; it is not user adoption. Every transaction with its blocks and credit is in [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md), and the raw records are in [`evidence/merit/`](evidence/merit/).

<details>
<summary><b>The same boundaries against the challenge's own ChallengeSponsor</b> (4 transactions)</summary>

| Check | Result | Transaction |
|---|---|---|
| Boundary 1: wallet C, with no budget, tries to name A as the budget holder | Declined, C pays | [0xc801…9355](https://atlantic.pharosscan.xyz/tx/0xc801fe6abcafeac2273dac7a9c40098c3f20566ea55016f21c27fbdcac829355) |
| Boundary 2: wallet A calls a function the sponsor does not allow | Declined, A pays | [0x77c2…593a](https://atlantic.pharosscan.xyz/tx/0x77c24f09343b487bf83cd3f3784b626d405bfc957682e0b08b00f7627a42593a) |
| Boundary 3: an approved call reverts | Sponsor pays, A's quota is still spent | [0x20d4…7bcc](https://atlantic.pharosscan.xyz/tx/0x20d429f34a8dc0c962211b43156a1730f1c345de766d734afb1984e82b477bcc) |
| Control: wallet B, clean call | Sponsored, B's balance unchanged | [0xcb7a…cde4](https://atlantic.pharosscan.xyz/tx/0xcb7a99fd6da140f1e48903fe04ff5ae921365c87dae315e67a409d250d96cde4) |

Details and raw files: [`evidence/kit/`](evidence/kit/).

</details>

## What it refuses

<img src="docs/art/declines.svg" width="100%" alt="Six declined calls: never paid; one gas unit more than the credit covers; a different app; naming someone else's credit; credit used up; a new app that was not paid yet. Each shows the credit, the amount needed and the transaction.">

`checkPayment(ctx)` previews the decision and returns one of these reasons.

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

## The bound

> The sum of approved reservations never exceeds the sum of `cashback` payments.

<img src="docs/art/bound.svg" width="100%" alt="Running totals over the 24 recorded transactions. Credit paid in by apps reaches 0.005 PROS and approved gas reaches 0.0026743801 PROS. The approved line never passes the paid line.">

The registry charges a sponsor at most the reservation. So whoever locks the registry's required minimum balance is providing collateral, not a budget to spend.

The organizers locked 45 PROS for Merit ([transaction](https://atlantic.pharosscan.xyz/tx/0x911132b9fdd4188d08f876977fd9f3581734a774bb72dca132db74e36db6b99a)). After the first eleven sponsored calls and one [`lockPending()`](https://atlantic.pharosscan.xyz/tx/0x68b0a1263775cc00b23eb9f605eb81511d874e47609766226d312c934344356f), at block 34833241, the locked balance was 45.003507582 PROS. Those calls had cost the organizers nothing.

Three invariants in [`test/Invariant.t.sol`](test/Invariant.t.sol) check the bound with random users and hostile apps, settling every approval at its worst-case cost:

- approved gas ≤ money paid in
- locked balance + cashback not yet locked ≥ the original collateral
- outstanding credit + approvals = payments, to the wei

## What sets it apart

| Merit | Check it here |
|---|---|
| **No signing server and no allowlist.** The policy needs only its own storage. | [`willPay` in `MeritSponsor.sol`](src/MeritSponsor.sol) |
| **No registration.** Any contract that calls `cashback` is an app. A second app, deployed from another wallet, worked at once. | [0x9325…ea07](https://atlantic.pharosscan.xyz/tx/0x93251f748916cb3b62f0fae4c57871fe2003e733f00f34443f12a7628d76ea07) |
| **Fake accounts gain nothing.** A new address has no credit until someone pays for it. | [0x4379…422e](https://atlantic.pharosscan.xyz/tx/0x4379f6708f4deb13601855dd6b0a97d46d6c91ea55447526923c9ae66f48422e) |
| **A revert cannot drain the sponsor.** The gas was already paid in for that user. | [0xe5d9…a2c2](https://atlantic.pharosscan.xyz/tx/0xe5d9a1e34bd2f8f07e0b78c5767c46c3281008f32c8761e6fde4baa9505fa2c2) |
| **The limit is exact.** One unit of gas over is declined, and the largest amount that fits is paid. | [0xb70c…c796](https://atlantic.pharosscan.xyz/tx/0xb70c1b263e0ec01b0225158c20eb3bd31ea9af9acdddadc44528435eaf7ac796), [0x36f0…3821](https://atlantic.pharosscan.xyz/tx/0x36f0891a674dbcac9c8f8ed95e51004ea567d6ee29730bce25570cf4f65c3821) |
| **Users do not block each other.** Each approval writes one slot of its own, so sponsored calls can share a block. | [0x52cc…a254](https://atlantic.pharosscan.xyz/tx/0x52cc918999d23159c52e73e11cefcd3e1b003b9788b203c11f5a8772c2eba254), [0x175f…e5c6](https://atlantic.pharosscan.xyz/tx/0x175fdc164c40064308bfcc4ea0bf0f1b1a726cadec0297c568b270a2e7bee5c6) |

**Compared with the starter kit:** the kit's sponsors hold a budget that an operator grants to each wallet. Merit has no grants. Credit is created only by a payment, inside the app's own transaction.

## Add it to your app

```solidity
function buy() external payable {
    require(msg.value == FEE);
    // ... deliver what was bought ...
    try sponsor.cashback{value: FEE / 2}(msg.sender) {} catch {} // keep selling if cashback is closed
}
```

There is no registration: the calling contract is the app. The user then sends a type `0x53` transaction to the app with `payer` set to the sponsor and `maxFeePerGas` at or below 2 gwei. [`Guestbook`](src/examples/Guestbook.sol) is a complete example. An app can also credit someone other than the payer, as `buyFor(user)` does in [`MeritPass`](src/MeritPass.sol).

### Make the credit last

Credit is spent by reservation, so a tight `gasLimit` and `maxFeePerGas` matter. The command-line client sizes both for you.

<img src="docs/art/sizing.svg" width="100%" alt="The same 0.001 PROS of credit covers 6 calls at a fixed 80,000 gas and 2 gwei, and 16 calls at the 55,911 gas and 1.1 gwei that Merit's client picks. A new user should expect about 15.">

The trade-off: if the base fee rises above `maxFeePerGas`, the transaction waits. On Atlantic the base fee was 1 gwei in every block we sampled over the last month. `merit send --max-fee-gwei` sets your own limit, up to 2.

## The site

[merit-sponsor.vercel.app](https://merit-sponsor.vercel.app) reads the public RPC from your browser. No server of ours is involved.

| | |
|---|---|
| <img src="docs/screens/site-home.png" alt="Home page with a receipt printed from the RPC"> | <img src="docs/screens/site-live.png" alt="Live state: locked balance, fee cap and cashback waiting to be locked"> |
| A receipt read from the chain | The sponsor's live state |
| <img src="docs/screens/site-check.png" alt="Address checker showing credit, calls covered and the decision"> | <img src="docs/screens/site-evidence.png" alt="Evidence receipts, 24 of 24 pass"> |
| Check any address | Every recorded transaction, re-checked |

<sub>Captured from the live site on 17 December 2026.</sub>

## Deployment

| Contract | Address | Source |
|---|---|---|
| `MeritSponsor` | [`0xB7c288651E6B1261D7b9Ec0Ba6f01986fe982Ae0`](https://atlantic.pharosscan.xyz/address/0xB7c288651E6B1261D7b9Ec0Ba6f01986fe982Ae0) | [exact match](https://repo.sourcify.dev/688689/0xB7c288651E6B1261D7b9Ec0Ba6f01986fe982Ae0) |
| `MeritPass` (demo app) | [`0x8f08264BdF9A999fC60424A2560D4d7192d64B55`](https://atlantic.pharosscan.xyz/address/0x8f08264BdF9A999fC60424A2560D4d7192d64B55) | [exact match](https://repo.sourcify.dev/688689/0x8f08264BdF9A999fC60424A2560D4d7192d64B55) |
| `Guestbook` (second app, deployed by wallet C) | [`0x61b5024F43Cb66f0e20b462419F2593cdDDacF0b`](https://atlantic.pharosscan.xyz/address/0x61b5024F43Cb66f0e20b462419F2593cdDDacF0b) | [exact match](https://repo.sourcify.dev/688689/0x61b5024F43Cb66f0e20b462419F2593cdDDacF0b) |

In the demo app a pass costs 0.002 PROS and half of it becomes gas credit.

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

## Repository layout

| Path | What is there |
|---|---|
| [`src/`](src/) | `MeritSponsor`, the demo app `MeritPass`, and the example app `Guestbook` |
| [`test/`](test/) | 30 Foundry tests, including the invariants |
| [`client/`](client/) | Command-line client and the ten live checks, with 68 tests |
| [`web/`](web/) | The live site |
| [`evidence/`](evidence/) | Transaction records |
| [`scripts/`](scripts/) | Deployment (dry run by default), submission proof, live card |
| [`docs/art/`](docs/art/) | The pictures above. `npm run art` redraws them from the evidence files |

The `ISponsor` interface and the `0x53` encoder in `client/` come from the [starter kit](https://github.com/code-tsao/pharos-sponsored-tx-challenge-starter-kit) (`main` at `1f17005`); see [NOTICE](NOTICE).

Licensed under Apache-2.0. Pharos may merge this code into its examples with credit.
