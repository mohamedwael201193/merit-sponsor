import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { verifyEvidence, writeEvidence, assertNoSecrets, EVIDENCE_SCHEMA } from '../src/evidence.mjs';
import { inspect, toClaims } from '../src/inspect.mjs';
import { SPONSOR, APP } from './helpers/fake-rpc.mjs';
import { scenario, HASH } from './helpers/scenarios.mjs';

const CHECKS = [{ id: 'x', desc: 'd', expected: '1', actual: '1', pass: true }];
async function evidenceFor(kind, { live = true, context = false } = {}) {
  const s = scenario(kind);
  const r = await inspect(HASH, { rpc: s.rpc, sponsor: SPONSOR });
  const doc = { kata: 1, slug: 'x', mode: live ? 'live' : 'dry-run', live, chainId: 688689, sponsor: SPONSOR, app: APP, checks: CHECKS, txs: [{ role: 'spend', hash: HASH, ...(context ? { context: true } : {}), claims: toClaims(r) }] };
  return { s, doc };
}
const withDir = async (fn) => { const dir = await mkdtemp(path.join(os.tmpdir(), 'merit-ev-')); try { await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); } };
const pin = { sponsor: SPONSOR, app: APP };

test('verify: every claimed number re-checks to the wei -> PASS', async () => withDir(async (dir) => {
  const { s, doc } = await evidenceFor('success');
  await writeEvidence(dir, '01-x.json', doc);
  const v = await verifyEvidence(dir, { rpc: s.rpc, ...pin });
  assert.equal(v.ok, true); assert.equal(v.pass, 1); assert.equal(v.rows[0].class, 'SPONSORED_SUCCESS');
}));

test('verify: one wei of difference in any claim is FAIL and names the key', async () => withDir(async (dir) => {
  const { s, doc } = await evidenceFor('success');
  doc.txs[0].claims.feeWei = (BigInt(doc.txs[0].claims.feeWei) + 1n).toString();
  await writeEvidence(dir, '01-x.json', doc);
  const v = await verifyEvidence(dir, { rpc: s.rpc, ...pin });
  assert.equal(v.ok, false); assert.match(v.rows[0].detail, /feeWei/);
}));

test('verify: a claim that is missing from the file is FAIL, never skipped', async () => withDir(async (dir) => {
  const { s, doc } = await evidenceFor('success');
  delete doc.txs[0].claims.creditDeltaWei; delete doc.txs[0].claims.payer;
  await writeEvidence(dir, '01-x.json', doc);
  const v = await verifyEvidence(dir, { rpc: s.rpc, ...pin });
  assert.equal(v.ok, false); assert.match(v.rows[0].detail, /missing claims: .*payer.*creditDeltaWei|missing claims: .*creditDeltaWei.*payer/);
}));

test('verify: tampered credit, an unknown hash and a non-evidence class all FAIL', async () => withDir(async (dir) => {
  const { s, doc } = await evidenceFor('success');
  doc.txs[0].claims.creditDeltaWei = '-1';
  await writeEvidence(dir, 'a.json', doc);
  const gone = JSON.parse(JSON.stringify(doc)); gone.txs[0].hash = '0x' + '22'.repeat(32);
  await writeEvidence(dir, 'b.json', gone);
  const ne = await evidenceFor('notsponsored');
  await writeEvidence(dir, 'c.json', ne.doc);
  const v = await verifyEvidence(dir, { rpc: s.rpc, ...pin });
  assert.equal(v.fail, 3);
  assert.match(v.rows.find((r) => r.file === 'a.json').detail, /creditDeltaWei/);
  assert.match(v.rows.find((r) => r.file === 'b.json').detail, /not found/);
}));

test('verify: FORGERY. A file that names the kit ChallengeSponsor as sponsor and cites its decline with empty claims is FAIL', async () => withDir(async (dir) => {
  // Same shape as the file the review used: a ChallengeSponsor decline presented as Merit evidence.
  const { s } = await evidenceFor('otherpayer');
  const forged = { schema: EVIDENCE_SCHEMA, live: true, mode: 'live', chainId: 688689, sponsor: '0xfa219F1493D5ee63cEbC266327E40F0A299D431B', title: 'Merit sponsored use, credit fell by 999 PROS',
    checks: [{ id: 'x', pass: true, expected: '999', actual: '999' }],
    txs: [{ role: 'sponsored-use', context: true, hash: HASH, claims: {} }, { role: 'declined-use', hash: HASH, claims: { classification: 'DECLINED_SENDER_PAID' } }] };
  await writeFile(path.join(dir, 'a.json'), JSON.stringify(forged));
  const v = await verifyEvidence(dir, { rpc: s.rpc, ...pin });
  assert.equal(v.ok, false); assert.equal(v.pass, 0);
  assert.match(v.rows[0].detail, /not the pinned MeritSponsor/);
}));

test('verify: FORGERY 2. Pinned sponsor named, but the transaction was paid by someone else: FAIL', async () => withDir(async (dir) => {
  const { s, doc } = await evidenceFor('otherpayer');
  doc.txs[0].claims.classification = 'SPONSORED_SUCCESS';
  await writeEvidence(dir, 'a.json', doc);
  const v = await verifyEvidence(dir, { rpc: s.rpc, ...pin });
  assert.equal(v.ok, false); assert.match(v.rows[0].detail, /not an evidence class|classification|payer/);
}));

test('verify: a sponsored (0x53) transaction cannot be waved through as context', async () => withDir(async (dir) => {
  const { s, doc } = await evidenceFor('success', { context: true });
  await writeEvidence(dir, 'a.json', doc);
  const v = await verifyEvidence(dir, { rpc: s.rpc, ...pin });
  assert.equal(v.ok, false); assert.match(v.rows[0].detail, /cannot be marked context/);
}));

test('verify: the same hash cited twice, a file with no checks and a failed recorded check are FAIL', async () => withDir(async (dir) => {
  const { s, doc } = await evidenceFor('success');
  await writeEvidence(dir, 'a.json', doc); await writeEvidence(dir, 'b.json', doc);
  const nochk = { ...doc, checks: [] }; await writeEvidence(dir, 'c.json', nochk);
  const badchk = { ...doc, checks: [{ id: 'y', expected: '1', actual: '2', pass: false }] }; await writeEvidence(dir, 'd.json', badchk);
  const v = await verifyEvidence(dir, { rpc: s.rpc, ...pin });
  assert.ok(v.rows.some((r) => /already used/.test(r.detail)));
  assert.ok(v.rows.some((r) => /no checks/.test(r.detail)));
  assert.ok(v.rows.some((r) => /recorded check/.test(r.detail)));
  assert.equal(v.ok, false);
}));

test('verify: non-live files, bad JSON and wrong schema are FAIL in the live evidence folder', async () => withDir(async (dir) => {
  const { s, doc } = await evidenceFor('success', { live: false });
  await writeEvidence(dir, 'merit-01.dryrun.json', doc);
  await writeFile(path.join(dir, 'bad.json'), '{nope');
  await writeFile(path.join(dir, 'schema.json'), JSON.stringify({ schema: 'other' }));
  const v = await verifyEvidence(dir, { rpc: s.rpc, ...pin });
  assert.equal(v.fail, 3); assert.equal(v.ok, false);
}));

test('verify: an empty or missing folder verifies nothing and fails nothing', async () => withDir(async (dir) => {
  const v = await verifyEvidence(path.join(dir, 'nope'), { rpc: scenario('success').rpc, ...pin });
  assert.equal(v.ok, true); assert.equal(v.files, 0);
}));

test('verify is keyless: it only issues read-only RPC methods', async () => withDir(async (dir) => {
  const { s, doc } = await evidenceFor('success');
  await writeEvidence(dir, 'e.json', doc);
  await verifyEvidence(dir, { rpc: s.rpc, ...pin });
  assert.deepEqual(s.rpc.calls.filter((c) => /send|sign|personal|unlock/i.test(c.method)), []);
}));

test('writeEvidence: refuses secrets, and live files are never overwritten', async () => withDir(async (dir) => {
  assert.throws(() => assertNoSecrets('{"x":"0x' + 'ab'.repeat(32) + '"}', ['0x' + 'ab'.repeat(32)]), /secret/);
  await assert.rejects(writeEvidence(dir, 'e.json', { note: 'ab'.repeat(32) }, ['0x' + 'ab'.repeat(32)]), /secret/);
  await writeEvidence(dir, 'live.json', { a: 1 }, [], { overwrite: false });
  await assert.rejects(writeEvidence(dir, 'live.json', { a: 2 }, [], { overwrite: false }), /EEXIST/);
}));
