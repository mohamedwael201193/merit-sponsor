// Test double for a JSON-RPC node. NOT chain data: only used by unit tests.
import { ethers } from 'ethers';
import { sponsorIface } from '../../src/abi.mjs';

export const SPONSOR = ethers.getAddress('0x00000000000000000000000000000000000000a1');
export const APP = ethers.getAddress('0x00000000000000000000000000000000000000b2');
export const GWEI = 1_000_000_000n;

/**
 * opts.check(ctx) -> [ok, reasonCode, reserve]
 * opts.views: { credit(app,user,block) -> bigint | null (null = pruned) }; opts.credit = default credit
 * opts.estimate: bigint | ((params) => bigint | throws)
 */
export function fakeRpc(opts = {}) {
  const calls = [];
  const sent = [];
  const o = {
    chainId: 688689n, baseFee: GWEI, gasPrice: 10n * GWEI, estimate: 50_000n,
    check: () => [true, 0, 100_000n * 2n * GWEI],
    credit: 10n ** 16n, pending: 0n, latest: 0n,
    ...opts,
  };
  const rpc = {
    calls, sent, opts: o,
    async send(method, params) {
      calls.push({ method, params });
      switch (method) {
        case 'eth_chainId': return ethers.toQuantity(o.chainId);
        case 'eth_gasPrice': return ethers.toQuantity(o.gasPrice);
        case 'eth_getBlockByNumber':
          if (o.blocks?.[params[0]]) return o.blocks[params[0]];
          return { baseFeePerGas: ethers.toQuantity(o.baseFee), number: '0x10', transactions: [] };
        case 'eth_getTransactionCount': return ethers.toQuantity(params[1] === 'pending' ? o.pending : o.latest);
        case 'eth_estimateGas': {
          const e = typeof o.estimate === 'function' ? o.estimate(params[0]) : o.estimate;
          return ethers.toQuantity(e);
        }
        case 'eth_sendRawTransaction':
          if (o.sendTimeout) { if (o.acceptedOnTimeout) { o.txs = { ...(o.txs ?? {}), [ethers.keccak256(params[0])]: { hash: ethers.keccak256(params[0]) } }; } throw Object.assign(new Error('request timeout'), { code: 'TIMEOUT' }); }
          if (o.sendError) { const err = new Error('could not coalesce error'); err.error = { message: o.sendError }; throw err; }
          sent.push(params[0]); return ethers.keccak256(params[0]);
        case 'eth_getTransactionReceipt': return o.receipts?.[params[0]] ?? null;
        case 'eth_getTransactionByHash': return o.txs?.[params[0]] ?? null;
        case 'eth_getBalance': return ethers.toQuantity(o.balances(params[0], BigInt(params[1])));
        case 'eth_call': {
          const { to, data, from } = params[0];
          if (o.callError && !String(data).startsWith('0x')) throw new Error('x');
          const sel = data.slice(0, 10);
          if (to?.toLowerCase() === SPONSOR.toLowerCase() || o.anySponsor) {
            const p = sponsorIface.parseTransaction({ data });
            if (p.name === 'checkPayment') {
              if (o.checkThrows) throw new Error('execution reverted');
              return sponsorIface.encodeFunctionResult('checkPayment', o.check(p.args[0], from));
            }
            if (p.name === 'creditOf') {
              const v = o.views?.credit ? o.views.credit(p.args[0], p.args[1], params[1]) : o.credit;
              if (v === null) throw new Error('state pruned');
              return sponsorIface.encodeFunctionResult('creditOf', [v]);
            }
          }
          // plain simulation of the sized tx
          if (o.simulateError) throw new Error(o.simulateError);
          return '0x';
        }
        default: throw new Error(`fake rpc: unhandled ${method}`);
      }
    },
  };
  return rpc;
}

export function testWallet(seed = 1) {
  // deterministic non-secret key for tests only
  return new ethers.Wallet(ethers.keccak256(ethers.toUtf8Bytes(`merit-test-wallet-${seed}`)));
}
