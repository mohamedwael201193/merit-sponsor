// Deploys MeritSponsor and the MeritPass demo app to Pharos Atlantic (chain 688689).
//
//   forge build && npm install && node scripts/deploy.mjs          # dry run: prints the plan only
//   node scripts/deploy.mjs --send                                  # broadcasts
//
// Reads PRIVATE_KEY_DEPLOYER from .env (or the environment). The key is never printed.
// Steps: deploy sponsor (paused) -> set registry gas cap -> deploy app -> registerApp (prepaid)
//        -> lockPending. It does NOT unpause: unpause after the registry balance is above the water
//        level (see README), with `setPaused(false)`.
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ethers } from 'ethers';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEnv() {
  const file = path.join(root, '.env');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

function artifact(name) {
  const file = path.join(root, 'out', `${name}.sol`, `${name}.json`);
  if (!existsSync(file)) throw new Error(`missing ${file}; run forge build first`);
  const j = JSON.parse(readFileSync(file, 'utf8'));
  return { abi: j.abi, bytecode: j.bytecode.object };
}

loadEnv();
const send = process.argv.includes('--send');
const rpc = process.env.RPC_URL || 'https://atlantic.dplabs-internal.com';
const registry = process.env.SPONSOR_REGISTRY || '0x6971878d08a820dcd2ac83a879752788ade4f6c5';
const maxFeeCap = BigInt(process.env.MAX_FEE_CAP_WEI || '2000000000');
const minPrepaid = BigInt(process.env.MIN_PREPAID_WEI || '5000000000000000');
const passFee = BigInt(process.env.PASS_FEE_WEI || '1000000000000000');
const prepaid = BigInt(process.env.APP_PREPAID_WEI || minPrepaid.toString());
const perTxGasCap = BigInt(process.env.PER_TX_GAS_CAP || '200000');
const perUserCap = BigInt(process.env.PER_USER_CAP_WEI || '2000000000000000');

const key = process.env.PRIVATE_KEY_DEPLOYER;
if (!key || !/^(0x)?[0-9a-fA-F]{64}$/.test(key)) {
  console.error('PRIVATE_KEY_DEPLOYER is missing or malformed (set it in .env). Not printing it.');
  process.exit(1);
}

const provider = new ethers.JsonRpcProvider(rpc);
const wallet = new ethers.Wallet(key.startsWith('0x') ? key : `0x${key}`, provider);
const net = await provider.getNetwork();
if (net.chainId !== 688689n) {
  console.error(`Refusing: chainId ${net.chainId}, expected 688689 (Pharos Atlantic).`);
  process.exit(1);
}

console.log(`deployer      ${wallet.address}`);
console.log(`registry      ${registry}`);
console.log(`maxFeeCap     ${maxFeeCap} wei (clients must sign maxFeePerGas <= this)`);
console.log(`minPrepaid    ${minPrepaid} wei`);
console.log(`app prepaid   ${prepaid} wei; perTxGasCap ${perTxGasCap}; perUserCap ${perUserCap} wei; pass fee ${passFee} wei`);
if (!send) {
  console.log('\nDry run. Add --send to broadcast. Nothing was sent.');
  process.exit(0);
}

const S = artifact('MeritSponsor');
const P = artifact('MeritPass');

const sponsor = await new ethers.ContractFactory(S.abi, S.bytecode, wallet).deploy(registry, maxFeeCap, minPrepaid);
await sponsor.waitForDeployment();
const sponsorAddr = await sponsor.getAddress();
console.log(`MeritSponsor  ${sponsorAddr}`);

await (await sponsor.setVaultMaxGasPrice()).wait();
console.log('registry gas cap set');

const pass = await new ethers.ContractFactory(P.abi, P.bytecode, wallet).deploy(sponsorAddr, passFee);
await pass.waitForDeployment();
const passAddr = await pass.getAddress();
console.log(`MeritPass     ${passAddr}`);

const buySel = pass.interface.getFunction('buy').selector;
const useSel = pass.interface.getFunction('use').selector;
await (await sponsor.registerApp(passAddr, buySel, [useSel], perTxGasCap, perUserCap, { value: prepaid })).wait();
console.log('app registered');

await (await sponsor.lockPending()).wait();
console.log('prepaid funds locked in the registry');

const out = { chainId: 688689, registry, sponsor: sponsorAddr, pass: passAddr, maxFeeCap: maxFeeCap.toString(), buySel, useSel };
mkdirSync(path.join(root, 'deployments'), { recursive: true });
writeFileSync(path.join(root, 'deployments', 'atlantic-688689.json'), JSON.stringify(out, null, 2) + '\n');
console.log('wrote deployments/atlantic-688689.json');
console.log('\nSponsor is still PAUSED. When the registry balance is above the water level, call setPaused(false).');
