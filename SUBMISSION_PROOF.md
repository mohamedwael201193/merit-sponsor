# Submission proof

Merit, Track 1: Custom willPay Policy Contract. Pharos Atlantic testnet, chain 688689.

- MeritSponsor: `0xB7c288651E6B1261D7b9Ec0Ba6f01986fe982Ae0`
- MeritPass (demo app): `0x8f08264BdF9A999fC60424A2560D4d7192d64B55`
- Guestbook (second app, deployed by C, never registered): `0x61b5024F43Cb66f0e20b462419F2593cdDDacF0b`
- Wallets: A `0xaD0BDb1B2bf010593eFd064b3530Ff09571a5cD9`, B `0x64BEB7681375973d67914B7c157Ff52DA37e4da4` (control only), C `0xA4A5a089cC9992694C6f635762fCa79243F7F29F`

## Boundaries and control

Amounts are in PROS. "Credit" is the sender's credit for the app being called, read at the two blocks shown. "Sender change" is the sender's balance change between the same two blocks; for purchases it includes the 0.002 PROS fee.

| Run | What happened | Type | Status | Decision | Gas paid by | Gas fee | Sender change | Credit before → after | Blocks | Transaction |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | C has never paid and calls `use(1)` | 0x53 | 0x0 | Declined | Sender | 0.000025495 | -0.000025495 | 0.0 → 0.0 | 34832883 → 34832884 | [0x4379f6…422e](https://atlantic.pharosscan.xyz/tx/0x4379f6708f4deb13601855dd6b0a97d46d6c91ea55447526923c9ae66f48422e) |
| 1 | A buys a pass for C (self-paid) | 0x2 | 0x1 | Not sponsored | Sender | 0.000082989 | -0.002082989 | - | 34832890 → 34832891 | [0xf8652d…3853](https://atlantic.pharosscan.xyz/tx/0xf8652d0074686b013239df0550b3134152c1e6657d3518cf6fd8355a505a3853) |
| 1 | C calls `use(1)` again | 0x53 | 0x1 | Approved, ran | Merit | 0.000058491 | 0.0 | 0.001 → 0.000829594 | 34832901 → 34832902 | [0xb1d971…6963](https://atlantic.pharosscan.xyz/tx/0xb1d97145e626822ad6a28fb02be0f252245fe8ef024385b04b2b1d476ea16963) |
| 2 | C reserves one unit of gas more than its credit covers | 0x53 | 0x0 | Declined | Sender | 0.000025495 | -0.000025495 | 0.000829594 → 0.000829594 | 34832912 → 34832913 | [0xb70c1b…c796](https://atlantic.pharosscan.xyz/tx/0xb70c1b263e0ec01b0225158c20eb3bd31ea9af9acdddadc44528435eaf7ac796) |
| 2 | C reserves the most gas its credit covers | 0x53 | 0x1 | Approved, ran | Merit | 0.000036591 | 0.0 | 0.000829594 → 0.0 | 34832921 → 34832922 | [0x36f089…3821](https://atlantic.pharosscan.xyz/tx/0x36f0891a674dbcac9c8f8ed95e51004ea567d6ee29730bce25570cf4f65c3821) |
| 3 | A buys a second pass for C (self-paid) | 0x2 | 0x1 | Not sponsored | Sender | 0.000065889 | -0.002065889 | - | 34832930 → 34832931 | [0x507fbe…ddad](https://atlantic.pharosscan.xyz/tx/0x507fbe7236610bbefb71232268faaf07fd329ca16c4efa5a3b60eebe813eddad) |
| 3 | C's approved call reverts | 0x53 | 0x0 | Approved, reverted | Merit | 0.000032008 | 0.0 | 0.001 → 0.0008 | 34832942 → 34832943 | [0xe5d9a1…a2c2](https://atlantic.pharosscan.xyz/tx/0xe5d9a1e34bd2f8f07e0b78c5767c46c3281008f32c8761e6fde4baa9505fa2c2) |
| 4 | C calls an app where it has no credit | 0x53 | 0x0 | Declined | Sender | 0.000025495 | -0.000025495 | 0.0 → 0.0 | 34832952 → 34832953 | [0xb01b73…b3ac](https://atlantic.pharosscan.xyz/tx/0xb01b73f4e821504ca946d072d7f9de8206c4e2f8141beebec1e742238bbeb3ac) |
| 5 | A, with no credit, names C in `payerData` | 0x53 | 0x0 | Declined | Sender | 0.000025863 | -0.000025863 | 0.0 → 0.0 | 34832963 → 34832964 | [0x508bbb…5275](https://atlantic.pharosscan.xyz/tx/0x508bbb61a8a4b6ab8997c2382d45d1bd27c80ec48a74642bdb0ed3aadddb5275) |
| 6 | A buys a pass (self-paid) | 0x2 | 0x1 | Not sponsored | Sender | 0.000082989 | -0.002082989 | - | 34832974 → 34832975 | [0xb2c46a…f43c](https://atlantic.pharosscan.xyz/tx/0xb2c46a1d340d3f07b07f4f00343b2d0896a9be9f7535bc428bc6b42e9b1af43c) |
| 6 | C, sent in the same batch as A | 0x53 | 0x1 | Approved, ran | Merit | 0.000041391 | 0.0 | 0.0008 → 0.000677528 | 34832995 → 34832996 | [0x175fdc…e5c6](https://atlantic.pharosscan.xyz/tx/0x175fdc164c40064308bfcc4ea0bf0f1b1a726cadec0297c568b270a2e7bee5c6) |
| 6 | A, sent in the same batch as C (A's call 1 from one purchase) | 0x53 | 0x1 | Approved, ran | Merit | 0.000058491 | 0.0 | 0.001 → 0.00084 | 34832995 → 34832996 | [0x52cc91…a254](https://atlantic.pharosscan.xyz/tx/0x52cc918999d23159c52e73e11cefcd3e1b003b9788b203c11f5a8772c2eba254) |
| 7 | B buys a pass (self-paid) | 0x2 | 0x1 | Not sponsored | Sender | 0.000082443 | -0.002082443 | - | 34833011 → 34833012 | [0x83a28c…ef97](https://atlantic.pharosscan.xyz/tx/0x83a28cd0ae86cdfb02e392a597a0e310169926331ba162e8e02de8caebafef97) |
| 7 | **Control:** B makes one clean call | 0x53 | 0x1 | Approved, ran | Merit | 0.000058491 | 0.0 | 0.001 → 0.000829594 | 34833022 → 34833023 | [0x209537…f54e](https://atlantic.pharosscan.xyz/tx/0x209537248c4fe7c183a9397ae63b7e50e3821f98d2fb01c869590ac80a68f54e) |
| 8 | A's call 2 from one purchase | 0x53 | 0x1 | Approved, ran | Merit | 0.000041391 | 0.0 | 0.00084 → 0.00068 | 34833033 → 34833034 | [0x642cea…3ac4](https://atlantic.pharosscan.xyz/tx/0x642ceaad3013398abf1a489fd185e01773279bc8d8148a810becfc1e76723ac4) |
| 8 | A's call 3 from one purchase | 0x53 | 0x1 | Approved, ran | Merit | 0.000041391 | 0.0 | 0.00068 → 0.00052 | 34833042 → 34833043 | [0xa3d010…dfb3](https://atlantic.pharosscan.xyz/tx/0xa3d010c19216045ed87efc977278f8f1cc1e444e453f2a16c352f52b7bf1dfb3) |
| 8 | A's call 4 from one purchase | 0x53 | 0x1 | Approved, ran | Merit | 0.000041391 | 0.0 | 0.00052 → 0.00036 | 34833051 → 34833052 | [0x4a4004…9130](https://atlantic.pharosscan.xyz/tx/0x4a4004cda9b747fc9b274a57038e27c05c1812411ec70d224a9ea93092639130) |
| 8 | A's call 5 from one purchase | 0x53 | 0x1 | Approved, ran | Merit | 0.000041391 | 0.0 | 0.00036 → 0.0002 | 34833060 → 34833061 | [0x8bebc6…ba65](https://atlantic.pharosscan.xyz/tx/0x8bebc6bb342eb3c22fa542729eb99eed840d12c880e9b86aadeb9a717f72ba65) |
| 8 | A's call 6 from one purchase | 0x53 | 0x1 | Approved, ran | Merit | 0.000041391 | 0.0 | 0.0002 → 0.00004 | 34833071 → 34833072 | [0x494d92…8169](https://atlantic.pharosscan.xyz/tx/0x494d927b387f343abfb325b98c3acd4ac967d648e3d05f8bcdfb52c4d5338169) |
| 8 | A's call 7 from one purchase | 0x53 | 0x0 | Declined | Sender | 0.000025495 | -0.000025495 | 0.00004 → 0.00004 | 34833085 → 34833086 | [0x4249cf…386c](https://atlantic.pharosscan.xyz/tx/0x4249cf945e9e51aed4ea1739d2ab517c1aa30a8f49e0c9eb687b5f53fde5386c) |
| 9 | C calls `edit` on the guestbook before paying there; its MeritPass credit does not count | 0x53 | 0x0 | Declined | Sender | 0.000025835 | -0.000025835 | 0.0 → 0.0 | 34834410 → 34834411 | [0x724224…a14c](https://atlantic.pharosscan.xyz/tx/0x72422470743f56d47f93e57ad5d6901c048b104e12256c506db3a11e34e3a14c) |
| 9 | C pays to sign the guestbook (self-paid) | 0x2 | 0x1 | Not sponsored | Sender | 0.000105904 | -0.002105904 | - | 34834419 → 34834420 | [0xa6e987…68f0](https://atlantic.pharosscan.xyz/tx/0xa6e98795b6a2cce24b704c9fe7204cfc5af7ca13fb6ea317aa76bb319dd968f0) |
| 9 | C edits its note in the guestbook | 0x53 | 0x1 | Approved, ran | Merit | 0.00004252 | 0.0 | 0.001 → 0.00084 | 34834427 → 34834428 | [0x93251f…ea07](https://atlantic.pharosscan.xyz/tx/0x93251f748916cb3b62f0fae4c57871fe2003e733f00f34443f12a7628d76ea07) |
| 0 | A calls `use(1)` with the client's default sizing (55,911 gas at 1.1 gwei) | 0x53 | 0x1 | Approved, ran | Merit | 0.000041391 | 0.0 | 0.00088 → 0.0008184979 | 34835458 → 34835459 | [0x158a44…95bf](https://atlantic.pharosscan.xyz/tx/0x158a44ceaa2be836efdaa85305b315de4c7ac49256a0a6070f879b9828c595bf) |

**Totals:** 13 sponsored, 6 declined. Apps forwarded 0.005 PROS as credit; approved reservations 0.0026743801 PROS; gas the sponsor paid 0.000576329 PROS.

## Check it without a key

```bash
npm ci
npm run verify
```

This fetches every transaction again and recomputes the payer, the fee, the sender's balance change and the credit at both blocks. It exits with an error if any recorded transaction value (the `claims` in each file) differs from the chain.

Policy tests: `forge test`.

## Starter-kit baseline

The kit's own exercises, run against the challenge's ChallengeSponsor (kit `main` at `1f17005`), are in [`evidence/kit/`](evidence/kit/). `npm run verify` checks those too. They are not evidence about Merit.
