import { useQueries, useQuery } from '@tanstack/react-query';
import { fetchTxFacts } from '../lib/chain';
import type { EvidenceRef } from '../lib/evidence';
import { toBig, verifyTx, type VerifyResult } from '../lib/verify';
import { Notice, BadgePill, Reveal, useSeen } from './ui';
import { Paper } from './Receipt';

export interface Verified {
  result: VerifyResult;
  gasUsed: bigint | null;
  price: bigint | null;
  from: string | null;
  block: string | null;
  readAt: number;
}

async function load(ref: EvidenceRef): Promise<Verified> {
  const f = await fetchTxFacts(ref.hash);
  const result = verifyTx({ ...f, expectPayer: ref.payer, expect: ref.expect, expectType: ref.expectType });
  return {
    result,
    gasUsed: toBig(f.receipt?.gasUsed),
    price: toBig(f.receipt?.effectiveGasPrice),
    from: f.tx?.from ?? null,
    block: f.receipt ? BigInt(f.receipt.blockNumber).toString() : null,
    readAt: Date.now(),
  };
}

const opts = (ref: EvidenceRef) => ({ queryKey: ['tx', ref.hash], staleTime: Infinity, queryFn: () => load(ref) });
export const useVerified = (ref: EvidenceRef) => useQuery(opts(ref));

const CAPTION: Record<string, string> = {
  SPONSORED_EXECUTION_SUCCESS: 'Approved and executed. The payer paid.',
  SPONSORED_EXECUTION_REVERTED: 'Approved, then reverted. The payer still paid.',
  SPONSOR_DECLINED_AT_EXECUTION: 'Declined. The sender paid its own gas.',
  SELF_PAID_STANDARD_TX: 'Plain transaction. The sender paid.',
};
const prettyLabel = (r: EvidenceRef) => {
  const last = (r.label ?? r.file).split('/').pop() ?? '';
  return last.replace(/\.json$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' ').toLowerCase();
};

function Slip({ r, i }: { r: EvidenceRef; i: number }) {
  const q = useVerified(r);
  const { ref, pending, seen } = useSeen<HTMLDivElement>(3000);
  return (
    <div ref={ref} className={`mr-slip-wrap mr-slip ${pending ? 'is-pending' : seen ? 'is-in' : ''}`} style={{ animationDelay: `${(i % 3) * 90}ms` }}>
      <Paper
        slip
        title={prettyLabel(r)}
        caption={r.classification ? CAPTION[r.classification] ?? null : null}
        hash={r.hash}
        data={q.data ?? null}
        loading={q.isLoading}
        error={q.isError ? (q.error as Error).message : null}
        sender={r.sender}
        expectType={r.expectType}
        stampDelay={900}
      />
    </div>
  );
}

export function EvidenceReceipts({ refs, merit }: { refs: EvidenceRef[]; merit: string | null }) {
  const results = useQueries({ queries: refs.map(opts) });
  if (refs.length === 0) return <div style={{ marginTop: 40 }}><Notice>Evidence pending. No evidence files were present when this page was built. Nothing is shown in their place.</Notice></div>;
  const done = results.filter((r) => !r.isLoading);
  const pass = done.filter((r) => r.data?.result.badge === 'PASS').length;
  const fail = done.filter((r) => r.data?.result.badge === 'FAIL').length;
  const unv = done.length - pass - fail;
  const payers = new Map<string, number>();
  refs.forEach((r) => r.payer && payers.set(r.payer.toLowerCase(), (payers.get(r.payer.toLowerCase()) ?? 0) + 1));
  const sameAsMerit = merit && [...payers.keys()].every((p) => p === merit.toLowerCase());
  return (
    <div>
      <div className="mr-summary" aria-live="polite">
        <BadgePill badge={done.length < refs.length ? 'LOADING' : fail ? 'FAIL' : unv ? 'UNVERIFIED' : 'PASS'} />
        <p style={{ fontSize: 19, fontWeight: 600 }}>
          {done.length < refs.length ? `Checking ${refs.length} transactions…` : `${pass} of ${refs.length} pass${fail ? `, ${fail} fail` : ''}${unv ? `, ${unv} unverified` : ''}`}
        </p>
      </div>
      <p className="mr-lead" style={{ marginTop: 12 }}>
        {sameAsMerit
          ? 'These transactions name the Merit sponsor as payer.'
          : 'These transactions come from the starter kit baseline run against its reference sponsor, not against Merit. They show the failure and the fee attribution method Merit is built around.'}
      </p>
      <div className="mr-slip-grid">
        {refs.map((r, i) => <Slip key={r.hash} r={r} i={i} />)}
      </div>
      <Reveal><p style={{ marginTop: 36, maxWidth: '70ch', color: 'var(--mr-muted)' }}>
        Sender change is the balance difference between the block before and the inclusion block. A second transaction from the same sender in that block makes the check fail instead of pass.
      </p></Reveal>
    </div>
  );
}
