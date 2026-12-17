// Deploys src/examples/Guestbook.sol against the MeritSponsor in deployments/atlantic.json.
// Any wallet can run it: the sponsor has no registration step.
//
//   forge build && npm ci && node scripts/deploy-guestbook.mjs     # dry run, no key needed
//   node scripts/deploy-guestbook.mjs --send                        # needs PRIVATE_KEY_APP in the environment
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ethers } from 'ethers';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'deployments', 'atlantic.json');
const dep = JSON.parse(readFileSync(file, 'utf8'));
const art = JSON.parse(readFileSync(path.join(root, 'out', 'Guestbook.sol', 'Guestbook.json'), 'utf8'));
const sponsor = dep.contracts.MeritSponsor.address;
const fee = 2000000000000000n;

const provider = new ethers.JsonRpcProvider(process.env.PHAROS_RPC_URL || 'https://atlantic.dplabs-internal.com');
if ((await provider.getNetwork()).chainId !== 688689n) throw new Error('expected chain 688689 (Pharos Atlantic testnet)');
const factory = new ethers.ContractFactory(art.abi, art.bytecode.object);
const gas = await provider.estimateGas({ data: (await factory.getDeployTransaction(sponsor, fee)).data });
console.log(`sponsor ${sponsor}\nfee     ${ethers.formatEther(fee)} PROS\ngas     ${gas}, at most ${ethers.formatEther(((gas * 12n) / 10n) * 2000000000n)} PROS`);
if (!process.argv.includes('--send')) {
  console.log('Dry run. Nothing was sent.');
  process.exit(0);
}
const key = process.env.PRIVATE_KEY_APP;
if (!key || !/^(0x)?[0-9a-fA-F]{64}$/.test(key)) throw new Error('PRIVATE_KEY_APP is missing or malformed');
const wallet = new ethers.Wallet(key.startsWith('0x') ? key : `0x${key}`, provider);
const c = await factory.connect(wallet).deploy(sponsor, fee, { type: 2, maxFeePerGas: 2000000000n, maxPriorityFeePerGas: 0n });
const r = await c.deploymentTransaction().wait();
const address = await c.getAddress();
dep.contracts.Guestbook = {
  address, deployer: wallet.address, deployTx: r.hash, block: r.blockNumber, gasUsed: r.gasUsed.toString(), effectiveGasPrice: r.gasPrice.toString(),
  explorer: `https://atlantic.pharosscan.xyz/address/${address}`, constructorArgs: { sponsor, fee: fee.toString() },
};
writeFileSync(file, JSON.stringify(dep, null, 2) + '\n');
console.log(`Guestbook ${address}  deployer ${wallet.address}  tx ${r.hash}  block ${r.blockNumber}`);
process.exit(0);
