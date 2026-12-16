import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runKatas } from '../katas/run.mjs';
import { artifactsAvailable } from '../katas/local-fixture.mjs';
import { verifyEvidence } from '../src/evidence.mjs';
import { fakeRpc } from './helpers/fake-rpc.mjs';

const haveAnvil = spawnSync('anvil', ['--version']).status === 0;
const skip = !haveAnvil || !artifactsAvailable() ? 'anvil or merit/out artifacts not available (run forge build)' : false;

test('katas (local anvil, real contracts): all six pass, every file is labelled not-live', { skip, timeout: 240_000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'merit-katas-'));
  try {
    const { results } = await runKatas({ mode: 'local', evidenceDir: dir, log: () => {} });
    assert.deepEqual(results.map((r) => [r.id, r.status]), [[1, 'PASS'], [2, 'PASS'], [3, 'PASS'], [4, 'PASS'], [5, 'PASS'], [6, 'PASS']]);
    const files = await readdir(dir);
    assert.equal(files.length, 6);
    for (const f of files) {
      assert.match(f, /^merit-0[1-6]-.*\.local\.json$/);
      const doc = JSON.parse(await readFile(path.join(dir, f), 'utf8'));
      assert.equal(doc.live, false); assert.match(doc.note, /NOT RUN LIVE/); assert.deepEqual(doc.txs, []);
      assert.ok(doc.checks.length > 0 && doc.checks.every((c) => c.pass));
    }
    // none of them is chain evidence: verify reports SKIP, never PASS
    const v = await verifyEvidence(dir, { rpc: fakeRpc() });
    assert.equal(v.pass, 0); assert.equal(v.skip, 6); assert.equal(v.fail, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('katas: live mode refuses without a configured, funded sponsor and sends nothing', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'merit-katas-'));
  try {
    await assert.rejects(runKatas({ mode: 'live', evidenceDir: dir, log: () => {}, env: { MERIT_ENV_FILE: path.join(dir, 'none.env'), MERIT_SPONSOR: '', MERIT_APP: '', MERIT_DEPLOYMENTS: path.join(dir, 'none.json') } }), /not configured|sponsor/);
    assert.deepEqual(await readdir(dir), []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('cli: "--broadcast false" exits 2 before any network or key access', () => {
  const bin = path.resolve(import.meta.dirname, '../bin/merit.mjs');
  const r = spawnSync(process.execPath, [bin, 'send', '--as', 'C', '--call', 'use', '--broadcast', 'false'], { encoding: 'utf8' });
  assert.equal(r.status, 2); assert.match(r.stderr, /takes no value/);
});

test('cli: live katas need --broadcast as well', () => {
  const bin = path.resolve(import.meta.dirname, '../bin/merit.mjs');
  const r = spawnSync(process.execPath, [bin, 'katas', '--live'], { encoding: 'utf8' });
  assert.equal(r.status, 2); assert.match(r.stderr, /--broadcast/);
});
