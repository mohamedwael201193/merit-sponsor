// SPDX-License-Identifier: Apache-2.0
// The live program: ten katas, run in order. Each kata is one evidence file. Anything unexpected stops the run.
import { ethers } from 'ethers';
import { sponsorIface } from '../src/abi.mjs';
import { calls, FIXED_GAS, FIXED_FEE, NEVER_PAID } from './lib.mjs';
import { fundingStatus } from './funding.mjs';
import { BASELINE_BLOCK, BASELINE_LOCKED_WEI } from '../src/constants.mjs';


const use = (k) => calls.use(k.apps.pass, 1n);
const counted = (k, r) => { if (r?.approved) k.observed.sponsored = (k.observed.sponsored ?? 0) + 1; return r; };
const spend = async (k, slot, call, o) => counted(k, await k.spend(slot, call, o));
const declined = (k, id, r, why = 'NOT_ENOUGH_CREDIT') => {
  k.check(`${id}.reason`, `preview of the exact signed fields declines with ${why}`, why, r.pv.reasonName);
  if (k.dry) return;
  k.check(`${id}.not-approved`, 'the call is not approved', false, r.approved);
  k.liveCheck(`${id}.class`, 'receipt, fee and balance say: declined, sender paid', 'DECLINED_SENDER_PAID', r.insp?.classification);
};
const approvedOk = (k, id, r, { reverted = false } = {}) => {
  k.check(`${id}.approved`, 'the call is approved', true, r.approved);
  k.liveCheck(`${id}.class`, reverted ? 'approved, then the app reverted, payer paid' : 'approved, payer paid, sender paid nothing', reverted ? 'SPONSORED_REVERT' : 'SPONSORED_SUCCESS', r.insp?.classification);
  k.liveCheck(`${id}.sender-delta`, 'sender balance changed by exactly 0', '0', String(r.insp?.senderDeltaWei));
};
async function buyFor(k, buyer, user, role) {
  const before = k.dry ? 0n : await k.credit(k.apps.pass, k.addr(user));
  const r = await k.selfPaid(buyer, calls.buyFor(k.apps.pass, k.addr(user), k.fee), { role });
  if (!r) return null;
  const after = await k.credit(k.apps.pass, k.addr(user));
  k.check(`${role}.credit`, `${user}'s credit rose by exactly half the fee`, k.fee / 2n, after - before);
  return after;
}
const dropOf = async (k, slot, before, r, id) => {
  const after = await k.credit(k.apps.pass, k.addr(slot));
  k.check(`${id}.credit-drop`, 'credit fell by exactly the reservation', r.pv.reserve, before - after);
  return after;
};

export const kata1 = {
  id: 1, slug: 'flip-declined-then-sponsored', title: 'Flip: C is declined and pays; once A buys for C, the same call is sponsored and C pays 0',
  async run(k) {
    const C = k.addr('C');
    if (k.local) {
      const fs = await fundingStatus(k.rpc, k.sponsor);
      k.observed.baseline = { block: String(BigInt(await k.rpc.send('eth_blockNumber', []))), lockedWei: String(fs.lockedWei), nativeWei: String(fs.nativeBalanceWei) };
    } else {
      // The starting collateral is pinned: 45 PROS locked in block 34831542. It is read back at that block, not trusted.
      const fs = await fundingStatus(k.rpc, k.sponsor, ethers.toQuantity(BASELINE_BLOCK));
      k.check('1.baseline', `at block ${BASELINE_BLOCK} exactly 45 PROS were locked for MeritSponsor`, BASELINE_LOCKED_WEI, fs.lockedWei);
      k.observed.baseline = { block: String(BASELINE_BLOCK), lockedWei: String(fs.lockedWei), nativeWei: String(fs.nativeBalanceWei) };
    }
    if (k.dry) {
      k.wallets.N = { address: NEVER_PAID };
      const { pv } = await k.previewCall('N', use(k));
      k.check('1.preview', 'an address nobody has paid for: checkPayment declines with NOT_ENOUGH_CREDIT', 'NOT_ENOUGH_CREDIT', pv.reasonName);
      k.notRun('C declined, A buyFor(C), then the same use(1) from C', 'dry-run never broadcasts');
      return;
    }
    const { pv } = await k.previewCall('C', use(k));
    k.check('1.preview', 'C has paid nothing: checkPayment declines with NOT_ENOUGH_CREDIT', 'NOT_ENOUGH_CREDIT', pv.reasonName);
    k.check('1.credit0', 'C starts with 0 credit', 0n, await k.credit(k.apps.pass, C));
    const d = await spend(k, 'C', use(k), { role: 'c-declined', gasLimit: FIXED_GAS, maxFee: FIXED_FEE, expectDecline: true });
    declined(k, '1.c', d);
    const credit = await buyFor(k, 'A', 'C', 'a-buys-for-c');
    const s = await spend(k, 'C', use(k), { role: 'c-sponsored' });
    approvedOk(k, '1.c-after', s);
    await dropOf(k, 'C', credit, s, '1.c-after');
  },
};

export const kata2 = {
  id: 2, slug: 'exact-credit-boundary', title: 'Exact credit boundary: a reservation of credit + 1 unit of gas is declined, the largest reservation that fits is approved',
  async run(k) {
    if (k.dry) { k.notRun('credit boundary', 'needs C to hold credit, which only the live run creates'); return; }
    const credit = await k.credit(k.apps.pass, k.addr('C'));
    const fits = credit / FIXED_FEE;
    if (fits < 60_000n) throw new Error(`C holds ${credit} wei of credit, which reserves only ${fits} gas: too little to run use(1)`);
    const over = await spend(k, 'C', use(k), { role: 'c-credit-plus-one-gas', gasLimit: fits + 1n, maxFee: FIXED_FEE, expectDecline: true });
    k.check('2.over.reservation', 'the declined reservation exceeds the credit by at most one unit of gas (one gas x maxFee)', true, (fits + 1n) * FIXED_FEE > credit && (fits + 1n) * FIXED_FEE - credit <= FIXED_FEE);
    declined(k, '2.over', over);
    const exact = await spend(k, 'C', use(k), { role: 'c-largest-fit', gasLimit: fits, maxFee: FIXED_FEE });
    approvedOk(k, '2.exact', exact);
    k.check('2.exact.reserve', 'the approved reservation is the largest that fits', fits * FIXED_FEE, exact.pv.reserve);
    const after = await dropOf(k, 'C', credit, exact, '2.exact');
    k.check('2.exact.rest', 'less than one unit of gas is left', true, after < FIXED_FEE);
  },
};

export const kata3 = {
  id: 3, slug: 'approved-then-reverts', title: 'Revert: an approved call that reverts still costs the credit; the payer pays and C pays nothing',
  async run(k) {
    if (k.dry) { k.notRun('approved revert', 'needs credit, which only the live run creates'); return; }
    const credit = await buyFor(k, 'A', 'C', 'a-buys-for-c-again');
    const call = calls.buyZero(k.apps.pass); // buy() with value 0: WrongFee, reverts after approval
    const r = await spend(k, 'C', call, { role: 'c-approved-reverts', gasLimit: 100_000n, maxFee: FIXED_FEE });
    if (k.local) k.check('3.reverts', 'the target call reverts', true, await k.execTargetLocal('C', call));
    approvedOk(k, '3.revert', r, { reverted: true });
    k.liveCheck('3.status', 'the transaction status is 0x0', 0, r.insp?.status);
    await dropOf(k, 'C', credit, r, '3.revert');
  },
};

export const kata4 = {
  id: 4, slug: 'isolation-other-target', title: 'Isolation: credit on MeritPass does not pay for a call to another app',
  async run(k) {
    const C = k.addr('C');
    const credit = await k.credit(k.apps.pass, C);
    if (k.dry) { const { pv } = await k.previewCall('C', { to: k.apps.other, data: use(k).data }); k.check('4.preview', 'a call to another app is declined', 'NOT_ENOUGH_CREDIT', pv.reasonName); k.notRun('forced send', 'dry-run never broadcasts'); return; }
    k.check('4.has-credit', 'C holds credit for MeritPass', true, credit > 0n);
    const r = await spend(k, 'C', { to: k.apps.other, data: use(k).data }, { role: 'c-other-target', gasLimit: FIXED_GAS, maxFee: FIXED_FEE, expectDecline: true, watch: [k.apps.pass] });
    declined(k, '4.other', r);
    k.check('4.credit-intact', 'the credit for MeritPass is unchanged', credit, await k.credit(k.apps.pass, C));
  },
};

export const kata5 = {
  id: 5, slug: 'spoof-names-another-owner', title: 'Spoof: A names C as the credit owner in payerData and is still declined',
  async run(k) {
    const C = k.addr('C');
    const payerData = ethers.AbiCoder.defaultAbiCoder().encode(['address'], [C]);
    if (k.dry) {
      k.wallets.N = { address: NEVER_PAID };
      const { pv } = await k.previewCall('N', use(k), { payerData });
      k.check('5.preview', 'an address with no credit names C and is declined', 'NOT_ENOUGH_CREDIT', pv.reasonName);
      k.notRun('A names C', 'dry-run never broadcasts');
      return;
    }
    k.check('5.a-credit0', 'A holds no credit', 0n, await k.credit(k.apps.pass, k.addr('A')));
    const cBefore = await k.credit(k.apps.pass, C);
    const r = await spend(k, 'A', use(k), { role: 'a-names-c', payerData, gasLimit: FIXED_GAS, maxFee: FIXED_FEE, expectDecline: true });
    declined(k, '5.spoof', r);
    k.check('5.victim', "C's credit is untouched", cBefore, await k.credit(k.apps.pass, C));
  },
};

export const kata6 = {
  id: 6, slug: 'parallel-batch', title: 'Parallel: C and A, each with own credit, send sponsored calls in one batched JSON-RPC request',
  async run(k) {
    if (k.dry) { k.notRun('batched parallel sends', 'needs credit for A and C'); return; }
    await buyFor(k, 'A', 'A', 'a-buys-for-self');
    const cBefore = await k.credit(k.apps.pass, k.addr('C')); const aBefore = await k.credit(k.apps.pass, k.addr('A'));
    const rs = await k.spendBatch([{ slot: 'C', call: use(k), role: 'c-parallel' }, { slot: 'A', call: use(k), role: 'a-parallel', gasLimit: FIXED_GAS, maxFee: FIXED_FEE }]);
    rs.forEach((r) => counted(k, r));
    approvedOk(k, '6.c', rs[0]); approvedOk(k, '6.a', rs[1]);
    await dropOf(k, 'C', cBefore, rs[0], '6.c'); await dropOf(k, 'A', aBefore, rs[1], '6.a');
    k.observed.blocks = { C: String(rs[0].blockNumber), A: String(rs[1].blockNumber), sameBlock: rs[0].blockNumber === rs[1].blockNumber };
    k.log(`  blocks: C ${rs[0].blockNumber}, A ${rs[1].blockNumber} (${k.observed.blocks.sameBlock ? 'same block' : 'different blocks'}); reported, not asserted`);
  },
};

export const kata7 = {
  id: 7, slug: 'b-control', title: 'Control: B buys for itself once, then sends one clean sponsored call',
  async run(k) {
    if (k.dry) { k.notRun('B control', 'B is used only for the live control'); return; }
    const before = await k.credit(k.apps.pass, k.addr('B'));
    await k.selfPaid('B', calls.buy(k.apps.pass, k.fee), { role: 'b-buys' });
    const credit = await k.credit(k.apps.pass, k.addr('B'));
    k.check('7.b.credit', 'B credit rose by exactly half the fee', k.fee / 2n, credit - before);
    const r = await spend(k, 'B', use(k), { role: 'b-control' });
    approvedOk(k, '7.b', r);
    await dropOf(k, 'B', credit, r, '7.b');
  },
};

/** One purchase, spent to the end. Nothing is repeated to raise a count: the last call is the one that must be declined. */
export const kata8 = {
  id: 8, slug: 'one-purchase-runs-out', title: 'Running out: the one purchase A made covers exactly six calls at 80,000 gas and 2 gwei; the seventh is declined',
  async run(k) {
    if (k.dry) { k.notRun('spend A\'s purchase to the end', 'needs credit'); return; }
    const each = FIXED_GAS * FIXED_FEE;
    const covered = (k.fee / 2n) / each; // calls one purchase covers
    let credit = await k.credit(k.apps.pass, k.addr('A'));
    k.check('8.start', "A's purchase in kata 6 has paid for one call so far", k.fee / 2n - each, credit);
    for (let n = 2n; n <= covered; n++) {
      const r = await spend(k, 'A', use(k), { role: `a-call-${n}`, gasLimit: FIXED_GAS, maxFee: FIXED_FEE });
      approvedOk(k, `8.call${n}`, r);
      credit = await dropOf(k, 'A', credit, r, `8.call${n}`);
    }
    k.check('8.covered', 'one purchase covered six calls', 6n, covered);
    const over = await spend(k, 'A', use(k), { role: `a-call-${covered + 1n}`, gasLimit: FIXED_GAS, maxFee: FIXED_FEE, expectDecline: true });
    declined(k, '8.over', over);
    k.check('8.rest', 'the decline took no credit', credit, await k.credit(k.apps.pass, k.addr('A')));

    // ---- totals over the whole program, at the stated blocks
    const docs = [...k.prior, { txs: k.txs, observed: k.observed }];
    let paidIn = 0n; let approved = 0n;
    const add = (name, args) => { if (name === 'Cashback') paidIn += BigInt(args.amount); if (name === 'Sponsored') approved += BigInt(args.reserved); };
    if (k.live) for (const d of docs) for (const t of d.txs ?? []) for (const e of t.claims?.events ?? []) add(e.name, e.args);
    else {
      const logs = await k.rpc.send('eth_getLogs', [{ address: k.sponsor, fromBlock: '0x0', toBlock: 'latest' }]);
      for (const l of logs) { const p = sponsorIface.parseLog(l); if (p) add(p.name, p.args); }
    }
    k.check('8.approved-le-paid', 'sum of approved reservations <= sum of cashback paid in', true, approved <= paidIn);
    const credits = (await Promise.all(['A', 'B', 'C'].map((s) => k.credit(k.apps.pass, k.addr(s))))).reduce((a, b) => a + b, 0n);
    k.check('8.ledger', 'outstanding credit + approved reservations = cashback paid in, to the wei', paidIn, credits + approved);
    const base = docs.map((d) => d.observed?.baseline).find(Boolean);
    const now = await fundingStatus(k.rpc, k.sponsor);
    k.observed.cumulative = { baselineBlock: base?.block, endBlock: String(BigInt(await k.rpc.send('eth_blockNumber', []))), paidInWei: String(paidIn), approvedWei: String(approved), lockedWei: String(now.lockedWei), nativeWei: String(now.nativeBalanceWei) };
    if (base) k.check('8.collateral', 'locked + unlocked balance now >= the starting locked collateral', true, now.lockedWei + now.nativeBalanceWei >= BigInt(base.lockedWei));
  },
};

export const kata9 = {
  id: 9, slug: 'second-app-no-registration', title: 'Second app: a Guestbook deployed by C, never registered with the sponsor, gives its own signer credit; MeritPass credit does not work there',
  async run(k) {
    const app = k.apps.guestbook;
    if (!app) { k.notRun('second app', 'no Guestbook in deployments/atlantic.json'); return; }
    const edit = calls.edit(app, 'edited');
    if (k.dry) {
      k.wallets.N = { address: NEVER_PAID };
      const { pv } = await k.previewCall('N', edit);
      k.check('9.preview', 'someone who never signed is declined', 'NOT_ENOUGH_CREDIT', pv.reasonName);
      k.notRun('sign, then edit', 'dry-run never broadcasts');
      return;
    }
    k.check('9.pass-credit', 'C holds credit in MeritPass', true, (await k.credit(k.apps.pass, k.addr('C'))) >= FIXED_GAS * FIXED_FEE);
    const before = await spend(k, 'C', edit, { role: 'c-guestbook-before-paying', gasLimit: FIXED_GAS, maxFee: FIXED_FEE, expectDecline: true, watch: [k.apps.pass] });
    declined(k, '9.before', before);
    await k.selfPaid('C', calls.sign(app, 'hello', k.fee), { role: 'c-signs-guestbook' });
    const credit = await k.credit(app, k.addr('C'));
    k.check('9.credit', 'signing gave C half the fee as credit in the Guestbook', k.fee / 2n, credit);
    const r = await spend(k, 'C', edit, { role: 'c-edits-guestbook', gasLimit: FIXED_GAS, maxFee: FIXED_FEE, watch: [k.apps.pass] });
    approvedOk(k, '9.edit', r);
    k.check('9.edit.credit-drop', 'Guestbook credit fell by exactly the reservation', r.pv.reserve, credit - await k.credit(app, k.addr('C')));
  },
};

export const kata10 = {
  id: 10, slug: 'sized-reservation', title: 'Sizing: with the client\'s default sizing, one purchase covers at least 15 calls instead of 6',
  async run(k) {
    if (k.dry) { k.notRun('one sized call', 'needs credit'); return; }
    if (k.local) { k.notRun('one sized call', 'anvil has no payer-aware gas estimate'); k.check('10.local', 'six calls fit at 80,000 gas and 2 gwei', 6n, k.fee / 2n / (FIXED_GAS * FIXED_FEE)); return; }
    const credit = await k.credit(k.apps.pass, k.addr('A'));
    const r = await spend(k, 'A', use(k), { role: 'a-sized-call' });
    approvedOk(k, '10.sized', r);
    await dropOf(k, 'A', credit, r, '10.sized');
    const covers = (k.fee / 2n) / r.pv.reserve;
    k.observed.sizing = { gasLimit: String(r.insp.gasLimit), maxFeePerGas: String(r.insp.maxFeePerGas), reserveWei: String(r.pv.reserve), gasFeeWei: String(r.insp.feeWei), callsPerPurchase: String(covers) };
    k.check('10.covers', 'one purchase covers at least 15 calls at this reservation', true, covers >= 15n);
  },
};

export const KATAS = [kata1, kata2, kata3, kata4, kata5, kata6, kata7, kata8, kata9, kata10];
