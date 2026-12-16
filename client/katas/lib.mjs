// SPDX-License-Identifier: Apache-2.0
// Kata context. Three modes share one kata script:
//   local    anvil + real contracts. Sponsor decisions are exercised by calling willPay directly from
//            the sender (a normal tx, NOT type 0x53). Not chain evidence. Labelled in every file.
//   dry-run  configured chain, read-only. Only previews run; every send is "not run live".
//   live     configured chain, type 0x53 via guardedSend. Requires --live --broadcast and a funded sponsor.
import { ethers } from 'ethers';
import { sponsorIface, passIface } from '../src/abi.mjs';
import { buildContext, preview } from '../src/preview.mjs';
import { guardedSend, waitForReceipt } from '../src/send.mjs';
import { inspect, toClaims } from '../src/inspect.mjs';
import { q } from '../src/rpc.mjs';
import { SPONSOR_FEE_CAP } from '../src/constants.mjs';

export const FIXED_GAS = 60_000n;          // non-live previews use fixed fields (labelled)
export const FIXED_FEE = SPONSOR_FEE_CAP;  // 2 gwei

export const calls = {
  use: (app, n = 1n) => ({ to: app, data: passIface.encodeFunctionData('use', [n]) }),
  useZero: (app) => ({ to: app, data: passIface.encodeFunctionData('use', [0n]) }),
  buy: (app, fee) => ({ to: app, data: passIface.encodeFunctionData('buy'), value: fee }),
  withdraw: (app, to) => ({ to: app, data: passIface.encodeFunctionData('withdraw', [to]) }),
};

export class KataContext {
  constructor({ mode, rpc, sponsor, apps, wallets, chainId, fee, secrets = [], log = () => {} }) {
    Object.assign(this, { mode, rpc, sponsor, apps, wallets, chainId, fee, secrets, log });
    this.checks = []; this.txs = []; this.notRunLive = []; this.blocked = null; this.observed = {};
  }

  get live() { return this.mode === 'live'; }
  get local() { return this.mode === 'local'; }
  get canMutate() { return this.mode !== 'dry-run'; }
  addr(slot) { return ethers.getAddress(this.wallets[slot].address ?? this.wallets[slot].getAddress?.()); }

  check(id, desc, expected, actual) {
    const e = typeof expected === 'bigint' ? expected.toString() : expected;
    const a = typeof actual === 'bigint' ? actual.toString() : actual;
    const pass = JSON.stringify(e) === JSON.stringify(a);
    this.checks.push({ id, desc, expected: e, actual: a, pass });
    this.log(`  ${pass ? 'ok  ' : 'FAIL'} ${id}: ${desc}${pass ? '' : ` (expected ${JSON.stringify(e)}, got ${JSON.stringify(a)})`}`);
    return pass;
  }
  notRun(step, why) { this.notRunLive.push({ step, why }); this.log(`  --   not run live: ${step} (${why})`); }
  block(reason) { this.blocked = reason; this.log(`  BLOCKED: ${reason}`); }

  async readUser(app, user) {
    const raw = await this.rpc.send('eth_call', [{ to: this.sponsor, data: sponsorIface.encodeFunctionData('userInfo', [app, user]) }, 'latest']);
    const [credit, owed, usedFirstTry] = sponsorIface.decodeFunctionResult('userInfo', raw);
    return { credit: BigInt(credit), owed: BigInt(owed), usedFirstTry: Boolean(usedFirstTry) };
  }
  async readPool(app) {
    const raw = await this.rpc.send('eth_call', [{ to: this.sponsor, data: sponsorIface.encodeFunctionData('firstTryPool', [app]) }, 'latest']);
    return BigInt(sponsorIface.decodeFunctionResult('firstTryPool', raw)[0]);
  }
  async readAppCfg(app) {
    const raw = await this.rpc.send('eth_call', [{ to: this.sponsor, data: sponsorIface.encodeFunctionData('appInfo', [app]) }, 'latest']);
    const [cfg] = sponsorIface.decodeFunctionResult('appInfo', raw);
    return { registered: cfg.registered, active: cfg.active, perTxGasCap: BigInt(cfg.perTxGasCap), perUserCap: BigInt(cfg.perUserCap) };
  }

  /** Preview with explicit fields (fixed in non-live modes, sized in live mode via guardedSend). */
  async previewCall(slot, call, { gasLimit = FIXED_GAS, maxFee = FIXED_FEE } = {}) {
    const sender = this.addr(slot);
    const nonce = BigInt(await this.rpc.send('eth_getTransactionCount', [sender, 'pending']));
    const ctx = buildContext({ chainId: this.chainId, sender, nonce, gasLimit, maxFeePerGas: maxFee, call });
    const pv = await preview(ctx, { rpc: this.rpc, sponsor: this.sponsor });
    return { pv, ctx, gasLimit, maxFee };
  }

  /**
   * Run one sponsored call as `slot`.
   * Returns { approved, pv, insp?, hash?, note? }. approved === null means "not run".
   */
  async spend(slot, call, { role, force = false, gasLimit = FIXED_GAS, maxFee = FIXED_FEE, context = false } = {}) {
    if (this.mode === 'dry-run') {
      const { pv } = await this.previewCall(slot, call, { gasLimit, maxFee });
      this.notRun(`${role}: sponsored send as ${slot}`, 'dry-run never broadcasts');
      return { approved: null, pv };
    }
    if (this.local) return this.#spendLocal(slot, call, { gasLimit, maxFee });
    const wallet = this.wallets[slot];
    const g = await guardedSend(wallet, call, { rpc: this.rpc, sponsor: this.sponsor, force, broadcast: true });
    if (!g.sent) return { approved: null, pv: g.preview, g, note: g.decision };
    const receipt = await waitForReceipt(g.hash, { rpc: this.rpc });
    if (!receipt) { this.observed[`${role}:hash`] = g.hash; return { approved: null, pv: g.preview, g, hash: g.hash, note: 'INCONCLUSIVE_TIMEOUT' }; }
    const insp = await inspect(g.hash, { rpc: this.rpc, sponsor: this.sponsor, watchApps: this.watch ?? [] });
    this.record(role, insp, { context, previewReason: g.preview.reasonName });
    return { approved: insp.classification === 'SPONSORED_SUCCESS' || insp.classification === 'SPONSORED_REVERT', pv: g.preview, g, insp, hash: g.hash };
  }

  record(role, insp, { context = false, previewReason } = {}) {
    this.txs.push({ role, hash: insp.hash, context, ...(previewReason ? { previewReason } : {}), claims: toClaims(insp) });
  }

  /** A self-paid ordinary transaction (type 2), e.g. the app's paid action. */
  async selfPaid(slot, call, { role, gasLimit = 200_000n }) {
    if (this.mode === 'dry-run') { this.notRun(`${role}: self-paid ${slot} tx`, 'dry-run never broadcasts'); return null; }
    const signer = this.wallets[slot];
    if (this.local) {
      const rc = await (await signer.sendTransaction({ to: call.to, data: call.data, value: call.value ?? 0n, gasLimit })).wait();
      return { receipt: rc };
    }
    const gasPrice = BigInt(await this.rpc.send('eth_gasPrice', []));
    const tx = await signer.sendTransaction({ to: call.to, data: call.data, value: call.value ?? 0n, gasLimit, type: 2, maxFeePerGas: gasPrice, maxPriorityFeePerGas: 0n });
    const receipt = await waitForReceipt(tx.hash, { rpc: this.rpc });
    if (!receipt) return { receipt: null, hash: tx.hash };
    const insp = await inspect(tx.hash, { rpc: this.rpc, sponsor: this.sponsor });
    this.record(role, insp, { context: true });
    return { receipt, hash: tx.hash, insp };
  }

  async #spendLocal(slot, call, { gasLimit, maxFee }) {
    const signer = this.wallets[slot];
    const sender = this.addr(slot);
    const { pv, ctx } = await this.previewCall(slot, call, { gasLimit, maxFee });
    const data = sponsorIface.encodeFunctionData('willPay', [ctx]);
    const ret = await this.rpc.send('eth_call', [{ from: sender, to: this.sponsor, data }, 'latest']);
    const approved = sponsorIface.decodeFunctionResult('willPay', ret)[0] === true;
    // Apply the state change exactly as the node would on approval: willPay writes persist only on true.
    const rc = await (await signer.sendTransaction({ to: this.sponsor, data, gasLimit: 400_000n })).wait();
    const evts = rc.logs.map((l) => { try { return sponsorIface.parseLog(l); } catch { return null; } }).filter((e) => e?.name === 'Sponsored');
    return { approved, pv, sponsored: evts.map((e) => ({ app: e.args.app, user: e.args.user, source: Number(e.args.source), reserve: BigInt(e.args.reserve) })) };
  }

  /** After an approved local willPay: run the target call (ordinary tx) so the app state moves too. */
  async execTargetLocal(slot, call) {
    const rc = await (await this.wallets[slot].sendTransaction({ to: call.to, data: call.data, value: call.value ?? 0n, gasLimit: 300_000n })).wait();
    return rc;
  }
}

export const reasonOf = (r) => r.pv.reasonName;
export { q };
