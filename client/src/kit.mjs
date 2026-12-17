// SPDX-License-Identifier: Apache-2.0
// Keyless re-check of the five kit transactions in evidence/kit/ against the public RPC.
// Only read methods are used. Every field is PASS, FAIL or "not checked"; a field the RPC cannot
// answer (e.g. pruned history) is never reported as PASS.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { ethers } from 'ethers';
import { q } from './rpc.mjs';

export const KIT_FIELDS = ['type', 'status', 'payer', 'fee', 'senderDelta', 'quotaReserved', 'budgetBefore', 'budgetAfter', 'budgetStep'];
export const NOT_CHECKED = 'not checked';
const TOPIC_QUOTA_RESERVED = ethers.id('QuotaReserved(address,uint64,uint256,uint256)');
const budgetIface = new ethers.Interface(['function remainingBudgetWei(address account) view returns (uint256)']);

const big = (h) => (h === undefined || h === null || h === '0x' ? 0n : BigInt(h));
const same = (a, b) => Boolean(a && b) && String(a).toLowerCase() === String(b).toLowerCase();
const nc = (why) => ({ r: NOT_CHECKED, why });
const ok = (note) => ({ r: 'PASS', note });
const bad = (why) => ({ r: 'FAIL', why });
const eq = (what, claimed, fresh) => (String(claimed) === String(fresh) ? ok() : bad(`${what}: claimed ${claimed}, chain ${fresh}`));
const gweiToWei = (g) => ethers.parseUnits(String(g), 'gwei');

/** Collects the claims of every kit file: boundary-summary transactions, inspect/<hash>.json, and the quota snapshots in the challenge files. */
export async function loadKitEvidence(dir) {
  const readJson = async (f) => JSON.parse(await readFile(path.join(dir, f), 'utf8'));
  const summary = await readJson('boundary-summary.json');
  const inspectDocs = {};
  try {
    for (const f of await readdir(path.join(dir, 'inspect'))) {
      if (f.endsWith('.json')) inspectDocs[f.replace(/\.json$/, '').toLowerCase()] = await readJson(path.join('inspect', f));
    }
  } catch { /* inspect/ is optional */ }
  // quota snapshots keyed by tx hash, from every other json in the directory
  const snaps = {};
  const visit = (o) => {
    if (!o || typeof o !== 'object') return;
    if (o.snapshotBefore && o.snapshotAfter) {
      const hash = (o.broadcastHash ?? o.precomputedTxHash ?? o.forensics?.txHash)?.toLowerCase();
      if (hash) (snaps[hash] ??= []).push({ payer: o.snapshotBefore.payer ?? o.payer, before: o.snapshotBefore.challengeQuota, after: o.snapshotAfter.challengeQuota });
    }
    for (const v of Object.values(o)) if (v && typeof v === 'object') visit(v);
  };
  for (const f of (await readdir(dir)).filter((n) => n.endsWith('.json') && n !== 'boundary-summary.json')) visit(await readJson(f));
  return { summary, inspectDocs, snaps };
}

async function safeCall(rpc, to, data, tag) {
  try { return await rpc.send('eth_call', [{ to, data }, tag]); } catch { return null; }
}
const budgetAt = async (rpc, payer, account, tag) => {
  const raw = await safeCall(rpc, payer, budgetIface.encodeFunctionData('remainingBudgetWei', [account]), tag);
  if (raw === null || raw === '0x') return null;
  return BigInt(budgetIface.decodeFunctionResult('remainingBudgetWei', raw)[0]);
};

/** Merges several results for one field: FAIL beats not checked beats PASS. */
function merge(list) {
  const f = list.filter((x) => x.r === 'FAIL');
  if (f.length) return bad(f.map((x) => x.why).join('; '));
  const n = list.filter((x) => x.r === NOT_CHECKED);
  if (n.length) return nc(n.map((x) => x.why).join('; '));
  return ok(list.map((x) => x.note).filter(Boolean).join('; '));
}

/** Re-checks one transaction. `sources` are the claim objects (summary entry, inspect file) that describe it. */
async function checkTx(rpc, hash, sources, snaps) {
  const res = Object.fromEntries(KIT_FIELDS.map((k) => [k, []]));
  const push = (k, v) => res[k].push(v);
  const [receipt, tx] = await Promise.all([rpc.send('eth_getTransactionReceipt', [hash]), rpc.send('eth_getTransactionByHash', [hash])]);
  if (!receipt) return { fields: Object.fromEntries(KIT_FIELDS.map((k) => [k, bad('no receipt on rpc')])) };

  const block = big(receipt.blockNumber);
  const type = String(receipt.type ?? tx?.type ?? '0x0').toLowerCase();
  const status = big(receipt.status) === 1n ? 1 : 0;
  const sender = ethers.getAddress(receipt.from);
  const payer = receipt.payer ?? tx?.payer ?? null;
  const fee = big(receipt.gasUsed) * big(receipt.effectiveGasPrice ?? tx?.gasPrice);
  const payerLogs = [];
  for (const l of receipt.logs ?? []) {
    if (l.topics?.[0]?.toLowerCase() === TOPIC_QUOTA_RESERVED && (!payer || same(l.address, payer))) {
      const [reservedWei, remainingWei] = ethers.AbiCoder.defaultAbiCoder().decode(['uint256', 'uint256'], l.data);
      payerLogs.push({ sender: ethers.getAddress(`0x${l.topics[1].slice(26)}`), reservedWei, remainingWei });
    }
  }
  const mine = payerLogs.filter((l) => same(l.sender, sender));

  // balance and budget history at block-1 and block
  let bal0 = null; let bal1 = null;
  try { [bal0, bal1] = (await Promise.all([rpc.send('eth_getBalance', [sender, q(block - 1n)]), rpc.send('eth_getBalance', [sender, q(block)])])).map(big); } catch { /* pruned */ }
  const payerAddr = payer ? ethers.getAddress(payer) : null;
  const quotaPayer = payerAddr ?? (snaps[hash.toLowerCase()] ?? []).map((x) => x.payer).find(Boolean) ?? null;

  for (const s of sources) {
    push('type', eq('type', s.type, type));
    push('status', eq('status', s.statusRaw, status));
    push('payer', s.payer == null ? (payer == null ? ok('none (self-paid)') : bad(`claimed no payer, chain ${payer}`)) : (same(s.payer, payer) ? ok() : bad(`payer: claimed ${s.payer}, chain ${payer}`)));
    const price = big(receipt.effectiveGasPrice ?? tx?.gasPrice);
    push('fee', String(s.actualGasFeeWei) === String(fee) && gweiToWei(s.effectiveGasPriceGwei) === price && String(s.gasUsed) === String(big(receipt.gasUsed))
      ? ok(`${big(receipt.gasUsed)} x ${price}`)
      : bad(`fee: claimed gasUsed ${s.gasUsed} x ${s.effectiveGasPriceGwei} gwei = ${s.actualGasFeeWei}, chain ${big(receipt.gasUsed)} x ${price} = ${fee}`));
    push('senderDelta', bal0 === null ? nc('balance history not served') : eq('senderDelta', s.senderDeltaWei, bal1 - bal0));
    // QuotaReserved amount
    const claimed = (s.sponsorLogs ?? []).filter((l) => l.kind === 'CHALLENGE_QUOTA_RESERVED');
    if (claimed.length === 0) push('quotaReserved', mine.length === 0 ? ok('none expected, none logged') : bad(`claimed no QuotaReserved, chain logs ${mine.length}`));
    else if (claimed.length !== mine.length) push('quotaReserved', bad(`claimed ${claimed.length} QuotaReserved log(s), chain ${mine.length}`));
    else push('quotaReserved', claimed.every((c, i) => String(c.reservedWei) === String(mine[i].reservedWei) && String(c.remainingWei) === String(mine[i].remainingWei))
      ? ok(`reserved ${mine[0].reservedWei}`) : bad(`QuotaReserved: claimed ${claimed.map((c) => c.reservedWei)}, chain ${mine.map((m) => m.reservedWei)}`));
  }

  // remainingBudgetWei at the stated snapshot blocks
  const stated = snaps[hash.toLowerCase()] ?? [];
  if (stated.length === 0) {
    push('budgetBefore', nc('evidence states no block for this tx'));
    push('budgetAfter', nc('evidence states no block for this tx'));
  }
  for (const sn of stated) {
    for (const [field, snap] of [['budgetBefore', sn.before], ['budgetAfter', sn.after]]) {
      if (!snap || snap.remainingWei === undefined || !snap.blockTag || !sn.payer) { push(field, nc('evidence states no value')); continue; }
      const v = await budgetAt(rpc, ethers.getAddress(sn.payer), snap.account, snap.blockTag);
      push(field, v === null ? nc(`historical state at ${snap.blockTag} not served`) : eq(`${field}@${snap.blockTag}`, snap.remainingWei, v));
    }
  }
  // the budget moves by exactly the logged reservation across the tx block
  if (quotaPayer) {
    const p = ethers.getAddress(quotaPayer);
    const [b0, b1] = [await budgetAt(rpc, p, sender, q(block - 1n)), await budgetAt(rpc, p, sender, q(block))];
    if (b0 === null || b1 === null) push('budgetStep', nc('historical state at tx block not served'));
    else if (mine.length) push('budgetStep', b0 - b1 === mine.reduce((a, l) => a + l.reservedWei, 0n) && b1 === mine[mine.length - 1].remainingWei ? ok(`${b0} -> ${b1}`) : bad(`budget ${b0} -> ${b1}, logged reserved ${mine.map((m) => m.reservedWei)} remaining ${mine.map((m) => m.remainingWei)}`));
    else push('budgetStep', b0 === b1 ? ok(`${b0} unchanged`) : bad(`no QuotaReserved logged but budget moved ${b0} -> ${b1}`));
  } else push('budgetStep', nc('no payer or stated budget for this tx'));

  const fields = {};
  for (const k of KIT_FIELDS) fields[k] = res[k].length ? merge(res[k]) : nc('no claim in evidence');
  return { fields };
}

/**
 * verifyKit(dir, { rpc }): returns { rows, ok, fail, notChecked, chainId }.
 * ok is false on any FAIL. "not checked" never counts as a pass and never as a failure.
 */
export async function verifyKit(dir, { rpc }) {
  const { summary, inspectDocs, snaps } = await loadKitEvidence(dir);
  const chainId = BigInt(await rpc.send('eth_chainId', []));
  const rows = [];
  if (BigInt(summary.chainId ?? 0) !== chainId) {
    rows.push({ hash: '-', label: 'boundary-summary.json', fields: {}, result: 'FAIL', detail: `evidence chainId ${summary.chainId} != rpc chainId ${chainId}` });
  }
  const txs = summary.transactions ?? [];
  if (txs.length === 0) rows.push({ hash: '-', label: 'boundary-summary.json', fields: {}, result: 'FAIL', detail: 'no transactions listed' });
  if (summary.confirmedTransactionCount !== undefined && summary.confirmedTransactionCount !== txs.length) {
    rows.push({ hash: '-', label: 'boundary-summary.json', fields: {}, result: 'FAIL', detail: `confirmedTransactionCount ${summary.confirmedTransactionCount} != ${txs.length} listed` });
  }
  for (const t of txs) {
    const hash = t.txHash;
    const sources = [t]; const ins = inspectDocs[String(hash).toLowerCase()];
    if (ins) sources.push(ins);
    let fields; let detail = '';
    try { ({ fields } = await checkTx(rpc, hash, sources, snaps)); } catch (e) {
      fields = Object.fromEntries(KIT_FIELDS.map((k) => [k, bad('rpc error')])); detail = String(e?.message ?? e).slice(0, 160);
    }
    const failed = KIT_FIELDS.filter((k) => fields[k].r === 'FAIL');
    const notChecked = KIT_FIELDS.filter((k) => fields[k].r === NOT_CHECKED);
    rows.push({
      hash, label: t.label ?? '-', block: t.blockNumber, fields, result: failed.length ? 'FAIL' : 'PASS', notChecked,
      detail: [detail, ...failed.map((k) => `${k}: ${fields[k].why}`)].filter(Boolean).join('; '),
    });
  }
  const fail = rows.filter((r) => r.result === 'FAIL').length;
  return { rows, ok: fail === 0, fail, pass: rows.length - fail, notChecked: rows.reduce((n, r) => n + (r.notChecked?.length ?? 0), 0), chainId };
}

const short = (h) => (h && h.length > 14 ? `${h.slice(0, 10)}..${h.slice(-4)}` : h);
export function formatKitTable(rows) {
  const heads = ['tx', 'label', ...KIT_FIELDS, 'result'];
  const cells = rows.map((r) => [short(r.hash), String(r.label).replace(/^\d+-[a-z-]+\//, ''), ...KIT_FIELDS.map((k) => r.fields[k]?.r ?? '-'), r.result]);
  const w = heads.map((h, i) => Math.max(h.length, ...cells.map((c) => String(c[i]).length)));
  const line = (c) => c.map((x, i) => String(x).padEnd(w[i])).join('  ');
  const out = [line(heads), w.map((n) => '-'.repeat(n)).join('  '), ...cells.map(line)];
  for (const r of rows) if (r.detail) out.push(`  ! ${short(r.hash)}: ${r.detail}`);
  return out.join('\n');
}
