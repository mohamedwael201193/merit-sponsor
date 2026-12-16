// SPDX-License-Identifier: Apache-2.0
import { ethers } from 'ethers';
import { sponsorIface } from './abi.mjs';
import { q } from './rpc.mjs';

const big = (h) => (h === undefined || h === null || h === '0x' ? 0n : BigInt(h));
const same = (a, b) => Boolean(a && b) && a.toLowerCase() === b.toLowerCase();

async function readAt(rpc, to, data, blockTag) {
  try { return await rpc.send('eth_call', [{ to, data }, blockTag]); } catch { return null; }
}

async function appState(rpc, sponsor, app, user, blockTag) {
  const ui = await readAt(rpc, sponsor, sponsorIface.encodeFunctionData('userInfo', [app, user]), blockTag);
  const pl = await readAt(rpc, sponsor, sponsorIface.encodeFunctionData('firstTryPool', [app]), blockTag);
  if (ui === null || pl === null) return null;
  const [credit, owed, used] = sponsorIface.decodeFunctionResult('userInfo', ui);
  const [pool] = sponsorIface.decodeFunctionResult('firstTryPool', pl);
  return { credit: BigInt(credit), owed: BigInt(owed), usedFirstTry: Boolean(used), pool: BigInt(pool) };
}

function decodeSponsorLogs(receipt, sponsor) {
  const out = [];
  for (const log of receipt.logs ?? []) {
    if (!same(log.address, sponsor)) continue;
    try {
      const p = sponsorIface.parseLog({ topics: log.topics, data: log.data });
      if (!p) continue;
      const args = {};
      p.fragment.inputs.forEach((inp, i) => { args[inp.name] = typeof p.args[i] === 'bigint' ? p.args[i].toString() : String(p.args[i]); });
      out.push({ name: p.name, args });
    } catch { /* not a Merit event */ }
  }
  return out;
}

/**
 * inspect(hash, { rpc, sponsor, watchApps? })
 *
 * Reads receipt + tx and attributes the fee from: receipt type, status, gasUsed x effectiveGasPrice,
 * the sender's balance at block-1 and at block, and the decoded Merit events. `sponsor` is the
 * MeritSponsor we expect as payer. watchApps: extra app addresses whose pool/credit are read at
 * both heights (tenant isolation).
 *
 * classification (evidence):  SPONSORED_SUCCESS | SPONSORED_REVERT | DECLINED_SENDER_PAID
 * classification (not evidence): INCONCLUSIVE_TIMEOUT (no receipt), NOT_SPONSORED (type != 0x53),
 *   OTHER_PAYER, HISTORY_UNAVAILABLE (state at block-1 pruned), UNRESOLVED_ATTRIBUTION.
 */
export async function inspect(hash, { rpc, sponsor, watchApps = [] }) {
  const [receipt, tx] = await Promise.all([
    rpc.send('eth_getTransactionReceipt', [hash]),
    rpc.send('eth_getTransactionByHash', [hash]),
  ]);
  if (!receipt) return { found: false, hash, classification: 'INCONCLUSIVE_TIMEOUT', evidence: false, reasons: ['no receipt (pending, dropped or unknown)'] };

  const blockNumber = big(receipt.blockNumber);
  const type = String(receipt.type ?? tx?.type ?? '0x0').toLowerCase();
  const status = big(receipt.status) === 1n ? 1 : 0;
  const sender = ethers.getAddress(receipt.from);
  const to = receipt.to ? ethers.getAddress(receipt.to) : null;
  const payerRaw = receipt.payer ?? tx?.payer ?? null;
  const payer = payerRaw ? ethers.getAddress(payerRaw) : null;
  const gasUsed = big(receipt.gasUsed);
  const effectiveGasPrice = big(receipt.effectiveGasPrice ?? tx?.gasPrice);
  const feeWei = gasUsed * effectiveGasPrice;
  const gasLimit = tx?.gas ? big(tx.gas) : null;
  const maxFeePerGas = tx?.maxFeePerGas ? big(tx.maxFeePerGas) : null;
  const valueWei = big(tx?.value);
  const events = decodeSponsorLogs(receipt, sponsor);
  const sponsoredEvt = events.find((e) => e.name === 'Sponsored' && same(e.args.user, sender));

  const reasons = [];
  const result = {
    found: true, hash, type, status, blockNumber, sender, to, payer, gasLimit, maxFeePerGas, gasUsed,
    effectiveGasPrice, feeWei, valueWei, events,
    sponsoredSource: sponsoredEvt ? Number(sponsoredEvt.args.source) : null,
    sponsoredReserveWei: sponsoredEvt ? BigInt(sponsoredEvt.args.reserve) : null,
    senderBalanceBefore: null, senderBalanceAfter: null, senderDeltaWei: null,
    creditBefore: null, creditAfter: null, creditDeltaWei: null, poolBefore: null, poolAfter: null,
    otherApps: {}, reasons,
  };

  // sender balance at block-1 and block
  const prev = q(blockNumber - 1n); const cur = q(blockNumber);
  let historyOk = true;
  try {
    const [b0, b1] = await Promise.all([
      rpc.send('eth_getBalance', [sender, prev]), rpc.send('eth_getBalance', [sender, cur]),
    ]);
    result.senderBalanceBefore = big(b0); result.senderBalanceAfter = big(b1);
    result.senderDeltaWei = result.senderBalanceAfter - result.senderBalanceBefore;
  } catch { historyOk = false; reasons.push('sender balance at block-1/block unavailable (pruned history)'); }

  // credit/pool of the target app and any watched apps, read at both heights
  if (sponsor && to) {
    const [s0, s1] = await Promise.all([appState(rpc, sponsor, to, sender, prev), appState(rpc, sponsor, to, sender, cur)]);
    if (s0 && s1) {
      Object.assign(result, { creditBefore: s0.credit, creditAfter: s1.credit, creditDeltaWei: s1.credit - s0.credit, poolBefore: s0.pool, poolAfter: s1.pool });
    }
  }
  for (const app of watchApps) {
    const a = ethers.getAddress(app);
    const [s0, s1] = await Promise.all([appState(rpc, sponsor, a, sender, prev), appState(rpc, sponsor, a, sender, cur)]);
    result.otherApps[a] = s0 && s1
      ? { creditBefore: s0.credit, creditAfter: s1.credit, poolBefore: s0.pool, poolAfter: s1.pool }
      : null;
  }

  // block isolation: other txs touching the sender in the same block would corrupt the delta
  let isolated = false;
  try {
    const blk = await rpc.send('eth_getBlockByNumber', [cur, true]);
    const others = (blk?.transactions ?? []).filter((t) => typeof t === 'object' && t.hash?.toLowerCase() !== hash.toLowerCase()
      && (same(t.from, sender) || same(t.to, sender)));
    isolated = blk && Array.isArray(blk.transactions) && blk.transactions.every((t) => typeof t === 'object') && others.length === 0;
    result.blockTxCount = blk?.transactions?.length ?? null;
    if (!isolated) reasons.push(others.length ? `${others.length} other tx(s) touch the sender in block ${blockNumber}` : 'block isolation could not be checked');
  } catch { reasons.push('block isolation could not be checked'); }

  // ---- classification
  let classification;
  if (type !== '0x53') classification = 'NOT_SPONSORED';
  else if (!same(payer, sponsor)) classification = 'OTHER_PAYER';
  else if (!historyOk) classification = 'HISTORY_UNAVAILABLE';
  else if (!isolated) classification = 'UNRESOLVED_ATTRIBUTION';
  else {
    const d = result.senderDeltaWei;
    const approved = Boolean(sponsoredEvt) && same(sponsoredEvt.args.app, to);
    if (status === 1 && approved && d === -valueWei) classification = 'SPONSORED_SUCCESS';
    else if (status === 0 && approved && d === 0n) classification = 'SPONSORED_REVERT';
    else if (status === 0 && !approved && d === -feeWei) classification = 'DECLINED_SENDER_PAID';
    else { classification = 'UNRESOLVED_ATTRIBUTION'; reasons.push(`delta ${d} does not match status ${status} / approval ${approved} / fee ${feeWei} / value ${valueWei}`); }
  }
  result.classification = classification;
  result.evidence = ['SPONSORED_SUCCESS', 'SPONSORED_REVERT', 'DECLINED_SENDER_PAID'].includes(classification);
  return result;
}

const s = (v) => (v === null || v === undefined ? null : typeof v === 'bigint' ? v.toString() : v);

/** The exact set of numbers an evidence file claims, as JSON-safe strings. verifyEvidence re-derives this. */
export function toClaims(r) {
  const oa = {};
  for (const [k, v] of Object.entries(r.otherApps ?? {})) {
    oa[k] = v && Object.fromEntries(Object.entries(v).map(([a, b]) => [a, s(b)]));
  }
  return {
    type: r.type, status: r.status, blockNumber: s(r.blockNumber), sender: r.sender, to: r.to, payer: r.payer,
    gasLimit: s(r.gasLimit), maxFeePerGas: s(r.maxFeePerGas), gasUsed: s(r.gasUsed),
    effectiveGasPrice: s(r.effectiveGasPrice), feeWei: s(r.feeWei), valueWei: s(r.valueWei),
    senderBalanceBefore: s(r.senderBalanceBefore), senderBalanceAfter: s(r.senderBalanceAfter), senderDeltaWei: s(r.senderDeltaWei),
    sponsoredSource: s(r.sponsoredSource), sponsoredReserveWei: s(r.sponsoredReserveWei),
    creditBefore: s(r.creditBefore), creditAfter: s(r.creditAfter), creditDeltaWei: s(r.creditDeltaWei),
    poolBefore: s(r.poolBefore), poolAfter: s(r.poolAfter), otherApps: oa, events: r.events, classification: r.classification,
  };
}
