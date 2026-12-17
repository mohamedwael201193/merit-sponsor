import { extractEvidenceRefs, parseMeritEvidence, type EvidenceRef, type MeritFile } from './evidence';
import { parseDeployment, type Deployment } from './deployments';

// Resolved at build time. A missing folder or file simply yields an empty glob, never a build error.
const kitFiles = import.meta.glob('../../../evidence/kit/boundary-summary.json', { eager: true, import: 'default' }) as Record<string, unknown>;
const meritFiles = import.meta.glob('../../../evidence/merit/*.json', { eager: true, import: 'default' }) as Record<string, unknown>;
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

/** The five transactions of the challenge starter-kit baseline run. They name the challenge's own sponsor, not Merit. */
export const baselineRefs: EvidenceRef[] = Object.entries(kitFiles).flatMap(([p, doc]) => extractEvidenceRefs(doc, `kit/${p.split('/').pop()}`));

/** One entry per file found in evidence/merit/. Empty when the folder does not exist yet. */
export const meritEvidence: MeritFile[] = Object.entries(meritFiles)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([p, doc]) => parseMeritEvidence(doc, `merit/${p.split('/').pop()}`));

export const meritRefs: EvidenceRef[] = (() => {
  const seen = new Set<string>();
  return meritEvidence.flatMap((f) => f.refs).filter((r) => (seen.has(r.hash.toLowerCase()) ? false : (seen.add(r.hash.toLowerCase()), true)));
})();

