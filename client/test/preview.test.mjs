import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContext, preview } from '../src/preview.mjs';
import { fakeRpc, SPONSOR, APP, GWEI, testWallet } from './helpers/fake-rpc.mjs';

const sender = testWallet(2).address;
const ctx = () => buildContext({ chainId: 688689n, sender, nonce: 1n, gasLimit: 60000n, maxFeePerGas: 2n * GWEI, call: { to: APP, data: '0xaabbccdd' } });

test('preview: approved returns the reserve', async () => {
  const rpc = fakeRpc({ check: () => [true, 0, 120000n * GWEI] });
  const r = await preview(ctx(), { rpc, sponsor: SPONSOR });
  assert.deepEqual([r.ok, r.reasonName, r.reserve, r.outcomeClass], [true, 'OK', 120000n * GWEI, 'PREVIEW_ONLY']);
  const call = rpc.calls.find((c) => c.method === 'eth_call');
  assert.equal(call.params[0].from, sender, 'eth_call must come from the real sender');
  assert.equal(call.params[0].to, SPONSOR);
});

test('preview: every v2 decline reason name decodes', async () => {
  const names = ['OK', 'WRONG_CHAIN', 'NOT_SINGLE_CALL', 'FEE_TOO_HIGH', 'ZERO_RESERVATION', 'NOT_ENOUGH_CREDIT'];
  for (let code = 1; code < names.length; code++) {
    const r = await preview(ctx(), { rpc: fakeRpc({ check: () => [false, code, 7n] }), sponsor: SPONSOR });
    assert.equal(r.ok, false); assert.equal(r.reasonName, names[code]);
  }
  const unk = await preview(ctx(), { rpc: fakeRpc({ check: () => [false, 99, 0n] }), sponsor: SPONSOR });
  assert.equal(unk.reasonName, 'UNKNOWN_99');
});

test('preview: a failing eth_call is a decline with PREVIEW_ERROR, never an approval', async () => {
  const r = await preview(ctx(), { rpc: fakeRpc({ checkThrows: true }), sponsor: SPONSOR });
  assert.equal(r.ok, false); assert.equal(r.reasonName, 'PREVIEW_ERROR'); assert.match(r.error, /reverted/);
});
