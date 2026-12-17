#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { ethers } from 'ethers';
import { parseArgs, UsageError } from '../src/args.mjs';
import { loadConfig, loadWallet, slotAddress } from '../src/config.mjs';
import { verifyKit, formatKitTable } from '../src/kit.mjs';
import { describePayer } from '../src/explain.mjs';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { makeProvider } from '../src/rpc.mjs';
import { buildContext, preview } from '../src/preview.mjs';
import { size, fmtWei, creditOf } from '../src/size.mjs';
import { guardedSend, waitForReceipt, MeritSendError } from '../src/send.mjs';
import { inspect } from '../src/inspect.mjs';
import { verifyEvidence, formatTable } from '../src/evidence.mjs';
import { passIface, sponsorIface } from '../src/abi.mjs';
import { calls, FIXED_GAS, FIXED_FEE } from '../katas/lib.mjs';
import { fundingStatus } from '../katas/funding.mjs';
import { CHAIN_ID } from '../src/constants.mjs';

const USAGE = `merit: client and evidence harness for MeritSponsor (Pharos Atlantic, type 0x53)

  merit try      [--broadcast]                Your own wallet: one declined call, one purchase, then the same call paid by Merit.
                 Needs MERIT_TRY_KEY in the environment and about 0.003 PROS. Dry run unless --broadcast.
  merit preview  --from <0xaddr|A|B|C> --call use[:N]|buy|buyFor:<address> | --to <0x> [--data 0x] [--value wei] [--max-fee-gwei G] [--json]
  merit send     --as <A|B|C> --call ... | --to <0x> [--data 0x] [--value wei] [--max-fee-gwei G] [--force] [--broadcast]
                 Dry run unless --broadcast. --broadcast takes NO value ("--broadcast false" is a usage error).
                 A preview decline refuses to broadcast unless --force.
  merit inspect  <txHash> [--json]
  merit verify   [evidenceDir] [--strict]     KEYLESS. Default: re-checks the 5 kit transactions in ../evidence/kit against the public RPC
                 (type, status, payer, fee, sender delta, QuotaReserved, budget before/after) and any live Merit evidence in
                 ../evidence/merit. Exit 1 on any mismatch. --strict also fails if a field is "not checked" (history not served).
  merit balances [--user <0xaddr|A|B|C>]...   credit, vault status
  merit katas    [--local | --dry-run | --live --broadcast] [--only 1,2]
                 --local runs on anvil and --dry-run previews on the live RPC (no key needed); both write to client/evidence-local (gitignored).
                 --live --broadcast prints a cost plan, then runs the 10 katas in order into evidence/merit, stopping at the first surprise. Recorded katas are skipped,
                 so in this repository it has nothing left to run. To try Merit yourself, use merit try.
Env: MERIT_SPONSOR, MERIT_APP, MERIT_RPC_URL, MERIT_ENV_FILE (wallet keys, never printed); deployments/atlantic.json is read by default`;

const toJson = (o) => JSON.stringify(o, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
const slots = new Set(['A', 'B', 'C']);

async function buildCall(flags, cfg, provider) {
  if (flags.call) {
    const [name, arg] = String(flags.call).split(':');
    if (!cfg.app) throw new UsageError('--call needs MERIT_APP (or restore deployments/atlantic.json)');
    if (name === 'use') return calls.use(cfg.app, BigInt(arg ?? 1));
    if (name === 'buy' || name === 'buyFor') {
      if (name === 'buyFor' && !arg) throw new UsageError('buyFor needs an address: --call buyFor:<address>');
      // The price is read from the contract unless --value is given.
      const fee = flags.value !== undefined ? BigInt(flags.value) : BigInt(passIface.decodeFunctionResult('fee', await provider.send('eth_call', [{ to: cfg.app, data: passIface.encodeFunctionData('fee') }, 'latest']))[0]);
      return name === 'buy' ? calls.buy(cfg.app, fee) : calls.buyFor(cfg.app, ethers.getAddress(arg), fee);
    }
    throw new UsageError(`unknown --call ${name} (use, buy, buyFor:<address>)`);
  }
  if (!flags.to) throw new UsageError('give --call or --to');
  return { to: ethers.getAddress(flags.to), data: flags.data ?? '0x', value: BigInt(flags.value ?? 0) };
}

const addrOf = (who) => (slots.has(String(who).toUpperCase()) ? slotAddress(who) : ethers.getAddress(who));

const maxFeeOf = (flags) => (flags['max-fee-gwei'] ? ethers.parseUnits(String(flags['max-fee-gwei']), 'gwei') : undefined);

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const cmd = positional[0];
  if (!cmd || flags.help) { console.log(USAGE); return 0; }
  const cfg = loadConfig();
  const provider = makeProvider(cfg.rpcUrl);
  const needSponsor = () => { if (!cfg.sponsor) throw new UsageError('no sponsor configured: set MERIT_SPONSOR or restore deployments/atlantic.json'); return cfg.sponsor; };

  switch (cmd) {
    case 'preview': {
      const sponsor = needSponsor();
      if (!flags.from) throw new UsageError('--from is required');
      const from = addrOf(flags.from);
      const call = await buildCall(flags, cfg, provider);
      const sz = await size({ from, ...call }, { rpc: provider, sponsor, maxFee: maxFeeOf(flags) });
      // When sizing is refused (no credit, estimate fails) the decision is still shown, for clearly labelled fixed fields.
      const gasLimit = flags['gas-limit'] ?? (sz.ok ? sz.gasLimit : FIXED_GAS);
      const maxFeePerGas = sz.ok ? sz.maxFeePerGas : FIXED_FEE;
      const nonce = BigInt(await provider.send('eth_getTransactionCount', [from, 'pending']));
      const pv = await preview(buildContext({ chainId: CHAIN_ID, sender: from, nonce, gasLimit, maxFeePerGas, call }), { rpc: provider, sponsor });
      if (flags.json) console.log(toJson({ preview: pv, size: sz, fixedFields: !sz.ok }));
      else {
        console.log(`preview (PREVIEW_ONLY, not evidence): ${pv.ok ? 'APPROVE' : 'DECLINE'}  reason=${pv.reasonName}  reserve=${fmtWei(pv.reserve)}`);
        if (sz.ok) {
          console.log(`sized: gasLimit ${sz.gasLimit} (payer-aware estimate ${sz.estimate}), maxFee ${ethers.formatUnits(sz.maxFeePerGas, 'gwei')} gwei, credit ${fmtWei(sz.credit)}`);
          console.log(`reservation ${fmtWei(sz.reserveWei)} vs kit default ${fmtWei(sz.kit.reserveWei)} (saved ${sz.savedPct}%)${sz.kit.declinedBySponsorCap ? '; the kit default fee is above the sponsor cap and would be declined' : ''}`);
          for (const n of sz.notes) console.log(`note: ${n}`);
        } else console.log(`sizing refused (${sz.reason}${sz.error ? `: ${sz.error}` : ''}); decision shown for fixed fields gasLimit ${gasLimit}, maxFee ${ethers.formatUnits(maxFeePerGas, 'gwei')} gwei`);
      }
      return pv.ok ? 0 : 1;
    }
    case 'send': {
      const sponsor = needSponsor();
      if (!flags.as || !slots.has(String(flags.as).toUpperCase())) throw new UsageError('--as A|B|C is required');
      const wallet = loadWallet(flags.as, provider);
      const call = await buildCall(flags, cfg, provider);
      const r = await guardedSend(wallet, call, { rpc: provider, sponsor, maxFee: maxFeeOf(flags), force: flags.force === true, broadcast: flags.broadcast === true });
      console.log(toJson({ ...r, size: undefined, sizeSummary: r.size && { ok: r.size.ok, gasLimit: r.size.gasLimit, maxFeePerGas: r.size.maxFeePerGas, reserveWei: r.size.reserveWei, savedPct: r.size.savedPct, reason: r.size.reason, error: r.size.error } }));
      if (r.decision === 'INCONCLUSIVE_TIMEOUT') { console.log(`INCONCLUSIVE_TIMEOUT: the node did not answer and ${r.predictedHash} is not found. Not evidence. Nothing was resent; check the hash before trying again.`); return 3; }
      if (r.sent) {
        const rc = await waitForReceipt(r.hash, { rpc: provider });
        if (!rc) { console.log('INCONCLUSIVE_TIMEOUT: no receipt yet; not evidence'); return 3; }
        const i = await inspect(r.hash, { rpc: provider, sponsor });
        console.log(`class ${i.classification}  sender delta ${i.senderDeltaWei}  fee ${i.feeWei}`);
        return i.evidence ? 0 : 2;
      }
      if (r.decision === 'DRY_RUN') console.log('dry run: signed but not broadcast. Add --broadcast to send.');
      return r.decision === 'DRY_RUN' ? 0 : 1;
    }
    case 'try': {
      needSponsor();
      const key = process.env.MERIT_TRY_KEY;
      if (!key || !/^(0x)?[0-9a-fA-F]{64}$/.test(key)) throw new UsageError('merit try needs MERIT_TRY_KEY in the environment: the private key of a funded Atlantic testnet wallet. It is never printed or stored');
      const { runTry } = await import('../src/try.mjs');
      return runTry({ rpc: provider, cfg, wallet: new ethers.Wallet(key.startsWith('0x') ? key : `0x${key}`, provider), broadcast: flags.broadcast === true });
    }
    case 'inspect': {
      const hash = positional[1]; if (!hash) throw new UsageError('inspect <txHash>');
      const i = await inspect(hash, { rpc: provider, sponsor: cfg.sponsor });
      console.log(flags.json ? toJson(i) : [
        `hash ${hash}`, `class ${i.classification}${i.evidence ? ' (evidence)' : ' (NOT Merit evidence)'}`, `who paid: ${describePayer(i, cfg.sponsor)}`,
        ...(i.found ? [`type ${i.type}  status ${i.status}  block ${i.blockNumber}`, `sender ${i.sender}  payer ${i.payer}`,
          `fee ${i.feeWei} wei = gasUsed ${i.gasUsed} x ${i.effectiveGasPrice}`,
          `sender balance ${i.senderBalanceBefore} -> ${i.senderBalanceAfter} (delta ${i.senderDeltaWei})`,
          `credit delta ${i.creditDeltaWei}`,
          ...i.events.map((e) => `event ${e.name} ${JSON.stringify(e.args)}`)] : []),
        ...i.reasons.map((x) => `note: ${x}`)].join('\n'));
      return i.evidence ? 0 : 2;
    }
    case 'verify': {
      // Keyless: no wallet is loaded on this path.
      const explicit = positional[1];
      const kitDir = explicit ?? cfg.kitEvidenceDir;
      let ok = true; let notChecked = 0;
      if (!explicit || existsSync(path.join(kitDir, 'boundary-summary.json'))) {
        const v = await verifyKit(kitDir, { rpc: provider });
        console.log(formatKitTable(v.rows));
        console.log(`\n${v.pass}/${v.rows.length} kit transactions match the chain, ${v.fail} FAIL, ${v.notChecked} field(s) not checked (RPC did not serve that history) on chain ${v.chainId}`);
        console.log('These receipts prove fee attribution for the kit ChallengeSponsor. They are not evidence about MeritSponsor.');
        ok = ok && v.ok; notChecked += v.notChecked;
      }
      const meritDir = explicit && !existsSync(path.join(explicit, 'boundary-summary.json')) ? explicit : (!explicit ? cfg.meritEvidenceDir : null);
      if (meritDir) {
        if (!cfg.sponsor) throw new UsageError('no sponsor configured: cannot pin Merit evidence');
        if (explicit && !existsSync(meritDir)) { console.log(`no such evidence folder: ${meritDir}`); ok = false; }
        else {
          const v = await verifyEvidence(meritDir, { rpc: provider, sponsor: cfg.sponsor, app: cfg.app });
          if (v.files === 0 && !explicit) console.log(`\nMerit evidence (pinned to MeritSponsor ${cfg.sponsor}): none recorded yet in ${meritDir}. Not run live.`);
          else { console.log(`\nMerit evidence, pinned to MeritSponsor ${cfg.sponsor}`); console.log(formatTable(v.rows)); console.log(`${v.pass} PASS, ${v.fail} FAIL in ${v.files} file(s)`); }
          ok = ok && v.ok;
        }
      }
      return ok && !(flags.strict && notChecked > 0) ? 0 : 1;
    }
    case 'balances': {
      const sponsor = needSponsor();
      const f = await fundingStatus(provider, sponsor);
      const out = { sponsor, app: cfg.app, funding: f, users: {} };
      const who = [flags.user, ...(flags.user ? [] : ['A', 'B', 'C'])].filter(Boolean);
      for (const u of who) {
        let a; try { a = addrOf(u); } catch { continue; }
        out.users[a] = { slot: slots.has(String(u).toUpperCase()) ? String(u).toUpperCase() : undefined, nativeWei: BigInt(await provider.send('eth_getBalance', [a, 'latest'])) };
        if (cfg.app) out.users[a].creditWei = await creditOf(provider, sponsor, cfg.app, a);
      }
      console.log(toJson(out));
      return f.sponsoring ? 0 : 2;
    }
    case 'katas': {
      const { runKatas } = await import('../katas/run.mjs');
      const mode = flags.live ? 'live' : flags['dry-run'] ? 'dry-run' : 'local';
      if (mode === 'live' && flags.broadcast !== true) throw new UsageError('--live also needs --broadcast (the flag authorises sending)');
      if (mode !== 'live' && flags.broadcast) throw new UsageError('--broadcast only applies to --live');
      const only = flags.only ? String(flags.only).split(',').map(Number) : null;
      if (mode === 'live' && only) throw new UsageError('--only does not apply to --live: the katas depend on each other and run in order');
      const { results, stopped } = await runKatas({ mode, only });
      console.log(`\n${results.map((r) => `kata ${r.id}: ${r.status} (${r.checks - r.failed}/${r.checks})`).join('\n')}`);
      if (stopped) { console.log(`\nSTOPPED at ${stopped}. Fix the cause, then run the same command again: recorded steps are skipped.`); return 1; }
      return results.every((r) => ['PASS', 'BLOCKED', 'RECORDED', 'NOT_RUN'].includes(r.status)) ? 0 : 1;
    }
    default: throw new UsageError(`unknown command ${cmd}`);
  }
}

main().then((code) => { process.exitCode = code; }, (e) => {
  if (e instanceof UsageError) { console.error(`usage error: ${e.message}\n\n${USAGE}`); process.exitCode = 2; return; }
  if (e instanceof MeritSendError) { console.error(`${e.class}: ${e.message}`); process.exitCode = 4; return; }
  console.error(`error: ${String(e?.message ?? e).slice(0, 500)}`); process.exitCode = e?.code === 'UNFUNDED' ? 5 : 1;
});
