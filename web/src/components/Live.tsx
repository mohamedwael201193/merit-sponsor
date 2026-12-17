import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { isAddress } from '../lib/deployments';
import type { Deployment } from '../lib/deployments';
import { CHECK_GAS, MAX_FEE, lookupAddress, readSponsorState, requiredLocked } from '../lib/chain';
import { REASONS } from '../lib/reasons';
import { formatWei } from '../lib/verify';
import { Notice, Reveal, Short, SourceTag, Stamp, Stat } from './ui';

const gwei = (w: bigint) => `${Number(w) / 1e9} gwei`;
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour12: false });
const pros = (w: bigint) => `${formatWei(w)} PROS`;

export function LiveState({ d }: { d: Deployment }) {
  const st = useQuery({ queryKey: ['sponsor', d.sponsor], queryFn: () => readSponsorState(d.sponsor, d.fromBlock), refetchInterval: 30_000 });
  const s = st.data;
  const need = s ? requiredLocked(s.maxGasPriceWei) : null;
  const funded = s && need != null ? s.maxGasPriceWei > 0n && s.lockedWei >= need : null;
  const un = st.isError ? 'unverified' : '…';
  return (
    <div>
      <div className="mr-summary">
        {st.isError ? <SourceTag off>RPC read failed</SourceTag> : s ? <SourceTag live>Live from RPC at {clock(st.dataUpdatedAt)}, block {s.head.toString()}</SourceTag> : <SourceTag off>Reading…</SourceTag>}
        <span style={{ fontSize: 16 }}>Sponsor contract <span className="mr-mono">{d.sponsor}</span></span>
      </div>
      {st.isError && <div style={{ marginTop: 16 }}><Notice>Could not read sponsor state: {(st.error as Error).message}</Notice></div>}
      {funded === false && need != null && (
        <div className="mr-funding mr-panel" role="status">
          <Stamp tone="warn" delay={0}>NOT FUNDED YET</Stamp>
          <p>
            Not funded yet: the network will not let this sponsor pay. The registry needs about {pros(need)} locked at a {s ? gwei(s.maxGasPriceWei) : ''} cap, and {s ? pros(s.lockedWei) : ''} is locked.
            Credit that users have earned will work once the locked balance reaches that level.
          </p>
        </div>
      )}
      {funded === true && need != null && s && (
        <div className="mr-funding mr-panel" role="status">
          <Stamp tone="ok" delay={0}>FUNDED</Stamp>
          <p>The locked balance is at or above the registry's minimum of about {pros(need)}.</p>
        </div>
      )}
      <div className="mr-stats">
        <Stat label="Locked balance in the registry" value={s ? pros(s.lockedWei) : un} note={need != null ? `registry minimum about ${pros(need)}` : undefined} />
        <Stat label="Sponsor fee cap" value={s ? gwei(s.maxFeeCap) : un} note={s ? `registry cap ${gwei(s.maxGasPriceWei)}` : undefined} />
        <Stat label="Cashback waiting to be locked" value={s ? pros(s.waitingWei) : un} note="Sits in the contract until someone calls lockPending()." />
        {s?.totals && <Stat label="Total cashback paid in" value={pros(s.totals.cashbackWei)} note="Every Cashback event since deployment." />}
        {s?.totals && <Stat label="Total gas approved" value={pros(s.totals.approvedWei)} note="Sum of approved reservations. It never exceeds the cashback." />}
      </div>
      {s && (
        <div className="mr-exit mr-panel">
          <h3>Where a vault exit would go</h3>
          <p>
            If the locked balance were withdrawn, the money could only be paid to <span className="mr-mono mr-addr">{s.exitRecipient}</span>. This address was fixed at deployment.
            {s.exitFinished ? ' An exit has already been paid out.' : s.exitAnnouncedAt > 0n ? ' An exit has been announced.' : ' No exit has been announced.'}
          </p>
        </div>
      )}
    </div>
  );
}

export function AddressCheck({ d }: { d: Deployment }) {
  const [input, setInput] = useState('');
  const [target, setTarget] = useState<string | null>(null);
  const st = useQuery({ queryKey: ['sponsor', d.sponsor], queryFn: () => readSponsorState(d.sponsor, d.fromBlock), refetchInterval: 30_000 });
  const lk = useQuery({
    queryKey: ['lookup', target, d.pass],
    enabled: !!target && !!d.pass,
    queryFn: () => lookupAddress(d.sponsor, d.pass!, target!),
  });
  const run = (a: string) => { setInput(a); if (isAddress(a)) setTarget(a.trim()); };
  const chips: Array<[string, string]> = [['A wallet that never paid', '0x000000000000000000000000000000000000dEaD']];
  if (d.deployer) chips.unshift(['The deployer wallet', d.deployer]);
  const p = lk.data?.preview;
  const unfunded = st.data && st.data.lockedWei < requiredLocked(st.data.maxGasPriceWei);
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
        <p style={{ marginTop: 24, color: 'var(--mr-muted)', maxWidth: '46ch' }}>
          This asks checkPayment for a call to MeritPass.use(1) with a {CHECK_GAS.toLocaleString('en-US')} gas limit and a {gwei(MAX_FEE)} fee limit. A preview is not a guarantee: another transaction from the same address can spend the credit first.
        </p>
      </div>
      <div className="mr-panel mr-answer" aria-live="polite">
        {!d.pass && <Notice>The MeritPass address is not in the deployments file, so credit cannot be read.</Notice>}
        {d.pass && !target && <p>Pick an example or paste an address. The answer appears here.</p>}
        {target && lk.isLoading && <p>Asking the sponsor contract…</p>}
        {lk.isError && <Notice>{(lk.error as Error).message}</Notice>}
        {lk.data && (
          <Reveal>
            <div className="mr-verdict">
              {p ? <Stamp tone={p.ok ? 'ok' : 'bad'} delay={0}>{p.ok ? 'APPROVED' : 'DECLINED'}</Stamp> : <Stamp tone="warn" delay={0}>UNVERIFIED</Stamp>}
              {p && <h3>{REASONS[p.reason]?.name ?? `code ${p.reason}`}</h3>}
            </div>
            {p
              ? <p style={{ marginTop: 14 }}>{REASONS[p.reason]?.plain ?? `The contract returned reason code ${p.reason}.`}{p.ok && unfunded ? ' The sponsor is not funded yet, so the network would still refuse to let it pay.' : ''}</p>
              : <p style={{ marginTop: 14 }}>Preview unavailable: {lk.data.previewError}</p>}
            <dl className="mr-facts">
              <div><dt>Credit in MeritPass</dt><dd className="mr-mono mr-num">{lk.data.credit != null ? pros(lk.data.credit) : 'unverified'}</dd></div>
              <div><dt>Calls it covers</dt><dd className="mr-num">{lk.data.covers != null ? `${lk.data.covers.toString()} use(1) ${lk.data.covers === 1n ? 'call' : 'calls'}` : 'unverified'}</dd></div>
              <div><dt>Reservation per call</dt><dd className="mr-mono mr-num">{pros(lk.data.reserve)}</dd></div>
              <div><dt>App</dt><dd><Short v={d.pass!} /></dd></div>
            </dl>
          </Reveal>
        )}
      </div>
    </div>
  );
}
