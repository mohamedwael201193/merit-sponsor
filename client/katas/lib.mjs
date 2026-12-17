// SPDX-License-Identifier: Apache-2.0
// Kata context. Three modes share one kata program:
//   local    anvil + real contracts. Sponsor decisions are exercised by calling willPay directly from
//            the sender (an ordinary tx, NOT type 0x53). Not chain evidence. Labelled in every file.
//   dry-run  configured chain, read-only. Only previews run; every send is "not run live".
//   live     configured chain, type 0x53 via guardedSend. Requires --live --broadcast and a funded sponsor.
import { ethers } from 'ethers';
import { sponsorIface, passIface, guestbookIface } from '../src/abi.mjs';
import { buildContext, preview } from '../src/preview.mjs';
import { guardedSend, waitForReceipt, signCall, sendRawBatch } from '../src/send.mjs';
import { inspect, toClaims } from '../src/inspect.mjs';
import { creditOf } from '../src/size.mjs';
import { q, nodeMessage } from '../src/rpc.mjs';
import { SPONSOR_FEE_CAP } from '../src/constants.mjs';

export const FIXED_GAS = 80_000n;          // non-live previews and deliberate declines use fixed fields (labelled)
/** An address nobody has ever paid for. Keyless dry runs preview it, because A, B and C hold credit since the live run. */
export const NEVER_PAID = '0x000000000000000000000000000000000000bEEF';
export const FIXED_FEE = SPONSOR_FEE_CAP;  // 2 gwei
const SELF_GAS_MARGIN = 13n; // x1.3

export const calls = {
  use: (app, n = 1n) => ({ to: app, data: passIface.encodeFunctionData('use', [n]) }),
  buy: (app, fee) => ({ to: app, data: passIface.encodeFunctionData('buy'), value: fee }),
  buyZero: (app) => ({ to: app, data: passIface.encodeFunctionData('buy'), value: 0n }),
  sign: (app, note, fee) => ({ to: app, data: guestbookIface.encodeFunctionData('sign', [note]), value: fee }),
  edit: (app, note) => ({ to: app, data: guestbookIface.encodeFunctionData('edit', [note]) }),
  buyFor: (app, user, fee) => ({ to: app, data: passIface.encodeFunctionData('buyFor', [user]), value: fee }),
};

/** Thrown for anything the program did not expect; the runner records it and stops. */
export class Unexpected extends Error {}

export class KataContext {
  constructor({ mode, rpc, rpcUrl, sponsor, apps, wallets, chainId, fee, secrets = [], log = () => {}, prior = [] }) {
    Object.assign(this, { mode, rpc, rpcUrl, sponsor, apps, wallets, chainId, fee, secrets, log, prior });
    this.checks = []; this.txs = []; this.notRunLive = []; this.blocked = null; this.observed = {};
  }

  get live() { return this.mode === 'live'; }
  get local() { return this.mode === 'local'; }
  get dry() { return this.mode === 'dry-run'; }
  addr(slot) { return ethers.getAddress(this.wallets[slot].address ?? this.wallets[slot].getAddress?.()); }

  check(id, desc, expected, actual) {
    const e = typeof expected === 'bigint' ? expected.toString() : expected;
    const a = typeof actual === 'bigint' ? actual.toString() : actual;
    const pass = JSON.stringify(e) === JSON.stringify(a);
    this.checks.push({ id, desc, expected: e, actual: a, pass });
    this.log(`  ${pass ? 'ok  ' : 'FAIL'} ${id}: ${desc}${pass ? '' : ` (expected ${JSON.stringify(e)}, got ${JSON.stringify(a)})`}`);
    return pass;
  }
  /** A check that only the live chain can answer (type 0x53 receipts). Recorded as not run in local and dry-run. */
  liveCheck(id, desc, expected, actual) {
    if (this.live) return this.check(id, desc, expected, actual);
    this.notRun(`${id}: ${desc}`, this.local ? 'anvil has no type 0x53' : 'dry-run never broadcasts');
    return true;
  }
  notRun(step, why) { this.notRunLive.push({ step, why }); this.log(`  --   not run live: ${step} (${why})`); }
  block(reason) { this.blocked = reason; this.log(`  BLOCKED: ${reason}`); }

  credit(app, user, tag = 'latest') { return creditOf(this.rpc, this.sponsor, app, user, tag); }
  async nonce(addr) { return BigInt(await this.rpc.send('eth_getTransactionCount', [addr, 'pending'])); }
  async gasPrice() { return BigInt(await this.rpc.send('eth_gasPrice', [])); }
  async balance(addr) { return BigInt(await this.rpc.send('eth_getBalance', [addr, 'latest'])); }

  async previewCall(slot, call, { gasLimit = FIXED_GAS, maxFee = FIXED_FEE, payerData = '0x' } = {}) {
    const sender = this.addr(slot);
    const ctx = buildContext({ chainId: this.chainId, sender, nonce: await this.nonce(sender), gasLimit, maxFeePerGas: maxFee, call, payerData });
    const pv = await preview(ctx, { rpc: this.rpc, sponsor: this.sponsor });
    return { pv, ctx, gasLimit, maxFee };
  }

  /**
   * One sponsored call from `slot`.
   * opts: { role, gasLimit?, maxFee?, payerData?, watch?, expectDecline? }. With gasLimit and maxFee omitted the live
   * path sizes the call (payer-aware estimate, x1.15); a deliberate decline must pass both.
   * Returns { approved, pv, insp?, hash? }. approved === null means "not run" (dry-run).
   */
  async spend(slot, call, { role, gasLimit, maxFee, payerData = '0x', watch = [], expectDecline = false } = {}) {
    if (this.dry) {
      const { pv } = await this.previewCall(slot, call, { gasLimit, maxFee, payerData });
      this.notRun(`${role}: sponsored send as ${slot}`, 'dry-run never broadcasts');
      return { approved: null, pv };
    }
    if (this.local) return this.#spendLocal(slot, call, { gasLimit, maxFee, payerData });
    const g = await guardedSend(this.wallets[slot], call, { rpc: this.rpc, sponsor: this.sponsor, force: expectDecline, broadcast: true, gasLimit, maxFee, payerData });
    if (!g.sent) throw new Unexpected(`${role}: not sent (${g.decision}${g.size?.reason ? ` ${g.size.reason} ${g.size.error ?? ''}` : ''}${g.error ? ` ${g.error}` : ''}); predicted hash ${g.predictedHash ?? '-'}; nothing is resent automatically`);
    return this.#settle(role, g.hash, g.preview, { watch });
  }

  async #settle(role, hash, pv, { watch = [] } = {}) {
    const receipt = await waitForReceipt(hash, { rpc: this.rpc });
    if (!receipt) { this.observed[`${role}:hash`] = hash; throw new Unexpected(`${role}: INCONCLUSIVE_TIMEOUT, no receipt for ${hash}; look it up before doing anything else`); }
    const insp = await inspect(hash, { rpc: this.rpc, sponsor: this.sponsor, watchApps: watch });
    this.record(role, insp, { previewReason: pv?.reasonName });
    return { approved: insp.classification === 'SPONSORED_SUCCESS' || insp.classification === 'SPONSORED_REVERT', pv, insp, hash };
  }

  record(role, insp, { context = false, previewReason } = {}) {
    this.txs.push({ role, hash: insp.hash, context, ...(previewReason ? { previewReason } : {}), claims: toClaims(insp) });
  }

  /** A self-paid ordinary transaction (type 2). */
  async selfPaid(slot, call, { role }) {
    if (this.dry) { this.notRun(`${role}: self-paid ${slot} tx`, 'dry-run never broadcasts'); return null; }
    const signer = this.wallets[slot];
    if (this.local) {
      const rc = await (await signer.sendTransaction({ to: call.to, data: call.data, value: call.value ?? 0n, gasLimit: 300_000n })).wait();
      return { receipt: rc };
    }
    const from = this.addr(slot);
    const txReq = { from, to: call.to, data: call.data, value: q(call.value ?? 0n) };
    const est = BigInt(await this.rpc.send('eth_estimateGas', [txReq, 'latest']));
    // maxFeePerGas = 2 x base fee: the sender is charged base fee (tip 0), the rest is only headroom.
    const blk = await this.rpc.send('eth_getBlockByNumber', ['latest', false]);
    const gasPrice = blk?.baseFeePerGas ? BigInt(blk.baseFeePerGas) * 2n : await this.gasPrice();
    const raw = await signer.signTransaction({ chainId: this.chainId, type: 2, nonce: Number(await this.nonce(from)), to: call.to, data: call.data, value: call.value ?? 0n, gasLimit: (est * SELF_GAS_MARGIN) / 10n, maxFeePerGas: gasPrice, maxPriorityFeePerGas: 0n });
    const hash = ethers.keccak256(raw);
    try { await this.rpc.send('eth_sendRawTransaction', [raw]); } catch (e) {
      const found = await this.rpc.send('eth_getTransactionByHash', [hash]).catch(() => null);
      if (!found) throw new Unexpected(`${role}: send failed (${nodeMessage(e)}); ${hash} is not on the node; nothing is resent automatically`);
    }
    const receipt = await waitForReceipt(hash, { rpc: this.rpc });
    if (!receipt) throw new Unexpected(`${role}: INCONCLUSIVE_TIMEOUT, no receipt for ${hash}`);
    const insp = await inspect(hash, { rpc: this.rpc, sponsor: this.sponsor });
    this.record(role, insp, { context: true });
    return { receipt, hash, insp };
  }

  /**
   * Several sponsored calls in ONE batched JSON-RPC request. Returns [{ approved, insp, hash, blockNumber }, ...].
   * Local mode runs the willPay simulations concurrently and reports their blocks.
   */
  async spendBatch(items) {
    if (this.dry) { for (const it of items) await this.spend(it.slot, it.call, it); return null; }
    if (this.local) return Promise.all(items.map((it) => this.#spendLocal(it.slot, it.call, it, true)));
    const prepared = [];
    for (const it of items) {
      const g = await guardedSend(this.wallets[it.slot], it.call, { rpc: this.rpc, sponsor: this.sponsor, broadcast: false, gasLimit: it.gasLimit, maxFee: it.maxFee });
      if (g.decision !== 'DRY_RUN') throw new Unexpected(`${it.role}: cannot prepare (${g.decision})`);
      const signed = signCall(this.wallets[it.slot], it.call, { nonce: g.nonce, gasLimit: g.gasLimit, maxFeePerGas: g.maxFeePerGas, sponsor: this.sponsor });
      prepared.push({ it, signed, pv: g.preview });
    }
    let res;
    try { res = await sendRawBatch(this.rpcUrl, prepared.map((p) => p.signed.raw)); } catch (e) {
      const found = await Promise.all(prepared.map((p) => this.rpc.send('eth_getTransactionByHash', [p.signed.hash]).catch(() => null)));
      throw new Unexpected(`batch send failed (${String(e.message).slice(0, 120)}); on node: ${found.map((f, i) => `${prepared[i].signed.hash}=${f ? 'yes' : 'no'}`).join(', ')}; nothing is resent automatically`);
    }
    const bad = res.filter((r) => r.rejected);
    if (bad.length) throw new Unexpected(`batch member rejected before inclusion: ${bad.map((b) => b.rejected).join('; ')}`);
    const out = [];
    for (const p of prepared) {
      const r = await this.#settle(p.it.role, p.signed.hash, p.pv);
      r.blockNumber = r.insp.blockNumber; out.push(r);
    }
    return out;
  }

  async #spendLocal(slot, call, { gasLimit = FIXED_GAS, maxFee = FIXED_FEE, payerData = '0x' }, quiet = false) {
    const signer = this.wallets[slot];
    const sender = this.addr(slot);
    const { pv, ctx } = await this.previewCall(slot, call, { gasLimit, maxFee, payerData });
    const data = sponsorIface.encodeFunctionData('willPay', [ctx]);
    const ret = await this.rpc.send('eth_call', [{ from: sender, to: this.sponsor, data }, 'latest']);
    const approved = sponsorIface.decodeFunctionResult('willPay', ret)[0] === true;
    // Apply the state change exactly as the node would on approval: willPay writes persist only on true.
    const rc = await (await signer.sendTransaction({ to: this.sponsor, data, gasLimit: 400_000n })).wait();
    if (!quiet) this.log(`  (local) willPay(${slot}) -> ${approved}`);
    return { approved, pv, blockNumber: BigInt(rc.blockNumber) };
  }

  /** Local only: after an approved willPay, run the target call as an ordinary tx; returns whether it reverted. */
  async execTargetLocal(slot, call) {
    try { await (await this.wallets[slot].sendTransaction({ to: call.to, data: call.data, value: call.value ?? 0n, gasLimit: 300_000n })).wait(); return false; } catch { return true; }
  }
}

export { q };
