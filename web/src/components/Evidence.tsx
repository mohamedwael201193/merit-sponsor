import { useQueries, useQuery } from '@tanstack/react-query';
import { fetchTxFacts } from '../lib/chain';
import type { EvidenceRef, MeritFile } from '../lib/evidence';
import { toBig, verifyTx, isSameAddr, type VerifyResult } from '../lib/verify';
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
  SPONSORED_EXECUTION_SUCCESS: 'Approved and ran. The payer paid.',
  SPONSORED_EXECUTION_REVERTED: 'Approved, then reverted. The payer still paid.',
  SPONSOR_DECLINED_AT_EXECUTION: 'Declined. The sender paid its own gas.',
  SELF_PAID_STANDARD_TX: 'Plain transaction. The sender paid.',
  SPONSORED_SUCCESS: 'Approved and ran. The payer paid.',
  SPONSORED_REVERT: 'Approved, then reverted. The payer still paid.',
  DECLINED_SENDER_PAID: 'Declined. The sender paid its own gas.',
  NOT_SPONSORED: 'Plain transaction. The sender paid.',
};
const PLAIN: Record<string, string> = {
  cspoofattempt: 'Wallet C names A\u2019s budget',
  atamperattempt: 'Wallet A calls a function the sponsor does not allow',
  bcontrolattempt: 'Wallet B makes a clean call',
  arevertstep: 'Wallet A makes a call that reverts',
  adirectwillpaystep: 'Wallet A calls willPay directly, self-paid',
  cdeclined: 'C has never paid and calls use(1)',
  abuysforc: 'A buys a pass for C',
  csponsored: 'C calls use(1) again',
  ccreditplusonegas: 'C reserves one unit of gas too many',
  clargestfit: 'C reserves the most its credit allows',
  abuysforcagain: 'A buys a second pass for C',
  capprovedreverts: 'C\u2019s approved call reverts',
  cothertarget: 'C calls an app it has no credit in',
  anamesc: 'A tries to use C\u2019s credit',
  abuysforself: 'A buys a pass',
  cparallel: 'C calls at the same time as A',
  aparallel: 'A calls at the same time as C',
  bbuys: 'B buys a pass',
  cguestbookbeforepaying: 'C calls a second app before paying there',
  csignsguestbook: 'C pays to sign the second app',
  ceditsguestbook: 'C edits its note in the second app',
  asizedcall: 'A’s call with the client’s tighter size',
  bcontrol: 'B makes one clean call',
};
const prettyLabel = (r: EvidenceRef) => {
  const last = (r.label ?? r.file).split('/').pop() ?? '';
  const nth = /^a-call-(\d)$/.exec(last);
  if (nth) return `A\u2019s call ${nth[1]} from one purchase`;
  const plain = PLAIN[last.toLowerCase().replace(/[^a-z]/g, '')];
  if (plain) return plain;
  return last.replace(/\.json$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' ').toLowerCase();
};

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** Names the payer of one receipt. Uses the payer the chain reports once it is read, else the one the file records. */
export function payerTag(payer: string | null, merit: string | null, baseline: boolean, declined = false): string {
  if (!payer) return 'Paid by the sender (no sponsor)';
  const verb = declined ? 'Declined by' : 'Paid by';
  if (merit && isSameAddr(payer, merit)) return `${verb} the Merit sponsor`;
  return `${verb} ${baseline ? 'the challenge sponsor' : 'another sponsor'} ${short(payer)}`;
}

function Slip({ r, i, merit, baseline }: { r: EvidenceRef; i: number; merit: string | null; baseline: boolean }) {
  const q = useVerified(r);
  const { ref, pending, seen } = useSeen<HTMLDivElement>(3000);
  const payer = q.data ? q.data.result.payer : r.payer;
  return (
    <div ref={ref} className={`mr-slip-wrap mr-slip ${pending ? 'is-pending' : seen ? 'is-in' : ''}`} style={{ animationDelay: `${(i % 3) * 90}ms` }}>
      <Paper
        slip
        tag={payerTag(payer, merit, baseline, q.data ? q.data.result.type53 === true && q.data.result.outcome === 'SENDER_PAID' : r.expect === 'declined')}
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

function Group({ refs, merit, baseline }: { refs: EvidenceRef[]; merit: string | null; baseline: boolean }) {
  const results = useQueries({ queries: refs.map(opts) });
  const done = results.filter((r) => !r.isLoading);
  const pass = done.filter((r) => r.data?.result.badge === 'PASS').length;
  const fail = done.filter((r) => r.data?.result.badge === 'FAIL').length;
  const unv = done.length - pass - fail;
  return (
    <>
      <div className="mr-summary" aria-live="polite">
        <BadgePill badge={done.length < refs.length ? 'LOADING' : fail ? 'FAIL' : unv ? 'UNVERIFIED' : 'PASS'} />
        <p style={{ fontSize: 19, fontWeight: 600 }}>
          {done.length < refs.length ? `Checking ${refs.length} transactions…` : `${pass} of ${refs.length} pass${fail ? `, ${fail} fail` : ''}${unv ? `, ${unv} unverified` : ''}`}
        </p>
      </div>
      <div className="mr-slip-grid">
        {refs.map((r, i) => <Slip key={r.hash} r={r} i={i} merit={merit} baseline={baseline} />)}
      </div>
    </>
  );
}

export function EvidenceGroups({ baseline, meritFiles, merit }: { baseline: EvidenceRef[]; meritFiles: MeritFile[]; merit: string | null }) {
  const meritRefs = meritFiles.flatMap((f) => f.refs);
  const skipped = meritFiles.filter((f) => !f.live);
  return (
    <div>
      <section className="mr-ev" aria-labelledby="ev-merit">
        <h3 id="ev-merit" className="mr-ev-h">Merit</h3>
        {meritRefs.length > 0 ? (
          <>
            <p className="mr-lead">
              Run on 17 December 2026 with three wallets that all belong to the author: 13 calls sponsored, 6 declined. Apps forwarded 0.005 PROS of customer payments as credit, and approvals used 0.0026743801 PROS of it. Your browser re-checks each transaction now.
            </p>
            <Group refs={meritRefs} merit={merit} baseline={false} />
          </>
        ) : (
          <div className="mr-panel mr-notrun">
            <span className="mr-stamp mr-stamp--idle is-in" style={{ '--sd': '0ms' } as React.CSSProperties}>NOT RUN YET</span>
            <p>No transaction has been sent through the Merit sponsor yet, so none is shown. Merit's behaviour is covered by the tests until then.</p>
          </div>
        )}
        {skipped.length > 0 && (
          <ul className="mr-skipped">
            {skipped.map((f) => <li key={f.file}><span className="mr-mono">{f.file}</span>: {f.why}. No chain evidence.</li>)}
          </ul>
        )}
      </section>

      <section className="mr-ev" aria-labelledby="ev-base">
        <h3 id="ev-base" className="mr-ev-h">Challenge baseline</h3>
        <p className="mr-lead">
          Five transactions from the starter kit's own run. They use the challenge's sponsor, not Merit. They show how a decline and a revert look on chain, and how the fee is traced to the wallet that paid it.
        </p>
        {baseline.length === 0
          ? <div style={{ marginTop: 24 }}><Notice>The baseline evidence file was not present when this page was built, so nothing is shown.</Notice></div>
          : <Group refs={baseline} merit={merit} baseline />}
      </section>

      <Reveal><p style={{ marginTop: 36, maxWidth: '70ch', color: 'var(--mr-muted)' }}>
        Each receipt is rebuilt from the RPC: type, payer, gas used times price, and the sender's balance change between the block before and the inclusion block. A second transaction from the same sender in that block makes the check fail instead of pass. A check that cannot finish says unverified.
      </p></Reveal>
    </div>
  );
}
