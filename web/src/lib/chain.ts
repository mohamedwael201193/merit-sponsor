import { decodeFunctionResult, encodeFunctionData, parseAbi, parseAbiItem, toHex } from 'viem';
import { RawReceipt, RawTx } from './verify';

export const CHAIN_ID = 688689;
export const RPC_URL = 'https://atlantic.dplabs-internal.com';
export const MAX_FEE = 2_000_000_000n; // 2 gwei, the Merit sponsor cap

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
  'function paused() view returns (bool)',
  'function maxFeeCap() view returns (uint256)',
  'function minPrepaid() view returns (uint256)',
  'function exitAnnouncedAt() view returns (uint256)',
  'function creditOf(address app, address user) view returns (uint256)',
  'function userInfo(address app, address user) view returns (uint256 credit, uint256 owed, bool usedFirstTry)',
  'function firstTryPool(address app) view returns (uint256)',
  'function appInfo(address app) view returns (( address admin, uint64 perTxGasCap, bool registered, bool active, uint128 perUserCap, bytes4 paidSelector ) cfg, uint256 pool)',
  'function checkPayment((uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, uint256 maxFeePerGas, uint256 effectivePriorityFeePerGas, (address to, uint256 value, bytes data)[] calls, bytes payerData) ctx) view returns (bool ok, uint8 reason, uint256 reserve, uint8 source)',
]);
const passAbi = parseAbi(['function use(uint256 n) returns (uint256)']);
const appRegistered = parseAbiItem(
  'event AppRegistered(address indexed app, address indexed admin, bytes4 paidSelector, uint64 perTxGasCap, uint128 perUserCap, uint256 prepaid)',
);

type Abi = typeof sponsorAbi;
async function call<N extends string>(to: string, fn: N, args: readonly unknown[] = []) {
  const data = encodeFunctionData({ abi: sponsorAbi as Abi, functionName: fn as never, args: args as never });
  const out = await rpc<string>('eth_call', [{ to, data }, 'latest']);
  return decodeFunctionResult({ abi: sponsorAbi as Abi, functionName: fn as never, data: out as `0x${string}` }) as unknown;
}

export interface SponsorState {
  lockedWei: bigint;
  maxGasPriceWei: bigint;
  pendingExitWei: bigint;
  paused: boolean;
  maxFeeCap: bigint;
  exitAnnouncedAt: bigint;
  head: bigint;
}

export async function readSponsorState(sponsor: string): Promise<SponsorState> {
  const [v, paused, cap, ann, head] = await Promise.all([
    call(sponsor, 'vaultStatus') as Promise<readonly [bigint, bigint, bigint, bigint]>,
    call(sponsor, 'paused') as Promise<boolean>,
    call(sponsor, 'maxFeeCap') as Promise<bigint>,
    call(sponsor, 'exitAnnouncedAt') as Promise<bigint>,
    rpc<string>('eth_blockNumber', []),
  ]);
  return { lockedWei: v[0], maxGasPriceWei: v[1], pendingExitWei: v[2], paused, maxFeeCap: cap, exitAnnouncedAt: ann, head: BigInt(head) };
}

export interface Tenant {
  app: string;
  admin: string;
  active: boolean;
  perTxGasCap: bigint;
  perUserCap: bigint;
  paidSelector: string;
  poolWei: bigint;
}

// The public Atlantic RPC rejects eth_getLogs ranges of 1,000 blocks or more
// (about 16 minutes at ~1 s blocks), so a full history scan from the browser is
// not practical. Known tenants come from deployments/atlantic.json and are each
// confirmed live through appInfo; the log scan only looks for newcomers in the
// most recent window.
const LOG_WINDOW = 999n;

export async function readTenants(sponsor: string, knownApps: string[]): Promise<{ tenants: Tenant[]; note: string | null }> {
  const topic0 = encodeTopic();
  const head = BigInt(await rpc<string>('eth_blockNumber', []));
  const apps = new Set<string>(knownApps.map((a) => a.toLowerCase()));
  let note: string | null =
    'Tenants listed: those in deployments/atlantic.json plus any registered in the last 999 blocks (the public RPC caps log ranges). Each one is confirmed live with appInfo.';
  try {
    const from = head > LOG_WINDOW ? head - LOG_WINDOW : 0n;
    const logs = await rpc<Array<{ topics: string[] }>>('eth_getLogs', [{ address: sponsor, topics: [topic0], fromBlock: toHex(from), toBlock: toHex(head) }]);
    for (const l of logs) apps.add(('0x' + l.topics[1].slice(-40)).toLowerCase());
  } catch (e) {
    note = `Recent-registration scan failed (${(e as Error).message}); showing known tenants only.`;
  }
  const tenants: Tenant[] = [];
  for (const app of apps) {
    const r = (await call(sponsor, 'appInfo', [app])) as readonly [
      { admin: string; perTxGasCap: bigint; registered: boolean; active: boolean; perUserCap: bigint; paidSelector: string },
      bigint,
    ];
    if (!r[0].registered) continue;
    tenants.push({ app, admin: r[0].admin, active: r[0].active, perTxGasCap: r[0].perTxGasCap, perUserCap: r[0].perUserCap, paidSelector: r[0].paidSelector, poolWei: r[1] });
  }
  return { tenants, note };
}

function encodeTopic(): string {
  // keccak topic0 of AppRegistered, taken from the viem-parsed ABI item
  return appRegisteredTopic;
}
import { toEventSelector } from 'viem';
const appRegisteredTopic = toEventSelector(appRegistered);

export interface LookupResult {
  credits: Array<{ app: string; credit: bigint; owed: bigint; usedFirstTry: boolean }>;
  preview: { ok: boolean; reason: number; reserve: bigint; source: number } | null;
  previewError: string | null;
}

export async function lookupAddress(sponsor: string, pass: string | null, user: string, tenants: Tenant[]): Promise<LookupResult> {
  const credits = await Promise.all(
    tenants.map(async (t) => {
      const [credit, owed, used] = (await call(sponsor, 'userInfo', [t.app, user])) as readonly [bigint, bigint, boolean];
      return { app: t.app, credit, owed, usedFirstTry: used };
    }),
  );
  if (!pass) return { credits, preview: null, previewError: 'MeritPass address not in deployments file' };
  try {
    const data = encodeFunctionData({ abi: passAbi, functionName: 'use', args: [1n] });
    const ctx = { chainId: BigInt(CHAIN_ID), sender: user, nonce: 0n, gasLimit: 150000n, maxFeePerGas: MAX_FEE, effectivePriorityFeePerGas: 0n, calls: [{ to: pass, value: 0n, data }], payerData: '0x' };
    const r = (await call(sponsor, 'checkPayment', [ctx])) as readonly [boolean, number, bigint, number];
    return { credits, preview: { ok: r[0], reason: Number(r[1]), reserve: r[2], source: Number(r[3]) }, previewError: null };
  } catch (e) {
    return { credits, preview: null, previewError: (e as Error).message };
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

