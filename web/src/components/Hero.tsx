import { Printer } from './Receipt';
import { useVerified } from './Evidence';
import type { EvidenceRef } from '../lib/evidence';
import { Notice } from './ui';
import { txUrl } from '../lib/verify';

const DECLINED_TX = '0x4379f6708f4deb13601855dd6b0a97d46d6c91ea55447526923c9ae66f48422e';

const H1 = ['Pay the app once.', 'Next calls: no gas.'];

function HeroReceipt({ r }: { r: EvidenceRef }) {
  const q = useVerified(r);
  return (
    <div>
      <Printer
        tag="Paid by the Merit sponsor"
        title="wallet C: sponsored call"
        caption="The call ran. C paid nothing."
        hash={r.hash}
        data={q.data ?? null}
        loading={q.isLoading}
        error={q.isError ? (q.error as Error).message : null}
        sender={r.sender}
        expectType={r.expectType}
        onRetry={() => q.refetch()}
      />
      <p style={{ marginTop: 28, maxWidth: '40ch', fontSize: 16, color: 'var(--mr-muted)' }}>
        A real testnet transaction, read from the public RPC just now. C called the <a href={txUrl(DECLINED_TX)} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>same function earlier</a>, before anyone had paid for it, and was declined.</p>
    </div>
  );
}

export function Hero({ receipt }: { receipt: EvidenceRef | null }) {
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
          <p className="mr-sub">Part of what a user pays the app becomes gas credit for that user. Someone who never paid is declined before the app runs. <span className="mr-mark">Merit never approves more gas than has been paid in for that user.</span></p>
          <div className="mr-doors">
            <a className="mr-btn" href="#idea">See the idea</a>
            <a className="mr-btn mr-btn--ghost" href="#check">Check an address</a>
          </div>
        </div>
        {receipt ? <HeroReceipt r={receipt} /> : <Notice>Evidence pending. The transaction was not in the evidence files at build time, so no receipt is printed.</Notice>}
      </div>
    </header>
  );
}
