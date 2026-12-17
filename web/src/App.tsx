import { useState } from 'react';
import { Section, LogoMark, Reveal, SourceTag, Notice } from './components/ui';
import { EvidenceGroups } from './components/Evidence';
import { AddressCheck, LiveState } from './components/Live';
import { FixDiagram, HowSteps } from './components/Diagrams';
import { Hero } from './components/Hero';
import { baselineRefs, deployment, meritEvidence, meritRefs } from './lib/sources';

const REPO = 'https://github.com/mohamedwael201193/merit-sponsor';
const HERO_TX = '0xb1d97145e626822ad6a28fb02be0f252245fe8ef024385b04b2b1d476ea16963';

const NAV: Array<[string, string]> = [
  ['#idea', 'The idea'], ['#how', 'How it works'], ['#live', 'Live state'],
  ['#check', 'Check an address'], ['#evidence', 'Evidence'], ['#limits', 'Limits'], ['#reproduce', 'Run it'],
];

const EXIT_RECIPIENT = '0xAD03fE9B8b61a5b8a840F092E993370e214cEC6B';

const LIMITS: Array<[string, string]> = [
  ['Credit is spent by reservation', 'The contract cannot see the final gas cost, so it takes gasLimit × maxFeePerGas from the credit. Unused reservation stays in the vault. Set a tight gasLimit.'],
  ['A reverting call still costs credit', 'If an approved call reverts, the sponsor pays the gas, from money already paid in for that user. The user’s credit is still spent.'],
  ['The first payment is not sponsored', 'Unless someone else pays for the user, as buyFor(user) does in MeritPass.'],
  ['Cashback must be locked', 'Cashback sits in the contract until someone calls lockPending(). Anyone can. Until then, sponsored calls draw on the collateral.'],
  ['Two addresses can close the sponsor', 'One announceExit() from the deployer or the challenge’s Event Treasury stops all new cashback at once, with no time limit. Existing credit keeps working until the withdrawal is requested, at least three days later. After that, unused credit has no money behind it. An app that calls cashback without try/catch, as MeritPass does, cannot sell during that time.'],
  ['What they cannot do', `They cannot change the cap, edit credit, or block one user or app. The vault can only be paid to ${EXIT_RECIPIENT}, the challenge’s Event Treasury, fixed at deployment.`],
  ['Not audited', 'Testnet only.'],
];

const REPRO = `git clone ${REPO} && cd merit-sponsor
forge test                # policy tests, no external libraries
npm ci && npm run verify  # re-checks the on-chain evidence from the public RPC, no key needed

# with your own testnet wallet (about 0.003 PROS)
export MERIT_TRY_KEY=0x...
npm run try -- --broadcast  # declined call, purchase, then the call paid by Merit`;

function Nav() {
  const [open, setOpen] = useState(false);
  return (
    <div className="mr-head">
      <div className="mr-strip"><div className="mr-wrap"><i aria-hidden /><span>Pharos Atlantic testnet — PROS here is a testnet token</span></div></div>
      <nav className="mr-nav" aria-label="Sections">
        <div className="mr-wrap">
          <a className="mr-brand" href="#top" aria-label="Merit, top of page"><LogoMark /><span>Merit</span></a>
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

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through to the selection method */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;opacity:0';
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState<'idle' | 'ok' | 'fail'>('idle');
  return (
    <button type="button" className="mr-copy" onClick={() => copyText(text).then((ok) => setDone(ok ? 'ok' : 'fail'))}>
      {done === 'ok' ? 'Copied' : done === 'fail' ? 'Copy blocked. Select the text.' : 'Copy commands'}
    </button>
  );
}

export default function App() {
  const receipt = meritRefs.find((r) => r.hash.toLowerCase() === HERO_TX) ?? null;
  return (
    <>
      <a href="#idea" className="sr-only focus:not-sr-only" style={{ position: 'absolute', zIndex: 50, padding: 12, background: 'var(--mr-accent)' }}>Skip to the idea</a>
      <Nav />
      <main>
        <Hero receipt={receipt} />

        <Section id="idea" dark title="Merit never approves more gas than has been paid in for that user." lead="The same call is approved for someone who paid the app, and declined for someone who never did. The check runs in willPay, before the app runs.">
          <FixDiagram />
        </Section>

        <Section id="how" title="Pay, use, never paid." lead="Credit is created only by a payment, inside the app’s own transaction. Nobody grants it by hand, and nothing has to be registered.">
          <HowSteps />
        </Section>

        <Section id="live" title="Live state, read from the chain." lead="Your browser asks the public RPC directly. No key and no server of ours in between.">
          {deployment ? <LiveState d={deployment} /> : (
            <div style={{ marginTop: 32 }}><Notice>Deployment pending. <span className="mr-mono">deployments/atlantic.json</span> was not present, or had no sponsor address, when this page was built, so no live state is shown.</Notice></div>
          )}
        </Section>

        <Section id="check" title="Check an address." lead="See its credit in MeritPass, how many calls that pays for, and what checkPayment says right now.">
          <div style={{ marginTop: 40 }}>
            {deployment ? <AddressCheck d={deployment} /> : <Notice>Deployment pending. The address check needs the sponsor address from the deployments file.</Notice>}
          </div>
        </Section>

        <Section id="evidence" title="Evidence." lead="Two groups, kept apart. The first is Merit's own transactions. The second comes from the challenge's starter kit and does not involve Merit.">
          <EvidenceGroups baseline={baselineRefs} meritFiles={meritEvidence} merit={deployment?.sponsor ?? null} />
        </Section>

        <Section id="limits" title="Limits.">
          <dl className="mr-dl" style={{ marginTop: 40 }}>{LIMITS.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </Section>

        <Section id="reproduce" dark title="Run it yourself." lead="Clone the repository, run the policy tests, and re-check the on-chain evidence from the public RPC.">
          <Reveal className="mr-term"><Copy text={REPRO} /><pre><code>{REPRO}</code></pre></Reveal>
          <p style={{ marginTop: 24 }}>Source: <a href={REPO} style={{ textDecoration: 'underline', textDecorationColor: 'var(--mr-accent)', textUnderlineOffset: 4 }}>{REPO}</a></p>
        </Section>
      </main>
      <footer>
        <div className="mr-wrap mr-foot-bar">
          <SourceTag off>Testnet</SourceTag>
          <p style={{ marginTop: 12 }}>Pharos Atlantic testnet, chain 688689. PROS is a testnet token with no value. Merit is not audited.</p>
        </div>
      </footer>
    </>
  );
}
