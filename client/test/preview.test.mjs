import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContext, preview } from '../src/preview.mjs';
import { fakeRpc, SPONSOR, APP, GWEI, testWallet } from './helpers/fake-rpc.mjs';

const sender = testWallet(2).address;
const ctx = () => buildContext({ chainId: 688689n, sender, nonce: 1n, gasLimit: 60000n, maxFeePerGas: 2n * GWEI, call: { to: APP, data: '0xaabbccdd' } });

test('preview: approved via credit returns reserve and source', async () => {
  const rpc = fakeRpc({ check: () => [true, 0, 120000n * GWEI, 1] });
  const r = await preview(ctx(), { rpc, sponsor: SPONSOR });
  assert.deepEqual([r.ok, r.reasonName, r.reserve, r.source, r.outcomeClass], [true, 'OK', 120000n * GWEI, 'credit', 'PREVIEW_ONLY']);
  const call = rpc.calls.find((c) => c.method === 'eth_call');
  assert.equal(call.params[0].from, sender, 'eth_call must come from the real sender');
  assert.equal(call.params[0].to, SPONSOR);
});

test('preview: first try source and every decline reason name decode', async () => {
  const rpc1 = fakeRpc({ check: () => [true, 0, 5n, 2] });
  assert.equal((await preview(ctx(), { rpc: rpc1, sponsor: SPONSOR })).source, 'firstTry');
  const names = ['OK', 'SENDER_MISMATCH', 'PAUSED', 'WRONG_CHAIN', 'NOT_SINGLE_CALL', 'NOT_REGISTERED', 'APP_INACTIVE',
    'SELECTOR_NOT_ALLOWED', 'VALUE_NOT_ZERO', 'GAS_LIMIT_TOO_HIGH', 'FEE_TOO_HIGH', 'NO_CREDIT', 'FIRST_TRY_USED', 'POOL_EMPTY'];
  for (let code = 1; code < names.length; code++) {
    const rpc = fakeRpc({ check: () => [false, code, 7n, 0] });
    const r = await preview(ctx(), { rpc, sponsor: SPONSOR });
    assert.equal(r.ok, false); assert.equal(r.reasonName, names[code]); assert.equal(r.source, 'none');
  }
  const unk = await preview(ctx(), { rpc: fakeRpc({ check: () => [false, 99, 0n, 0] }), sponsor: SPONSOR });
  assert.equal(unk.reasonName, 'UNKNOWN_99');
});

test('preview: a failing eth_call is a decline with PREVIEW_ERROR, never an approval', async () => {
  const r = await preview(ctx(), { rpc: fakeRpc({ checkThrows: true }), sponsor: SPONSOR });
  assert.equal(r.ok, false); assert.equal(r.reasonName, 'PREVIEW_ERROR'); assert.match(r.error, /reverted/);
});
