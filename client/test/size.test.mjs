import test from 'node:test';
import assert from 'node:assert/strict';
import { size } from '../src/size.mjs';
import { fakeRpc, SPONSOR, APP, GWEI, testWallet } from './helpers/fake-rpc.mjs';

const call = { from: testWallet(3).address, to: APP, data: '0xaabbccdd' };

test('size: smallest safe limit (estimate x 1.15), fee clamped to 2 gwei, saving vs kit reported', async () => {
  const rpc = fakeRpc({ estimate: 50_000n, baseFee: GWEI, gasPrice: 10n * GWEI });
  const s = await size(call, { rpc, sponsor: SPONSOR });
  assert.equal(s.ok, true);
  assert.equal(s.estimateSource, 'payer-aware');
  assert.equal(s.gasLimit, 57_500n);
  assert.equal(s.maxFeePerGas, 2n * GWEI);
  assert.equal(s.reserveWei, 57_500n * 2n * GWEI);
  assert.equal(s.kit.gasLimit, 60_000n);
  assert.equal(s.kit.maxFeePerGas, 10n * GWEI);
  assert.equal(s.kit.declinedBySponsorCap, true);
  assert.equal(s.kit.reserveWei, 600_000n * GWEI);
  assert.equal(s.savedWei, 600_000n * GWEI - 115_000n * GWEI);
  assert.equal(s.savedPct, 80.83);
  assert.equal(s.verified, true);
});

test('size: a requested 10 gwei fee is clamped to the sponsor cap', async () => {
  const s = await size(call, { rpc: fakeRpc(), sponsor: SPONSOR, maxFee: 10n * GWEI });
  assert.equal(s.maxFeePerGas, 2n * GWEI); assert.equal(s.clamped.fee, true);
});

test('size: base fee above the cap leaves no safe fee', async () => {
  const s = await size(call, { rpc: fakeRpc({ baseFee: 3n * GWEI }), sponsor: SPONSOR });
  assert.equal(s.ok, false); assert.equal(s.reason, 'BASEFEE_ABOVE_SPONSOR_CAP');
});

test('size: gasLimit is clamped to the tenant cap; an estimate above it is refused', async () => {
  const a = await size(call, { rpc: fakeRpc({ estimate: 190_000n, perTxGasCap: 200_000n }), sponsor: SPONSOR });
  assert.equal(a.ok, true); assert.equal(a.gasLimit, 200_000n); assert.equal(a.clamped.gas, true);
  const b = await size(call, { rpc: fakeRpc({ estimate: 250_000n, perTxGasCap: 200_000n }), sponsor: SPONSOR });
  assert.equal(b.ok, false); assert.equal(b.reason, 'ESTIMATE_ABOVE_PER_TX_CAP');
});

test('size: when the sponsor-aware estimate fails, falls back to plain + labelled overhead, unverified', async () => {
  const rpc = fakeRpc({ estimate: (p) => { if (p.payer) throw new Error('execution reverted'); return 30_000n; } });
  const s = await size(call, { rpc, sponsor: SPONSOR });
  assert.equal(s.ok, true); assert.equal(s.estimateSource, 'plain+overhead'); assert.equal(s.estimate, 70_000n);
  assert.equal(s.verified, false); assert.ok(s.notes.some((n) => /assumed willPay overhead/.test(n)));
});

test('size: total estimate failure is a refusal', async () => {
  const s = await size(call, { rpc: fakeRpc({ estimate: () => { throw new Error('boom'); } }), sponsor: SPONSOR });
  assert.equal(s.ok, false); assert.equal(s.reason, 'ESTIMATE_FAILED');
});
