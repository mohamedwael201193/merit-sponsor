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
import { FIXED_GAS, FIXED_FEE } from './lib.mjs';

const OUT = path.join(CLIENT_ROOT, '..', 'out');
export const artifactPath = (file, name) => path.join(OUT, `${file}.sol`, `${name}.json`);
export function artifactsAvailable() {
  return ['MeritSponsor', 'MeritPass', 'MockRegistry', 'Rogue'].every((n) => existsSync(artifactPath(n, n)));
}
const art = (n) => { const j = JSON.parse(readFileSync(artifactPath(n, n), 'utf8')); return { abi: j.abi, bytecode: j.bytecode.object }; };

async function freePort() {
  return new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); });
}

export async function startAnvil() {
  const port = await freePort();
  const proc = spawn('anvil', ['--port', String(port), '--chain-id', '688689', '--silent', '--accounts', '12'], { stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}`;
  const provider = new ethers.JsonRpcProvider(url, 688689, { staticNetwork: ethers.Network.from(688689), batchMaxCount: 1 });
  for (let i = 0; i < 60; i++) {
    try { await provider.send('eth_chainId', []); break; } catch { await new Promise((r) => setTimeout(r, 250)); }
    if (i === 59) { proc.kill(); throw new Error('anvil did not start'); }
  }
  return { url, provider, stop: () => { proc.kill(); } };
}

/** Deploys the registry mock, MeritSponsor (unpaused), three tenants and an unregistered app + rogue. */
export async function deployFixture(provider) {
  const signers = await Promise.all(Array.from({ length: 12 }, (_, i) => provider.getSigner(i)));
  const [deployer, tenant1, tenant2, C, A, B, S1, S2, S3, S4, S5, S6] = signers;
  const deploy = async (name, signer, ...args) => { const a = art(name); const c = await new ethers.ContractFactory(a.abi, a.bytecode, signer).deploy(...args); await c.waitForDeployment(); return c; };

  const registry = await deploy('MockRegistry', deployer);
  const sponsor = await deploy('MeritSponsor', deployer, await registry.getAddress(), FIXED_FEE, 1000n);
  await (await sponsor.setVaultMaxGasPrice()).wait();
  await (await sponsor.setPaused(false)).wait();
  const sponsorAddr = await sponsor.getAddress();
  const fee = ethers.parseEther('0.001');
  const passIf = new ethers.Interface(['function buy() payable', 'function use(uint256)']);
  const buySel = passIf.getFunction('buy').selector; const useSel = passIf.getFunction('use').selector;

  const mk = async (admin, prepaid, perTxGasCap = 200_000n) => {
    const pass = await deploy('MeritPass', admin, sponsorAddr, fee);
    const addr = await pass.getAddress();
    await (await sponsor.connect(admin).registerApp(addr, buySel, [useSel], perTxGasCap, ethers.parseEther('0.002'), { value: prepaid })).wait();
    return addr;
  };
  const app = await mk(tenant1, ethers.parseEther('0.005'));
  const app2 = await mk(tenant2, ethers.parseEther('0.005'));
  const appK = await mk(tenant1, 3n * FIXED_GAS * FIXED_FEE); // exactly K=3 reservations
  const unregistered = await (await deploy('MeritPass', tenant1, sponsorAddr, fee)).getAddress();
  const rogue = await (await deploy('Rogue', deployer)).getAddress();

  return {
    sponsor: sponsorAddr, fee, apps: { app, app2, appK, unregistered, rogue },
    wallets: { A, B, C, S1, S2, S3, S4, S5, S6, T2: tenant2 },
  };
}
export { sponsorIface };
