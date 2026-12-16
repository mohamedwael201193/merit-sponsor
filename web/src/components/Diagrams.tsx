import { useDrawn } from './ui';

type N = { t: string; s: string; end?: 'bad' | 'ok' };
function Lane({ title, nodes, delay = 0 }: { title: string; nodes: N[]; delay?: number }) {
  const { ref, className } = useDrawn<HTMLDivElement>();
  return (
    <>
      <h3 className="mr-lane-title">{title}</h3>
      <div ref={ref} className={`mr-lane ${className}`} role="img" aria-label={`${title}: ${nodes.map((n) => n.t).join(', then ')}`}>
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
        title="An in-app limit"
        nodes={[
          { t: 'A bot calls', s: 'The paid function, signed by a new address.' },
          { t: 'The limit passes', s: 'The sponsor approves the call.' },
          { t: 'The call reverts', s: 'The reservation is already spent.' },
          { t: 'The sponsor pays', s: 'Status 0x0, fee charged to the payer.', end: 'bad' },
        ]}
      />
      <Lane
        title="Merit"
        delay={300}
        nodes={[
          { t: 'A bot calls', s: 'The same call, from an address that never paid.' },
          { t: 'willPay checks credit', s: 'No credit is on record for this address.' },
          { t: 'Declined', s: 'The transaction is still included, status 0x0.' },
          { t: 'The bot pays', s: 'The sender covers its own gas.', end: 'ok' },
        ]}
      />
    </div>
  );
}

const STEPS = [
  ['1', 'Pay the app', 'A customer buys the paid call. The app takes its fee.'],
  ['2', 'Get cashback', 'A share of that fee comes back as credit for the same address.'],
  ['3', 'Call for free', 'willPay sees the credit, approves, and the sponsor funds the next calls.'],
];

export function HowSteps() {
  const { ref, className } = useDrawn<HTMLOListElement>();
  return (
    <ol ref={ref} className={`mr-steps ${className}`} aria-label="How a paying customer gets free calls">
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
