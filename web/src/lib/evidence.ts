export interface EvidenceRef {
  hash: string;
  file: string;
  label: string | null;
  expect: 'sponsored' | 'declined' | 'self' | null;
  /** Transaction type the evidence file records, for example 0x53 or 0x2. */
  expectType: string | null;
  /** Payer the evidence file records for this transaction (null when it records none). */
  payer: string | null;
  sender: string | null;
  classification: string | null;
  block: string | null;
}

const HASH = /^0x[0-9a-fA-F]{64}$/;
const ADDR = /^0x[0-9a-fA-F]{40}$/;
// The kit forensics blocks use `txHash`; broadcast steps also carry `broadcastHash`.
const HASH_KEYS = /^(tx_?hash|transaction_?hash|hash|broadcast_?hash)$/i;

function normExpect(v: unknown): 'sponsored' | 'declined' | 'self' | null {
  if (typeof v !== 'string') return null;
  const s = v.toLowerCase();
  if (/self[_ -]?paid/.test(s)) return 'self';
  if (/declin|reject|refus/.test(s)) return 'declined';
  if (/sponsor|success|approved|paid/.test(s)) return 'sponsored';
  return null;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const addr = (v: unknown): string | null => (typeof v === 'string' && ADDR.test(v) ? v : null);

/**
 * Pulls every transaction hash out of an evidence JSON document. Written against the real kit files
 * (b-control, challenge-01/02, boundary-summary, inspect/*): a hash counts when it is exactly 32-byte hex
 * under txHash / hash / broadcastHash, or a string array under txs / txHashes / hashes.
 * Metadata comes from the object that holds the hash (type, payer, sender, classification, blockNumber)
 * and from the nearest ancestor that has a label. Repeats merge: the first value found for a field wins.
 */
export function extractEvidenceRefs(doc: unknown, file: string): EvidenceRef[] {
  const out = new Map<string, EvidenceRef>();
  const add = (hash: string, ctx: Record<string, unknown> | null, label: string | null) => {
    const k = hash.toLowerCase();
    const cls = ctx ? str(ctx.classification) : null;
    const incoming: Omit<EvidenceRef, 'hash' | 'file'> = {
      label: (ctx ? [ctx.label, ctx.name, ctx.step, ctx.role, ctx.kind].find((x) => typeof x === 'string') as string | undefined : undefined) ?? label,
      expect: ctx ? normExpect(ctx.expect ?? ctx.expected ?? ctx.verdict ?? ctx.class ?? ctx.classification) : null,
      expectType: ctx ? str(ctx.type) : null,
      payer: ctx ? addr(ctx.payer) : null,
      sender: ctx ? addr(ctx.sender) ?? addr(ctx.from) : null,
      classification: cls,
      block: ctx ? str(ctx.blockNumber) : null,
    };
    const cur = out.get(k);
    if (!cur) {
      out.set(k, { hash, file, ...incoming });
      return;
    }
    for (const key of Object.keys(incoming) as Array<keyof typeof incoming>) {
      if (cur[key] == null && incoming[key] != null) (cur as unknown as Record<string, unknown>)[key] = incoming[key];
    }
  };
  const walk = (node: unknown, key: string | null, parent: Record<string, unknown> | null, label: string | null) => {
    if (typeof node === 'string') {
      if (HASH.test(node) && key && HASH_KEYS.test(key)) add(node, parent, label);
      return;
    }
    if (Array.isArray(node)) {
      for (const n of node) {
        if (typeof n === 'string' && HASH.test(n) && key && /^(txs|tx_?hashes|hashes|transactions)$/i.test(key)) add(n, null, label);
        else walk(n, key, parent, label);
      }
      return;
    }
    if (node && typeof node === 'object') {
      const o = node as Record<string, unknown>;
      const own = typeof o.label === 'string' ? o.label : label;
      for (const [k, v] of Object.entries(o)) walk(v, k, o, own);
    }
  };
  walk(doc, null, null, null);
  return [...out.values()];
}
