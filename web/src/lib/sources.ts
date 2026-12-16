import { extractEvidenceRefs, type EvidenceRef } from './evidence';
import { parseDeployment, type Deployment } from './deployments';

// Resolved at build time. A missing file simply yields an empty glob, never a build error.
const evidenceFiles = import.meta.glob('../../../evidence/**/*.json', { eager: true, import: 'default' }) as Record<string, unknown>;
const deploymentFiles = import.meta.glob('../../../deployments/atlantic{,-run}.json', { eager: true, import: 'default' }) as Record<string, unknown>;

export const deployment: Deployment | null = (() => {
  // atlantic.json wins; atlantic-run.json (the deploy script output) is the fallback.
  const entries = Object.entries(deploymentFiles).sort(([a], [b]) => (/-run\.json$/.test(a) ? 1 : 0) - (/-run\.json$/.test(b) ? 1 : 0));
  for (const [, doc] of entries) {
    const d = parseDeployment(doc);
    if (d) return d;
  }
  return null;
})();

export const evidenceRefs: EvidenceRef[] = (() => {
  const seen = new Set<string>();
  const out: EvidenceRef[] = [];
  for (const [path, doc] of Object.entries(evidenceFiles)) {
    const name = path.replace(/^.*\/evidence\//, '');
    for (const r of extractEvidenceRefs(doc, name)) {
      const k = r.hash.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(r);
      }
    }
  }
  return out;
})();

export const forensicsDoc: unknown | null = (() => {
  const hit = Object.entries(evidenceFiles).find(([p]) => /challenge-02-ledger-forensics\.json$/.test(p));
  return hit ? hit[1] : null;
})();
export const forensicsRefs: EvidenceRef[] = forensicsDoc ? extractEvidenceRefs(forensicsDoc, 'kit/challenge-02-ledger-forensics.json') : [];
