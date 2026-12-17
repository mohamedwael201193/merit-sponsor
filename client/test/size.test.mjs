import test from 'node:test';
import assert from 'node:assert/strict';
import { size } from '../src/size.mjs';
import { fakeRpc, SPONSOR, APP, GWEI, testWallet } from './helpers/fake-rpc.mjs';

const call = { from: testWallet(3).address, to: APP, data: '0xaabbccdd' };

test('size: estimate x 1.05, maxFee = base fee x 1.1, estimate made with payer set under min(credit/maxFee, 1,000,000)', async () => {
  const rpc = fakeRpc({ estimate: 50_000n, baseFee: GWEI, gasPrice: 10n * GWEI });
  const s = await size(call, { rpc, sponsor: SPONSOR });
  assert.equal(s.ok, true); assert.equal(s.estimateSource, 'payer-aware');
  assert.equal(s.gasLimit, 52_500n); assert.equal(s.maxFeePerGas, (11n * GWEI) / 10n); assert.equal(s.reserveWei, (52_500n * 11n * GWEI) / 10n);
  assert.equal(s.kit.declinedBySponsorCap, true); assert.equal(s.savedPct, 90.37); assert.equal(s.verified, true);
  const est = rpc.calls.find((c) => c.method === 'eth_estimateGas').params[0];
  assert.equal(est.payer, SPONSOR);
  assert.equal(BigInt(est.gas), 1_000_000n, 'the credit covers more than that, so the cap is 1,000,000');
});

test('size: the estimate gas cap is credit / maxFee when that is below 1,000,000', async () => {
  const rpc = fakeRpc({ credit: 400_000n * 2n * GWEI });
  await size(call, { rpc, sponsor: SPONSOR, maxFee: 2n * GWEI });
  assert.equal(BigInt(rpc.calls.find((c) => c.method === 'eth_estimateGas').params[0].gas), 400_000n);
});

test('size: a requested 10 gwei fee is clamped to the sponsor cap', async () => {
  const s = await size(call, { rpc: fakeRpc(), sponsor: SPONSOR, maxFee: 10n * GWEI });
  assert.equal(s.maxFeePerGas, 2n * GWEI); assert.equal(s.clamped.fee, true);
});

test('size: base fee above the cap leaves no safe fee', async () => {
  const s = await size(call, { rpc: fakeRpc({ baseFee: 3n * GWEI }), sponsor: SPONSOR });
  assert.equal(s.ok, false); assert.equal(s.reason, 'BASEFEE_ABOVE_SPONSOR_CAP');
});

test('size: gasLimit is clamped to what the credit can reserve; an estimate above it is refused', async () => {
  const a = await size(call, { rpc: fakeRpc({ estimate: 195_000n, credit: 200_000n * 2n * GWEI }), sponsor: SPONSOR, maxFee: 2n * GWEI });
  assert.equal(a.ok, true); assert.equal(a.gasLimit, 200_000n); assert.equal(a.clamped.gas, true);
  const b = await size(call, { rpc: fakeRpc({ estimate: 250_000n, credit: 200_000n * 2n * GWEI }), sponsor: SPONSOR, maxFee: 2n * GWEI });
  assert.equal(b.ok, false); assert.equal(b.reason, 'ESTIMATE_ABOVE_CREDIT');
});

test('size: no credit is refused with NO_CREDIT and no gas is guessed', async () => {
  const rpc = fakeRpc({ credit: 0n });
  const s = await size(call, { rpc, sponsor: SPONSOR });
  assert.equal(s.ok, false); assert.equal(s.reason, 'NO_CREDIT'); assert.equal(rpc.calls.filter((c) => c.method === 'eth_estimateGas').length, 0);
});

test('size: a failed estimate is reported as ESTIMATE_FAILED with the node message, with no constant added', async () => {
  const s = await size(call, { rpc: fakeRpc({ estimate: () => { throw new Error('execution reverted'); } }), sponsor: SPONSOR });
  assert.equal(s.ok, false); assert.equal(s.reason, 'ESTIMATE_FAILED'); assert.match(s.error, /reverted/);
  assert.equal(s.gasLimit, undefined);
});
