// Deploys MeritSponsor and the MeritPass demo app to Pharos Atlantic (chain 688689).
//
//   forge build && npm ci && node scripts/deploy.mjs     # dry run, no key needed
//   node scripts/deploy.mjs --send                        # broadcasts two transactions
//
// --send reads PRIVATE_KEY_DEPLOYER from .env or the environment. The key is never printed.
// After deployment, someone must lock a balance for the sponsor in SponsorRegistry before it can
// sponsor anything (see README, "Funding").
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ethers } from 'ethers';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const env = (name, fallback) => process.env[name] || fallback;

function artifact(name) {
  const file = path.join(root, 'out', `${name}.sol`, `${name}.json`);
  if (!existsSync(file)) throw new Error(`missing ${file}; run forge build first`);
  const j = JSON.parse(readFileSync(file, 'utf8'));
  return { abi: j.abi, bytecode: j.bytecode.object };
}

const extra = process.argv.slice(2).filter((a) => a !== '--send');
if (extra.length) {
  console.error(`Unknown argument: ${extra.join(' ')}. The only option is --send.`);
  process.exit(2);
}
const send = process.argv.includes('--send');
const registry = env('SPONSOR_REGISTRY', '0x6971878d08a820dcd2ac83a879752788ade4f6c5');
const maxFeeCap = BigInt(env('MAX_FEE_CAP_WEI', '2000000000'));
// The only address a vault exit can ever pay. Default: the challenge's Event Treasury.
const exitRecipient = env('EXIT_RECIPIENT', '0xAD03fE9B8b61a5b8a840F092E993370e214cEC6B');
const passFee = BigInt(env('PASS_FEE_WEI', '2000000000000000'));
const maxSpend = BigInt(env('MAX_SPEND_WEI', '6000000000000000'));

const provider = new ethers.JsonRpcProvider(env('PHAROS_RPC_URL', 'https://atlantic.dplabs-internal.com'));
const { chainId } = await provider.getNetwork();
if (chainId !== 688689n) {
  console.error(`Refusing: chain ${chainId}, expected 688689 (Pharos Atlantic testnet).`);
  process.exit(1);
}

const S = artifact('MeritSponsor');
const P = artifact('MeritPass');
const sFactory = new ethers.ContractFactory(S.abi, S.bytecode);
const pFactory = new ethers.ContractFactory(P.abi, P.bytecode);
const sTx = await sFactory.getDeployTransaction(registry, maxFeeCap, exitRecipient);
const pTx = await pFactory.getDeployTransaction(registry, passFee); // same cost for any address
const gas = (await provider.estimateGas({ data: sTx.data })) + (await provider.estimateGas({ data: pTx.data }));
const fee = { type: 2, maxFeePerGas: 2000000000n, maxPriorityFeePerGas: 0n };
const worst = (gas * 12n) / 10n * fee.maxFeePerGas;

console.log(`registry        ${registry}`);
console.log(`gas-price cap   ${ethers.formatUnits(maxFeeCap, 'gwei')} gwei`);
console.log(`exit recipient  ${exitRecipient}`);
console.log(`pass fee        ${ethers.formatEther(passFee)} PROS (half becomes gas credit)`);
console.log(`estimated gas   ${gas}; worst-case cost ${ethers.formatEther(worst)} PROS`);
if (!send) {
  console.log('\nDry run. Nothing was sent.');
  process.exit(0);
}

const key = process.env.PRIVATE_KEY_DEPLOYER;
if (!key || !/^(0x)?[0-9a-fA-F]{64}$/.test(key)) {
  console.error('PRIVATE_KEY_DEPLOYER is missing or malformed.');
  process.exit(1);
}
if (worst > maxSpend) {
  console.error('Worst-case cost is above MAX_SPEND_WEI; refusing.');
  process.exit(1);
}
const wallet = new ethers.Wallet(key.startsWith('0x') ? key : `0x${key}`, provider);
console.log(`deployer        ${wallet.address}`);

async function deploy(name, factory, args) {
  const c = await factory.connect(wallet).deploy(...args, fee);
  const r = await c.deploymentTransaction().wait();
  const address = await c.getAddress();
  console.log(`${name} ${address}  tx ${r.hash}  block ${r.blockNumber}  gas ${r.gasUsed}`);
  return {
    address,
    deployTx: r.hash,
    block: r.blockNumber,
    gasUsed: r.gasUsed.toString(),
    effectiveGasPrice: r.gasPrice.toString(),
    explorer: `https://atlantic.pharosscan.xyz/address/${address}`,
  };
}
const sponsor = await deploy('MeritSponsor', sFactory, [registry, maxFeeCap, exitRecipient]);
sponsor.constructorArgs = { registry, maxFeeCap: maxFeeCap.toString(), exitRecipient };
const pass = await deploy('MeritPass', pFactory, [sponsor.address, passFee]);
pass.constructorArgs = { sponsor: sponsor.address, fee: passFee.toString() };

mkdirSync(path.join(root, 'deployments'), { recursive: true });
writeFileSync(
  path.join(root, 'deployments', 'atlantic.json'),
  JSON.stringify(
    {
      chainId: 688689,
      network: 'Pharos Atlantic Testnet',
      deployer: wallet.address,
      registry,
      contracts: { MeritSponsor: sponsor, MeritPass: pass },
      compiler: { solc: '0.8.24', evmVersion: 'paris', optimizer: { enabled: true, runs: 200 } },
    },
    null,
    2,
  ) + '\n',
);
console.log('wrote deployments/atlantic.json');
process.exit(0);
