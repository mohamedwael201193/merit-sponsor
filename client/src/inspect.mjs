// SPDX-License-Identifier: Apache-2.0
import { ethers } from 'ethers';
import { sponsorIface } from './abi.mjs';
import { q } from './rpc.mjs';

const big = (h) => (h === undefined || h === null || h === '0x' ? 0n : BigInt(h));
const same = (a, b) => Boolean(a && b) && a.toLowerCase() === b.toLowerCase();

async function readAt(rpc, to, data, blockTag) {
  try { return await rpc.send('eth_call', [{ to, data }, blockTag]); } catch { return null; }
}

async function creditAt(rpc, sponsor, app, user, blockTag) {
  const raw = await readAt(rpc, sponsor, sponsorIface.encodeFunctionData('creditOf', [app, user]), blockTag);
  // '0x' = no contract at that height (for example a block from before Merit was deployed): not readable, not zero
  if (raw === null || raw === '0x') return null;
  try { return BigInt(sponsorIface.decodeFunctionResult('creditOf', raw)[0]); } catch { return null; }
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
 * MeritSponsor we expect as payer (always pinned by the caller). watchApps: extra app addresses whose
 * credit for the sender is read at both heights (isolation).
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
  if (!sponsor) throw new Error('inspect: the expected sponsor address must be given (it is pinned, never read from a file)');

  const reasons = [];
  const result = {
    found: true, hash, type, status, blockNumber, sender, to, payer, gasLimit, maxFeePerGas, gasUsed,
    effectiveGasPrice, feeWei, valueWei, events,
    sponsor: sponsor ? ethers.getAddress(sponsor) : null,
    sponsoredReserveWei: sponsoredEvt ? BigInt(sponsoredEvt.args.reserved) : null,
    sponsoredCreditAfter: sponsoredEvt ? BigInt(sponsoredEvt.args.credit) : null,
    senderBalanceBefore: null, senderBalanceAfter: null, senderDeltaWei: null,
    creditBefore: null, creditAfter: null, creditDeltaWei: null,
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

  // credit of the sender for the target app and any watched apps, read at both heights
  if (sponsor && to) {
    const [c0, c1] = await Promise.all([creditAt(rpc, sponsor, to, sender, prev), creditAt(rpc, sponsor, to, sender, cur)]);
    if (c0 !== null && c1 !== null) Object.assign(result, { creditBefore: c0, creditAfter: c1, creditDeltaWei: c1 - c0 });
  }
  for (const app of watchApps) {
    const a = ethers.getAddress(app);
    const [c0, c1] = await Promise.all([creditAt(rpc, sponsor, a, sender, prev), creditAt(rpc, sponsor, a, sender, cur)]);
    result.otherApps[a] = c0 !== null && c1 !== null ? { creditBefore: c0, creditAfter: c1 } : null;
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
  else if (result.creditDeltaWei === null || Object.values(result.otherApps).some((v) => v === null)) { classification = 'HISTORY_UNAVAILABLE'; reasons.push('credit at block-1/block unavailable'); }
  else {
    const d = result.senderDeltaWei;
    const reserve = (gasLimit ?? 0n) * (maxFeePerGas ?? 0n);
    const approved = Boolean(sponsoredEvt) && same(sponsoredEvt.args.app, to)
      && result.sponsoredReserveWei === reserve && result.creditDeltaWei === -reserve
      && result.sponsoredCreditAfter === result.creditAfter;
    const othersUnchanged = Object.values(result.otherApps).every((v) => v.creditBefore === v.creditAfter);
    if (status === 1 && approved && d === -valueWei) classification = 'SPONSORED_SUCCESS';
    else if (status === 0 && approved && d === 0n) classification = 'SPONSORED_REVERT';
    else if (status === 0 && !sponsoredEvt && result.creditDeltaWei === 0n && othersUnchanged && d === -feeWei) classification = 'DECLINED_SENDER_PAID';
    else { classification = 'UNRESOLVED_ATTRIBUTION'; reasons.push(`delta ${d} / credit delta ${result.creditDeltaWei} does not match status ${status} / approval ${approved} / fee ${feeWei} / value ${valueWei} / reserve ${reserve}`); }
  }
  result.classification = classification;
  result.evidence = ['SPONSORED_SUCCESS', 'SPONSORED_REVERT', 'DECLINED_SENDER_PAID'].includes(classification);
  return result;
}

const s = (v) => (v === null || v === undefined ? null : typeof v === 'bigint' ? v.toString() : v);

/** The exact set of numbers an evidence file claims, as JSON-safe strings. verifyEvidence re-derives this. */
export function toClaims(r) {
  const oa = {};
  for (const [k, v] of Object.entries(r.otherApps ?? {})) oa[k] = v && Object.fromEntries(Object.entries(v).map(([a, b]) => [a, s(b)]));
  return {
    sponsor: r.sponsor, type: r.type, status: r.status, blockNumber: s(r.blockNumber), sender: r.sender, to: r.to, payer: r.payer,
    gasLimit: s(r.gasLimit), maxFeePerGas: s(r.maxFeePerGas), gasUsed: s(r.gasUsed),
    effectiveGasPrice: s(r.effectiveGasPrice), feeWei: s(r.feeWei), valueWei: s(r.valueWei),
    senderBalanceBefore: s(r.senderBalanceBefore), senderBalanceAfter: s(r.senderBalanceAfter), senderDeltaWei: s(r.senderDeltaWei),
    sponsoredReserveWei: s(r.sponsoredReserveWei), sponsoredCreditAfter: s(r.sponsoredCreditAfter),
    creditBefore: s(r.creditBefore), creditAfter: s(r.creditAfter), creditDeltaWei: s(r.creditDeltaWei),
    otherApps: oa, events: r.events, classification: r.classification,
  };
}
