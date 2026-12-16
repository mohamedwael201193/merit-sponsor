// SPDX-License-Identifier: Apache-2.0
// The six Merit boundary katas. Each is one script run in local / dry-run / live mode (see lib.mjs).
import { ethers } from 'ethers';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { sponsorIface, passIface } from '../src/abi.mjs';
import { CLIENT_ROOT } from '../src/config.mjs';
import { SPONSOR_REGISTRY } from '../src/constants.mjs';
import { calls, FIXED_GAS, FIXED_FEE } from './lib.mjs';

const revertData = (e) => String(e?.error?.data ?? e?.info?.error?.data ?? e?.data ?? '');
const NOT_REGISTERED_SEL = sponsorIface.getError('NotRegisteredApp').selector;
const gasOf = (k, r) => (k.live && r.g ? { gl: r.g.gasLimit, mf: r.g.maxFeePerGas } : { gl: FIXED_GAS, mf: FIXED_FEE });

/* ------------------------------------------------------------------ 1 */
export const kata1 = {
  id: 1, slug: 'never-paid-declined',
  title: 'C never paid: preview says decline, the live send is declined and the sender pays its own gas',
  async run(k) {
    const { app } = k.apps; const c = k.addr('C');
    const before = await k.readUser(app, c); const poolBefore = await k.readPool(app);
    const r = await k.spend('C', calls.use(app), { role: 'declined-use', force: true });
    const { gl, mf } = gasOf(k, r);
    k.check('1.preview.ok', 'preview declines a payer that never paid', false, r.pv.ok);
    k.check('1.preview.reason', 'decline reason is NO_CREDIT', 'NO_CREDIT', r.pv.reasonName);
    k.check('1.preview.reserve', 'reserve = gasLimit x maxFeePerGas', gl * mf, r.pv.reserve);
    if (r.approved === null && !k.local) return;
    const after = await k.readUser(app, c);
    k.check('1.state.credit', 'C credit unchanged', before.credit, after.credit);
    k.check('1.state.pool', 'first-try pool unchanged', poolBefore, await k.readPool(app));
    if (k.local) {
      k.check('1.local.willPay', 'willPay returns false', false, r.approved);
      k.check('1.local.events', 'no Sponsored event written', 0, r.sponsored.length);
    } else {
      k.check('1.live.class', 'receipt class', 'DECLINED_SENDER_PAID', r.insp.classification);
      k.check('1.live.type', 'tx type is 0x53', '0x53', r.insp.type);
      k.check('1.live.senderPaid', 'sender delta = -(gasUsed x effectiveGasPrice)', -r.insp.feeWei, r.insp.senderDeltaWei);
      k.check('1.live.noApproval', 'no Sponsored event from the sponsor', 0, r.insp.events.filter((e) => e.name === 'Sponsored').length);
    }
  },
};

/* ------------------------------------------------------------------ 2 */
export const kata2 = {
  id: 2, slug: 'earn-then-spend',
  title: 'Earn then spend: C does a self-paid buy(); the sponsored use(1) is approved; credit drops by exactly the reserve; sender delta 0',
  async run(k) {
    const { app } = k.apps; const c = k.addr('C');
    const cfg = await k.readAppCfg(app);
    const fee = k.fee;
    const pre = await k.previewCall('C', calls.use(app));
    k.check('2.pre.beforeBuy', 'before buying, use(1) is declined NO_CREDIT', 'NO_CREDIT', pre.pv.reasonName);
    const buy = await k.selfPaid('C', calls.buy(app, fee), { role: 'buy-self-paid' });
    if (!buy) { k.notRun('credit after buy and sponsored use(1)', 'needs a self-paid buy() first'); return; }
    if (buy.hash) k.check('2.buy.notSponsored', 'buy() is an ordinary tx, not 0x53', true, buy.insp.type !== '0x53');
    k.check('2.buy.status', 'buy() succeeded', 1, Number(BigInt(buy.receipt?.status ?? 0)));
    const afterBuy = await k.readUser(app, c);
    const back = fee / 2n; const expected = back > cfg.perUserCap ? cfg.perUserCap : back;
    k.check('2.buy.credit', 'credit after buy = fee/2 (capped by perUserCap)', expected, afterBuy.credit);

    const r = await k.spend('C', calls.use(app), { role: 'sponsored-use' });
    const { gl, mf } = gasOf(k, r); const reserve = gl * mf;
    k.check('2.preview.ok', 'preview approves use(1) after earning', true, r.pv.ok);
    k.check('2.preview.source', 'source is credit', 'credit', r.pv.source);
    k.check('2.preview.reserve', 'reserve = gasLimit x maxFeePerGas', reserve, r.pv.reserve);
    const after = await k.readUser(app, c);
    k.check('2.spend.creditDrop', 'credit dropped by exactly the reserve', reserve, afterBuy.credit - after.credit);
    if (k.local) {
      k.check('2.local.willPay', 'willPay returns true', true, r.approved);
      k.check('2.local.event', 'Sponsored event reserve equals the reserve', reserve, r.sponsored[0]?.reserve);
      await k.execTargetLocal('C', calls.use(app));
      const raw = await k.rpc.send('eth_call', [{ to: app, data: passIface.encodeFunctionData('uses', [c]) }, 'latest']);
      k.check('2.local.target', 'the target call then ran (uses[C] == 1)', 1n, BigInt(raw));
    } else if (k.live) {
      const i = r.insp;
      k.check('2.live.class', 'receipt class', 'SPONSORED_SUCCESS', i.classification);
      k.check('2.live.type', 'tx type is 0x53', '0x53', i.type);
      k.check('2.live.senderDelta', 'sender balance delta is 0', 0n, i.senderDeltaWei);
      k.check('2.live.creditDelta', 'credit delta at the tx block = -reserve', -reserve, i.creditDeltaWei);
      k.check('2.live.event', 'Sponsored event reserve = reserve', reserve, i.sponsoredReserveWei);
      k.check('2.live.payerPaidLess', 'real fee (gasUsed x price) is below the reserve', true, i.feeWei < reserve);
      k.check('2.live.payer', 'payer is MeritSponsor', k.sponsor, i.payer);
    }
  },
};

/* ------------------------------------------------------------------ 3 */
export const kata3 = {
  id: 3, slug: 'first-try-exactly-k',
  title: 'First try exactly-K: a pool worth K reservations approves exactly K first tries, then declines POOL_EMPTY; a repeat is FIRST_TRY_USED',
  async run(k) {
    const appK = k.apps.appK;
    if (!appK) return k.block('no tenant app with a K-sized pool configured (set MERIT_APP_K1 to a registered app whose first-try pool equals one reservation)');
    const R = FIXED_GAS * FIXED_FEE;
    if (k.local) {
      const K = 3n; const senders = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
      k.check('3.pool.start', 'pool is exactly K x reserve', K * R, await k.readPool(appK));
      let approvedN = 0n; const order = [];
      for (const s of senders) {
        const r = await k.spend(s, calls.buy(appK, k.fee), { role: `first-try-${s}` });
        order.push(r.approved ? 'A' : r.pv.reasonName);
        if (r.approved) approvedN++;
      }
      k.check('3.count', 'exactly K first tries approved', K, approvedN);
      k.check('3.order', 'first K approved, the rest POOL_EMPTY', ['A', 'A', 'A', 'POOL_EMPTY', 'POOL_EMPTY', 'POOL_EMPTY'], order);
      k.check('3.pool.end', 'pool drained to exactly 0', 0n, await k.readPool(appK));
      const s1 = await k.readUser(appK, k.addr('S1'));
      k.check('3.s1.owed', 'S1 owes exactly the reserve', R, s1.owed);
      k.check('3.s1.used', 'S1 first try marked used', true, s1.usedFirstTry);
      const retry = await k.previewCall('S1', calls.buy(appK, k.fee));
      k.check('3.retry', 'a second first try is FIRST_TRY_USED', 'FIRST_TRY_USED', retry.pv.reasonName);
      await k.execTargetLocal('S1', calls.buy(appK, k.fee));
      const back = k.fee / 2n; const s1b = await k.readUser(appK, k.addr('S1'));
      k.check('3.repay.owed', 'S1 purchase repaid the first try (owed 0)', 0n, s1b.owed);
      k.check('3.repay.pool', 'repayment refilled the pool by the reserve', R, await k.readPool(appK));
      k.check('3.repay.credit', 'credit = cashback - repaid first try', back - R, s1b.credit);
      return;
    }
    // live / dry-run: K = 1, racers A then C. Needs a tenant whose pool equals exactly one reservation.
    const pool = await k.readPool(appK);
    const A = await k.previewCall('A', calls.buy(appK, k.fee)); const R1 = A.pv.reserve;
    if (pool !== R1) return k.block(`pool of ${appK} is ${pool} wei, one reservation is ${R1} wei: exactly-K=1 needs pool == reserve; with only wallets A/B/C no larger K is possible`);
    const r1 = await k.spend('A', calls.buy(appK, k.fee), { role: 'first-try-A' });
    if (r1.approved === null && !k.live) return;
    const r2 = await k.spend('C', calls.buy(appK, k.fee), { role: 'first-try-C-declined', force: true });
    k.check('3.live.A', 'A first try approved', 'SPONSORED_SUCCESS', r1.insp?.classification);
    k.check('3.live.Apool', 'pool dropped by exactly the reserve', R1, r1.insp ? r1.insp.poolBefore - r1.insp.poolAfter : null);
    k.check('3.live.Cpreview', 'C preview before send: POOL_EMPTY', 'POOL_EMPTY', r2.pv.reasonName);
    k.check('3.live.C', 'C declined, sender paid', 'DECLINED_SENDER_PAID', r2.insp?.classification);
  },
};

/* ------------------------------------------------------------------ 4 */
export const kata4 = {
  id: 4, slug: 'wrong-selector-or-unregistered',
  title: 'Wrong selector, unregistered target, over-cap gas/fee and value on a spend selector are declined with a reason code',
  async run(k) {
    const { app } = k.apps; const slot = k.live ? 'A' : 'C';
    const unreg = k.apps.unregistered ?? SPONSOR_REGISTRY;
    const cap = (await k.readAppCfg(app)).perTxGasCap;
    const cases = [
      ['4.selector', 'withdraw(address) is not an allowed selector', calls.withdraw(app, k.addr(slot)), 'SELECTOR_NOT_ALLOWED', {}],
      ['4.empty', 'empty calldata is not an allowed selector', { to: app, data: '0x' }, 'SELECTOR_NOT_ALLOWED', {}],
      ['4.unregistered', 'a target that is not a registered app', { to: unreg, data: calls.use(app).data }, 'NOT_REGISTERED', {}],
      ['4.gascap', 'gasLimit above the tenant perTxGasCap', calls.use(app), 'GAS_LIMIT_TOO_HIGH', { gasLimit: cap + 1n }],
      ['4.feecap', 'maxFeePerGas 10 gwei (the kit sizer default) is above the 2 gwei sponsor cap', calls.use(app), 'FEE_TOO_HIGH', { maxFee: ethers.parseUnits('10', 'gwei') }],
      ['4.value', 'value on a spend selector', { ...calls.use(app), value: 1n }, 'VALUE_NOT_ZERO', {}],
    ];
    for (const [id, desc, call, reason, opts] of cases) {
      const { pv } = await k.previewCall(slot, call, opts);
      k.check(`${id}.preview`, `${desc}: preview ok=false`, false, pv.ok);
      k.check(`${id}.reason`, `${desc}: reason`, reason, pv.reasonName);
    }
    // sends: only the two that are well-formed 0x53 txs the registry admits (fee/gas cases would be rejected earlier)
    const sends = [['wrong-selector', calls.withdraw(app, k.addr(slot))], ['unregistered-target', { to: unreg, data: calls.use(app).data }]];
    for (const [role, call] of sends) {
      const before = await k.readUser(app, k.addr(slot));
      const r = await k.spend(slot, call, { role, force: true });
      if (r.approved === null && !k.local) continue;
      k.check(`4.${role}.credit`, 'credit unchanged by a decline', before.credit, (await k.readUser(app, k.addr(slot))).credit);
      if (k.local) k.check(`4.${role}.willPay`, 'willPay returns false', false, r.approved);
      else k.check(`4.${role}.class`, 'receipt class', 'DECLINED_SENDER_PAID', r.insp.classification);
    }
  },
};

/* ------------------------------------------------------------------ 5 */
function rogueArtifact() {
  const f = path.join(CLIENT_ROOT, '..', 'out', 'Rogue.sol', 'Rogue.json');
  if (!existsSync(f)) throw new Error('missing merit/out/Rogue.sol/Rogue.json: run forge build');
  const j = JSON.parse(readFileSync(f, 'utf8'));
  return { abi: j.abi, bytecode: j.bytecode.object };
}
export const kata5 = {
  id: 5, slug: 'cashback-unregistered-reverts',
  title: 'cashback() called from an unregistered contract (or an EOA) reverts and mints no credit',
  async run(k) {
    const target = k.addr(k.live ? 'A' : 'S1'); const rogueIface = new ethers.Interface(['function attack(address sponsor, address user) payable']);
    const before = await k.readUser(k.apps.app, target);
    let rogue = k.apps.rogue;
    if (k.live && !rogue && k.canMutate) {
      const art = rogueArtifact();
      const c = await new ethers.ContractFactory(art.abi, art.bytecode, k.wallets.A).deploy();
      await c.waitForDeployment(); rogue = await c.getAddress(); k.observed.rogueDeployed = rogue;
    }
    if (!rogue) { k.notRun('Rogue.attack through an unregistered contract', 'dry-run does not deploy'); }
    const attackData = rogue ? rogueIface.encodeFunctionData('attack', [k.sponsor, target]) : null;
    const probes = [['eoa', { from: target, to: k.sponsor, data: sponsorIface.encodeFunctionData('cashback', [target]) }]];
    if (rogue) probes.push(['contract', { from: target, to: rogue, data: attackData }]);
    for (const [who, tx] of probes) {
      let sel = 'DID_NOT_REVERT';
      try { await k.rpc.send('eth_call', [{ ...tx, value: '0x1' }, 'latest']); } catch (e) { sel = revertData(e).slice(0, 10); }
      k.check(`5.${who}.revert`, `cashback via ${who} reverts with NotRegisteredApp`, NOT_REGISTERED_SEL, sel);
    }
    if (k.live && rogue) {
      const r = await k.selfPaid('A', { to: rogue, data: attackData, value: 1n }, { role: 'rogue-cashback-self-paid', gasLimit: 150_000n });
      k.check('5.live.status', 'the rogue cashback tx is mined with status 0', 0, Number(BigInt(r.receipt?.status ?? 1)));
      k.check('5.live.type', 'it is an ordinary tx, not 0x53', true, r.insp?.type !== '0x53');
    } else if (k.local && rogue) {
      let reverted = false;
      try { await (await k.wallets.S1.sendTransaction({ to: rogue, data: attackData, value: 1n, gasLimit: 200_000n })).wait(); } catch { reverted = true; }
      k.check('5.local.status', 'the rogue cashback tx reverts when sent', true, reverted);
    }
    k.check('5.credit', 'no credit was minted', before.credit, (await k.readUser(k.apps.app, target)).credit);
  },
};

/* ------------------------------------------------------------------ 6 */
export const kata6 = {
  id: 6, slug: 'tenant-isolation',
  title: 'Tenant isolation: credit and pool of one app never pay for, or change, another app',
  async run(k) {
    const { app, app2 } = k.apps;
    if (!app2) return k.block('no second tenant configured (set MERIT_APP2 to a registered second app)');
    const user = k.addr(k.live ? 'C' : 'S1');
    k.watch = [app2];
    const pool2 = await k.readPool(app2);
    const u2 = await k.readUser(app2, user);
    if (k.local) {
      await k.selfPaid('S1', calls.buy(app, k.fee), { role: 'buy-app1' });
      k.check('6.credit.app1', 'user holds credit in app1', true, (await k.readUser(app, user)).credit > 0n);
    }
    const p2 = await k.previewCall(k.live ? 'C' : 'S1', calls.use(app2));
    k.check('6.cross.reason', 'app1 credit cannot pay at app2: NO_CREDIT', 'NO_CREDIT', p2.pv.reasonName);
    const p1 = await k.previewCall(k.live ? 'C' : 'S1', calls.use(app));
    if (k.local) {
      k.check('6.app1.preview', 'the same user is approved at app1', true, p1.pv.ok);
      const r = await k.spend('S1', calls.use(app), { role: 'spend-app1' });
      k.check('6.app1.willPay', 'app1 spend approved', true, r.approved);
      k.check('6.app2.pool', 'app2 first-try pool untouched', pool2, await k.readPool(app2));
      const u2b = await k.readUser(app2, user);
      k.check('6.app2.user', 'app2 user state untouched', [u2.credit, u2.owed, u2.usedFirstTry].join(), [u2b.credit, u2b.owed, u2b.usedFirstTry].join());
      await k.wallets.T2.sendTransaction({ to: k.sponsor, data: new ethers.Interface(['function setAppActive(address,bool)']).encodeFunctionData('setAppActive', [app2, false]) }).then((t) => t.wait());
      const off = await k.previewCall('S1', calls.use(app2));
      k.check('6.deactivate.app2', 'tenant 2 switching its app off declines app2', 'APP_INACTIVE', off.pv.reasonName);
      k.check('6.deactivate.app1', 'and does not affect app1', true, (await k.previewCall('S1', calls.use(app))).pv.ok);
    } else if (k.live) {
      const hash = k.apps.kata2Hash;
      if (!hash) return k.block('live tenant isolation reads the sponsored tx from kata 2: run kata 2 first in the same run');
      const { inspect } = await import('../src/inspect.mjs');
      const i = await inspect(hash, { rpc: k.rpc, sponsor: k.sponsor, watchApps: [app2] });
      const o = i.otherApps[ethers.getAddress(app2)];
      k.check('6.live.app2pool', 'app2 pool equal at block-1 and block of the kata 2 sponsored tx', o?.poolBefore, o?.poolAfter);
      k.check('6.live.app2credit', 'app2 credit of C equal at block-1 and block', o?.creditBefore, o?.creditAfter);
      k.record('isolation-reads', i, { context: false });
    }
  },
};

export const KATAS = [kata1, kata2, kata3, kata4, kata5, kata6];
