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
  if (/self[_ -]?paid|not[_ -]?sponsored/.test(s)) return 'self';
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

/** What one file under evidence/merit/ turned out to hold. */
export interface MeritFile {
  file: string;
  /** True only when the file says it was run live and lists transactions. */
  live: boolean;
  /** Plain reason the file shows no chain evidence, or null. */
  why: string | null;
  refs: EvidenceRef[];
}

const CLASS_EXPECT: Record<string, EvidenceRef['expect']> = {
  SPONSORED_SUCCESS: 'sponsored',
  SPONSORED_REVERT: 'sponsored',
  DECLINED_SENDER_PAID: 'declined',
  NOT_SPONSORED: 'self',
};

/**
 * Tolerant reader for the Merit client's evidence files (schema merit-evidence/1, but unknown shapes are
 * accepted). A file counts as chain evidence only if it does not say `live: false` and holds transaction
 * hashes. Hashes come from `txs[]` entries (`hash`, `txHash`, or a bare string); per-transaction fields
 * (type, payer, sender, classification) are read from the entry itself or from its `claims` object, and the
 * payer falls back to the file's `sponsor`. Anything else is reported as "not run live", never guessed.
 */
export function parseMeritEvidence(doc: unknown, file: string): MeritFile {
  const none = (why: string): MeritFile => ({ file, live: false, why, refs: [] });
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return none('not a JSON object');
  const d = doc as Record<string, unknown>;
  if (d.live === false || (typeof d.mode === 'string' && d.mode.toLowerCase() !== 'live')) {
    return none(`not run live${typeof d.mode === 'string' ? ` (mode ${d.mode})` : ''}`);
  }
  const sponsor = addr(d.sponsor);
  const refs: EvidenceRef[] = [];
  const seen = new Set<string>();
  const push = (hash: string, e: Record<string, unknown>, i: number) => {
    const k = hash.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    const c = e.claims && typeof e.claims === 'object' ? (e.claims as Record<string, unknown>) : {};
    const get = (key: string) => e[key] ?? c[key];
    const cls = str(get('classification'));
    refs.push({
      hash,
      file,
      label: [e.role, e.label, e.name, e.step].find((x) => typeof x === 'string') as string | undefined ?? `${file.replace(/\.json$/, '')} #${i + 1}`,
      expect: (cls && CLASS_EXPECT[cls]) || normExpect(get('expect') ?? cls),
      expectType: str(get('type')),
      // A plain transaction has no payer: never name the sponsor on one.
      payer: addr(get('payer')) ?? (['0x53', null].includes(str(get('type'))?.toLowerCase() ?? null) ? sponsor : null),
      sender: addr(get('sender')) ?? addr(get('from')),
      classification: cls,
      block: str(get('blockNumber')),
    });
  };
  const list = Array.isArray(d.txs) ? d.txs : Array.isArray(d.transactions) ? d.transactions : [];
  list.forEach((t, i) => {
    if (typeof t === 'string' && HASH.test(t)) push(t, {}, i);
    else if (t && typeof t === 'object') {
      const e = t as Record<string, unknown>;
      const h = [e.hash, e.txHash, e.transactionHash].find((x) => typeof x === 'string' && HASH.test(x)) as string | undefined;
      if (h) push(h, e, i);
    }
  });
  if (refs.length === 0) {
    // Unknown layout: fall back to the generic hash finder, still only for files that do not say they are not live.
    for (const r of extractEvidenceRefs(doc, file)) refs.push({ ...r, payer: r.payer ?? sponsor });
  }
  return refs.length ? { file, live: true, why: null, refs } : none('lists no transactions');
}
