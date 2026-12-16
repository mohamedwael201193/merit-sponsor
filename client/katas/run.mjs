// SPDX-License-Identifier: Apache-2.0
import { ethers } from 'ethers';
import path from 'node:path';
import { KataContext } from './lib.mjs';
import { KATAS } from './katas.mjs';
import { startAnvil, deployFixture, artifactsAvailable } from './local-fixture.mjs';
import { fundingStatus } from './funding.mjs';
import { writeEvidence } from '../src/evidence.mjs';
import { makeProvider } from '../src/rpc.mjs';
import { loadConfig, loadWallet, knownSecrets } from '../src/config.mjs';
import { CHAIN_ID } from '../src/constants.mjs';

const MODE_NOTE = {
  local: 'LOCAL ANVIL. Real MeritSponsor/MeritPass bytecode on a local chain (id 688689) with a mock registry. Sponsor decisions are exercised by calling willPay directly from the sender as an ordinary transaction; type 0x53 is not available on anvil. This is not chain evidence. NOT RUN LIVE: the live run is pending sponsor funding.',
  'dry-run': 'DRY RUN on the configured chain: read-only previews only. Nothing was sent. NOT RUN LIVE: the live run is pending sponsor funding.',
  live: 'LIVE on Pharos Atlantic (688689): type 0x53 transactions through guardedSend. Re-verify keylessly with `merit verify`.',
};

export const evidenceName = (kata, mode) => `merit-${String(kata.id).padStart(2, '0')}-${kata.slug}${mode === 'live' ? '' : mode === 'local' ? '.local' : '.dryrun'}.json`;

/** Runs the selected katas. Returns { results, evidenceFiles }. Never broadcasts unless mode === 'live'. */
export async function runKatas({ mode = 'local', only = null, evidenceDir, log = console.log, env = process.env }) {
  const cfg = loadConfig(env);
  const dir = evidenceDir ?? cfg.evidenceDir;
  let stop = async () => {}; let ctxArgs; let evidenceHeader;

  if (mode === 'local') {
    if (!artifactsAvailable()) throw new Error('merit/out artifacts missing: run `forge build` in merit/');
    const anvil = await startAnvil(); stop = async () => anvil.stop();
    const fx = await deployFixture(anvil.provider);
    ctxArgs = { rpc: anvil.provider, sponsor: fx.sponsor, apps: fx.apps, wallets: fx.wallets, fee: fx.fee };
    evidenceHeader = { chainId: Number(CHAIN_ID), sponsor: fx.sponsor, app: fx.apps.app, rpc: 'local anvil (ephemeral)' };
  } else {
    const rpc = makeProvider(cfg.rpcUrl);
    if (!cfg.sponsor || !cfg.app) throw new Error('sponsor/app not configured: set MERIT_SPONSOR and MERIT_APP, or write merit/deployments/atlantic-688689.json');
    const chain = BigInt(await rpc.send('eth_chainId', []));
    if (chain !== CHAIN_ID) throw new Error(`rpc chainId ${chain} is not ${CHAIN_ID}`);
    const wallets = {};
    const need = mode === 'live' ? ['A', 'C'] : ['A', 'C'];
    for (const s of need) { try { wallets[s] = loadWallet(s, rpc, env); } catch (e) { if (mode === 'live') throw e; } }
    if (!wallets.C && !wallets.A) throw new Error('dry-run needs addresses: provide wallet keys in the env file (only addresses are used, nothing is signed)');
    const passFee = BigInt(await rpc.send('eth_call', [{ to: cfg.app, data: new ethers.Interface(['function fee() view returns (uint256)']).encodeFunctionData('fee') }, 'latest']));
    if (mode === 'live') {
      const f = await fundingStatus(rpc, cfg.sponsor);
      if (!f.sponsoring) throw Object.assign(new Error(`live run refused: sponsor is not funded and enabled (${f.why}). Nothing was sent.`), { code: 'UNFUNDED', funding: f });
    }
    ctxArgs = {
      rpc, sponsor: cfg.sponsor, fee: passFee, wallets,
      apps: { app: cfg.app, app2: cfg.tenantApp2, appK: env.MERIT_APP_K1 ? ethers.getAddress(env.MERIT_APP_K1) : null, unregistered: null, rogue: null },
    };
    evidenceHeader = { chainId: Number(CHAIN_ID), sponsor: cfg.sponsor, app: cfg.app, rpc: cfg.rpcUrl };
  }

  const secrets = knownSecrets(env);
  const results = []; const files = [];
  let kata2Hash = null;
  try {
    for (const kata of KATAS) {
      if (only && !only.includes(kata.id)) continue;
      log(`\nkata ${kata.id}: ${kata.title}`);
      const k = new KataContext({ mode, chainId: CHAIN_ID, secrets, log, ...ctxArgs, apps: { ...ctxArgs.apps, kata2Hash } });
      let error = null;
      try { await kata.run(k); } catch (e) { error = String(e?.shortMessage ?? e?.message ?? e).slice(0, 400); log(`  ERROR ${error}`); }
      if (kata.id === 2) kata2Hash = k.txs.find((t) => t.role === 'sponsored-use')?.hash ?? null;
      const failed = k.checks.filter((c) => !c.pass).length;
      const status = error ? 'ERROR' : k.blocked ? 'BLOCKED' : failed ? 'FAIL' : k.checks.length === 0 ? 'NOT_RUN' : 'PASS';
      const doc = {
        kata: kata.id, slug: kata.slug, title: kata.title, mode, live: mode === 'live', status,
        note: MODE_NOTE[mode], ...evidenceHeader, createdAt: new Date().toISOString(),
        checks: k.checks, txs: k.txs, notRunLive: k.notRunLive, ...(k.blocked ? { blocked: k.blocked } : {}), ...(error ? { error } : {}), observed: k.observed,
      };
      // A live file with no transactions cannot be verified; do not write it as live evidence.
      if (mode === 'live' && k.txs.length === 0) { doc.live = false; doc.mode = 'live-blocked'; }
      const file = await writeEvidence(dir, evidenceName(kata, doc.live ? 'live' : mode === 'live' ? 'dry-run' : mode), doc, secrets);
      files.push(file); results.push({ id: kata.id, status, checks: k.checks.length, failed, file: path.basename(file) });
      log(`  => ${status} (${k.checks.length - failed}/${k.checks.length} checks) ${path.basename(file)}`);
    }
  } finally { await stop(); }
  return { results, files };
}
