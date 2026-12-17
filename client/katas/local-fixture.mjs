// SPDX-License-Identifier: Apache-2.0
// Local anvil fixture: the real MeritSponsor / MeritPass bytecode from merit/out (forge build) on a
// chain with id 688689, with a mock registry. Used for dry-run development of the katas. Anvil does
// not implement type 0x53, so sponsor decisions are exercised by calling willPay directly.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { ethers } from 'ethers';
import { CLIENT_ROOT } from '../src/config.mjs';
import { sponsorIface } from '../src/abi.mjs';
import { FIXED_FEE } from './lib.mjs';

const OUT = path.join(CLIENT_ROOT, '..', 'out');
export const artifactPath = (file, name) => path.join(OUT, `${file}.sol`, `${name}.json`);
export function artifactsAvailable() {
  return ['MeritSponsor', 'MeritPass', 'MockRegistry', 'Guestbook'].every((n) => existsSync(artifactPath(n, n)));
}
const art = (n) => { const j = JSON.parse(readFileSync(artifactPath(n, n), 'utf8')); return { abi: j.abi, bytecode: j.bytecode.object }; };

async function freePort() {
  return new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); });
}

const running = new Set();
// Never leave an anvil child behind, even if a test throws or the parent is interrupted.
process.on('exit', () => { for (const p of running) { try { p.kill('SIGKILL'); } catch { /* gone */ } } });

const STARTUP_MS = 20_000;

async function tryStart() {
  const port = await freePort();
  const proc = spawn('anvil', ['--port', String(port), '--chain-id', '688689', '--silent', '--accounts', '12'], { stdio: 'ignore', windowsHide: true });
  running.add(proc);
  proc.unref(); // a forgotten anvil must never keep the parent process alive
  let exited = null; let spawnError = null;
  const died = new Promise((r) => proc.once('exit', () => r()));
  proc.once('exit', (code) => { exited = code ?? 'signal'; running.delete(proc); });
  proc.once('error', (e) => { spawnError = e; running.delete(proc); });
  const url = `http://127.0.0.1:${port}`;
  const req = new ethers.FetchRequest(url); req.timeout = 5_000;
  const provider = new ethers.JsonRpcProvider(req, 688689, { staticNetwork: ethers.Network.from(688689), batchMaxCount: 1 });
  const stop = async () => {
    provider.destroy();
    if (exited === null && !spawnError) {
      const done = new Promise((r) => proc.once('exit', r));
      proc.kill();
      await Promise.race([done, new Promise((r) => setTimeout(r, 3_000))]);
      if (exited === null) { try { proc.kill('SIGKILL'); } catch { /* gone */ } }
    }
    running.delete(proc);
  };
  const t0 = Date.now();
  while (Date.now() - t0 < STARTUP_MS) {
    // If anvil died (port taken by another process, binary missing) fail now instead of talking to a stranger on that port.
    if (spawnError) { await stop(); throw new Error(`anvil could not be started: ${spawnError.message}`); }
    if (exited !== null) { await stop(); return null; }
    try { await provider.send('eth_chainId', []); return { url, provider, stop, died }; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  await stop();
  throw new Error(`anvil did not answer on port ${port} within ${STARTUP_MS} ms`);
}

export async function startAnvil() {
  for (let i = 0; i < 3; i++) { const a = await tryStart(); if (a) return a; }
  throw new Error('anvil exited immediately three times (port clash or broken install)');
}

/** Deploys the registry mock, MeritSponsor (collateral locked) and two MeritPass apps. */
export async function deployFixture(provider) {
  const signers = await Promise.all(Array.from({ length: 12 }, (_, i) => provider.getSigner(i)));
  const [deployer, owner, treasury, C, A, B] = signers;
  const deploy = async (name, signer, ...args) => { const a = art(name); const c = await new ethers.ContractFactory(a.abi, a.bytecode, signer).deploy(...args); await c.waitForDeployment(); return c; };
  const registry = await deploy('MockRegistry', deployer);
  const sponsor = await deploy('MeritSponsor', deployer, await registry.getAddress(), FIXED_FEE, await treasury.getAddress());
  const sponsorAddr = await sponsor.getAddress();
  await (await registry.connect(deployer).lockFor(sponsorAddr, { value: ethers.parseEther('45') })).wait();
  const fee = ethers.parseEther('0.002');
  const pass = await (await deploy('MeritPass', owner, sponsorAddr, fee)).getAddress();
  const other = await (await deploy('MeritPass', owner, sponsorAddr, fee)).getAddress();
  const guestbook = await (await deploy('Guestbook', C, sponsorAddr, fee)).getAddress();
  return { sponsor: sponsorAddr, fee, registry: await registry.getAddress(), apps: { pass, other, guestbook }, wallets: { A, B, C } };
}
export { sponsorIface };
