import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readFileSync } from "node:fs";
import { spawnSync } from 'node:child_process';
import { ethers } from 'ethers';
import { verifyKit, loadKitEvidence, NOT_CHECKED, KIT_FIELDS } from '../src/kit.mjs';
import { loadConfig, readDeployments, DEFAULT_DEPLOYMENTS } from '../src/config.mjs';

const KIT = path.resolve(import.meta.dirname, '../../evidence/kit');
const TOPIC = ethers.id('QuotaReserved(address,uint64,uint256,uint256)');
const abi = ethers.AbiCoder.defaultAbiCoder();
const hx = (n) => ethers.toQuantity(BigInt(n));
const quotaSel = new ethers.Interface(['function remainingBudgetWei(address) view returns (uint256)']);

/** A fake node that answers exactly what the committed evidence claims. Test double, not chain data. */
async function fakeNode({ history = true } = {}) {
  const { summary, snaps } = await loadKitEvidence(KIT);
  const receipts = {}; const quota = new Map(); const balances = new Map();
  for (const t of summary.transactions) {
    const block = BigInt(t.blockNumber);
    const logs = (t.sponsorLogs ?? []).map((l) => ({ address: t.payer, topics: [TOPIC, ethers.zeroPadValue(l.sender, 32), ethers.toBeHex(BigInt(l.nonce), 32)], data: abi.encode(['uint256', 'uint256'], [l.reservedWei, l.remainingWei]) }));
    receipts[t.txHash] = { blockNumber: hx(block), type: t.type, status: hx(t.statusRaw), from: t.sender, to: t.to, payer: t.payer, gasUsed: hx(t.gasUsed), effectiveGasPrice: hx(ethers.parseUnits(t.effectiveGasPriceGwei, 'gwei')), logs };
    balances.set(`${t.sender.toLowerCase()}|${hx(block - 1n)}`, 10n ** 18n);
    balances.set(`${t.sender.toLowerCase()}|${hx(block)}`, 10n ** 18n + BigInt(t.senderDeltaWei));
    const snap = (snaps[t.txHash.toLowerCase()] ?? [])[0];
    if (snap) {
      for (const s of [snap.before, snap.after]) quota.set(`${s.account.toLowerCase()}|${s.blockTag}`, BigInt(s.remainingWei));
      const l = t.sponsorLogs?.[0];
      const base = l ? BigInt(l.remainingWei) + BigInt(l.reservedWei) : BigInt(snap.before.remainingWei);
      quota.set(`${snap.before.account.toLowerCase()}|${hx(block - 1n)}`, base);
      quota.set(`${snap.before.account.toLowerCase()}|${hx(block)}`, l ? BigInt(l.remainingWei) : base);
    }
  }
  return {
    async send(method, p) {
      switch (method) {
        case 'eth_chainId': return hx(688689);
        case 'eth_getTransactionReceipt': return receipts[p[0]] ?? null;
        case 'eth_getTransactionByHash': return receipts[p[0]] ? { type: receipts[p[0]].type } : null;
        case 'eth_getBalance': if (!history) throw new Error('missing trie node'); return hx(balances.get(`${p[0].toLowerCase()}|${p[1]}`) ?? 0n);
        case 'eth_call': {
          if (!history) throw new Error('missing trie node');
          const [acct] = quotaSel.decodeFunctionData('remainingBudgetWei', p[0].data);
          const v = quota.get(`${acct.toLowerCase()}|${p[1]}`);
          if (v === undefined) throw new Error(`fake node has no quota for ${acct} at ${p[1]}`);
          return quotaSel.encodeFunctionResult('remainingBudgetWei', [v]);
        }
        default: throw new Error(`unexpected ${method}`);
      }
    },
  };
}

async function tampered(edit) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'merit-kit-'));
  await cp(KIT, dir, { recursive: true });
  await edit(dir);
  return dir;
}
const editJson = async (file, fn) => { const d = JSON.parse(await readFile(file, 'utf8')); fn(d); await writeFile(file, JSON.stringify(d)); };

test('kit verify: the committed evidence matches a node that serves what it claims (5 tx, every field PASS)', async () => {
  const v = await verifyKit(KIT, { rpc: await fakeNode() });
  assert.equal(v.rows.length, 5); assert.equal(v.ok, true); assert.equal(v.notChecked, 0);
  for (const r of v.rows) for (const k of KIT_FIELDS) assert.equal(r.fields[k].r, 'PASS', `${r.hash} ${k}: ${r.fields[k].why ?? ''}`);
});

test('kit verify: a changed fee in boundary-summary.json fails', async () => {
  const dir = await tampered((d) => editJson(path.join(d, 'boundary-summary.json'), (j) => { j.transactions[2].actualGasFeeWei = '34267000000000'; }));
  try {
    const v = await verifyKit(dir, { rpc: await fakeNode() });
    assert.equal(v.ok, false); assert.equal(v.rows[2].fields.fee.r, 'FAIL');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('kit verify: a changed QuotaReserved amount fails', async () => {
  const dir = await tampered((d) => editJson(path.join(d, 'boundary-summary.json'), (j) => { j.transactions[3].sponsorLogs[0].reservedWei = '1400000000000000'; }));
  try {
    const v = await verifyKit(dir, { rpc: await fakeNode() });
    assert.equal(v.ok, false); assert.equal(v.rows[3].fields.quotaReserved.r, 'FAIL');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('kit verify: a changed stated budget in a challenge file fails budgetBefore', async () => {
  const dir = await tampered((d) => editJson(path.join(d, 'challenge-02-ledger-forensics.json'), (j) => { j.aRevertStep.snapshotBefore.challengeQuota.remainingWei = '20000000000000001'; }));
  try {
    const v = await verifyKit(dir, { rpc: await fakeNode() });
    assert.equal(v.ok, false); assert.equal(v.rows[3].fields.budgetBefore.r, 'FAIL');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('kit verify: a changed number in inspect/<hash>.json fails (the per-tx file is checked too)', async () => {
  const hash = JSON.parse(await readFile(path.join(KIT, 'boundary-summary.json'), 'utf8')).transactions[0].txHash;
  const dir = await tampered((d) => editJson(path.join(d, 'inspect', `${hash}.json`), (j) => { j.senderDeltaWei = '-29489000000000'; }));
  try {
    const v = await verifyKit(dir, { rpc: await fakeNode() });
    assert.equal(v.ok, false); assert.equal(v.rows[0].fields.senderDelta.r, 'FAIL');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('kit verify: when the node serves no history, history fields are "not checked", never PASS', async () => {
  const v = await verifyKit(KIT, { rpc: await fakeNode({ history: false }) });
  assert.equal(v.ok, true); assert.ok(v.notChecked > 0);
  for (const r of v.rows) for (const k of ['senderDelta', 'budgetBefore', 'budgetAfter', 'budgetStep']) assert.equal(r.fields[k].r, NOT_CHECKED, `${r.hash} ${k}`);
});

test('cli: `merit verify` on a missing evidence dir exits non-zero', () => {
  const bin = path.resolve(import.meta.dirname, '../bin/merit.mjs');
  const r = spawnSync(process.execPath, [bin, 'verify', path.join(os.tmpdir(), 'merit-does-not-exist')], { encoding: 'utf8', timeout: 60_000, env: { ...process.env, MERIT_RPC_URL: 'http://127.0.0.1:9' } });
  assert.notEqual(r.status, 0);
});

test('config: the committed deployments/atlantic.json itself is read with no env vars', () => {
  const dep = readDeployments(DEFAULT_DEPLOYMENTS);
  assert.ok(dep, 'deployments/atlantic.json must exist in the repo');
  const raw = JSON.parse(readFileSync(DEFAULT_DEPLOYMENTS, "utf8"));
  const cfg = loadConfig({});
  assert.equal(cfg.sponsor, ethers.getAddress(raw.contracts.MeritSponsor.address));
  assert.equal(cfg.app, ethers.getAddress(raw.contracts.MeritPass.address));
  assert.equal(cfg.registry.toLowerCase(), raw.registry.toLowerCase());
  assert.equal(cfg.deploymentsFile, DEFAULT_DEPLOYMENTS);
  // env overrides still win
  const other = '0x00000000000000000000000000000000000000a1';
  assert.equal(loadConfig({ MERIT_SPONSOR: other }).sponsor, ethers.getAddress(other));
});


test('inspect label: a ChallengeSponsor-paid tx says who paid and what the receipt proves, not just "NOT evidence"', async () => {
  const { describePayer } = await import('../src/explain.mjs');
  const i = { found: true, evidence: false, classification: 'OTHER_PAYER', payer: '0xfa219F1493D5ee63cEbC266327E40F0A299D431B', type: '0x53', feeWei: 5n, senderDeltaWei: 0n, reasons: [] };
  const s = describePayer(i, '0xF7B0E57a2AA071B087F3a16a7D1078F89C7C78d2');
  assert.match(s, /ChallengeSponsor, not MeritSponsor/); assert.match(s, /proves that sponsor's decision/); assert.match(s, /nothing about MeritSponsor/);
});
