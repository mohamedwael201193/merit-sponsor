// SPDX-License-Identifier: Apache-2.0
import { ethers } from 'ethers';
import { sponsorIface } from './abi.mjs';
import { REASONS, SOURCES } from './constants.mjs';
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
 * Calls MeritSponsor.checkPayment via eth_call (from = ctx.sender) and decodes the verdict.
 * Returns { ok, reason, reasonName, reserve, source: 'credit'|'firstTry'|'none', outcomeClass }.
 * A preview is never evidence: outcomeClass is always PREVIEW_ONLY. If the call itself fails,
 * ok is false and reasonName is PREVIEW_ERROR.
 */
export async function preview(ctx, { rpc, sponsor, blockTag = 'latest' }) {
  if (!sponsor) throw new Error('preview: sponsor address is required');
  const data = sponsorIface.encodeFunctionData('checkPayment', [ctx]);
  let raw;
  try {
    raw = await rpc.send('eth_call', [{ from: ctx.sender, to: sponsor, data }, blockTag]);
  } catch (err) {
    return { ok: false, reason: -1, reasonName: 'PREVIEW_ERROR', reserve: 0n, source: 'none', outcomeClass: 'PREVIEW_ONLY', error: nodeMessage(err) };
  }
  let ok, reason, reserve, source;
  try {
    [ok, reason, reserve, source] = sponsorIface.decodeFunctionResult('checkPayment', raw);
  } catch (err) {
    return { ok: false, reason: -1, reasonName: 'PREVIEW_ERROR', reserve: 0n, source: 'none', outcomeClass: 'PREVIEW_ONLY', error: `undecodable return ${String(raw).slice(0, 66)}` };
  }
  const code = Number(reason);
  const src = Number(source);
  return {
    ok: Boolean(ok),
    reason: code,
    reasonName: REASONS[code] ?? `UNKNOWN_${code}`,
    reserve: BigInt(reserve),
    source: SOURCES[src] ?? `unknown_${src}`,
    outcomeClass: 'PREVIEW_ONLY',
  };
}

export { q };
