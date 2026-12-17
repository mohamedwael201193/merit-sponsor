import { useDrawn } from './ui';

type N = { t: string; s: string; end?: 'bad' | 'ok' };
function Lane({ title, nodes, delay = 0 }: { title: string; nodes: N[]; delay?: number }) {
  const { ref, className } = useDrawn<HTMLDivElement>();
  return (
    <>
      <h3 className="mr-lane-title">{title}</h3>
      <div ref={ref} className={`mr-lane ${className}`} role="img" aria-label={`${title}: ${nodes.map((n) => `${n.t}. ${n.s}`).join(' Then ')}`}>
        {nodes.flatMap((n, i) => [
          i > 0 ? <span key={`l${i}`} className="mr-link" style={{ '--ld': `${delay + i * 450}ms` } as React.CSSProperties} aria-hidden /> : null,
          <div key={n.t} className={`mr-node ${n.end ? `is-end-${n.end}` : ''}`}>{n.t}<small>{n.s}</small></div>,
        ])}
      </div>
    </>
  );
}

/* the lane grid has 4 nodes and 3 links: use a 7-track template */
export function FixDiagram() {
  return (
    <div className="mr-fix">
      <style>{`.mr-fix .mr-lane{grid-template-columns:minmax(0,1fr) 40px minmax(0,1fr) 40px minmax(0,1fr) 40px minmax(0,1fr)}@media (max-width:859px){.mr-fix .mr-lane{grid-template-columns:minmax(0,1fr)}}`}</style>
      <Lane
        title="Someone who paid the app"
        nodes={[
          { t: 'Calls use(1)', s: 'Their payment earned credit for this app.' },
          { t: 'willPay reads credit', s: 'Credit covers gasLimit × maxFeePerGas.' },
          { t: 'Approved', s: 'The reservation comes off their credit.' },
          { t: 'The sponsor pays', s: 'From money paid in for this user.', end: 'ok' },
        ]}
      />
      <Lane
        title="Someone who never paid"
        delay={300}
        nodes={[
          { t: 'Calls use(1)', s: 'The same call, with no payment before it.' },
          { t: 'willPay reads credit', s: 'There is none to cover the reservation.' },
          { t: 'Declined', s: 'The app never runs. Status 0x0 is recorded.' },
          { t: 'The caller pays', s: 'The sender covers its own gas.', end: 'ok' },
        ]}
      />
    </div>
  );
}

const STEPS = [
  ['1', 'Pay', 'A user pays the app. While handling the payment, the app sends part of the fee to the sponsor: sponsor.cashback{value: x}(user).'],
  ['2', 'Use', 'The user’s next calls to the app are sponsored, as long as their credit covers gasLimit × maxFeePerGas.'],
  ['3', 'Never paid', 'willPay returns false. The app never runs, and the caller pays for the declined transaction.'],
];

export function HowSteps() {
  const { ref, className } = useDrawn<HTMLOListElement>();
  return (
    <ol ref={ref} className={`mr-steps ${className}`} aria-label="How a payment turns into sponsored calls">
      <span className="mr-rail" aria-hidden />
      {STEPS.map(([n, t, p]) => (
        <li key={n}>
          <span className="mr-dot" aria-hidden>{n}</span>
          <h3>{t}</h3>
          <p>{p}</p>
        </li>
      ))}
    </ol>
  );
}
