// SPDX-License-Identifier: Apache-2.0
import { ethers } from 'ethers';
import { sponsorIface } from './abi.mjs';
import { SPONSOR_FEE_CAP, KIT_DEFAULT_MAX_FEE, KIT_BUFFER_BPS } from './constants.mjs';
import { q, nodeMessage } from './rpc.mjs';

export const MAX_ESTIMATE_GAS = 1_000_000n;
const ceilDiv = (a, b) => (a + b - 1n) / b;

export async function creditOf(rpc, sponsor, app, user, blockTag = 'latest') {
  const raw = await rpc.send('eth_call', [{ to: sponsor, data: sponsorIface.encodeFunctionData('creditOf', [app, user]) }, blockTag]);
  return BigInt(sponsorIface.decodeFunctionResult('creditOf', raw)[0]);
}

/**
 * size(call, opts) -> smallest safe { gasLimit, maxFeePerGas } and the reservation saved vs the kit defaults.
 *
 *  call: { from, to, data?, value? }
 *  opts: { rpc, sponsor, maxFeeCap = 2 gwei, marginBps = 10500, feeHeadroomBps = 11000, tip = 0n, maxFee? }
 *
 * - maxFeePerGas = max(requested ?? baseFee x headroom, baseFee + tip), clamped to the sponsor cap.
 * - The estimate is made with `payer` set, so it includes willPay, under a gas cap of
 *   min(credit / maxFee, 1,000,000): above that the reservation would not fit the user's credit anyway.
 * - Credit is spent by reservation, so both margins are small: the base fee on Atlantic has been a flat 1 gwei, and the
 *   node's estimate is already above the gas used. If the base fee rises past maxFeePerGas the transaction waits; pass maxFee.
 * - gasLimit = ceil(estimate x 1.05), clamped to what the credit can reserve, floor(credit / maxFee).
 * - If the estimate fails (for example the user has no credit, so the sponsor declines) the result is
 *   ok=false with reason ESTIMATE_FAILED and the node's message. No constant is guessed in its place.
 */
export async function size(call, opts) {
  const { rpc, sponsor, maxFeeCap = SPONSOR_FEE_CAP, marginBps = 10500, feeHeadroomBps = 11000, tip = 0n } = opts;
  const notes = [];
  const cap = BigInt(maxFeeCap);
  const [block, gasPriceHex] = await Promise.all([rpc.send('eth_getBlockByNumber', ['latest', false]), rpc.send('eth_gasPrice', [])]);
  const networkGasPrice = BigInt(gasPriceHex);
  const baseFee = block?.baseFeePerGas ? BigInt(block.baseFeePerGas) : networkGasPrice;
  const floor = baseFee + tip;
  const fail = (reason, extra = {}) => ({ ok: false, reason, notes, baseFee, maxFeeCap: cap, ...extra });
  if (floor > cap) return fail('BASEFEE_ABOVE_SPONSOR_CAP');
  let wanted = opts.maxFee !== undefined ? BigInt(opts.maxFee) : ceilDiv(baseFee * BigInt(feeHeadroomBps), 10000n);
  if (wanted < floor) wanted = floor;
  let feeClamped = false;
  if (wanted > cap) { wanted = cap; feeClamped = true; notes.push(`maxFeePerGas clamped to sponsor cap ${cap} wei`); }
  const maxFeePerGas = wanted;

  const credit = await creditOf(rpc, sponsor, call.to, call.from);
  const fits = credit / maxFeePerGas; // largest gasLimit whose reservation the credit covers
  if (fits === 0n) return fail('NO_CREDIT', { credit });
  const gasCap = fits < MAX_ESTIMATE_GAS ? fits : MAX_ESTIMATE_GAS;

  const base = { from: call.from, to: call.to, data: call.data ?? '0x', value: q(call.value ?? 0n), maxFeePerGas: q(maxFeePerGas), maxPriorityFeePerGas: q(tip) };
  let estimate;
  try {
    estimate = BigInt(await rpc.send('eth_estimateGas', [{ ...base, payer: sponsor, payerData: '0x', gas: q(gasCap) }, 'latest']));
  } catch (err) {
    return fail('ESTIMATE_FAILED', { credit, error: nodeMessage(err) });
  }
  let gasLimit = ceilDiv(estimate * BigInt(marginBps), 10000n);
  let gasClamped = false;
  if (gasLimit > fits) {
    if (estimate > fits) return fail('ESTIMATE_ABOVE_CREDIT', { credit, estimate });
    gasLimit = fits; gasClamped = true; notes.push(`gasLimit clamped to what the credit can reserve (${fits})`);
  }

  let verified = false;
  try { await rpc.send('eth_call', [{ ...base, gas: q(gasLimit), payer: sponsor, payerData: '0x' }, 'latest']); verified = true; } catch (err) { notes.push(`simulation at chosen gasLimit failed: ${nodeMessage(err)}`); }

  const kitMaxFee = [KIT_DEFAULT_MAX_FEE, networkGasPrice, floor].reduce((a, b) => (a > b ? a : b));
  const kitGasLimit = ceilDiv(estimate * KIT_BUFFER_BPS, 10000n);
  const kitReserve = kitGasLimit * kitMaxFee;
  const reserveWei = gasLimit * maxFeePerGas;
  const savedWei = kitReserve - reserveWei;
  const savedBps = kitReserve === 0n ? 0n : (savedWei * 10000n) / kitReserve;
  return {
    ok: true, gasLimit, maxFeePerGas, maxPriorityFeePerGas: tip, reserveWei, credit, estimate, estimateSource: 'payer-aware',
    marginBps: BigInt(marginBps), verified, clamped: { fee: feeClamped, gas: gasClamped }, baseFee, networkGasPrice, maxFeeCap: cap,
    kit: { gasLimit: kitGasLimit, maxFeePerGas: kitMaxFee, reserveWei: kitReserve, declinedBySponsorCap: kitMaxFee > cap },
    savedWei, savedBps, savedPct: Number(savedBps) / 100, notes,
  };
}

export const fmtWei = (w) => `${ethers.formatEther(w)} PROS`;
