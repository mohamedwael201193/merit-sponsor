// Synthetic receipts for unit tests. NOT chain data.
import { ethers } from 'ethers';
import { sponsorIface } from '../../src/abi.mjs';
import { fakeRpc, SPONSOR, APP, GWEI, testWallet } from './fake-rpc.mjs';

export const SENDER = testWallet(7).address;
export const HASH = ethers.keccak256(ethers.toUtf8Bytes('tx-1'));
const BLOCK = 100n;
const GAS_USED = 45_000n; const EFF = 1n * GWEI; export const FEE = GAS_USED * EFF;
const RESERVE = 57_500n * 2n * GWEI;
const START = 10n ** 18n;

/** kind: success | revert | decline | notsponsored | otherpayer | pruned | shared | mismatch */
export function scenario(kind, extra = {}) {
  const type = kind === 'notsponsored' ? '0x2' : '0x53';
  const status = kind === 'success' ? '0x1' : '0x0';
  const approved = kind === 'success' || kind === 'revert' || kind === 'mismatch';
  const logs = approved ? [{ address: SPONSOR, ...sponsorIface.encodeEventLog('Sponsored', [APP, SENDER, 1, RESERVE]) }] : [];
  const receipt = {
    blockNumber: ethers.toQuantity(BLOCK), type, status, from: SENDER, to: APP,
    payer: kind === 'otherpayer' ? '0x00000000000000000000000000000000000000c3' : SPONSOR,
    gasUsed: ethers.toQuantity(GAS_USED), effectiveGasPrice: ethers.toQuantity(EFF), logs,
  };
  const tx = { hash: HASH, gas: '0xea60', maxFeePerGas: ethers.toQuantity(2n * GWEI), value: '0x0', type, from: SENDER, to: APP };
  const delta = { success: 0n, revert: 0n, decline: -FEE, notsponsored: -FEE, otherpayer: 0n, pruned: 0n, shared: 0n, mismatch: -1n }[kind];
  const sharedBlock = { number: ethers.toQuantity(BLOCK), transactions: [tx, ...(kind === 'shared' ? [{ hash: '0x' + '11'.repeat(32), from: SENDER, to: APP }] : [])] };
  const credit0 = 400_000n * GWEI;
  const rpc = fakeRpc({
    receipts: { [HASH]: receipt }, txs: { [HASH]: tx },
    blocks: { [ethers.toQuantity(BLOCK)]: sharedBlock },
    balances: (addr, h) => {
      if (kind === 'pruned') throw new Error('missing trie node');
      return h < BLOCK ? START : START + delta;
    },
    views: {
      userInfo: (app, user, blk) => [BigInt(blk) < BLOCK ? credit0 : (approved ? credit0 - RESERVE : credit0), 0n, false],
      pool: (app, blk) => (BigInt(blk) < BLOCK ? 5n * 10n ** 15n : 5n * 10n ** 15n),
    },
    ...extra,
  });
  return { rpc, receipt, tx, RESERVE, START };
}
