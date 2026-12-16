import { useEffect, useRef, useState, type ElementType, type ReactNode } from 'react';
import type { Badge as BadgeT } from '../lib/verify';

export const prefersReduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Visible by default. Only content that is measured below the fold at mount is held back, and it is shown
 * by an IntersectionObserver, a scroll check, or a timed fallback, so it can never stay invisible.
 */
export function useSeen<T extends HTMLElement>(fallbackMs = 6000) {
  const ref = useRef<T>(null);
  const [state, setState] = useState<'in' | 'pending' | 'seen'>('in');
  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReduced()) return;
    const r = el.getBoundingClientRect();
    if (r.top < innerHeight * 0.92) {
      setState('seen');
      return;
    }
    setState('pending');
    const show = () => setState('seen');
    const check = () => {
      const b = el.getBoundingClientRect();
      if (b.top < innerHeight * 0.92) show();
    };
    const io = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && show(), { threshold: 0.15 }) : null;
    io?.observe(el);
    addEventListener('scroll', check, { passive: true });
    const t = setTimeout(show, fallbackMs);
    return () => {
      io?.disconnect();
      removeEventListener('scroll', check);
      clearTimeout(t);
    };
  }, [fallbackMs]);
  return { ref, pending: state === 'pending', seen: state !== 'pending' };
}

export function Reveal({ children, as, className = '', delay = 0 }: { children: ReactNode; as?: ElementType; className?: string; delay?: number }) {
  const Tag = (as ?? 'div') as ElementType;
  const { ref, pending } = useSeen<HTMLElement>();
  return (
    <Tag ref={ref} className={`mr-reveal ${pending ? 'is-pending' : ''} ${className}`} style={delay ? { transitionDelay: `${delay}ms` } : undefined}>
      {children}
    </Tag>
  );
}

export function Section({ id, title, lead, dark, children }: { id: string; title: string; lead?: ReactNode; dark?: boolean; children: ReactNode }) {
  return (
    <section id={id} className={`mr-sec ${dark ? 'mr-dark' : ''}`} aria-labelledby={`${id}-h`}>
      <div className="mr-wrap">
        <Reveal>
          <h2 id={`${id}-h`}>{title}</h2>
          {lead && <p className="mr-lead">{lead}</p>}
        </Reveal>
        {children}
      </div>
    </section>
  );
}

export function BadgePill({ badge }: { badge: BadgeT | 'LOADING' }) {
  return <span className={`mr-badge mr-badge--${badge}`}>{badge === 'LOADING' ? 'checking' : badge === 'UNVERIFIED' ? 'unverified' : badge}</span>;
}

export function Short({ v }: { v: string }) {
  return <span className="mr-mono" title={v}>{v.slice(0, 8)}…{v.slice(-6)}</span>;
}

export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <dl className="mr-panel mr-stat" style={{ margin: 0 }}>
      <dt>{label}</dt>
      <dd className="mr-num">{value}</dd>
      {note && <p className="mr-note">{note}</p>}
    </dl>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return <p className="mr-notice" role="status">{children}</p>;
}

/** A source tag: where a number comes from, and when. */
export function SourceTag({ live, children, off }: { live?: boolean; off?: boolean; children: ReactNode }) {
  return <span className={`mr-src ${live ? 'is-live' : ''} ${off ? 'is-off' : ''}`}><i aria-hidden />{children}</span>;
}

export function Stamp({ tone, children, delay }: { tone: 'ok' | 'bad' | 'warn' | 'idle'; children: ReactNode; delay?: number }) {
  return <span className={`mr-stamp mr-stamp--${tone} is-in`} style={delay != null ? ({ '--sd': `${delay}ms` } as React.CSSProperties) : undefined}>{children}</span>;
}

export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-label="Merit">
      <rect x="1" y="1" width="30" height="30" rx="8" fill="var(--mr-ink)" />
      <path d="M8 6h16v17l-2.67 2.5L18.67 23 16 25.5 13.33 23 10.67 25.5 8 23z" fill="var(--mr-paper)" />
      <path d="M11.5 14.5l3 3 6-6.5" fill="none" stroke="var(--mr-ink)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="8" y="6" width="16" height="3.4" fill="var(--mr-accent)" />
    </svg>
  );
}

export function useDrawn<T extends HTMLElement>() {
  const { ref, seen } = useSeen<T>(2500);
  return { ref, className: seen ? 'is-drawn' : '' };
}
