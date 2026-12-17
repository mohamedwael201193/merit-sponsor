import test from 'node:test';
import assert from 'node:assert/strict';
import { KataContext } from '../katas/lib.mjs';
import { kata4, kata5 } from '../katas/katas.mjs';
import { costPlan, formatPlan } from '../katas/run.mjs';
import { fakeRpc, SPONSOR, APP, GWEI, testWallet } from './helpers/fake-rpc.mjs';

test('dry-run mode: previews run, nothing is sent, every send is recorded as not run live', async () => {
  const rpc = fakeRpc({ check: () => [false, 5, 80_000n * 2n * GWEI], credit: 0n, pending: 0n });
  const wallets = { A: testWallet(8), B: testWallet(10), C: testWallet(9) };
  for (const kata of [kata4, kata5]) {
    const k = new KataContext({ mode: 'dry-run', rpc, sponsor: SPONSOR, chainId: 688689n, fee: 2n * 10n ** 15n, wallets, apps: { pass: APP, other: testWallet(11).address } });
    await kata.run(k);
    assert.ok(k.notRunLive.length > 0, `${kata.slug}: expected not-run-live entries`);
    assert.deepEqual(k.txs, []);
    assert.ok(k.checks.length > 0 && k.checks.every((c) => c.pass), `${kata.slug}: ${JSON.stringify(k.checks.filter((c) => !c.pass))}`);
  }
  assert.deepEqual(rpc.calls.filter((c) => /^eth_send/.test(c.method)), [], 'dry-run must not send anything');
});

test('dry-run needs no key: addresses alone are enough (wallet objects without a signer)', async () => {
  const rpc = fakeRpc({ check: () => [false, 5, 1n], credit: 0n });
  const k = new KataContext({ mode: 'dry-run', rpc, sponsor: SPONSOR, chainId: 688689n, fee: 1n, wallets: { A: { address: testWallet(1).address, keyless: true }, B: { address: testWallet(2).address }, C: { address: testWallet(3).address } }, apps: { pass: APP, other: testWallet(11).address } });
  await kata5.run(k);
  assert.ok(k.checks.every((c) => c.pass));
});

test('cost plan: upper bounds per wallet are compared with the balances before anything is sent', async () => {
  const rpc = fakeRpc({ baseFee: GWEI });
  const fee = 2n * 10n ** 15n;
  const ok = await costPlan(rpc, { fee, balances: { A: 14_500_000_000_000_000n, B: 19_980_000_000_000_000n, C: 19_950_000_000_000_000n } });
  assert.equal(ok.ok, true, formatPlan(ok));
  const tight = await costPlan(rpc, { fee, balances: { A: 5_000_000_000_000_000n, B: 19_980_000_000_000_000n, C: 19_950_000_000_000_000n } });
  assert.equal(tight.ok, false); assert.match(formatPlan(tight), /NOT ENOUGH/);
  assert.deepEqual(tight.rows.map((r) => [r.purchases, r.declines]), [[3n, 2n], [1n, 0n], [1n, 4n]]);
  const one = await costPlan(rpc, { fee, ids: [10], balances: { A: 0n, B: 0n, C: 0n } });
  assert.equal(one.ok, true, 'a kata with only sponsored calls needs no balance');
});
