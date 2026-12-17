// SPDX-License-Identifier: Apache-2.0
import { ethers } from 'ethers';
import { sponsorIface } from './abi.mjs';
import { REASONS } from './constants.mjs';
import { q, nodeMessage } from './rpc.mjs';

/**
 * Builds the PaymentContext the node would build from the transaction we are about to sign.
 * call: { to, value?, data? }
 */
export function buildContext({ chainId, sender, nonce, gasLimit, maxFeePerGas, maxPriorityFeePerGas = 0n, call, payerData = '0x' }) {
  return {
    chainId: BigInt(chainId),
    sender: ethers.getAddress(sender),
    nonce: BigInt(nonce),
    gasLimit: BigInt(gasLimit),
    maxFeePerGas: BigInt(maxFeePerGas),
    effectivePriorityFeePerGas: BigInt(maxPriorityFeePerGas),
    calls: [{ to: ethers.getAddress(call.to), value: BigInt(call.value ?? 0n), data: call.data ?? '0x' }],
    payerData,
  };
}

/**
 * preview(ctx, { rpc, sponsor, blockTag? })
 * Calls MeritSponsor.checkPayment via eth_call and decodes the verdict.
 * Returns { ok, reason, reasonName, reserve, outcomeClass }. A preview is never evidence: outcomeClass is
 * always PREVIEW_ONLY. If the call itself fails, ok is false and reasonName is PREVIEW_ERROR.
 */
export async function preview(ctx, { rpc, sponsor, blockTag = 'latest' }) {
  if (!sponsor) throw new Error('preview: sponsor address is required');
  const data = sponsorIface.encodeFunctionData('checkPayment', [ctx]);
  const fail = (error) => ({ ok: false, reason: -1, reasonName: 'PREVIEW_ERROR', reserve: 0n, outcomeClass: 'PREVIEW_ONLY', error });
  let raw;
  try { raw = await rpc.send('eth_call', [{ from: ctx.sender, to: sponsor, data }, blockTag]); } catch (err) { return fail(nodeMessage(err)); }
  let ok, reason, reserve;
  try { [ok, reason, reserve] = sponsorIface.decodeFunctionResult('checkPayment', raw); } catch { return fail(`undecodable return ${String(raw).slice(0, 66)}`); }
  const code = Number(reason);
  return { ok: Boolean(ok), reason: code, reasonName: REASONS[code] ?? `UNKNOWN_${code}`, reserve: BigInt(reserve), outcomeClass: 'PREVIEW_ONLY' };
}

export { q };
