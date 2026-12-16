// SPDX-License-Identifier: Apache-2.0
import { ethers } from 'ethers';
import { sponsorIface } from './abi.mjs';
import { SPONSOR_FEE_CAP, KIT_DEFAULT_MAX_FEE, KIT_BUFFER_BPS } from './constants.mjs';
import { q, nodeMessage } from './rpc.mjs';

/** Assumed willPay cost added to a plain estimate when the payer-aware estimate is unavailable. Labelled in output. */
export const WILLPAY_OVERHEAD_GAS = 40_000n;

const ceilDiv = (a, b) => (a + b - 1n) / b;

/**
 * size(call, opts) -> smallest safe { gasLimit, maxFeePerGas } and the reservation saved vs kit defaults.
 *
 *  call: { from, to, data?, value? }
 *  opts: { rpc, sponsor, maxFeeCap = 2 gwei, marginBps = 11500, feeHeadroomBps = 20000,
 *          tip = 0n, perTxGasCap?, payerFields = true, maxFee? (requested; clamped) }
 *
 * - maxFeePerGas = clamp(max(requested ?? baseFee x headroom, baseFee + tip), <= sponsor cap).
 *   If baseFee + tip is itself above the cap there is no safe fee: ok=false.
 * - gasLimit = ceil(estimate x margin), clamped to the tenant's perTxGasCap (read from the sponsor
 *   when not supplied). An estimate above the cap makes ok=false.
 * - The estimate carries payer/payerData so it includes willPay. When the sponsor would decline,
 *   the node's estimate fails; we then use a plain estimate + WILLPAY_OVERHEAD_GAS and say so
 *   (estimateSource = 'plain+overhead'), and the result is marked verified=false.
 * - "kit" is what the kit sizer would sign: ceil(estimate x 1.20) at max(1 gwei, eth_gasPrice,
 *   baseFee + tip) (work/kit/lib/gas_sizer.mjs). savedWei = kit reserve - our reserve.
 */
export async function size(call, opts) {
  const {
    rpc, sponsor, maxFeeCap = SPONSOR_FEE_CAP, marginBps = 11500, feeHeadroomBps = 20000,
    tip = 0n, payerFields = true,
  } = opts;
  const notes = [];
  const cap = BigInt(maxFeeCap);
  const margin = BigInt(marginBps);

  const [block, gasPriceHex] = await Promise.all([
    rpc.send('eth_getBlockByNumber', ['latest', false]),
    rpc.send('eth_gasPrice', []),
  ]);
  const networkGasPrice = BigInt(gasPriceHex);
  const baseFee = block?.baseFeePerGas ? BigInt(block.baseFeePerGas) : networkGasPrice;

  // ---- fee
  const floor = baseFee + tip;
  const fail = (reason, extra = {}) => ({ ok: false, reason, notes, baseFee, maxFeeCap: cap, ...extra });
  if (floor > cap) return fail('BASEFEE_ABOVE_SPONSOR_CAP');
  let wanted = opts.maxFee !== undefined ? BigInt(opts.maxFee) : ceilDiv(baseFee * BigInt(feeHeadroomBps), 10000n);
  if (wanted < floor) wanted = floor;
  let feeClamped = false;
  if (wanted > cap) { wanted = cap; feeClamped = true; notes.push(`maxFeePerGas clamped to sponsor cap ${cap} wei`); }
  const maxFeePerGas = wanted;

  // ---- tenant gas cap
  let perTxGasCap = opts.perTxGasCap !== undefined ? BigInt(opts.perTxGasCap) : null;
  if (perTxGasCap === null && sponsor) {
    try {
      const raw = await rpc.send('eth_call', [{ to: sponsor, data: sponsorIface.encodeFunctionData('appInfo', [call.to]) }, 'latest']);
      const [cfg] = sponsorIface.decodeFunctionResult('appInfo', raw);
      if (cfg.registered) perTxGasCap = BigInt(cfg.perTxGasCap);
    } catch { /* target may not be an app: cap unknown */ }
  }

  // ---- estimate
  const base = {
    from: call.from, to: call.to, data: call.data ?? '0x', value: q(call.value ?? 0n),
    maxFeePerGas: q(maxFeePerGas), maxPriorityFeePerGas: q(tip),
  };
  let estimate = null; let estimateSource = null; let estimateError = null;
  if (payerFields && sponsor) {
    try {
      const hex = await rpc.send('eth_estimateGas', [{
        ...base, payer: sponsor, payerData: '0x', ...(perTxGasCap ? { gas: q(perTxGasCap) } : {}),
      }, 'latest']);
      estimate = BigInt(hex); estimateSource = 'payer-aware';
    } catch (err) { estimateError = nodeMessage(err); }
  }
  if (estimate === null) {
    try {
      const hex = await rpc.send('eth_estimateGas', [base, 'latest']);
      estimate = BigInt(hex) + WILLPAY_OVERHEAD_GAS; estimateSource = 'plain+overhead';
      notes.push(`payer-aware estimate unavailable${estimateError ? ` (${estimateError})` : ''}; used plain estimate + ${WILLPAY_OVERHEAD_GAS} gas assumed willPay overhead`);
    } catch (err) {
      return fail('ESTIMATE_FAILED', { error: nodeMessage(err) });
    }
  }

  // ---- gas limit
  let gasLimit = ceilDiv(estimate * margin, 10000n);
  let gasClamped = false;
  if (perTxGasCap !== null && gasLimit > perTxGasCap) {
    if (estimate > perTxGasCap) return fail('ESTIMATE_ABOVE_PER_TX_CAP', { estimate, perTxGasCap });
    gasLimit = perTxGasCap; gasClamped = true;
    notes.push(`gasLimit clamped to tenant perTxGasCap ${perTxGasCap}`);
  }

  // ---- simulate the exact signed fields (only meaningful when the sponsor would approve)
  let verified = false;
  if (estimateSource === 'payer-aware') {
    try {
      await rpc.send('eth_call', [{ ...base, gas: q(gasLimit), payer: sponsor, payerData: '0x' }, 'latest']);
      verified = true;
    } catch (err) { notes.push(`simulation at chosen gasLimit failed: ${nodeMessage(err)}`); }
  }

  // ---- kit comparison
  const kitMaxFee = [KIT_DEFAULT_MAX_FEE, networkGasPrice, floor].reduce((a, b) => (a > b ? a : b));
  const kitGasLimit = ceilDiv(estimate * KIT_BUFFER_BPS, 10000n);
  const kitReserve = kitGasLimit * kitMaxFee;
  const reserveWei = gasLimit * maxFeePerGas;
  const savedWei = kitReserve - reserveWei;
  const savedBps = kitReserve === 0n ? 0n : (savedWei * 10000n) / kitReserve;

  return {
    ok: true, gasLimit, maxFeePerGas, maxPriorityFeePerGas: tip, reserveWei,
    estimate, estimateSource, marginBps: margin, perTxGasCap, verified,
    clamped: { fee: feeClamped, gas: gasClamped }, baseFee, networkGasPrice, maxFeeCap: cap,
    kit: { gasLimit: kitGasLimit, maxFeePerGas: kitMaxFee, reserveWei: kitReserve, declinedBySponsorCap: kitMaxFee > cap },
    savedWei, savedBps, savedPct: Number(savedBps) / 100, notes,
  };
}

export const fmtWei = (w) => `${ethers.formatEther(w)} PROS`;
