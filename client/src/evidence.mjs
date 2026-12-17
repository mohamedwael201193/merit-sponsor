// SPDX-License-Identifier: Apache-2.0
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { inspect, toClaims } from './inspect.mjs';
import { EVIDENCE_CLASSES, CHAIN_ID } from './constants.mjs';

export const EVIDENCE_SCHEMA = 'merit-evidence/1';

const stable = (v) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x));

/** Throws if any secret string appears in the text that is about to be written. */
export function assertNoSecrets(text, secrets = []) {
  for (const sec of secrets) {
    if (sec && text.toLowerCase().includes(String(sec).toLowerCase().replace(/^0x/, ''))) {
      throw new Error('refusing to write evidence: it contains a secret');
    }
  }
}

export async function writeEvidence(dir, filename, doc, secrets = [], { overwrite = true } = {}) {
  const text = `${JSON.stringify({ schema: EVIDENCE_SCHEMA, ...doc }, (_, x) => (typeof x === 'bigint' ? x.toString() : x), 2)}\n`;
  assertNoSecrets(text, secrets);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, filename);
  await writeFile(file, text, { flag: overwrite ? 'w' : 'wx' }); // live evidence is written with overwrite:false
  return file;
}

function diff(claimed, fresh, prefix = '') {
  const out = [];
  for (const k of Object.keys(claimed)) {
    const c = claimed[k]; const f = fresh?.[k];
    if (c && typeof c === 'object' && !Array.isArray(c) && f && typeof f === 'object' && !Array.isArray(f)) {
      out.push(...diff(c, f, `${prefix}${k}.`));
    } else if (stable(c) !== stable(f ?? null)) {
      out.push({ key: `${prefix}${k}`, claimed: c, fresh: f ?? null });
    }
  }
  return out;
}

const HASH_RE = /^0x[0-9a-fA-F]{64}$/;

/**
 * verifyEvidence(dir, { rpc, sponsor, app }) -- KEYLESS: only read RPC methods are used, no wallet is loaded.
 *
 * `sponsor` (and `app`) are the pinned addresses from deployments/atlantic.json. A file is never trusted to name its own
 * sponsor: a file whose sponsor differs from the pin is FAIL. For every hash the transaction is fetched again and the
 * decision is re-derived from chain data (type, payer, status, gasUsed x effectiveGasPrice, sender balance at block-1 and
 * block, the Sponsored event, credit at block-1 and block). Every claim key the verifier derives must be present in the file
 * and equal; anything missing is FAIL, never skipped. Only a self-paid (non-0x53) transaction may be marked `context`.
 * Files that are not live are FAIL here: this folder holds live evidence only.
 */
export async function verifyEvidence(dir, { rpc, sponsor, app }) {
  if (!sponsor) throw new Error('verifyEvidence: the pinned sponsor address is required');
  const pinned = sponsor.toLowerCase();
  let names = [];
  try { names = (await readdir(dir)).filter((n) => n.endsWith('.json')).sort(); } catch { /* no folder yet: nothing to verify */ }
  const rows = [];
  const chainId = BigInt(await rpc.send('eth_chainId', []));
  const seen = new Map();
  const fail = (name, detail, extra = {}) => rows.push({ file: name, role: '-', hash: '-', result: 'FAIL', detail, ...extra });
  for (const name of names) {
    let doc;
    try { doc = JSON.parse(await readFile(path.join(dir, name), 'utf8')); } catch (e) { fail(name, `unreadable JSON: ${e.message}`); continue; }
    if (doc.schema !== EVIDENCE_SCHEMA) { fail(name, `unknown schema ${doc.schema}`); continue; }
    if (doc.live !== true) { fail(name, `not a live file (mode ${doc.mode}); only live evidence belongs in this folder`); continue; }
    if (BigInt(doc.chainId ?? 0) !== chainId) { fail(name, `file chainId ${doc.chainId} != rpc chainId ${chainId}`); continue; }
    if (String(doc.sponsor ?? '').toLowerCase() !== pinned) { fail(name, `file sponsor ${doc.sponsor} is not the pinned MeritSponsor ${sponsor}`); continue; }
    if (app && String(doc.app ?? '').toLowerCase() !== app.toLowerCase()) { fail(name, `file app ${doc.app} is not the pinned MeritPass ${app}`); continue; }
    if (!Array.isArray(doc.txs) || doc.txs.length === 0) { fail(name, 'live evidence file lists no transactions'); continue; }
    const badCheck = (doc.checks ?? []).filter((c) => c.pass !== true || stable(c.expected) !== stable(c.actual));
    if (!Array.isArray(doc.checks) || doc.checks.length === 0) { fail(name, 'live evidence file has no checks'); continue; }
    if (badCheck.length) fail(name, `recorded check(s) not satisfied: ${badCheck.map((c) => c.id).join(', ')}`);
    for (const t of doc.txs) {
      const row = { file: name, role: t.role ?? '-', hash: t.hash };
      if (!HASH_RE.test(String(t.hash))) { rows.push({ ...row, result: 'FAIL', detail: 'not a transaction hash' }); continue; }
      const key = t.hash.toLowerCase();
      if (seen.has(key)) { rows.push({ ...row, result: 'FAIL', detail: `hash already used in ${seen.get(key)}` }); continue; }
      seen.set(key, name);
      try {
        const fresh = await inspect(t.hash, { rpc, sponsor, watchApps: Object.keys(t.claims?.otherApps ?? {}) });
        if (!fresh.found) { rows.push({ ...row, result: 'FAIL', detail: 'hash not found on rpc' }); continue; }
        const freshClaims = toClaims(fresh);
        const detail = [];
        if (!t.claims || typeof t.claims !== 'object') detail.push('no claims');
        const missing = Object.keys(freshClaims).filter((k) => !(k in (t.claims ?? {})));
        if (missing.length) detail.push(`missing claims: ${missing.join(', ')}`);
        if (t.context === true) { if (fresh.type === '0x53') detail.push('a sponsored (0x53) transaction cannot be marked context'); }
        else if (!EVIDENCE_CLASSES.includes(fresh.classification)) detail.push(`chain says ${fresh.classification}, which is not an evidence class`);
        if (BigInt(fresh.feeWei) !== BigInt(fresh.gasUsed) * BigInt(fresh.effectiveGasPrice)) detail.push('fee != gasUsed x effectiveGasPrice');
        for (const m of diff(t.claims ?? {}, freshClaims)) detail.push(`${m.key}: claimed ${stable(m.claimed)} fresh ${stable(m.fresh)}`);
        rows.push({ ...row, class: fresh.classification, result: detail.length ? 'FAIL' : 'PASS', detail: detail.join('; ') });
      } catch (e) {
        rows.push({ ...row, result: 'FAIL', detail: `re-fetch error: ${String(e.message).slice(0, 160)}` });
      }
    }
  }
  const count = (r) => rows.filter((x) => x.result === r).length;
  return { rows, ok: count('FAIL') === 0, pass: count('PASS'), fail: count('FAIL'), skip: 0, files: names.length, chainId };
}

export function formatTable(rows) {
  const cols = ['result', 'file', 'role', 'class', 'hash'];
  const cell = (r, c) => String(r[c] ?? '-');
  const w = Object.fromEntries(cols.map((c) => [c, Math.max(c.length, ...rows.map((r) => cell(r, c).length))]));
  const line = (r) => cols.map((c) => cell(r, c).padEnd(w[c])).join('  ');
  const out = [line(Object.fromEntries(cols.map((c) => [c, c.toUpperCase()]))), cols.map((c) => '-'.repeat(w[c])).join('  ')];
  for (const r of rows) { out.push(line(r)); if (r.detail && r.result !== 'PASS') out.push(`    ${r.detail}`); }
  return out.join('\n');
}

export { CHAIN_ID };
