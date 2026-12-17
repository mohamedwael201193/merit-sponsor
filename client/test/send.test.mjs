import test from 'node:test';
import assert from 'node:assert/strict';
import { guardedSend, MeritSendError, isRpcErrorReply } from '../src/send.mjs';
import { decodeSponsoredTransaction } from '../src/encoder.mjs';
import { fakeRpc, SPONSOR, APP, GWEI, testWallet } from './helpers/fake-rpc.mjs';

const call = { to: APP, data: '0xaabbccdd' };
const decline = () => [false, 5, 100_000n * 2n * GWEI];

test('guardedSend: preview decline refuses to broadcast without force', async () => {
  const rpc = fakeRpc({ check: decline });
  const r = await guardedSend(testWallet(4), call, { rpc, sponsor: SPONSOR, broadcast: true });
  assert.equal(r.sent, false); assert.equal(r.decision, 'REFUSED_PREVIEW_DECLINE');
  assert.equal(r.preview.reasonName, 'NOT_ENOUGH_CREDIT');
  assert.equal(rpc.sent.length, 0);
});

test('guardedSend: default is a dry run: signs, does not broadcast', async () => {
  const rpc = fakeRpc();
  const r = await guardedSend(testWallet(4), call, { rpc, sponsor: SPONSOR });
  assert.equal(r.decision, 'DRY_RUN'); assert.equal(r.sent, false); assert.match(r.predictedHash, /^0x[0-9a-f]{64}$/);
  assert.equal(rpc.sent.length, 0);
});

test('guardedSend: only strict broadcast === true sends (truthy strings do not)', async () => {
  for (const b of ['false', 'true', 1, 'yes']) {
    const rpc = fakeRpc();
    const r = await guardedSend(testWallet(4), call, { rpc, sponsor: SPONSOR, broadcast: b });
    assert.equal(r.sent, false, `broadcast=${JSON.stringify(b)} must not send`); assert.equal(rpc.sent.length, 0);
  }
});

test('guardedSend: broadcasts a type 0x53 tx, payer = sponsor, maxFee <= 2 gwei even if 10 gwei requested', async () => {
  const rpc = fakeRpc();
  const w = testWallet(4);
  const r = await guardedSend(w, call, { rpc, sponsor: SPONSOR, broadcast: true, maxFee: 10n * GWEI });
  assert.equal(r.sent, true); assert.equal(rpc.sent.length, 1); assert.equal(r.hash, r.predictedHash);
  const d = decodeSponsoredTransaction(rpc.sent[0]);
  assert.equal(rpc.sent[0].slice(0, 4), '0x53');
  assert.equal(d.payer, SPONSOR); assert.equal(d.sender, w.address); assert.equal(d.to, APP);
  assert.ok(d.maxFeePerGas <= 2n * GWEI);
  assert.equal(d.gasLimit, r.size.gasLimit);
});

test('guardedSend: force broadcasts a predicted decline (kata mode), flagged forcedDecline', async () => {
  const rpc = fakeRpc({ check: decline });
  const r = await guardedSend(testWallet(4), call, { rpc, sponsor: SPONSOR, broadcast: true, force: true });
  assert.equal(r.sent, true); assert.equal(r.forcedDecline, true); assert.equal(r.decision, 'BROADCAST_FORCED_DECLINE');
});

test('guardedSend: force without broadcast is still a dry run', async () => {
  const rpc = fakeRpc({ check: decline });
  const r = await guardedSend(testWallet(4), call, { rpc, sponsor: SPONSOR, force: true });
  assert.equal(r.decision, 'DRY_RUN'); assert.equal(rpc.sent.length, 0);
});

test('guardedSend: a JSON-RPC error reply is REJECTED_BEFORE_INCLUSION, with the node text', async () => {
  const rpc = fakeRpc({ sendError: 'TX_SPONSOR_BELOW_WATER_LEVEL (159)' });
  await assert.rejects(guardedSend(testWallet(4), call, { rpc, sponsor: SPONSOR, broadcast: true }), (e) => {
    assert.ok(e instanceof MeritSendError); assert.equal(e.class, 'REJECTED_BEFORE_INCLUSION'); assert.match(e.message, /159/); return true;
  });
});

test('guardedSend: a timeout is not a rejection: unknown hash -> INCONCLUSIVE_TIMEOUT, nothing resent', async () => {
  const rpc = fakeRpc({ sendTimeout: true });
  const r = await guardedSend(testWallet(4), call, { rpc, sponsor: SPONSOR, broadcast: true });
  assert.equal(r.sent, false); assert.equal(r.decision, 'INCONCLUSIVE_TIMEOUT'); assert.equal(r.outcomeClass, 'INCONCLUSIVE_TIMEOUT');
  assert.equal(rpc.calls.filter((c) => c.method === 'eth_sendRawTransaction').length, 1, 'never resends');
  assert.ok(rpc.calls.some((c) => c.method === 'eth_getTransactionByHash' && c.params[0] === r.predictedHash));
});

test('guardedSend: a timeout after the node accepted the tx finds it by the locally computed hash', async () => {
  const rpc = fakeRpc({ sendTimeout: true, acceptedOnTimeout: true });
  const r = await guardedSend(testWallet(4), call, { rpc, sponsor: SPONSOR, broadcast: true });
  assert.equal(r.sent, true); assert.equal(r.hash, r.predictedHash);
});

test('isRpcErrorReply: only error objects from the node count, timeouts and network errors do not', () => {
  assert.equal(isRpcErrorReply({ error: { code: -32000, message: 'x' } }), true);
  assert.equal(isRpcErrorReply({ info: { error: { code: 3, message: 'x' } } }), true);
  assert.equal(isRpcErrorReply(Object.assign(new Error('t'), { code: 'TIMEOUT' })), false);
  assert.equal(isRpcErrorReply(new Error('fetch failed')), false);
});

test('guardedSend: wrong chain and too many pending txs are refused before anything is signed', async () => {
  await assert.rejects(guardedSend(testWallet(4), call, { rpc: fakeRpc({ chainId: 1n }), sponsor: SPONSOR, broadcast: true }), /chainId/);
  await assert.rejects(guardedSend(testWallet(4), call, { rpc: fakeRpc({ pending: 61n }), sponsor: SPONSOR, broadcast: true }), (e) => e.class === 'TOO_MANY_PENDING');
});

test('guardedSend: no safe fee (base fee above the cap) is SIZE_REFUSED, nothing sent', async () => {
  const rpc = fakeRpc({ baseFee: 3n * GWEI });
  const r = await guardedSend(testWallet(4), call, { rpc, sponsor: SPONSOR, broadcast: true, force: true });
  assert.equal(r.decision, 'SIZE_REFUSED'); assert.equal(rpc.sent.length, 0);
});

test('guardedSend: fixed gasLimit and maxFee skip sizing (deliberate decline at fixed fields)', async () => {
  const rpc = fakeRpc({ check: decline, credit: 0n });
  const r = await guardedSend(testWallet(4), call, { rpc, sponsor: SPONSOR, broadcast: true, force: true, gasLimit: 80_000n, maxFee: 2n * GWEI });
  assert.equal(r.sent, true); assert.equal(r.gasLimit, 80_000n); assert.equal(rpc.calls.filter((c) => c.method === 'eth_estimateGas').length, 0);
});
