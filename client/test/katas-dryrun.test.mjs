import test from 'node:test';
import assert from 'node:assert/strict';
import { KataContext } from '../katas/lib.mjs';
import { kata1, kata2 } from '../katas/katas.mjs';
import { fakeRpc, SPONSOR, APP, testWallet } from './helpers/fake-rpc.mjs';

test('dry-run mode: previews run, nothing is sent, every send is recorded as not run live', async () => {
  const rpc = fakeRpc({ check: () => [false, 11, 120_000n * 2_000_000_000n, 0], pending: 0n });
  const C = testWallet(9);
  for (const kata of [kata1, kata2]) {
    const k = new KataContext({ mode: 'dry-run', rpc, sponsor: SPONSOR, chainId: 688689n, fee: 10n ** 15n, wallets: { C }, apps: { app: APP } });
    await kata.run(k);
    assert.ok(k.notRunLive.length > 0, `${kata.slug}: expected not-run-live entries`);
    assert.deepEqual(k.txs, []);
    assert.ok(k.checks.length > 0);
  }
  const forbidden = rpc.calls.filter((c) => /^eth_send/.test(c.method));
  assert.deepEqual(forbidden, [], 'dry-run must not send anything');
});
