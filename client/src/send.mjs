// SPDX-License-Identifier: Apache-2.0
import { ethers } from 'ethers';
import { signSponsoredTransaction } from './encoder.mjs';
import { buildContext, preview } from './preview.mjs';
import { size } from './size.mjs';
import { CHAIN_ID, SPONSOR_FEE_CAP, RPC_MAX_PENDING } from './constants.mjs';
import { nodeMessage, RPC_TIMEOUT_MS } from './rpc.mjs';

/** True only when the node answered with a JSON-RPC error object. Timeouts and network errors are not replies. */
export function isRpcErrorReply(err) {
  const e = err?.error ?? err?.info?.error;
  return Boolean(e) && typeof e === 'object' && (typeof e.code === 'number' || typeof e.message === 'string') && err?.code !== 'TIMEOUT' && err?.code !== 'NETWORK_ERROR';
}

export class MeritSendError extends Error {
  constructor(klass, message, detail) {
    super(message);
    this.name = 'MeritSendError';
    this.class = klass; // REJECTED_BEFORE_INCLUSION | CHAIN_MISMATCH | FEE_ABOVE_CAP | TOO_MANY_PENDING
    this.detail = detail;
  }
}

/**
 * guardedSend(signer, call, opts)
 *
 * signer: ethers.Wallet. call: { to, data?, value? }.
 * opts:   { rpc?, sponsor, force = false, broadcast = false, marginBps?, maxFee?, gasLimit?,
 *           feeCap = 2 gwei, nonce? }
 *
 * Order: chain check -> pending check -> size -> preview of exactly the fields we will sign ->
 * decision. A preview decline refuses to broadcast unless `force === true`. Broadcasting needs
 * `broadcast === true` (strict boolean). Anything else is a dry run that signs but does not send.
 * Returns:
 *   { sent: true,  hash, preview, size, ... }                    broadcast
 *   { sent: false, decision: 'DRY_RUN', predictedHash, ... }     signed, not sent
 *   { sent: false, decision: 'REFUSED_PREVIEW_DECLINE', ... }    preview said decline
 *   { sent: false, decision: 'SIZE_REFUSED', ... }               no safe gas/fee
 * Pre-inclusion node errors throw MeritSendError(REJECTED_BEFORE_INCLUSION).
 */
export async function guardedSend(signer, call, opts) {
  const rpc = opts.rpc ?? signer.provider;
  const { sponsor, force = false, broadcast = false, feeCap = SPONSOR_FEE_CAP, payerData = '0x' } = opts;
  if (!sponsor) throw new Error('guardedSend: sponsor address is required');
  const sender = signer.address;

  const chainId = BigInt(await rpc.send('eth_chainId', []));
  if (chainId !== CHAIN_ID) throw new MeritSendError('CHAIN_MISMATCH', `chainId ${chainId}, expected ${CHAIN_ID}`);

  const [latest, pending] = await Promise.all([
    rpc.send('eth_getTransactionCount', [sender, 'latest']),
    rpc.send('eth_getTransactionCount', [sender, 'pending']),
  ]);
  const inFlight = Number(BigInt(pending) - BigInt(latest));
  if (inFlight >= RPC_MAX_PENDING - 4) {
    throw new MeritSendError('TOO_MANY_PENDING', `${inFlight} pending txs from ${sender} (public RPC cap ${RPC_MAX_PENDING})`);
  }
  const nonce = opts.nonce !== undefined ? BigInt(opts.nonce) : BigInt(pending);

  // A caller that fixes both gasLimit and maxFee (a deliberate decline, an exact credit boundary) is not sized.
  const fixed = opts.gasLimit !== undefined && opts.maxFee !== undefined;
  const sz = fixed ? { ok: true, fixed: true, gasLimit: BigInt(opts.gasLimit), maxFeePerGas: BigInt(opts.maxFee), reserveWei: BigInt(opts.gasLimit) * BigInt(opts.maxFee), notes: [] }
    : await size({ from: sender, to: call.to, data: call.data, value: call.value }, { rpc, sponsor, maxFeeCap: feeCap, marginBps: opts.marginBps, maxFee: opts.maxFee });
  if (!sz.ok) return { sent: false, decision: 'SIZE_REFUSED', size: sz, outcomeClass: 'PREVIEW_ONLY' };
  const gasLimit = opts.gasLimit !== undefined ? BigInt(opts.gasLimit) : sz.gasLimit;
  const maxFeePerGas = sz.maxFeePerGas;
  if (maxFeePerGas > feeCap) throw new MeritSendError('FEE_ABOVE_CAP', `maxFeePerGas ${maxFeePerGas} above sponsor cap ${feeCap}`);

  const ctx = buildContext({ chainId, sender, nonce, gasLimit, maxFeePerGas, maxPriorityFeePerGas: 0n, call, payerData });
  const pv = await preview(ctx, { rpc, sponsor });
  const base = { size: sz, preview: pv, gasLimit, maxFeePerGas, nonce, sender, force: Boolean(force) };

  if (!pv.ok && force !== true) {
    return { ...base, sent: false, decision: 'REFUSED_PREVIEW_DECLINE', outcomeClass: 'PREVIEW_ONLY' };
  }

  const tx = {
    chainId, nonce, maxPriorityFeePerGas: 0n, maxFeePerGas, gasLimit,
    to: ethers.getAddress(call.to), value: BigInt(call.value ?? 0n), data: call.data ?? '0x',
    accessList: [], payer: sponsor, payerData,
  };
  const signed = signSponsoredTransaction(signer, tx);
  const forcedDecline = !pv.ok; // only reachable with force === true

  if (broadcast !== true) {
    return { ...base, sent: false, decision: 'DRY_RUN', predictedHash: signed.hash, rawBytes: ethers.dataLength(signed.raw), forcedDecline, outcomeClass: 'PREVIEW_ONLY' };
  }

  let hash;
  try {
    hash = await rpc.send('eth_sendRawTransaction', [signed.raw]);
  } catch (err) {
    // Only a JSON-RPC error reply means the node refused the transaction.
    if (isRpcErrorReply(err)) throw new MeritSendError('REJECTED_BEFORE_INCLUSION', nodeMessage(err), { predictedHash: signed.hash });
    // A timeout or network error says nothing about whether the node took it. Look the hash up; never resend.
    const found = await rpc.send('eth_getTransactionByHash', [signed.hash]).catch(() => null);
    if (!found) return { ...base, sent: false, decision: 'INCONCLUSIVE_TIMEOUT', predictedHash: signed.hash, forcedDecline, outcomeClass: 'INCONCLUSIVE_TIMEOUT', error: nodeMessage(err) };
    hash = signed.hash;
  }
  return { ...base, sent: true, decision: forcedDecline ? 'BROADCAST_FORCED_DECLINE' : 'BROADCAST', hash, predictedHash: signed.hash, forcedDecline };
}

/** Signs a sponsored call without sending it (used to batch several signed transactions in one JSON-RPC request). */
export function signCall(signer, call, { chainId = CHAIN_ID, nonce, gasLimit, maxFeePerGas, sponsor, payerData = '0x' }) {
  const tx = {
    chainId, nonce, maxPriorityFeePerGas: 0n, maxFeePerGas, gasLimit,
    to: ethers.getAddress(call.to), value: BigInt(call.value ?? 0n), data: call.data ?? '0x',
    accessList: [], payer: sponsor, payerData,
  };
  return signSponsoredTransaction(signer, tx);
}

/**
 * Sends raw transactions in ONE batched JSON-RPC request (an array body). Returns one entry per raw:
 * { hash } on acceptance, { rejected: message } on a JSON-RPC error reply. A timeout or network error throws:
 * the caller must then look the predicted hashes up and must not resend.
 */
export async function sendRawBatch(url, raws, { timeoutMs = RPC_TIMEOUT_MS } = {}) {
  const body = JSON.stringify(raws.map((raw, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'eth_sendRawTransaction', params: [raw] })));
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(timeoutMs) });
  const arr = await res.json();
  if (!Array.isArray(arr)) throw new Error('batch rejected by the endpoint (not an array reply)');
  const by = new Map(arr.map((r) => [r.id, r]));
  return raws.map((_, i) => { const r = by.get(i + 1); return r?.error ? { rejected: String(r.error.message ?? r.error.code).slice(0, 300) } : { hash: r?.result }; });
}

/** Polls for a receipt. Returns null on timeout (classify as INCONCLUSIVE_TIMEOUT; not evidence). */
export async function waitForReceipt(hash, { rpc, timeoutMs = 90_000, intervalMs = 1500 }) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const r = await rpc.send('eth_getTransactionReceipt', [hash]).catch(() => null);
    if (r) return r;
    if (Date.now() >= deadline) return null;
    await new Promise((res) => setTimeout(res, intervalMs));
  }
}
