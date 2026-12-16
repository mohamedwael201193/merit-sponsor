import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { isAddress } from '../lib/deployments';
import type { Deployment } from '../lib/deployments';
import { lookupAddress, readSponsorState, readTenants } from '../lib/chain';
import { REASONS, SOURCES } from '../lib/reasons';
import { formatWei } from '../lib/verify';
import { Notice, Reveal, Short, SourceTag, Stamp, Stat } from './ui';

const gwei = (w: bigint) => `${Number(w) / 1e9} gwei`;
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour12: false });

export function LiveState({ d }: { d: Deployment }) {
  const st = useQuery({ queryKey: ['sponsor', d.sponsor], queryFn: () => readSponsorState(d.sponsor), refetchInterval: 30_000 });
  const tn = useQuery({ queryKey: ['tenants', d.sponsor], queryFn: () => readTenants(d.sponsor, d.pass ? [d.pass] : []), refetchInterval: 60_000 });
  return (
    <div>
      <div className="mr-summary">
        {st.isError ? <SourceTag off>RPC read failed</SourceTag> : st.data ? <SourceTag live>Live from RPC at {clock(st.dataUpdatedAt)}, block {st.data.head.toString()}</SourceTag> : <SourceTag off>Reading…</SourceTag>}
        <span style={{ fontSize: 16 }}>Sponsor contract <span className="mr-mono">{d.sponsor}</span></span>
      </div>
      {st.isError && <div style={{ marginTop: 16 }}><Notice>Could not read sponsor state: {(st.error as Error).message}</Notice></div>}
      <div className="mr-stats">
        <Stat label="Locked balance in the registry" value={st.data ? `${formatWei(st.data.lockedWei)} PROS` : st.isError ? 'unverified' : '…'} />
        <Stat label="Sponsor fee cap" value={st.data ? gwei(st.data.maxFeeCap) : st.isError ? 'unverified' : '…'} note={st.data ? `registry cap ${gwei(st.data.maxGasPriceWei)}` : undefined} />
        <Stat label="Paused" value={st.data ? (st.data.paused ? 'yes' : 'no') : st.isError ? 'unverified' : '…'} note={st.data && st.data.exitAnnouncedAt > 0n ? 'an exit is announced' : undefined} />
        <Stat label="Registered tenants" value={tn.data ? tn.data.tenants.length : tn.isError ? 'unverified' : '…'} />
      </div>
      {tn.data?.note && <div style={{ marginTop: 16 }}><Notice>{tn.data.note}</Notice></div>}
      {tn.isError && <div style={{ marginTop: 16 }}><Notice>Could not read tenants: {(tn.error as Error).message}</Notice></div>}
      <h3 style={{ fontSize: 26, marginTop: 48 }}>First try pool, per tenant</h3>
      {tn.data && tn.data.tenants.length === 0 && <p style={{ marginTop: 12 }}>No tenants are registered yet.</p>}
      {tn.data && tn.data.tenants.length > 0 && (
        <ul className="mr-panel mr-rows" style={{ marginTop: 16 }}>
          {tn.data.tenants.map((t) => (
            <li key={t.app}>
              <span><Short v={t.app} /> <span style={{ marginLeft: 8 }}>{t.active ? 'active' : 'inactive'}, per-user cap {formatWei(t.perUserCap)} PROS, gas cap {t.perTxGasCap.toString()}</span></span>
              <span className="mr-num mr-mono">{formatWei(t.poolWei)} PROS
                {st.data && t.perTxGasCap > 0n && <span style={{ marginLeft: 10, fontFamily: 'var(--mr-body)' }}>at most {(t.poolWei / (t.perTxGasCap * st.data.maxFeeCap)).toString()} first tries</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AddressCheck({ d }: { d: Deployment }) {
  const tn = useQuery({ queryKey: ['tenants', d.sponsor], queryFn: () => readTenants(d.sponsor, d.pass ? [d.pass] : []), refetchInterval: 60_000 });
  const st = useQuery({ queryKey: ['sponsor', d.sponsor], queryFn: () => readSponsorState(d.sponsor), refetchInterval: 30_000 });
  const [input, setInput] = useState('');
  const [target, setTarget] = useState<string | null>(null);
  const lk = useQuery({
    queryKey: ['lookup', target, tn.data?.tenants.map((t) => t.app).join(',')],
    enabled: !!target && !!tn.data,
    queryFn: () => lookupAddress(d.sponsor, d.pass, target!, tn.data!.tenants),
  });
  const run = (a: string) => { setInput(a); if (isAddress(a)) setTarget(a.trim()); };
  const chips: Array<[string, string]> = [['A wallet that never paid', '0x000000000000000000000000000000000000dEaD']];
  if (d.deployer) chips.unshift(['The deployer wallet', d.deployer]);
  const p = lk.data?.preview;
  return (
    <div className="mr-check">
      <div>
        <form onSubmit={(e) => { e.preventDefault(); run(input); }}>
          <label htmlFor="mr-addr" style={{ fontWeight: 600 }}>Address to check</label>
          <div className="mr-field" style={{ marginTop: 10 }}>
            <input id="mr-addr" className="mr-input" value={input} onChange={(e) => setInput(e.target.value)} placeholder="0x…" spellCheck={false} autoComplete="off" />
            <button className="mr-btn" disabled={!isAddress(input)} type="submit">Check address</button>
          </div>
        </form>
        {input && !isAddress(input) && <p style={{ marginTop: 10 }}>That is not a 20-byte address yet.</p>}
        <div className="mr-chips" role="group" aria-label="Example addresses">
          {chips.map(([l, a]) => <button key={a} type="button" className="mr-chip" onClick={() => run(a)}>{l}</button>)}
        </div>
        {st.data?.paused && <div style={{ marginTop: 24 }}><Notice>The sponsor is paused right now, so every preview below declines with PAUSED, whoever asks. It reads the live contract.</Notice></div>}
        <p style={{ marginTop: 24, color: 'var(--mr-muted)', maxWidth: '46ch' }}>A preview is not a guarantee. A transaction in the same block can change the answer.</p>
      </div>
      <div className="mr-panel mr-answer" aria-live="polite">
        {!target && <p>Pick an example or paste an address. The answer appears here.</p>}
        {target && (lk.isLoading || tn.isLoading) && <p>Asking the sponsor contract…</p>}
        {lk.isError && <Notice>{(lk.error as Error).message}</Notice>}
        {lk.data && (
          <Reveal>
            <div className="mr-verdict">
              {p ? <Stamp tone={p.ok ? 'ok' : 'bad'} delay={0}>{p.ok ? 'APPROVED' : 'DECLINED'}</Stamp> : <Stamp tone="warn" delay={0}>UNVERIFIED</Stamp>}
              {p && <h3>{REASONS[p.reason]?.name ?? `code ${p.reason}`}</h3>}
            </div>
            {p ? (
              <p style={{ marginTop: 14 }}>{REASONS[p.reason]?.meaning}. Reservation <span className="mr-mono">{formatWei(p.reserve)} PROS</span>, funded from {SOURCES[p.source] ?? p.source}. This is checkPayment for MeritPass.use(1), 150,000 gas, 2 gwei.</p>
            ) : <p style={{ marginTop: 14 }}>Preview unavailable: {lk.data.previewError}</p>}
            <h4 style={{ margin: '24px 0 4px', fontWeight: 700, fontSize: 18 }}>Credit per app</h4>
            {lk.data.credits.length === 0 ? <p>No tenants to read credit from.</p> : (
              <ul className="mr-rows" style={{ marginInline: -24 }}>
                {lk.data.credits.map((c) => (
                  <li key={c.app}><Short v={c.app} /><span>credit <span className="mr-mono mr-num">{formatWei(c.credit)}</span> PROS, owed {formatWei(c.owed)}, first try {c.usedFirstTry ? 'used' : 'unused'}</span></li>
                ))}
              </ul>
            )}
          </Reveal>
        )}
      </div>
    </div>
  );
}
