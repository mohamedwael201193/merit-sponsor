import { useState } from 'react';
import { Section, LogoMark, Reveal, SourceTag, Notice } from './components/ui';
import { EvidenceReceipts } from './components/Evidence';
import { AddressCheck, LiveState } from './components/Live';
import { FixDiagram, HowSteps } from './components/Diagrams';
import { Hero } from './components/Hero';
import { deployment, evidenceRefs } from './lib/sources';

const REPO = 'https://github.com/mohamedwael201193/merit-sponsor';
const COLD_TX = '0x20d429f34a8dc0c962211b43156a1730f1c345de766d734afb1984e82b477bcc';

const NAV: Array<[string, string]> = [
  ['#failure', 'Failure'], ['#fix', 'Fix'], ['#how', 'How it works'], ['#live', 'Live state'],
  ['#check', 'Check an address'], ['#receipts', 'Receipts'], ['#bounds', 'Bounds'], ['#limits', 'Limits'], ['#reproduce', 'Reproduce'],
];

const BOUNDS: Array<[string, string]> = [
  ['Pool exposure is bounded', 'A first try costs at most the tenant gas cap times the sponsor fee cap, and each address gets one. A flood can take the pool and nothing more. The live count is above.'],
  ['Credit is bounded', 'A user\'s credit never exceeds the tenant\'s per-user cap. It comes only from a share of a fee that user paid, so farming credit with new addresses loses money.'],
  ['Tenants are isolated', 'Each tenant has its own pool and its own slots. A declined call writes nothing.'],
];

const OWNER: Array<[string, string]> = [
  ['setPaused(bool)', 'Pauses and unpauses. While paused, every call is declined.'],
  ['setVaultMaxGasPrice()', 'One shot. Sets the registry gas cap to the immutable fee cap and nothing else.'],
  ['announceExit() / cancelExit()', 'Announcing starts a 3-day timer and blocks new tenants. Cancel works until the exit is requested.'],
  ['requestVaultExit()', 'Allowed only after the timer. Starts the registry full exit. Sponsorship stops while it is pending.'],
  ['claimVaultExit()', 'After the registry delay. Sends only the claimed amount to the owner.'],
  ['transferOwnership(address)', 'Hands all of the above to a new owner.'],
];

const LIMITS: Array<[string, string]> = [
  ['Custody', 'All funds sit in one contract, locked in the SponsorRegistry, which supports only a full-balance exit. Per-tenant balances are accounting entries. Prepaid funds are not refundable, and credit is not redeemable.'],
  ['First try pool', 'Any fresh address can take one capped first try until the pool is empty, so bots can race it. After that, calls are declined with POOL_EMPTY until a customer pays. A first try that never buys leaves its cost owed.'],
  ['Approved reverts', 'willPay writes are kept when the target reverts. The credit is still debited and a first try still counts as used. There is no refund and there are no strikes.'],
  ['Cashback trust', 'The app decides when and how much cashback to pay. A tenant that pays out more than it collects spends only its own money.'],
  ['Idle balance', 'Cashback arrives as native balance and counts toward the registry water level only after someone calls lockPending().'],
  ['Water level', 'The registry needs a locked balance above its water level, roughly 40 PROS at a 2 gwei cap, before it sponsors anything. The sponsor stays paused until then.'],
  ['Reservation burn', 'Credit is debited by gasLimit x maxFeePerGas up front and never refunded. Sign maxFeePerGas at or below 2 gwei and a tight gasLimit.'],
  ['Not audited', 'Version 1, written for a testnet. The test suite is all there is.'],
];

const REPRO = `git clone ${REPO}
cd merit-sponsor

# contracts: every gate and reason code, fuzz and invariants (Foundry)
forge test

# this page, built from the evidence files in ../evidence
cd web
npm install
npm test
npm run build`;

function Nav() {
  const [open, setOpen] = useState(false);
  return (
    <div className="mr-head">
      <div className="mr-strip"><div className="mr-wrap"><i aria-hidden /><span>Pharos Atlantic testnet — PROS here is a testnet token</span></div></div>
      <nav className="mr-nav" aria-label="Sections">
        <div className="mr-wrap">
          <a className="mr-brand" href="#failure" aria-label="Merit, top of page"><LogoMark /><span>Merit</span></a>
          <ul className="mr-links">{NAV.map(([h, l]) => <li key={h}><a href={h}>{l}</a></li>)}</ul>
          <button type="button" className="mr-menu-btn" aria-expanded={open} aria-controls="mr-sheet" onClick={() => setOpen(!open)}>{open ? 'Close' : 'Menu'}</button>
        </div>
        {open && (
          <div className="mr-sheet" id="mr-sheet"><div className="mr-wrap"><ul>{NAV.map(([h, l]) => <li key={h}><a href={h} onClick={() => setOpen(false)}>{l}</a></li>)}</ul></div></div>
        )}
      </nav>
    </div>
  );
}

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState<'idle' | 'ok' | 'fail'>('idle');
  return (
    <button type="button" className="mr-copy" onClick={() => navigator.clipboard.writeText(text).then(() => setDone('ok'), () => setDone('fail'))}>
      {done === 'ok' ? 'Copied' : done === 'fail' ? 'Copy blocked, select the text' : 'Copy commands'}
    </button>
  );
}

export default function App() {
  const cold = evidenceRefs.find((r) => r.hash.toLowerCase() === COLD_TX) ?? null;
  return (
    <>
      <a href="#fix" className="sr-only focus:not-sr-only" style={{ position: 'absolute', zIndex: 50, padding: 12, background: 'var(--mr-accent)' }}>Skip to the fix</a>
      <Nav />
      <main>
        <Hero cold={cold} />

        <Section id="fix" dark title="Merit moves the decision into willPay." lead="A customer who already paid the app gets free next calls. An address that never paid is declined before anything runs, and it pays its own gas.">
          <FixDiagram />
        </Section>

        <Section id="how" title="Pay, get cashback, call for free." lead="Credit comes only from fees the same address already paid, and willPay reads it on every call.">
          <HowSteps />
          <Reveal className="mr-panel mr-decline">
            <h3>Never paid</h3>
            <p>willPay declines the call. It is still included on chain, and the sender pays its own gas. One capped first try per address draws from the tenant pool.</p>
          </Reveal>
        </Section>

        <Section id="live" title="Live state, read from the chain." lead="Your browser asks the public RPC directly. No key and no server of ours in between.">
          {deployment ? <LiveState d={deployment} /> : (
            <div style={{ marginTop: 32 }}><Notice>Deployment pending. <span className="mr-mono">deployments/atlantic.json</span> was not present, or had no sponsor address, when this page was built, so no live state is shown.</Notice></div>
          )}
        </Section>

        <Section id="check" title="Ask willPay about any address." lead="You get its credit per app and a live checkPayment preview.">
          <div style={{ marginTop: 40 }}>
            {deployment ? <AddressCheck d={deployment} /> : <Notice>Deployment pending. The address check needs the sponsor address from the deployments file.</Notice>}
          </div>
        </Section>

        <Section id="receipts" title="Every transaction, re-checked here." lead="Each receipt is rebuilt from the RPC: type, payer, gas times price, and the sender's balance change. A check that cannot finish says unverified.">
          <EvidenceReceipts refs={evidenceRefs} merit={deployment?.sponsor ?? null} />
        </Section>

        <Section id="bounds" title="What it can cost, and who can do what.">
          <div className="mr-two" style={{ marginTop: 48 }}>
            <div>{BOUNDS.map(([k, v]) => <div className="mr-bound" key={k}><h3>{k}</h3><p>{v}</p></div>)}</div>
            <div>
              <h3 style={{ fontSize: 28, marginBottom: 12 }}>Owner powers</h3>
              <p style={{ color: 'var(--mr-muted)', marginBottom: 20, maxWidth: '56ch' }}>This is the complete list. The owner cannot change a tenant's config, credit or pool, cannot mint credit, and cannot change the fee cap. After the timelock the owner can exit the whole vault, which includes tenant prepaid funds.</p>
              <dl className="mr-dl">{OWNER.map(([k, v]) => <div key={k}><dt className="mr-fn">{k}</dt><dd>{v}</dd></div>)}</dl>
            </div>
          </div>
        </Section>

        <Section id="limits" title="Honest limits.">
          <dl className="mr-dl" style={{ marginTop: 40 }}>{LIMITS.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </Section>

        <Section id="reproduce" dark title="Run it yourself." lead="Every claim on this page can be re-run from the repository.">
          <Reveal className="mr-term"><Copy text={REPRO} /><pre><code>{REPRO}</code></pre></Reveal>
          <p style={{ marginTop: 24 }}>Source: <a href={REPO} style={{ textDecoration: 'underline', textDecorationColor: 'var(--mr-accent)', textUnderlineOffset: 4 }}>{REPO}</a></p>
        </Section>
      </main>
      <footer>
        <div className="mr-wrap mr-foot-bar">
          <SourceTag off>Testnet</SourceTag>
          <p style={{ marginTop: 12 }}>Pharos Atlantic testnet, chain 688689. PROS is a testnet token with no value. Merit v1 is not audited.</p>
        </div>
      </footer>
    </>
  );
}
