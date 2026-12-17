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

test('katas (local anvil, real contracts): all ten pass, one purchase covers exactly six calls, every file is labelled not-live', { skip, timeout: 240_000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'merit-katas-'));
  try {
    const { results } = await runKatas({ mode: 'local', evidenceDir: dir, log: () => {} });
    assert.ok(results.length === 10);
    assert.ok(results.every((r) => r.status === 'PASS'), JSON.stringify(results.filter((r) => r.status !== 'PASS')));
    const files = await readdir(dir);
    assert.equal(files.length, 10);
    for (const f of files) {
      assert.match(f, /^(0[1-9]|10)-.*\.local\.json$/);
      const doc = JSON.parse(await readFile(path.join(dir, f), 'utf8'));
      assert.equal(doc.live, false); assert.match(doc.note, /NOT RUN LIVE/); assert.deepEqual(doc.txs, []);
      assert.ok(doc.checks.length > 0 && doc.checks.every((c) => c.pass));
    }
    const last = JSON.parse(await readFile(path.join(dir, files.find((f) => f.startsWith('08-'))), 'utf8'));
    assert.ok(last.checks.some((c) => c.id === '8.covered' && c.actual === '6')); assert.ok(last.observed.cumulative);
    // none of them is chain evidence: the live verifier rejects non-live files
    const v = await verifyEvidence(dir, { rpc: fakeRpc(), sponsor: '0x00000000000000000000000000000000000000a1' });
    assert.equal(v.pass, 0); assert.equal(v.ok, false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('katas: local run writes outside the committed folders by default', async () => {
  const { loadConfig } = await import('../src/config.mjs');
  const cfg = loadConfig({});
  assert.match(cfg.localOutDir, /evidence-local$/);
  assert.doesNotMatch(cfg.localOutDir, /evidence[\\/]merit/);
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
