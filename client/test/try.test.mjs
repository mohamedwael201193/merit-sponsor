import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const bin = path.resolve(import.meta.dirname, '../bin/merit.mjs');

test('merit try: without a key it exits 2 and says what is needed', () => {
  const env = { ...process.env }; delete env.MERIT_TRY_KEY;
  const r = spawnSync(process.execPath, [bin, 'try'], { encoding: 'utf8', env });
  assert.equal(r.status, 2); assert.match(r.stderr, /MERIT_TRY_KEY/);
});

test('merit try: a malformed key is refused and never echoed', () => {
  const r = spawnSync(process.execPath, [bin, 'try', '--broadcast'], { encoding: 'utf8', env: { ...process.env, MERIT_TRY_KEY: 'not-a-real-key' } });
  assert.equal(r.status, 2); assert.doesNotMatch(r.stdout + r.stderr, /not-a-real-key/);
});
