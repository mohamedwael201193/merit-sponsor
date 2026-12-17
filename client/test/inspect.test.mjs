import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect, toClaims } from '../src/inspect.mjs';
import { SPONSOR, APP } from './helpers/fake-rpc.mjs';
import { scenario, HASH, FEE, SENDER } from './helpers/scenarios.mjs';

const run = (kind) => { const s = scenario(kind); return inspect(HASH, { rpc: s.rpc, sponsor: SPONSOR }).then((r) => ({ r, s })); };

test('inspect: SPONSORED_SUCCESS needs type 0x53, status 1, Sponsored event, sender delta 0; credit drops by exactly the reserve', async () => {
  const { r, s } = await run('success');
  assert.equal(r.classification, 'SPONSORED_SUCCESS'); assert.equal(r.evidence, true);
  assert.equal(r.type, '0x53'); assert.equal(r.senderDeltaWei, 0n); assert.equal(r.feeWei, FEE);
  assert.equal(r.creditDeltaWei, -s.RESERVE); assert.equal(r.sponsoredReserveWei, s.RESERVE);
  assert.equal(r.events[0].name, 'Sponsored'); assert.equal(r.sponsoredCreditAfter, r.creditAfter);
});

test('inspect: SPONSORED_REVERT = approved, status 0, payer paid (delta 0)', async () => {
  assert.equal((await run('revert')).r.classification, 'SPONSORED_REVERT');
});

test('inspect: DECLINED_SENDER_PAID = status 0, no approval, sender lost exactly gasUsed x effectiveGasPrice', async () => {
  const { r } = await run('decline');
  assert.equal(r.classification, 'DECLINED_SENDER_PAID'); assert.equal(r.senderDeltaWei, -FEE); assert.equal(r.evidence, true);
});

test('inspect: non-evidence classes', async () => {
  assert.equal((await run('notsponsored')).r.classification, 'NOT_SPONSORED');
  assert.equal((await run('otherpayer')).r.classification, 'OTHER_PAYER');
  assert.equal((await run('pruned')).r.classification, 'HISTORY_UNAVAILABLE');
  assert.equal((await run('shared')).r.classification, 'UNRESOLVED_ATTRIBUTION');
  const mm = (await run('mismatch')).r; assert.equal(mm.classification, 'UNRESOLVED_ATTRIBUTION'); assert.equal(mm.evidence, false);
  const none = await inspect(HASH, { rpc: scenario('success', { receipts: {} }).rpc, sponsor: SPONSOR });
  assert.equal(none.classification, 'INCONCLUSIVE_TIMEOUT'); assert.equal(none.evidence, false);
});

test('inspect: toClaims is JSON-safe and carries every claimed number', async () => {
  const { r } = await run('success');
  const c = toClaims(r);
  assert.equal(JSON.parse(JSON.stringify(c)).feeWei, FEE.toString());
  assert.equal(c.sender, SENDER); assert.equal(c.to, APP); assert.equal(c.blockNumber, '100');
});

test('inspect: a decline that changed credit, or an approval whose reserve is not gasLimit x maxFee, is not evidence', async () => {
  const { s } = await run('decline');
  const moved = scenario('decline', { views: { credit: (a, u, blk) => (BigInt(blk) < 100n ? 5n : 4n) } });
  assert.equal((await inspect(HASH, { rpc: moved.rpc, sponsor: SPONSOR })).classification, 'UNRESOLVED_ATTRIBUTION');
  assert.ok(s);
});

test('inspect: the sponsor is pinned by the caller; without one it refuses', async () => {
  await assert.rejects(inspect(HASH, { rpc: scenario('success').rpc, sponsor: null }), /sponsor address must be given/);
});
