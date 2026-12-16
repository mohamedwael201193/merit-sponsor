import { z } from 'zod';

const addr = z.string().regex(/^0x[0-9a-fA-F]{40}$/);

export interface Deployment {
  sponsor: string;
  pass: string | null;
  registry: string | null;
  deployer: string | null;
  fromBlock: bigint | null;
}

const ADDR = /^0x[0-9a-fA-F]{40}$/;

function flatten(o: unknown, out: Array<[string, unknown]> = []): Array<[string, unknown]> {
  if (o && typeof o === 'object' && !Array.isArray(o)) {
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (v && typeof v === 'object') {
        // contracts: { MeritSponsor: { address } } is read as MeritSponsor: address
        const addrField = !Array.isArray(v) ? (v as Record<string, unknown>).address : undefined;
        if (typeof addrField === 'string') out.push([k, addrField]);
        flatten(v, out);
      }
      else out.push([k, v]);
    }
  }
  return out;
}

/** Tolerant reader: the deployment file's exact key names are not fixed. Returns null when no sponsor address is found. */
export function parseDeployment(doc: unknown): Deployment | null {
  const kv = flatten(doc);
  const pick = (re: RegExp, excl?: RegExp) => {
    const hit = kv.find(([k, v]) => re.test(k) && !(excl && excl.test(k)) && typeof v === 'string' && addr.safeParse(v).success);
    return hit ? (hit[1] as string) : null;
  };
  const sponsor = pick(/^(merit_?sponsor|sponsor)$/i);
  if (!sponsor) return null;
  const blk = kv.find(([k, v]) => /(deploy|from)_?block|^block(_?number)?$/i.test(k) && (typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v))));
  return {
    sponsor,
    pass: pick(/^(merit_?pass|pass|app|demo_?app)$/i),
    registry: pick(/^(registry|sponsor_?registry)$/i),
    deployer: pick(/^deployer$/i),
    fromBlock: blk ? BigInt(blk[1] as string | number) : null,
  };
}

export const isAddress = (s: string) => ADDR.test(s.trim());
