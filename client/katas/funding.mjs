// SPDX-License-Identifier: Apache-2.0
import { sponsorIface, registryIface } from '../src/abi.mjs';
import { SPONSOR_REGISTRY, WATER_TXS_PER_BLOCK, WATER_GAS_PER_TX, SPONSOR_FEE_CAP } from '../src/constants.mjs';

const call = async (rpc, to, data, tag = 'latest') => rpc.send('eth_call', [{ to, data }, tag]);

/** Read-only: is the sponsor deployed, no exit announced, and locked above the registry water level? */
export async function fundingStatus(rpc, sponsor, tag = 'latest') {
  const out = { sponsor, deployed: false, exitAnnounced: null, lockedWei: null, maxGasPriceWei: null, pendingExitWei: null, waterLevelWei: null, aboveWaterLevel: false, sponsoring: false, nativeBalanceWei: null };
  if (!sponsor) return { ...out, why: 'no sponsor address configured' };
  const code = await rpc.send('eth_getCode', [sponsor, tag]).catch(() => '0x');
  if (!code || code === '0x') return { ...out, why: 'no contract code at sponsor address' };
  out.deployed = true;
  out.nativeBalanceWei = BigInt(await rpc.send('eth_getBalance', [sponsor, tag]));
  out.exitAnnounced = BigInt(sponsorIface.decodeFunctionResult('exitAnnouncedAt', await call(rpc, sponsor, sponsorIface.encodeFunctionData('exitAnnouncedAt'), tag))[0]) !== 0n;
  const v = sponsorIface.decodeFunctionResult('vaultStatus', await call(rpc, sponsor, sponsorIface.encodeFunctionData('vaultStatus'), tag));
  [out.lockedWei, out.maxGasPriceWei, out.pendingExitWei] = [BigInt(v[0]), BigInt(v[1]), BigInt(v[2])];
  const cap = out.maxGasPriceWei || SPONSOR_FEE_CAP;
  out.waterLevelWei = WATER_TXS_PER_BLOCK * WATER_GAS_PER_TX * cap;
  out.aboveWaterLevel = out.lockedWei >= out.waterLevelWei;
  out.sponsoring = !out.exitAnnounced && out.aboveWaterLevel && out.pendingExitWei === 0n && out.maxGasPriceWei > 0n;
  out.why = out.sponsoring ? 'funded' : [
    out.exitAnnounced && 'vault exit announced', !out.aboveWaterLevel && 'locked balance below registry water level',
    out.pendingExitWei !== 0n && 'vault exit pending', out.maxGasPriceWei === 0n && 'registry gas-price cap not set',
  ].filter(Boolean).join('; ');
  return out;
}
export { registryIface, SPONSOR_REGISTRY };
