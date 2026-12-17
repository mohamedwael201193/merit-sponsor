import { decodeFunctionResult, encodeFunctionData, parseAbi, parseAbiItem, toEventSelector, toHex } from 'viem';
import { RawReceipt, RawTx } from './verify';

export const CHAIN_ID = 688689;
export const RPC_URL = 'https://atlantic.dplabs-internal.com';
export const MAX_FEE = 2_000_000_000n; // 2 gwei, the Merit sponsor cap
export const CHECK_GAS = 80_000n; // gas limit used for the address check

let id = 1;
async function rpc<T = unknown>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: id++, method, params }),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(`${method}: ${j.error.message ?? 'rpc error'}`);
  return j.result as T;
}

/** One HTTP request for many calls, to stay well inside the 500 requests / 5 minutes public limit. */
async function rpcBatch(calls: Array<{ method: string; params: unknown[] }>): Promise<Array<unknown | null>> {
  const body = calls.map((c) => ({ jsonrpc: '2.0', id: id++, method: c.method, params: c.params }));
  const res = await fetch(RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  const arr = (await res.json()) as Array<{ id: number; result?: unknown; error?: unknown }>;
  const byId = new Map(arr.map((r) => [r.id, r]));
  return body.map((b) => {
    const r = byId.get(b.id);
    return r && !r.error ? (r.result ?? null) : null;
  });
}

export const sponsorAbi = parseAbi([
  'function vaultStatus() view returns (uint256 lockedWei, uint256 maxGasPriceWei, uint256 pendingExitWei, uint256 exitReadyBlock)',
  'function maxFeeCap() view returns (uint256)',
  'function exitRecipient() view returns (address)',
  'function exitAnnouncedAt() view returns (uint256)',
  'function exitFinished() view returns (bool)',
  'function creditOf(address app, address user) view returns (uint256)',
  'function checkPayment((uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, uint256 maxFeePerGas, uint256 effectivePriorityFeePerGas, (address to, uint256 value, bytes data)[] calls, bytes payerData) ctx) view returns (bool ok, uint8 reason, uint256 reserved)',
]);
const passAbi = parseAbi(['function use(uint256 n) returns (uint256)']);
const cashbackEvent = parseAbiItem('event Cashback(address indexed app, address indexed user, uint256 amount, uint256 credit)');
const sponsoredEvent = parseAbiItem('event Sponsored(address indexed app, address indexed user, uint64 nonce, uint256 reserved, uint256 credit)');
const CASHBACK_TOPIC = toEventSelector(cashbackEvent);
const SPONSORED_TOPIC = toEventSelector(sponsoredEvent);

type Abi = typeof sponsorAbi;
async function call<N extends string>(to: string, fn: N, args: readonly unknown[] = []) {
  const data = encodeFunctionData({ abi: sponsorAbi as Abi, functionName: fn as never, args: args as never });
  const out = await rpc<string>('eth_call', [{ to, data }, 'latest']);
  return decodeFunctionResult({ abi: sponsorAbi as Abi, functionName: fn as never, data: out as `0x${string}` }) as unknown;
}

/** Registry water level: 1,000 txs per block x 20,000,000 gas per tx x the sponsor's gas-price cap (starter kit guide). */
export const WATER_TXS_PER_BLOCK = 1000n;
export const WATER_GAS_PER_TX = 20_000_000n;
export const requiredLocked = (maxGasPriceWei: bigint) => WATER_TXS_PER_BLOCK * WATER_GAS_PER_TX * maxGasPriceWei;

// The public Atlantic RPC rejects eth_getLogs ranges of 1,000 blocks or more. Totals are shown only while
// the whole history since deployment fits in one request. After that they are left out.
export const LOG_SPAN = 999n;

export interface Totals { cashbackWei: bigint; approvedWei: bigint }

export interface SponsorState {
  lockedWei: bigint;
  maxGasPriceWei: bigint;
  pendingExitWei: bigint;
  maxFeeCap: bigint;
  exitRecipient: string;
  exitAnnouncedAt: bigint;
  exitFinished: boolean;
  /** Native balance of the sponsor contract: cashback that nobody has locked yet. */
  waitingWei: bigint;
  head: bigint;
  /** Sums of Cashback and Sponsored events since deployment, or null when that range is too long to read. */
  totals: Totals | null;
}

const word = (data: string, i: number) => BigInt('0x' + data.slice(2 + i * 64, 2 + (i + 1) * 64));

export async function readTotals(sponsor: string, from: bigint | null, head: bigint): Promise<Totals | null> {
  if (from == null || head < from || head - from > LOG_SPAN) return null;
  try {
    const logs = await rpc<Array<{ topics: string[]; data: string }>>('eth_getLogs', [
      { address: sponsor, topics: [[CASHBACK_TOPIC, SPONSORED_TOPIC]], fromBlock: toHex(from), toBlock: toHex(head) },
    ]);
    let cashbackWei = 0n;
    let approvedWei = 0n;
    for (const l of logs) {
      if (l.topics[0] === CASHBACK_TOPIC) cashbackWei += word(l.data, 0); // amount
      else if (l.topics[0] === SPONSORED_TOPIC) approvedWei += word(l.data, 1); // reserved
    }
    return { cashbackWei, approvedWei };
  } catch {
    return null;
  }
}

export async function readSponsorState(sponsor: string, fromBlock: bigint | null): Promise<SponsorState> {
  const [v, cap, rec, ann, fin, bal, head] = await Promise.all([
    call(sponsor, 'vaultStatus') as Promise<readonly [bigint, bigint, bigint, bigint]>,
    call(sponsor, 'maxFeeCap') as Promise<bigint>,
    call(sponsor, 'exitRecipient') as Promise<string>,
    call(sponsor, 'exitAnnouncedAt') as Promise<bigint>,
    call(sponsor, 'exitFinished') as Promise<boolean>,
    rpc<string>('eth_getBalance', [sponsor, 'latest']),
    rpc<string>('eth_blockNumber', []),
  ]);
  const h = BigInt(head);
  const totals = await readTotals(sponsor, fromBlock, h);
  return {
    lockedWei: v[0], maxGasPriceWei: v[1], pendingExitWei: v[2], maxFeeCap: cap, exitRecipient: rec,
    exitAnnouncedAt: ann, exitFinished: fin, waitingWei: BigInt(bal), head: h, totals,
  };
}

export interface LookupResult {
  credit: bigint | null;
  reserve: bigint;
  /** How many use(1) calls the credit covers at CHECK_GAS and MAX_FEE. */
  covers: bigint | null;
  preview: { ok: boolean; reason: number; reserved: bigint } | null;
  previewError: string | null;
}

export async function lookupAddress(sponsor: string, pass: string, user: string): Promise<LookupResult> {
  const reserve = CHECK_GAS * MAX_FEE;
  let credit: bigint | null = null;
  try {
    credit = (await call(sponsor, 'creditOf', [pass, user])) as bigint;
  } catch {
    credit = null;
  }
  const covers = credit == null ? null : credit / reserve;
  try {
    const data = encodeFunctionData({ abi: passAbi, functionName: 'use', args: [1n] });
    const ctx = { chainId: BigInt(CHAIN_ID), sender: user, nonce: 0n, gasLimit: CHECK_GAS, maxFeePerGas: MAX_FEE, effectivePriorityFeePerGas: 0n, calls: [{ to: pass, value: 0n, data }], payerData: '0x' };
    const r = (await call(sponsor, 'checkPayment', [ctx])) as readonly [boolean, number, bigint];
    return { credit, reserve, covers, preview: { ok: r[0], reason: Number(r[1]), reserved: r[2] }, previewError: null };
  } catch (e) {
    return { credit, reserve, covers, preview: null, previewError: (e as Error).message };
  }
}

export interface TxFacts {
  tx: RawTx | null;
  receipt: RawReceipt | null;
  balBefore: bigint | null;
  balAfter: bigint | null;
}

/** All reads for one transaction in two HTTP requests (tx + receipt, then balances at block-1 and block). */
export async function fetchTxFacts(hash: string): Promise<TxFacts> {
  const [rawTx, rawRc] = await rpcBatch([
    { method: 'eth_getTransactionByHash', params: [hash] },
    { method: 'eth_getTransactionReceipt', params: [hash] },
  ]);
  const tx = rawTx ? RawTx.safeParse(rawTx) : null;
  const receipt = rawRc ? RawReceipt.safeParse(rawRc) : null;
  const t = tx?.success ? tx.data : null;
  const r = receipt?.success ? receipt.data : null;
  let balBefore: bigint | null = null;
  let balAfter: bigint | null = null;
  if (t && r) {
    const bn = BigInt(r.blockNumber);
    if (bn > 0n) {
      const [b0, b1] = await rpcBatch([
        { method: 'eth_getBalance', params: [t.from, toHex(bn - 1n)] },
        { method: 'eth_getBalance', params: [t.from, toHex(bn)] },
      ]);
      balBefore = typeof b0 === 'string' ? BigInt(b0) : null;
      balAfter = typeof b1 === 'string' ? BigInt(b1) : null;
    }
  }
  return { tx: t, receipt: r, balBefore, balAfter };
}
