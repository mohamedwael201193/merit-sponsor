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
const rpc = process.env.PHAROS_RPC_URL || process.env.RPC_URL || 'https://atlantic.dplabs-internal.com';
const registry = process.env.SPONSOR_REGISTRY || '0x6971878d08a820dcd2ac83a879752788ade4f6c5';
const maxFeeCap = BigInt(process.env.MAX_FEE_CAP_WEI || '2000000000');
const minPrepaid = BigInt(process.env.MIN_PREPAID_WEI || '1000000000000000');
const passFee = BigInt(process.env.PASS_FEE_WEI || '500000000000000');
const prepaid = BigInt(process.env.APP_PREPAID_WEI || minPrepaid.toString());
const perTxGasCap = BigInt(process.env.PER_TX_GAS_CAP || '200000');
const perUserCap = BigInt(process.env.PER_USER_CAP_WEI || '2000000000000000');

const feeGwei = process.env.TX_MAX_FEE_WEI ? BigInt(process.env.TX_MAX_FEE_WEI) : 2000000000n;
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
const S = artifact('MeritSponsor');
const P = artifact('MeritPass');
const fee = { maxFeePerGas: feeGwei, maxPriorityFeePerGas: 0n, type: 2 };
const bal0 = await provider.getBalance(wallet.address);
const sFactory = new ethers.ContractFactory(S.abi, S.bytecode, wallet);
const pFactory = new ethers.ContractFactory(P.abi, P.bytecode, wallet);
const gSponsor = await provider.estimateGas({ from: wallet.address, data: (await sFactory.getDeployTransaction(registry, maxFeeCap, minPrepaid)).data });
const gPass = await provider.estimateGas({ from: wallet.address, data: (await pFactory.getDeployTransaction(ethers.ZeroAddress.replace(/0$/, '1'), passFee)).data });
const gasTotal = gSponsor + gPass + 60000n + 220000n; // + setVaultMaxGasPrice + registerApp (rough)
const worst = gasTotal * feeGwei + prepaid + 0n;
console.log(`balance       ${ethers.formatEther(bal0)} PROS`);
console.log(`est gas       sponsor ${gSponsor} pass ${gPass}; total ~${gasTotal}`);
console.log(`worst spend   ${ethers.formatEther(worst)} PROS at maxFee ${feeGwei} wei (fees ${ethers.formatEther(gasTotal * feeGwei)} + prepaid ${ethers.formatEther(prepaid)})`);
if (!send) {
  console.log('\nDry run. Add --send to broadcast. Nothing was sent.');
  process.exit(0);
}
if (worst > BigInt(process.env.MAX_SPEND_WEI || '8000000000000000')) {
  console.error('Worst-case spend above MAX_SPEND_WEI; refusing.');
  process.exit(1);
}

const txs = {};
async function rec(name, resp) {
  const r = await resp.wait();
  txs[name] = { hash: r.hash, block: r.blockNumber, gasUsed: r.gasUsed.toString(), effectiveGasPrice: r.gasPrice?.toString(), status: r.status };
  console.log(`${name} tx ${r.hash} block ${r.blockNumber} gasUsed ${r.gasUsed}`);
  return r;
}
const bal0Block = await provider.getBlockNumber();
const sponsor = await sFactory.deploy(registry, maxFeeCap, minPrepaid, fee);
await rec('deploy_MeritSponsor', sponsor.deploymentTransaction());
const sponsorAddr = await sponsor.getAddress();
console.log(`MeritSponsor  ${sponsorAddr}`);

await rec('setVaultMaxGasPrice', await sponsor.setVaultMaxGasPrice(fee));
const pass = await pFactory.deploy(sponsorAddr, passFee, fee);
await rec('deploy_MeritPass', pass.deploymentTransaction());
const passAddr = await pass.getAddress();
console.log(`MeritPass     ${passAddr}`);

const buySel = pass.interface.getFunction('buy').selector;
const useSel = pass.interface.getFunction('use').selector;
await rec('registerApp', await sponsor.registerApp(passAddr, buySel, [useSel], perTxGasCap, perUserCap, { value: prepaid, ...fee }));

const bal1 = await provider.getBalance(wallet.address);
const bal1Block = await provider.getBlockNumber();
const out = { chainId: 688689, registry, sponsor: sponsorAddr, pass: passAddr, maxFeeCap: maxFeeCap.toString(), minPrepaid: minPrepaid.toString(), prepaid: prepaid.toString(), passFee: passFee.toString(), perTxGasCap: perTxGasCap.toString(), perUserCap: perUserCap.toString(), buySel, useSel, deployer: wallet.address, txs, balanceBefore: { block: bal0Block, wei: bal0.toString() }, balanceAfter: { block: bal1Block, wei: bal1.toString() } };
mkdirSync(path.join(root, 'deployments'), { recursive: true });
writeFileSync(path.join(root, 'deployments', 'atlantic-run.json'), JSON.stringify(out, null, 2) + '\n');
console.log(`spent ${ethers.formatEther(bal0 - bal1)} PROS`);
console.log('wrote deployments/atlantic-run.json');
console.log('\nSponsor is PAUSED and not locked into the registry. Lock funds with lockPending(), then setPaused(false).');
