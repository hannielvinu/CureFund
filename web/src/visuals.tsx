// Visual pieces of the Curefund page: source icons, the progress stepper and the "race to the desk" timeline.
import type { ReactNode } from 'react';

const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');

// ---- Icons (24×24, stroke) ---------------------------------------------------------------------------
const P: Record<string, ReactNode> = {
  savings: <><rect x="3" y="6" width="18" height="13" rx="2.5" /><path d="M3 10h18M16 14.5h2" /></>,
  health_insurance: <><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" /><path d="M12 9v6M9 12h6" /></>,
  fd: <><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v2" /></>,
  gold: <><ellipse cx="12" cy="7" rx="7" ry="2.8" /><path d="M5 7v5c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V7M5 12v5c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-5" /></>,
  credit_card: <><rect x="2.5" y="5" width="19" height="14" rx="2.5" /><path d="M2.5 9.5h19M6 15h4" /></>,
  policy_loan: <><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4M10 12h5M10 16h5" /></>,
  pf: <><path d="M3 10l9-6 9 6M5 10v9M19 10v9M9.5 10v9M14.5 10v9M3 20h18" /></>,
  loan_app: <><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M12 8v4M12 15.5v.5" /></>,
  need: <><path d="M12 21s-7.5-4.3-7.5-10.1A4.4 4.4 0 0 1 12 8a4.4 4.4 0 0 1 7.5 2.9C19.5 16.7 12 21 12 21z" /></>,
};
export function Icon({ type, size = 22 }: { type: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {P[type] ?? P.savings}
    </svg>
  );
}

export const TrustIcon = {
  trace: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 12l2 2 4-4" /><circle cx="12" cy="12" r="9" /></svg>,
  yes: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>,
  forge: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13 2L4 14h7l-1 8 9-12h-7z" /></svg>,
};

// ---- Stepper: where the family is in the journey ----------------------------------------------------
export interface StepState { read: boolean; checking: number; total: number; planned: boolean; verified: boolean; waiting: boolean; sent: boolean; allCredited: boolean }
export function Stepper({ s }: { s: StepState }) {
  const steps: { label: string; detail: string; done: boolean; active: boolean }[] = [
    { label: 'Read the file', detail: `${s.total} money sources`, done: s.read, active: false },
    { label: 'Check each source', detail: s.checking ? `${Math.min(s.checking, s.total)} of ${s.total} checked` : 'parallel subagents', done: s.planned || (s.total > 0 && s.checking >= s.total), active: s.checking > 0 && !s.planned },
    { label: 'Build the plan', detail: 'cheapest in time', done: s.planned, active: false },
    { label: 'Prove every rupee', detail: 'rebuilt from the file', done: s.verified, active: s.planned && !s.verified },
    { label: 'Your yes', detail: 'TrueForge approval', done: s.sent, active: s.waiting },
    { label: 'Money on its way', detail: s.allCredited ? 'all credited' : 'tracked hourly', done: s.allCredited, active: s.sent && !s.allCredited },
  ];
  const current = steps.findIndex(x => !x.done);
  return (
    <ol className="stepper" aria-label="Progress">
      {steps.map((x, i) => {
        const state = x.done ? 'done' : x.active || i === current ? 'active' : 'todo';
        return (
          <li key={x.label} className={`step step-${state}`} aria-current={state === 'active' ? 'step' : undefined}>
            <span className="step-dot">{x.done ? '✓' : i + 1}</span>
            <span className="min-w-0"><span className="step-label">{x.label}</span><span className="step-detail">{x.detail}</span></span>
          </li>
        );
      })}
    </ol>
  );
}

// ---- Race to the desk: when each payment reaches the hospital ----------------------------------------
type Role = 'pay_now' | 'bridge' | 'repays_later';
interface Line { id: string; type?: string; label: string; institution: string; amount: number; ratePct: number; hours: number; role: Role; repays?: string }
const COLOR: Record<Role, string> = { pay_now: '#0f766e', bridge: '#b45309', repays_later: '#15803d' };
const SHORT: Record<string, string> = { savings: 'Savings', health_insurance: 'Health insurance', fd: 'FD loan', gold: 'Gold loan', credit_card: 'Credit card', policy_loan: 'Policy loan', pf: 'Provident fund', loan_app: 'Loan app' };
const ROLE_TEXT: Record<Role, string> = { pay_now: 'pays the desk', bridge: 'short loan', repays_later: 'repays it' };

export function RaceTimeline({ lines, deadline }: { lines: Line[]; deadline: number }) {
  const W = 760, x0 = 170, x1 = 662, top = 38, rowH = 40, H = top + lines.length * rowH + 34;
  const maxH = Math.max(...lines.map(l => l.hours), deadline);
  // Time before the deadline gets most of the width; anything after it is compressed into the rest.
  const split = maxH > deadline * 1.4 ? 0.62 : 1;
  const xd = x0 + (x1 - x0) * (split === 1 ? deadline / Math.max(maxH * 1.08, 1) : split);
  const x = (h: number) => h <= deadline ? x0 + (xd - x0) * (deadline ? h / deadline : 0) : xd + (x1 - xd) * ((h - deadline) / Math.max(maxH - deadline, 1));
  const y = (i: number) => top + i * rowH + rowH / 2;
  const bridgeRow = (id: string, from: number) => lines.findIndex((l, j) => l.role === 'bridge' && l.id === id && j !== from);
  const ticks = [0, deadline, ...(maxH > deadline ? [maxH] : [])];
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`When each payment reaches the hospital, against the ${deadline}-hour deadline`}>
        <defs><marker id="rt-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#15803d" /></marker></defs>
        <rect x={x0} y={top - 8} width={xd - x0} height={lines.length * rowH + 8} rx="8" fill="#0f766e" opacity="0.06" />
        <line x1={xd} y1={top - 18} x2={xd} y2={top + lines.length * rowH} stroke="#0f766e" strokeWidth="2" strokeDasharray="5 4" />
        <text x={xd} y={top - 24} textAnchor="middle" fontSize="13" fontWeight="700" fill="#0f766e">Hospital deadline · {deadline} h</text>
        {lines.map((l, i) => (
          <g key={i}>
            <line x1={x0} y1={y(i)} x2={x1} y2={y(i)} stroke="#efe9e0" />
            <text x={x0 - 14} y={y(i) - 2} textAnchor="end" fontSize="13.5" fontWeight="600" fill="#1c1917">{(l.type && SHORT[l.type]) || l.label}</text>
            <text x={x0 - 14} y={y(i) + 14} textAnchor="end" fontSize="11.5" fill="#57534e">{l.ratePct}% a year · {ROLE_TEXT[l.role]}</text>
            <line x1={x0} y1={y(i)} x2={x(l.hours)} y2={y(i)} stroke={COLOR[l.role]} strokeWidth="4" strokeLinecap="round" opacity="0.35" />
            <circle cx={x(l.hours)} cy={y(i)} r="8" fill={COLOR[l.role]} />
            <text x={x(l.hours) + 14} y={y(i) + 5} fontSize="13.5" fontWeight="700" fill={COLOR[l.role]} style={{ fontVariantNumeric: 'tabular-nums' }}>{inr(l.amount)}</text>
          </g>
        ))}
        {lines.map((l, i) => {
          if (l.role !== 'repays_later' || !l.repays) return null;
          const j = bridgeRow(l.repays, i);
          if (j < 0) return null;
          const xa = x(l.hours) - 10, xb = x(lines[j].hours) + 10, ya = y(i), yb = y(j);
          const xe = x(lines[j].hours), ye = yb + 11;
          return <path key={'r' + i} d={`M${xa} ${ya} C ${xa - 90} ${ya}, ${xe + 30} ${ye + 14}, ${xe + 2} ${ye}`} fill="none" stroke="#15803d" strokeWidth="1.6" strokeDasharray="4 4" markerEnd="url(#rt-arrow)" />;
        })}
        {ticks.map((t, i) => <text key={i} x={x(t)} y={H - 10} textAnchor="middle" fontSize="12" fill="#57534e">{t === 0 ? 'now' : `${t} h`}</text>)}
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-[var(--muted)]">
        <span><i className="legend-dot" style={{ background: COLOR.pay_now }} />pays the hospital</span>
        <span><i className="legend-dot" style={{ background: COLOR.bridge }} />short loan, only for days</span>
        <span><i className="legend-dot" style={{ background: COLOR.repays_later }} />cheaper money that repays it</span>
      </figcaption>
    </figure>
  );
}
