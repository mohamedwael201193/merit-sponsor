import test from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, UsageError } from '../src/args.mjs';

test('args: --broadcast is presence-only and a value is a usage error (kit trap: "--broadcast false" would still send)', () => {
  assert.equal(parseArgs(['send', '--broadcast']).flags.broadcast, true);
  assert.equal(parseArgs(['send']).flags.broadcast, undefined);
  for (const bad of [['--broadcast', 'false'], ['--broadcast=false'], ['--broadcast', '0'], ['--broadcast=true'], ['--force', 'no']]) {
    assert.throws(() => parseArgs(['send', ...bad]), UsageError);
  }
});

test('args: value flags and positionals', () => {
  const { positional, flags } = parseArgs(['inspect', '0xabc', '--as', 'C', '--call=use:1']);
  assert.deepEqual(positional, ['inspect', '0xabc']); assert.equal(flags.as, 'C'); assert.equal(flags.call, 'use:1');
  assert.throws(() => parseArgs(['--as']), UsageError);
  assert.throws(() => parseArgs(['--as', '--force']), UsageError);
});
