import { Printer } from './Receipt';
import { useVerified } from './Evidence';
import type { EvidenceRef } from '../lib/evidence';
import { Notice } from './ui';

const H1 = ['Approved, reverted,', 'and the sponsor paid.'];

function ColdReceipt({ r }: { r: EvidenceRef }) {
  const q = useVerified(r);
  return (
    <div>
      <Printer
        tag="Paid by the challenge sponsor"
        title="wallet A: approved, then reverted"
        caption="The call reverted. The sponsor paid the gas."
        hash={r.hash}
        data={q.data ?? null}
        loading={q.isLoading}
        error={q.isError ? (q.error as Error).message : null}
        sender={r.sender}
        expectType={r.expectType}
        onRetry={() => q.refetch()}
      />
      <p style={{ marginTop: 28, maxWidth: '40ch', fontSize: 16, color: 'var(--mr-muted)' }}>
        A real transaction, read from the public RPC just now. Wallet A had a budget on the challenge’s own sponsor. It made a call that reverted, and that sponsor paid the gas. This is not a Merit transaction.</p>
    </div>
  );
}

export function Hero({ cold }: { cold: EvidenceRef | null }) {
  let i = 0;
  return (
    <header className="mr-hero" id="top">
      <div className="mr-wrap">
        <div>
          <h1 aria-label={H1.join(' ')}>
            {H1.map((line) => (
              <span key={line} className="mr-line" aria-hidden>
                {line.split(' ').map((w) => <span key={w + i} className="mr-w" style={{ '--i': i++ } as React.CSSProperties}>{w}&nbsp;</span>)}
              </span>
            ))}
          </h1>
          <p className="mr-sub">A sponsor approved a call, the call reverted, and the sponsor still paid. <span className="mr-mark">Merit never approves more gas than has been paid in for that user.</span></p>
          <div className="mr-doors">
            <a className="mr-btn" href="#idea">See the idea</a>
            <a className="mr-btn mr-btn--ghost" href="#check">Check an address</a>
          </div>
        </div>
        {cold ? <ColdReceipt r={cold} /> : <Notice>Evidence pending. The transaction was not in the evidence files at build time, so no receipt is printed.</Notice>}
      </div>
    </header>
  );
}
