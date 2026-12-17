// SPDX-License-Identifier: Apache-2.0
import { ethers } from 'ethers';
import path from 'node:path';
import { mkdir, readdir, readFile, writeFile, rm, access } from 'node:fs/promises';
import { KataContext } from './lib.mjs';
import { KATAS } from './katas.mjs';
import { startAnvil, deployFixture, artifactsAvailable } from './local-fixture.mjs';
import { fundingStatus } from './funding.mjs';
import { writeEvidence } from '../src/evidence.mjs';
import { makeProvider } from '../src/rpc.mjs';
import { loadConfig, loadWallet, knownSecrets, publicAccounts } from '../src/config.mjs';
import { CHAIN_ID } from '../src/constants.mjs';
import { passIface } from '../src/abi.mjs';

const MODE_NOTE = {
  local: 'LOCAL ANVIL. Real MeritSponsor/MeritPass bytecode on a local chain (id 688689) with a mock registry. Sponsor decisions are exercised by calling willPay directly from the sender as an ordinary transaction; type 0x53 is not available on anvil. This is not chain evidence. NOT RUN LIVE.',
  'dry-run': 'DRY RUN on the configured chain: read-only previews only. Nothing was sent. NOT RUN LIVE.',
  live: 'LIVE on Pharos Atlantic (688689): type 0x53 transactions through guardedSend. Re-verify keylessly with `npm run verify`.',
};

const LOCAL_STEP_MS = 60_000;
const pad = (n) => String(n).padStart(2, '0');
export const stepName = (kata) => `${pad(kata.id)}-${kata.slug}`;
export const evidenceName = (kata, mode) => `${stepName(kata)}${mode === 'live' ? '' : mode === 'local' ? '.local' : '.dryrun'}.json`;

const exists = async (f) => access(f).then(() => true, () => false);

// What each kata makes a wallet pay for itself: [purchases, declined calls]. Sponsored calls cost the wallet nothing.
const COSTS = {
  1: { A: [1n, 0n], C: [0n, 1n] }, 2: { C: [0n, 1n] }, 3: { A: [1n, 0n] }, 4: { C: [0n, 1n] }, 5: { A: [0n, 1n] },
  6: { A: [1n, 0n] }, 7: { B: [1n, 0n] }, 8: { A: [0n, 1n] }, 9: { C: [1n, 1n] }, 10: {},
};
const total = (ids, slot, i) => ids.reduce((sum, id) => sum + (COSTS[id]?.[slot]?.[i] ?? 0n), 0n);

/** Cost plan: upper bounds per wallet for the katas in `ids`, from chain data (fee, gas price). Printed and checked before the first send. */
export async function costPlan(rpc, { fee, balances, ids = KATAS.map((k) => k.id) }) {
  // Native transfers and declines are charged at the block's effective price (base fee + 0 tip), not at eth_gasPrice. Use base fee x 1.5.
  const blk = await rpc.send('eth_getBlockByNumber', ['latest', false]);
  const gp = (BigInt(blk?.baseFeePerGas ?? await rpc.send('eth_gasPrice', [])) * 15n) / 10n;
  const selfGas = 200_000n * gp;    // a purchase transaction, upper bound
  const declineGas = 100_000n * gp; // a declined sponsored call: the sender pays the gas actually used, bounded here
  const rows = ['A', 'B', 'C'].map((s) => {
    const buys = total(ids, s, 0); const declines = total(ids, s, 1);
    const need = buys * (fee + selfGas) + declines * declineGas;
    return { slot: s, purchases: buys, declines, needWei: need, balanceWei: balances[s], ok: balances[s] >= need };
  });
  return { gasPriceWei: gp, rows, ok: rows.every((r) => r.ok) };
}
export const formatPlan = (p) => [`cost plan (upper bounds, base fee x 1.5 = ${ethers.formatUnits(p.gasPriceWei, 'gwei')} gwei)`,
  ...p.rows.map((r) => `  ${r.slot}: ${r.purchases} purchase(s) + ${r.declines} declined call(s) => at most ${ethers.formatEther(r.needWei)} PROS, balance ${ethers.formatEther(r.balanceWei)} PROS  ${r.ok ? 'ok' : 'NOT ENOUGH'}`)].join('\n');

async function readRecorded(dir) {
  const docs = [];
  let names = [];
  try { names = (await readdir(dir)).filter((n) => /^\d\d-.*\.json$/.test(n)).sort(); } catch { /* none yet */ }
  for (const n of names) docs.push({ name: n, ...JSON.parse(await readFile(path.join(dir, n), 'utf8')) });
  return docs;
}

/**
 * Runs the selected katas in order. Returns { results, files, stopped? }. Never broadcasts unless mode === 'live'.
 * Live: each kata writes its own file (never overwritten); a rerun skips what is recorded, refuses a step that was
 * started but not recorded, and stops at the first unexpected result.
 */
export async function runKatas({ mode = 'local', only = null, evidenceDir, log = console.log, env = process.env }) {
  const cfg = loadConfig(env);
  const dir = evidenceDir ?? (mode === 'live' ? cfg.meritEvidenceDir : cfg.localOutDir);
  let stop = async () => {}; let ctxArgs; let evidenceHeader;
  // If anvil is killed mid-run, ethers would poll a dead node forever. Race every step against the child's exit.
  let guard = (p) => p;

  if (mode === 'local') {
    if (!artifactsAvailable()) throw new Error('out/ artifacts missing: run `forge build` in the repo root');
    const anvil = await startAnvil(); stop = async () => anvil.stop();
    // If the fixture cannot be deployed (stale or mismatched forge artifacts), stop anvil before rethrowing:
    // a leaked anvil child keeps the node process alive forever, which looks like a hung test run.
    guard = (p) => {
      let timer;
      const late = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`local step did not finish within ${LOCAL_STEP_MS / 1000} s (anvil stopped answering); run it again`)), LOCAL_STEP_MS); });
      const died = anvil.died.then(() => { throw new Error('anvil exited unexpectedly during the local run'); });
      return Promise.race([p, died, late]).finally(() => clearTimeout(timer));
    };
    let fx;
    try { fx = await guard(deployFixture(anvil.provider)); } catch (e) { await stop(); throw e; }
    ctxArgs = { rpc: anvil.provider, rpcUrl: anvil.url, sponsor: fx.sponsor, apps: fx.apps, wallets: fx.wallets, fee: fx.fee };
    evidenceHeader = { chainId: Number(CHAIN_ID), sponsor: fx.sponsor, app: fx.apps.pass, rpc: 'local anvil (ephemeral)' };
  } else {
    const rpc = makeProvider(cfg.rpcUrl);
    if (!cfg.sponsor || !cfg.app) throw new Error('sponsor/app not configured: set MERIT_SPONSOR and MERIT_APP, or restore deployments/atlantic.json');
    const chain = BigInt(await rpc.send('eth_chainId', []));
    if (chain !== CHAIN_ID) throw new Error(`rpc chainId ${chain} is not ${CHAIN_ID}`);
    const wallets = {};
    if (mode === 'live') for (const s of ['A', 'B', 'C']) wallets[s] = loadWallet(s, rpc, env);
    else {
      // Keyless: previews only need addresses, taken from the public A/B/C in evidence/kit.
      const pub = publicAccounts(cfg);
      for (const s of ['A', 'B', 'C']) {
        try { wallets[s] = loadWallet(s, rpc, env); } catch {
          if (!pub[s]) throw new Error('dry-run needs addresses: evidence/kit/challenge-01-isolation.json is missing and no key is configured');
          wallets[s] = { address: pub[s], keyless: true };
        }
      }
    }
    const fee = BigInt(passIface.decodeFunctionResult('fee', await rpc.send('eth_call', [{ to: cfg.app, data: passIface.encodeFunctionData('fee') }, 'latest']))[0]);
    if (mode === 'live') {
      const f = await fundingStatus(rpc, cfg.sponsor);
      if (!f.sponsoring) throw Object.assign(new Error(`live run refused: sponsor is not funded and enabled (${f.why}). Nothing was sent.`), { code: 'UNFUNDED', funding: f });
    }
    ctxArgs = { rpc, rpcUrl: cfg.rpcUrl, sponsor: cfg.sponsor, fee, wallets, apps: { pass: cfg.app, other: cfg.otherTarget, guestbook: cfg.guestbook } };
    evidenceHeader = { chainId: Number(CHAIN_ID), sponsor: cfg.sponsor, app: cfg.app, rpc: cfg.rpcUrl };
  }

  const secrets = knownSecrets(env);
  const results = []; const files = [];
  const recorded = mode === 'live' ? await readRecorded(dir) : [];
  const priorMem = [];
  const errDir = path.join(dir, 'errors');
  try {
    if (mode !== 'local') {
      const bal = {};
      for (const sl of ['A', 'B', 'C']) bal[sl] = BigInt(await ctxArgs.rpc.send('eth_getBalance', [ctxArgs.wallets[sl].address, 'latest']));
      const ids = KATAS.filter((k) => (!only || only.includes(k.id)) && !recorded.some((d) => d.name === `${stepName(k)}.json`)).map((k) => k.id);
      const plan = await costPlan(ctxArgs.rpc, { fee: ctxArgs.fee, balances: bal, ids });
      log(formatPlan(plan));
      if (mode === 'live' && !plan.ok) throw Object.assign(new Error('live run refused: the wallets cannot cover the cost plan. Nothing was sent.'), { code: 'UNFUNDED' });
    }
    for (const kata of KATAS) {
      if (only && !only.includes(kata.id)) continue;
      const name = stepName(kata);
      const fileName = evidenceName(kata, mode);
      if (mode === 'live') {
        const done = recorded.find((d) => d.name === `${name}.json`);
        if (done) {
          if (done.status !== 'PASS') throw Object.assign(new Error(`${done.name} is recorded with status ${done.status}; the run stops here. Review it; recorded files are never overwritten.`), { code: 'RECORDED_FAILURE' });
          results.push({ id: kata.id, status: 'RECORDED', checks: done.checks.length, failed: 0, file: done.name });
          log(`kata ${kata.id}: already recorded (${done.name}), skipped`);
          continue;
        }
        if (await exists(path.join(dir, `.pending-${name}`)) || await exists(path.join(errDir, `${name}.error.json`))) {
          throw Object.assign(new Error(`${name} was started earlier and not recorded (see ${path.join(dir, `.pending-${name}`)} and errors/). Check its transactions on the explorer first. Nothing is resent automatically; delete the marker to retry.`), { code: 'PENDING' });
        }
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, `.pending-${name}`), `${new Date().toISOString()}\n`);
      }
      log(`\nkata ${kata.id}: ${kata.title}`);
      const prior = mode === 'live' ? recorded : priorMem;
      const k = new KataContext({ mode, chainId: CHAIN_ID, secrets, log, ...ctxArgs, prior });
      k.apps = { ...ctxArgs.apps };
      let error = null;
      try { await guard(kata.run(k)); } catch (e) { error = String(e?.shortMessage ?? e?.message ?? e).slice(0, 600); log(`  ERROR ${error}`); }
      const failed = k.checks.filter((c) => !c.pass).length;
      const status = error ? 'ERROR' : k.blocked ? 'BLOCKED' : failed ? 'FAIL' : k.checks.length === 0 ? 'NOT_RUN' : 'PASS';
      const doc = {
        kata: kata.id, slug: kata.slug, title: kata.title, mode, live: mode === 'live', status,
        note: MODE_NOTE[mode], ...evidenceHeader, createdAt: new Date().toISOString(),
        checks: k.checks, txs: k.txs, notRunLive: k.notRunLive, ...(k.blocked ? { blocked: k.blocked } : {}), ...(error ? { error } : {}), observed: k.observed,
      };
      let file;
      if (mode === 'live' && status === 'ERROR') {
        // Not valid evidence (it may have no checks): kept beside the verified folder, never in it.
        file = await writeEvidence(errDir, `${name}.error.json`, { ...doc, live: false, mode: 'live-error' }, secrets, { overwrite: false });
      } else {
        file = await writeEvidence(dir, fileName, doc, secrets, { overwrite: mode !== 'live' });
        if (mode === 'live') recorded.push({ name: fileName, ...JSON.parse(await readFile(file, 'utf8')) }); else priorMem.push(doc);
      }
      if (mode === 'live') await rm(path.join(dir, `.pending-${name}`), { force: true });
      files.push(file); results.push({ id: kata.id, status, checks: k.checks.length, failed, file: path.basename(file) });
      log(`  => ${status} (${k.checks.length - failed}/${k.checks.length} checks) ${path.basename(file)}`);
      if (status !== 'PASS' && !(mode !== 'live' && (status === 'BLOCKED' || status === 'NOT_RUN'))) return { results, files, stopped: `kata ${kata.id}: ${status}` };
    }
  } finally { await stop(); }
  return { results, files };
}
