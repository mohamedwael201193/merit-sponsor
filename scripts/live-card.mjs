// SPDX-License-Identifier: Apache-2.0
// Draws the live status card shown in the README: `npm run live-card -- <output.svg>`.
// Reads the public RPC only, no key. .github/workflows/live-card.yml runs it and publishes the file on the `status` branch.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatEther } from 'ethers';
import { loadConfig } from '../client/src/config.mjs';
import { makeProvider } from '../client/src/rpc.mjs';
import { fundingStatus } from '../client/katas/funding.mjs';
import { Svg, C } from '../docs/art/kit.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] ?? path.join(root, 'out', 'live.svg'));
const cfg = loadConfig();
const rpc = makeProvider(cfg.rpcUrl);

const block = BigInt(await rpc.send('eth_blockNumber', []));
const f = await fundingStatus(rpc, cfg.sponsor);
if (f.lockedWei === null) throw new Error(`cannot read the sponsor: ${f.why}`);
const run = spawnSync(process.execPath, [path.join(root, 'client', 'bin', 'merit.mjs'), 'verify'], { encoding: 'utf8', timeout: 400_000 });
const m = run.stdout?.match(/(\d+) PASS, (\d+) FAIL in/);
if (!m) throw new Error('the evidence check gave no result');
const pass = Number(m[1]); const total = pass + Number(m[2]);
rpc.destroy?.();

const when = `${new Date().toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;
const s = new Svg(1280, 210, 'Merit live status', `${f.sponsoring ? 'Sponsoring now' : `Not sponsoring: ${f.why}`}. Locked balance ${formatEther(f.lockedWei)} PROS. ${pass} of ${total} recorded transactions match the chain. Read at block ${block}, ${when}.`);
s.rect(1, 1, 1278, 208, { r: 20, fill: C.paper, stroke: C.line });
s.pill(44, 28, f.sponsoring ? 'Sponsoring now' : 'Not sponsoring now', { size: 21, fill: f.sponsoring ? C.okBg : C.badBg, color: f.sponsoring ? C.ok : C.bad, icon: f.sponsoring ? 'tick' : 'cross' });
s.text(1236, 54, `Block ${block}, ${when}`, { size: 20, fill: C.muted, anchor: 'end' });
const stat = (x, label, value, note) => { s.text(x, 110, label, { size: 20, fill: C.muted }); s.text(x, 151, value, { size: 34, font: 'd8', ls: -0.4 }); s.text(x, 182, note, { size: 20, fill: C.muted }); };
const fixed = (w, n) => { const t = formatEther(w); const [a, b = ''] = t.split('.'); return `${a}.${b.padEnd(n, '0').slice(0, n)}`; };
stat(44, 'Locked for gas', `${fixed(f.lockedWei, 6)} PROS`, 'testnet token');
s.path('M456 92V182', { stroke: C.line });
stat(490, 'Registry minimum', `${fixed(f.waterLevelWei, 0).replace(/\.$/, '')} PROS`, f.aboveWaterLevel ? 'the balance is above it' : 'the balance is below it');
s.path('M822 92V182', { stroke: C.line });
stat(856, 'Recorded transactions', `${pass} of ${total}`, 'match the chain');
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, s.toString());
console.log(`${out}\n${s.desc}`);
