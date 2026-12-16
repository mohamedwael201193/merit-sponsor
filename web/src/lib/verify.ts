import { z } from 'zod';

export const EXPLORER = 'https://atlantic.pharosscan.xyz';
export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;

const hex = z.string().regex(/^0x[0-9a-fA-F]*$/);

/** Raw JSON-RPC shapes. Unknown fields (payer, calls) are preserved on purpose: 0x53 is not known to common clients. */
export const RawTx = z
  .object({
    hash: hex,
    from: hex,
    type: hex.optional(),
    value: hex.optional(),
    blockNumber: hex.nullable().optional(),
    payer: hex.nullable().optional(),
    calls: z.array(z.object({ value: hex.optional() }).passthrough()).optional(),
  })
  .passthrough();
export type RawTx = z.infer<typeof RawTx>;

export const RawReceipt = z
  .object({
    transactionHash: hex,
    status: hex,
    type: hex.optional(),
    blockNumber: hex,
    gasUsed: hex,
    effectiveGasPrice: hex.optional(),
    payer: hex.nullable().optional(),
  })
  .passthrough();
export type RawReceipt = z.infer<typeof RawReceipt>;

export function toBig(h: string | null | undefined): bigint | null {
  if (h == null || !/^0x[0-9a-fA-F]+$/.test(h)) return null;
  return BigInt(h);
}

export function feeWei(gasUsed: bigint | null, price: bigint | null): bigint | null {
  if (gasUsed == null || price == null) return null;
  return gasUsed * price;
}

/** Wei -> decimal string with up to 18 decimals, trailing zeros trimmed. Exact, no floats. */
export function formatWei(w: bigint): string {
  const neg = w < 0n;
  const a = neg ? -w : w;
  const whole = a / 10n ** 18n;
  const frac = (a % 10n ** 18n).toString().padStart(18, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}${frac ? '.' + frac : ''}`;
}

export const isSameAddr = (a?: string | null, b?: string | null) =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** Total native value the transaction itself moves from the sender when it succeeds. */
export function valueMoved(tx: RawTx): bigint | null {
  if (tx.calls && tx.calls.length > 0) {
    let s = 0n;
    for (const c of tx.calls) {
      const v = c.value === undefined ? 0n : toBig(c.value);
      if (v == null) return null;
      s += v;
    }
    return s;
  }
  return toBig(tx.value ?? '0x0');
}

export type Outcome = 'PAYER_PAID' | 'SENDER_PAID' | 'UNEXPLAINED' | 'UNVERIFIED';
export type Badge = 'PASS' | 'FAIL' | 'UNVERIFIED';

export interface VerifyInput {
  tx: RawTx | null;
  receipt: RawReceipt | null;
  balBefore: bigint | null; // sender balance at block - 1
  balAfter: bigint | null; // sender balance at block
  expectPayer?: string | null; // the sponsor address we expect to see as payer
  expect?: 'sponsored' | 'declined' | 'self' | null; // what the evidence file claims, if it says
  expectType?: string | null; // tx type the evidence file records (default 0x53)
}

export interface VerifyResult {
  badge: Badge;
  reasons: string[]; // why not PASS
  type53: boolean | null;
  type: string | null;
  status: 'success' | 'failed' | null;
  payer: string | null;
  feeWei: bigint | null;
  delta: bigint | null;
  valueWei: bigint | null;
  outcome: Outcome;
}

/**
 * Pure verification. Every check that cannot be completed yields UNVERIFIED, never PASS.
 * Attribution: the sender balance delta over the inclusion block, explained to the wei by
 * either "payer paid" (delta == -value moved) or "sender paid" (delta == -(value moved + fee)).
 * A same-block second transaction from the same sender would break the equality, which then
 * correctly lands on UNEXPLAINED (FAIL), not on a false PASS.
 */
export function verifyTx(i: VerifyInput): VerifyResult {
  const reasons: string[] = [];
  const type53 = i.receipt?.type != null ? i.receipt.type.toLowerCase() === '0x53' : i.tx?.type != null ? i.tx.type.toLowerCase() === '0x53' : null;
  const type = (i.receipt?.type ?? i.tx?.type ?? null)?.toLowerCase() ?? null;
  const expType = (i.expectType ?? '0x53').toLowerCase();
  const st = i.receipt ? toBig(i.receipt.status) : null;
  const status = st == null ? null : st === 1n ? 'success' : 'failed';
  const payer = i.receipt?.payer ?? i.tx?.payer ?? null;
  const fee = feeWei(toBig(i.receipt?.gasUsed), toBig(i.receipt?.effectiveGasPrice));
  const delta = i.balBefore != null && i.balAfter != null ? i.balAfter - i.balBefore : null;
  const valueWei = i.tx ? valueMoved(i.tx) : null;

  let outcome: Outcome = 'UNVERIFIED';
  if (delta != null && fee != null && valueWei != null && status != null) {
    const moved = status === 'success' ? valueWei : 0n;
    if (delta === -moved) outcome = 'PAYER_PAID';
    else if (delta === -(moved + fee)) outcome = 'SENDER_PAID';
    else outcome = 'UNEXPLAINED';
  }

  let fail = false;
  let unver = false;
  if (!i.tx || !i.receipt) {
    unver = true;
    reasons.push('transaction or receipt not returned by RPC');
  }
  if (type53 === null) {
    unver = true;
    reasons.push('tx type not reported');
  } else if (type !== expType) {
    fail = true;
    reasons.push(expType === '0x53' ? 'not type 0x53' : `type ${type}, evidence says ${expType}`);
  }
  if (fee == null && i.receipt) {
    unver = true;
    reasons.push('effectiveGasPrice missing, fee unverified');
  }
  if (delta == null) {
    unver = true;
    reasons.push('sender balance at block-1 / block unavailable');
  }
  if (outcome === 'UNEXPLAINED') {
    fail = true;
    reasons.push('sender balance delta matches neither payer-paid nor sender-paid to the wei');
  }
  if (i.expectPayer) {
    if (payer == null) {
      unver = true;
      reasons.push('receipt reports no payer');
    } else if (!isSameAddr(payer, i.expectPayer)) {
      // A different named payer is a fact, not a failure of the tx itself. It fails only the "our sponsor" check.
      fail = true;
      reasons.push('payer is not the expected sponsor');
    }
  }
  if (i.expect === 'sponsored' && outcome === 'SENDER_PAID') {
    fail = true;
    reasons.push('evidence says sponsored, chain says sender paid');
  }
  if (i.expect === 'declined' && outcome === 'PAYER_PAID') {
    fail = true;
    reasons.push('evidence says declined, chain says payer paid');
  }

  if (i.expect === 'self' && outcome === 'PAYER_PAID') {
    fail = true;
    reasons.push('evidence says self-paid, chain says someone else paid');
  }

  const badge: Badge = fail ? 'FAIL' : unver ? 'UNVERIFIED' : 'PASS';
  return { badge, reasons, type53, type, status, payer, feeWei: fee, delta, valueWei, outcome };
}
