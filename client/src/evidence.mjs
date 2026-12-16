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

export async function writeEvidence(dir, filename, doc, secrets = []) {
  const text = `${JSON.stringify({ schema: EVIDENCE_SCHEMA, ...doc }, (_, x) => (typeof x === 'bigint' ? x.toString() : x), 2)}\n`;
  assertNoSecrets(text, secrets);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, filename);
  await writeFile(file, text);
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

/**
 * verifyEvidence(dir, { rpc })  -- KEYLESS: only read RPC methods are used, no wallet is loaded.
 * For every hash in dir/*.json (top level) re-fetches it and re-checks every claimed number.
 * Files that are not live (dry-run / local-anvil) are reported SKIP: they contain no chain evidence.
 * Returns { rows, ok, pass, fail, skip }.
 */
export async function verifyEvidence(dir, { rpc }) {
  const names = (await readdir(dir)).filter((n) => n.endsWith('.json')).sort();
  const rows = [];
  const chainId = BigInt(await rpc.send('eth_chainId', []));
  for (const name of names) {
    let doc;
    try { doc = JSON.parse(await readFile(path.join(dir, name), 'utf8')); } catch (e) {
      rows.push({ file: name, role: '-', hash: '-', result: 'FAIL', detail: `unreadable JSON: ${e.message}` }); continue;
    }
    if (doc.schema !== EVIDENCE_SCHEMA) { rows.push({ file: name, role: '-', hash: '-', result: 'FAIL', detail: `unknown schema ${doc.schema}` }); continue; }
    if (doc.live !== true) {
      rows.push({ file: name, role: '-', hash: '-', result: 'SKIP', detail: `not run live (mode ${doc.mode}); contains no chain evidence` }); continue;
    }
    if (BigInt(doc.chainId ?? 0) !== chainId) {
      rows.push({ file: name, role: '-', hash: '-', result: 'FAIL', detail: `file chainId ${doc.chainId} != rpc chainId ${chainId}` }); continue;
    }
    if (!Array.isArray(doc.txs) || doc.txs.length === 0) {
      rows.push({ file: name, role: '-', hash: '-', result: 'FAIL', detail: 'live evidence file lists no transactions' }); continue;
    }
    for (const t of doc.txs) {
      const row = { file: name, role: t.role ?? '-', hash: t.hash };
      try {
        const fresh = await inspect(t.hash, { rpc, sponsor: doc.sponsor, watchApps: Object.keys(t.claims?.otherApps ?? {}) });
        if (!fresh.found) { rows.push({ ...row, result: 'FAIL', detail: 'hash not found on rpc' }); continue; }
        const mism = diff(t.claims ?? {}, toClaims(fresh));
        const detail = [];
        if (!t.context && !EVIDENCE_CLASSES.includes(t.claims?.classification)) detail.push(`claimed class ${t.claims?.classification} is not an evidence class`);
        if (BigInt(fresh.feeWei) !== BigInt(fresh.gasUsed) * BigInt(fresh.effectiveGasPrice)) detail.push('fee != gasUsed x effectiveGasPrice');
        for (const m of mism) detail.push(`${m.key}: claimed ${stable(m.claimed)} fresh ${stable(m.fresh)}`);
        rows.push({ ...row, class: fresh.classification, result: detail.length ? 'FAIL' : 'PASS', detail: detail.join('; ') });
      } catch (e) {
        rows.push({ ...row, result: 'FAIL', detail: `re-fetch error: ${String(e.message).slice(0, 160)}` });
      }
    }
  }
  const count = (r) => rows.filter((x) => x.result === r).length;
  return { rows, ok: count('FAIL') === 0, pass: count('PASS'), fail: count('FAIL'), skip: count('SKIP'), chainId };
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
