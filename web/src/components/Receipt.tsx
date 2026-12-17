import { formatWei, txUrl } from '../lib/verify';
import type { Verified } from './Evidence';
import { Short, Stamp } from './ui';

const gwei = (w: bigint) => `${Number(w) / 1e9} gwei`;
const WHO: Record<string, string> = { PAYER_PAID: 'the payer', SENDER_PAID: 'the sender' };

function Ln({ k, d, children }: { k: string; d: number; children: React.ReactNode }) {
  return <div className="mr-ln" style={{ '--d': d } as React.CSSProperties}><dt>{k}</dt><dd>{children}</dd></div>;
}

/** One transaction as thermal paper. Every value comes from the RPC read; anything missing says unverified. */
export function Paper({ tag, title, caption, hash, data, loading, error, sender, expectType, slip, stampDelay = 1500 }: {
  tag?: string | null; title: string; caption?: string | null; hash: string; data: Verified | null; loading: boolean; error: string | null;
  sender?: string | null; expectType?: string | null; slip?: boolean; stampDelay?: number;
}) {
  const v = data?.result ?? null;
  const un = loading ? '…' : 'unverified';
  const from = data?.from ?? sender ?? null;
  const type = v?.type ?? null;
  const badge = loading ? null : error ? 'UNVERIFIED' : v?.badge ?? 'UNVERIFIED';
  const tone = badge === 'PASS' ? 'ok' : badge === 'FAIL' ? 'bad' : 'warn';
  return (
    <article className={`mr-paper ${slip ? 'mr-paper--slip' : ''}`} aria-label={`Receipt for ${title}`}>
      {tag && <p className="mr-tag">{tag}</p>}
      <h3>{title}</h3>
      <p className="mr-sub2">{caption ?? (expectType ? `type ${expectType} in the evidence file` : 'from the evidence files')}</p>
      <hr />
      <dl>
        <Ln k="tx" d={0}><a href={txUrl(hash)} target="_blank" rel="noreferrer"><Short v={hash} /></a></Ln>
        <Ln k="type" d={80}>{type ?? un}</Ln>
        <Ln k="status" d={160}>{v?.status === 'success' ? 'success' : v?.status === 'failed' ? (v.type === '0x53' && v.outcome === 'SENDER_PAID' ? 'declined' : 'reverted') : un}</Ln>
        <Ln k="payer" d={240}>{v?.payer ? <Short v={v.payer} /> : loading ? '…' : v?.type && v.type !== '0x53' ? 'none, plain tx' : un}</Ln>
        <Ln k="sender" d={320}>{from ? <Short v={from} /> : un}</Ln>
        <Ln k="gas x price" d={400}>{data?.gasUsed != null && data.price != null ? `${data.gasUsed.toString()} x ${gwei(data.price)}` : un}</Ln>
        <Ln k="fee (PROS)" d={480}>{v?.feeWei != null ? formatWei(v.feeWei) : un}</Ln>
        <Ln k="sender change" d={560}>{v?.delta != null ? `${formatWei(v.delta)} PROS` : un}</Ln>
      </dl>
      <hr />
      <div className="mr-ln" style={{ '--d': 700 } as React.CSSProperties}>
        <div className="mr-who"><span>fee paid by</span><span>{v ? WHO[v.outcome] ?? 'not explained' : un}</span></div>
      </div>
      <div className="mr-foot mr-ln" style={{ '--d': 820 } as React.CSSProperties}>
        {badge ? <Stamp tone={tone} delay={stampDelay}>{badge === 'PASS' ? 'PASS' : badge === 'FAIL' ? 'FAIL' : 'UNVERIFIED'}</Stamp> : <span>checking…</span>}
        <a href={txUrl(hash)} target="_blank" rel="noreferrer">Open in explorer</a>
      </div>
      {v && v.reasons.length > 0 && <p className="mr-sub2" style={{ marginTop: 10 }}>{v.reasons.join('; ')}</p>}
      {error && <p className="mr-sub2" style={{ marginTop: 10 }}>RPC: {error}</p>}
    </article>
  );
}

/** The hero printer: the paper feeds out when the real read lands (or fails). */
export function Printer({ tag, title, caption, hash, data, loading, error, sender, expectType, onRetry }: {
  tag?: string | null; title: string; caption?: string | null; hash: string; data: Verified | null; loading: boolean; error: string | null;
  sender?: string | null; expectType?: string | null; onRetry?: () => void;
}) {
  const out = !loading;
  const status = loading ? 'Reading the chain' : error ? 'RPC did not answer' : 'Printed from the RPC';
  return (
    <div className={`mr-pr ${loading ? 'is-busy' : ''} ${error ? 'is-err' : ''} ${out ? 'is-out' : ''}`}>
      <div className="mr-pr__body" aria-hidden={false}>
        <span className="mr-pr__status" role="status" aria-live="polite">{status}</span>
        <span className="mr-pr__led" aria-hidden />
        <span className="mr-pr__slot" aria-hidden />
      </div>
      <div className="mr-pr__clip">
        {out && <Paper tag={tag} title={title} caption={caption} hash={hash} data={data} loading={false} error={error} sender={sender} expectType={expectType} />}
      </div>
      {error && onRetry && <button type="button" className="mr-btn mr-btn--ghost" style={{ marginTop: 20 }} onClick={onRetry}>Read again</button>}
    </div>
  );
}
