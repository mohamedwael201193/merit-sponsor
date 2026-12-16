import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { verifyEvidence, writeEvidence, assertNoSecrets, EVIDENCE_SCHEMA } from '../src/evidence.mjs';
import { inspect, toClaims } from '../src/inspect.mjs';
import { SPONSOR, APP } from './helpers/fake-rpc.mjs';
import { scenario, HASH } from './helpers/scenarios.mjs';

async function evidenceFor(kind, { live = true } = {}) {
  const s = scenario(kind);
  const r = await inspect(HASH, { rpc: s.rpc, sponsor: SPONSOR });
  const doc = { kata: 'x', mode: live ? 'live' : 'dry-run', live, chainId: 688689, sponsor: SPONSOR, app: APP, txs: live ? [{ role: 'spend', hash: HASH, claims: toClaims(r) }] : [] };
  return { s, doc };
}

test('verify: every claimed number re-checks to the wei -> PASS', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'merit-ev-'));
  try {
    const { s, doc } = await evidenceFor('success');
    await writeEvidence(dir, 'merit-02-x.json', doc);
    const v = await verifyEvidence(dir, { rpc: s.rpc });
    assert.equal(v.ok, true); assert.equal(v.pass, 1); assert.equal(v.rows[0].class, 'SPONSORED_SUCCESS');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('verify: one wei of difference in any claim is FAIL and names the key', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'merit-ev-'));
  try {
    const { s, doc } = await evidenceFor('success');
    doc.txs[0].claims.feeWei = (BigInt(doc.txs[0].claims.feeWei) + 1n).toString();
    await writeEvidence(dir, 'merit-02-x.json', doc);
    const v = await verifyEvidence(dir, { rpc: s.rpc });
    assert.equal(v.ok, false); assert.equal(v.fail, 1); assert.match(v.rows[0].detail, /feeWei/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('verify: tampered credit, a missing hash and a non-evidence class all FAIL', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'merit-ev-'));
  try {
    const { s, doc } = await evidenceFor('success');
    doc.txs[0].claims.creditDeltaWei = '-1';
    await writeEvidence(dir, 'a.json', doc);
    const gone = JSON.parse(JSON.stringify(doc)); gone.txs[0].hash = '0x' + '22'.repeat(32);
    await writeEvidence(dir, 'b.json', gone);
    const ne = await evidenceFor('notsponsored');
    await writeEvidence(dir, 'c.json', ne.doc);
    const v = await verifyEvidence(dir, { rpc: s.rpc });
    assert.equal(v.fail, 3);
    assert.match(v.rows.find((r) => r.file === 'a.json').detail, /creditDeltaWei/);
    assert.match(v.rows.find((r) => r.file === 'b.json').detail, /not found/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('verify: dry-run / local files are SKIP (no chain evidence), bad JSON and wrong schema FAIL', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'merit-ev-'));
  try {
    const { s, doc } = await evidenceFor('success', { live: false });
    await writeEvidence(dir, 'merit-01.dryrun.json', doc);
    await writeFile(path.join(dir, 'bad.json'), '{nope');
    await writeFile(path.join(dir, 'schema.json'), JSON.stringify({ schema: 'other' }));
    const v = await verifyEvidence(dir, { rpc: s.rpc });
    assert.equal(v.skip, 1); assert.equal(v.fail, 2); assert.equal(v.ok, false);
    assert.equal(EVIDENCE_SCHEMA, 'merit-evidence/1');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('verify is keyless: it only issues read-only RPC methods', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'merit-ev-'));
  try {
    const { s, doc } = await evidenceFor('success');
    await writeEvidence(dir, 'e.json', doc);
    await verifyEvidence(dir, { rpc: s.rpc });
    const writes = s.rpc.calls.filter((c) => /send|sign|personal|unlock/i.test(c.method));
    assert.deepEqual(writes, []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('writeEvidence refuses to write a document containing a secret', async () => {
  assert.throws(() => assertNoSecrets('{"x":"0x' + 'ab'.repeat(32) + '"}', ['0x' + 'ab'.repeat(32)]), /secret/);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'merit-ev-'));
  try {
    await assert.rejects(writeEvidence(dir, 'e.json', { note: 'ab'.repeat(32) }, ['0x' + 'ab'.repeat(32)]), /secret/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
