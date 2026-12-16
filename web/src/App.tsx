import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TrueForgeUI } from '@truefoundry/trueforge-ui';
import { Markdown } from './markdown';
import { FamilyForm } from './FamilyForm';
import { Icon, RaceTimeline, Stepper, TrustIcon } from './visuals';

// ---- Types: what the Curefund server's /api/state returns -----------------------------------------
type Role = 'pay_now' | 'bridge' | 'repays_later';
interface Source { id: string; row: number; type: string; institution: string; holder: string; amount: number; ratePct: number; docRef: string }
interface Assessed { id: string; row: number; type: string; label: string; institution: string; stated: number; available: number; ratePct: number; hours: number; usable: boolean; stop: { code: string; message: string } | null; cite: string }
interface Allocation { id: string; row: number; label: string; institution: string; amount: number; ratePct: number; hours: number; days: number; cost: number; role: Role; repays?: string; cite: string }
interface Plan { status: 'ok' | 'shortfall' | 'stop'; stopReason: string | null; patient: string; need: number; deadlineHours: number; horizonDays: number; assessed: Assessed[]; allocations: Allocation[]; coveredInTime: number; shortfall: number; familyCost: number; loanAppCost: number | null; savedVsLoanApp: number | null; problems: { row: number; code: string; message: string }[]; warnings: string[] }
interface Application { ref: string; sourceId: string; institution: string; label: string; amount: number; role: Role; hours: number; dueAt: string; status: 'pending' | 'credited' }
interface Outbox { id: string; to: string; language: string; body: string; sentAt: string }
interface State {
  case: string | null;
  parsed: { need: { amount: number; deadlineHours: number; patient: string; admission: string } | null; needProblem: string | null; sources: Source[]; problems: { row: number; code: string; message: string }[] } | null;
  planId: string | null; plan: Plan | null; checked: boolean; deskSheet: string | null; message: { en: string; hi: string } | null;
  applications: Application[]; outbox: Outbox[]; schedules: { scheduleId: string }[]; assessed: Assessed[]; assessedIds: string[];
  events: { at: string; kind: string; text: string }[]; timeScale: number; agentName: string;
  pendingApproval: { tool: string; args: Record<string, any> } | null;
}

const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
const LABEL: Record<string, string> = {
  savings: 'Savings account', health_insurance: 'Health insurance', fd: 'Loan against FD', gold: 'Gold loan',
  credit_card: 'Credit card', policy_loan: 'Loan against life policy', pf: 'Provident fund', loan_app: 'Instant loan app',
};
const STOP: Record<string, string> = {
  WAITING_PERIOD: 'Waiting period not over', FD_ALREADY_PLEDGED: 'Already pledged', DOC_MISMATCH: 'Document disagrees',
  NOTHING_AVAILABLE: 'Nothing available', NEVER_AUTO: 'Never used',
  REIMBURSEMENT_ONLY: 'Pays after discharge, not now', DOC_UNCLEAR: 'Document unclear: please confirm',
};
const ROLE: Record<Role, { text: string; cls: string }> = {
  pay_now: { text: 'Pays the hospital now', cls: 'chip-teal' },
  bridge: { text: 'Short loan until later money arrives', cls: 'chip-amber' },
  repays_later: { text: 'Repays the short loan', cls: 'chip-green' },
};
const SAMPLES = [
  { name: 'sample-1-normal', title: 'Ramesh, heart attack', line: '₹3 lakh in 10 hours' },
  { name: 'sample-2-hard', title: 'Farida, new insurance', line: '₹2.5 lakh in 6 hours' },
  { name: 'sample-3-bridge', title: 'Only a card is fast', line: 'PF repays it later' },
];

function useCurefund() {
  const [state, setState] = useState<State | null>(null);
  const [offline, setOffline] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const r = await fetch('/api/state', { cache: 'no-store' });
      setState(await r.json());
      setOffline(false);
    } catch { setOffline(true); }
  }, []);
  useEffect(() => { refresh(); const t = setInterval(refresh, 1500); return () => clearInterval(t); }, [refresh]);
  return { state, offline, refresh };
}

// ---- Page ------------------------------------------------------------------------------------------
export default function App() {
  const { state, offline, refresh } = useCurefund();
  const [chatKey, setChatKey] = useState(0);
  const plan = state?.plan ?? null;

  const loadCase = async (body: object) => {
    const r = await fetch('/api/case', { method: 'POST', body: JSON.stringify(body) });
    if (!r.ok) { alert((await r.json()).error ?? 'Could not load the case.'); return; }
    await fetch('/api/reset', { method: 'POST' });
    setChatKey(k => k + 1); // a fresh TrueForge conversation for a new case
    refresh();
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-16 sm:px-6">
      <Header />
      {offline && <div className="card mb-4 border-[var(--red)] p-4 text-[var(--red)]">The Curefund server is not reachable. Start it with <code>npm start</code>.</div>}
      <CaseCard state={state} onLoad={loadCase} />
      {state?.parsed?.need && (
        <Stepper s={{
          read: true, total: state.parsed.sources.length, checking: state.assessedIds.length,
          planned: !!plan, verified: !!plan && state.checked, waiting: !!state.pendingApproval,
          sent: state.applications.length > 0, allCredited: state.applications.length > 0 && state.applications.every(a => a.status === 'credited'),
        }} />
      )}
      {state?.parsed?.need && (
        <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(380px,5fr)_7fr]">
          <section aria-label="Curefund agent" className="card self-start overflow-hidden lg:sticky lg:top-4">
            <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
              <div>
                <h2 className="m-0 text-[17px] font-semibold">Talk to Curefund</h2>
                <p className="m-0 text-[13px] text-[var(--muted)]">A live TrueForge session. Nothing is sent without your approval.</p>
              </div>
              <span className="chip chip-teal">TrueForge</span>
            </div>
            <div className="flex items-center gap-2 border-b border-[var(--line)] bg-[#f6f9ff] px-4 py-2 text-[13px] text-[var(--muted)]">
              <span>To start, type</span><code className="chip chip-teal" style={{ fontFamily: 'Inter' }}>Please help</code><span>and press Enter.</span>
            </div>
            <div className="chat-frame" key={chatKey}>
              <Chat agentName={state.agentName || 'curefund'} />
            </div>
          </section>
          <section aria-label="Money map" className="flex min-w-0 flex-col gap-5">
            {state.pendingApproval && <ApprovalPreview state={state} />}
            {plan && state.checked && <Reveal plan={plan} />}
            <MoneyMap state={state} />
            {state.applications.length > 0 && <Payouts apps={state.applications} scale={state.timeScale} tracked={state.schedules.length > 0} />}
            {plan && state.checked && <Keep state={state} />}
            <Activity events={state.events} />
          </section>
        </div>
      )}
      <Footer />
    </div>
  );
}

// The embedded TrueForge chat. Its config objects must keep their identity across renders (the SDK
// subscribes to them), and the 1.5 s state poll must never re-render it.
const SERVER = { type: 'trueforge', baseUrl: '/' } as const;
const THEME = {
  preset: 'claude', mode: 'light',
  brand: { mode: 'icon-title', name: 'Curefund', icon: '/icon.svg' },
  tokens: {
    primaryButtonBg: '#1F4FD8', primaryButtonHover: '#0F2F9C', primaryButtonText: '#FFFFFF', radius: '1rem', composerRadius: '1.25rem',
    topbarBg: '#FFFFFF', primaryBg: '#FFFFFF', secondaryBg: '#F4F7FD', sidebarBg: '#F4F7FD', cardBg: '#FFFFFF', border: '#E4EAF5',
    inputBoxBg: '#FFFFFF', inputBorder: '#DCE4F2', textPrimary: '#0E1A3A', textSecondary: '#5F6B85', focusRing: '#1F4FD8',
    userMessageBg: '#1F4FD8', userMessageText: '#FFFFFF', dropdownSelectedItemBg: '#EAF0FF', dropdownSelectedItemText: '#0A2A8F',
    fontFamily: "'Plus Jakarta Sans', Inter, system-ui, sans-serif",
  },
} as any;
const Chat = memo(function Chat({ agentName }: { agentName: string }) {
  const agentConfig = useMemo(() => ({ mode: 'SingleAgent', name: agentName }) as const, [agentName]);
  return <TrueForgeUI server={SERVER} layout="drawer" agentConfig={agentConfig} theme={THEME} className="h-full" />;
});

function Header() {
  return (
    <header className="topbar">
      <div className="flex items-center gap-3">
        <img src="/icon.svg" alt="" width={42} height={42} />
        <div>
          <div className="wordmark leading-none">curefund</div>
          <div className="mt-1 text-[13.5px] text-[var(--muted)]">Hospital deposit, paid on time</div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="trust">{TrustIcon.trace}Every rupee traced</span>
        <span className="trust">{TrustIcon.yes}Nothing sent without your yes</span>
        <span className="trust">{TrustIcon.forge}Runs on TrueForge</span>
        <span className="chip chip-grey" title="Banks, insurer, EPFO and the message outbox are simulated. No real money moves.">Demo · made-up family, mock banks</span>
      </div>
    </header>
  );
}

// ---- 1. The emergency --------------------------------------------------------------------------------
function CaseCard({ state, onLoad }: { state: State | null; onLoad: (b: object) => Promise<void> }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [typing, setTyping] = useState(false);
  const need = state?.parsed?.need;

  if (typing) return (
    <div className="ff-overlay" role="dialog" aria-modal="true" aria-label="Type in your family's money">
      <div className="mx-auto max-w-[1100px]">
        <FamilyForm onCancel={() => setTyping(false)} onDone={async csv => { await onLoad({ name: 'my-family', csv, docs: {} }); setTyping(false); window.scrollTo({ top: 0 }); }} />
      </div>
    </div>
  );

  const readFiles = async (files: FileList | File[]) => {
    const list = [...files];
    const isSheet = (f: File) => /\.(csv|xlsx)$/i.test(f.name);
    const csv = list.find(f => /^family\.(csv|xlsx)$/i.test(f.name)) ?? list.find(isSheet);
    if (!csv) { alert('Please include family.csv or family.xlsx (see the input card).'); return; }
    const docs: Record<string, string> = {};
    for (const f of list) if (f !== csv && !isSheet(f) && f.size < 200_000) { const t = await f.text(); docs[`docs/${f.name}`] = t; docs[f.name] = t; }
    const name = /^family\./i.test(csv.name) ? 'my-family' : csv.name.replace(/\.(csv|xlsx)$/i, '');
    if (/\.xlsx$/i.test(csv.name)) {
      const bytes = new Uint8Array(await csv.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      await onLoad({ name, xlsx: btoa(bin), docs });
    } else await onLoad({ name, csv: await csv.text(), docs });
  };

  if (need) {
    return (
      <section className="hero p-6 sm:p-8" aria-label="The emergency">
        <div className="relative z-10 flex flex-wrap items-start justify-between gap-6">
          <div>
            <div className="text-[22px] font-bold leading-tight">{need.patient ? `For ${need.patient}` : 'Hospital deposit'}</div>
            <div className="hero-label mt-1">The hospital needs this before treatment</div>
            <div className="hero-amount mt-4 text-[44px] sm:text-[56px]">{inr(need.amount)}</div>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="hero-pill">Within {need.deadlineHours} hours</span>
              <span className="hero-pill">{state!.parsed!.sources.length} money sources</span>
            </div>
          </div>
          <div className="flex max-w-[560px] flex-wrap justify-end gap-2">
            {SAMPLES.map(s => <button key={s.name} className="btn btn-glass" aria-pressed={state?.case === s.name} onClick={() => onLoad({ name: s.name })}>{s.title}</button>)}
            <button className="btn btn-glass" onClick={() => setTyping(true)}>Type in my family's money</button>
            <button className="btn btn-glass" onClick={() => fileRef.current?.click()}>Use my own file</button>
            <input ref={fileRef} type="file" multiple accept=".csv,.xlsx,.txt" hidden onChange={e => e.target.files && readFiles(e.target.files)} />
          </div>
        </div>
      </section>
    );
  }
  return (
    <section className="hero p-6 sm:p-10" aria-label="The emergency">
      <div className="relative z-10">
        <span className="hero-pill">Hospital emergency</span>
        <h1 className="m-0 mt-4 max-w-[820px] text-[30px] font-extrabold leading-[1.15] sm:text-[42px]">The hospital wants a deposit before treatment. Your family has the money, in six different places.</h1>
        <p className="mt-3 max-w-[700px] text-[17px] text-white/80">Curefund finds the cheapest money that reaches the hospital in time, from savings, insurance, deposits, gold, provident fund and cards. No loan apps. Nothing is sent without your yes.</p>
        {state?.parsed?.needProblem && <p className="mt-3 rounded-2xl bg-white/15 p-3">This file can't be planned: {state.parsed.needProblem}</p>}
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button className="btn btn-white px-6 py-3 text-[16px]" onClick={() => setTyping(true)}>Type in what your family has</button>
          <span className="text-[14.5px] text-white/75">two minutes, no spreadsheet · or try a family:</span>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {SAMPLES.map(s => (
            <button key={s.name} className="sample" onClick={() => onLoad({ name: s.name })}><b>{s.title}</b><span>{s.line}</span></button>
          ))}
        </div>
        <div
          className={`drop mt-4 ${drag ? 'drop-on' : ''}`}
          onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); readFiles(e.dataTransfer.files); }}
        >
          <div><p className="m-0 font-bold">Or drop your family.csv here, with any passbooks or receipts</p>
          <p className="m-0 text-[13.5px] text-white/75">The input card in the README shows the columns.</p></div>
          <button className="btn btn-glass" onClick={() => fileRef.current?.click()}>Choose files</button>
          <input ref={fileRef} type="file" multiple accept=".csv,.xlsx,.txt" hidden onChange={e => e.target.files && readFiles(e.target.files)} />
        </div>
      </div>
    </section>
  );
}

function Fact({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <div>
      <div className="text-[13px] font-medium uppercase tracking-wide text-[var(--muted)]">{label}</div>
      <div className={big ? 'money text-[26px]' : 'text-[18px] font-semibold'}>{value}</div>
    </div>
  );
}

// ---- Approval preview: what exactly the family is saying yes to (amounts from the server, not the model) --
function ApprovalPreview({ state }: { state: State }) {
  const { tool, args } = state.pendingApproval!;
  const plan = state.plan;
  let title = 'Curefund is waiting for your approval';
  let body: React.ReactNode = null;
  if (tool === 'submit_plan_applications' && plan) {
    title = `Approve sending ${plan.allocations.length} applications`;
    body = (
      <ul className="m-0 list-none space-y-1 p-0 text-[15px]">
        {plan.allocations.map((a, i) => <li key={i} className="flex justify-between gap-3"><span>{a.label} · {a.institution}</span><b className="money">{inr(a.amount)}</b></li>)}
      </ul>
    );
  } else if (tool === 'send_family_message' && state.message) {
    title = `Approve a message to ${args.to ?? 'a relative'}`;
    const lang = args.language === 'hi' ? 'hi' : 'en';
    body = <p className="m-0 whitespace-pre-wrap text-[15px]">{state.message[lang]}{args.language === 'both' ? '\n\n' + state.message.hi : ''}</p>;
  } else if (tool === 'track_payouts') {
    title = 'Approve an hourly payout check';
    body = <p className="m-0 text-[15px]">TrueForge will check every hour whether each payment has arrived and tell you if one is late. It stops by itself when everything is credited.</p>;
  }
  return (
    <div className="card tile-in border-2 border-[var(--amber)] p-5" role="alert">
      <span className="chip chip-amber">Needs your yes</span>
      <h2 className="mb-2 mt-2 text-[20px] font-bold">{title}</h2>
      {body}
      <p className="mb-0 mt-3 text-[14px] text-[var(--muted)]">Press <b>Approve once</b> in the chat to go ahead, or deny it. Nothing has been sent yet.</p>
    </div>
  );
}

// ---- 2. The reveal -------------------------------------------------------------------------------------
function Reveal({ plan }: { plan: Plan }) {
  const ok = plan.status === 'ok';
  return (
    <div className={`card tile-in p-6 ${ok ? 'border-[var(--teal)]' : 'border-[var(--amber)]'}`} role="status">
      <div className="flex flex-wrap items-center gap-2">
        <span className="chip chip-green">✓ Every figure checked against your file</span>
        {plan.loanAppCost !== null && <span className="chip chip-teal">No loan app</span>}
      </div>
      <h2 className="money mb-1 mt-3 text-[28px] leading-tight sm:text-[34px]">
        {ok ? `${inr(plan.coveredInTime)} reaches the hospital in time.` : `${inr(plan.coveredInTime)} reaches the hospital in time. ${inr(plan.shortfall)} is still missing.`}
      </h2>
      <p className="m-0 text-[18px] text-[var(--muted)]">
        {plan.loanAppCost !== null
          ? <>It costs your family <b className="text-[var(--ink)]">{inr(plan.familyCost)}</b> over {plan.horizonDays} days. The instant loan app would have cost <b className="text-[var(--ink)]">{inr(plan.loanAppCost)}</b>.</>
          : <>It costs your family <b className="text-[var(--ink)]">{inr(plan.familyCost)}</b> over {plan.horizonDays} days.</>}
      </p>
      {plan.shortfall > 0 && <p className="mb-0 mt-3 rounded-xl bg-[var(--amber-soft)] p-3 text-[15px] text-[var(--amber)]">{plan.warnings[0]}</p>}
      {plan.loanAppCost !== null && plan.loanAppCost > 0 && <CostBars family={plan.familyCost} app={plan.loanAppCost} />}
      {plan.allocations.length > 0 && (
        <div className="mt-5 border-t border-[var(--line)] pt-4">
          <h3 className="m-0 mb-1 text-[16px] font-semibold">Race to the hospital desk</h3>
          <RaceTimeline lines={plan.allocations} deadline={plan.deadlineHours} />
        </div>
      )}
    </div>
  );
}

function CostBars({ family, app }: { family: number; app: number }) {
  const w = Math.max(2, Math.round((100 * family) / app));
  return (
    <div className="mt-4 space-y-2" aria-label="Cost comparison">
      <div className="flex items-center gap-3 text-[14px]"><span className="w-28 shrink-0">Curefund plan</span><div className="h-3 rounded-full bg-[var(--green)]" style={{ width: `${w}%` }} /><b>{inr(family)}</b></div>
      <div className="flex items-center gap-3 text-[14px]"><span className="w-28 shrink-0">Loan app</span><div className="h-3 flex-1 rounded-full bg-[var(--red)] opacity-80" /><b>{inr(app)}</b></div>
    </div>
  );
}

// ---- 3. Money map: one tile per source, filling in as the agent checks each one -------------------------
function MoneyMap({ state }: { state: State }) {
  const plan = state.plan;
  const sources = state.parsed?.sources ?? [];
  const info = (id: string) => plan?.assessed.find(a => a.id === id) ?? state.assessed.find(a => a.id === id);
  const lines = (id: string) => plan?.allocations.filter(a => a.id === id) ?? [];
  const checkedCount = sources.filter(s => info(s.id)).length;
  return (
    <div className="card p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 text-[20px] font-bold">Your family's money</h2>
        <span className="text-[14px] text-[var(--muted)]">{plan ? (state.checked ? 'Plan verified' : 'Plan built, being checked…') : `${checkedCount} of ${sources.length} checked by the agent`}</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {sources.map(s => {
          const a = info(s.id);
          const used = lines(s.id);
          return (
            <article key={s.id} className={`tile rounded-2xl border p-4 ${a ? 'tile-in' : ''} ${a?.stop && a.stop.code !== 'NEVER_AUTO' ? 'border-[var(--red-soft)] bg-[#fff7f7]' : used.length ? 'border-[var(--teal)]' : 'border-[var(--line)]'}`}>
              <div className="flex items-start justify-between gap-2">
                <span className={`tile-icon ${a?.stop ? 'tile-icon-stop' : used.length ? 'tile-icon-used' : ''}`}><Icon type={s.type} /></span>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{LABEL[s.type] ?? s.type}</div>
                  <div className="truncate text-[14px] text-[var(--muted)]">{s.institution || '—'}{s.holder ? ` · ${s.holder}` : ''}</div>
                </div>
                <div className="text-right"><div className="font-semibold">{inr(s.amount)}</div><div className="text-[12px] text-[var(--muted)]">in the file</div></div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {!a && <span className="chip chip-grey pulse">Not checked yet</span>}
                {a?.stop && <span className={`chip ${a.stop.code === 'NEVER_AUTO' ? 'chip-grey' : 'chip-red'}`}>{STOP[a.stop.code] ?? a.stop.code}</span>}
                {a && !a.stop && !plan && <span className="chip chip-teal">{inr(a.available)} available</span>}
                {a && !a.stop && <span className="chip chip-grey">{a.hours === 0 ? 'reaches the desk now' : `${a.hours} h to the desk`} · {a.ratePct}% a year</span>}
                {plan && a && !a.stop && !used.length && <span className="chip chip-grey">Kept in reserve</span>}
                {used.map((u, i) => <span key={i} className={`chip ${ROLE[u.role].cls}`}>{inr(u.amount)} · {ROLE[u.role].text}</span>)}
              </div>
              {a?.stop && a.stop.code !== 'NEVER_AUTO' && <p className="mb-0 mt-2 text-[14px] text-[var(--muted)]">{a.stop.message}</p>}
              {a?.stop?.code === 'NEVER_AUTO' && plan?.loanAppCost != null && <p className="mb-0 mt-2 text-[14px] text-[var(--muted)]">Would have cost {inr(plan.loanAppCost)}. Curefund never borrows from a loan app.</p>}
              {used.length > 0 && <p className="mb-0 mt-2 text-[13px] text-[var(--muted)]">Cost {inr(used.reduce((x, u) => x + u.cost, 0))} · {used[0].ratePct}% a year · {used[0].cite}</p>}
              {a && !used.length && !a.stop && <p className="mb-0 mt-2 text-[13px] text-[var(--muted)]">{a.cite}</p>}
            </article>
          );
        })}
      </div>
      {(state.parsed?.problems.length ?? 0) > 0 && (
        <div className="mt-4 rounded-xl bg-[var(--amber-soft)] p-3 text-[14px] text-[var(--amber)]">
          <b>Rows we did not use as written:</b>
          <ul className="mb-0 mt-1 pl-5">{state.parsed!.problems.map(p => <li key={p.row + p.code}>{p.message}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

// ---- 4. Payouts (mock institutions; bank hours run DEMO_TIME_SCALE times faster) --------------------------
function Payouts({ apps, scale, tracked }: { apps: Application[]; scale: number; tracked: boolean }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return (
    <div className="card p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 text-[20px] font-bold">Applications sent</h2>
        <span className="text-[14px] text-[var(--muted)]">{tracked ? 'Hourly check scheduled in TrueForge' : 'Approved by you in TrueForge'}{scale > 1 ? ` · demo clock ×${scale}` : ''}</span>
      </div>
      <ul className="m-0 list-none space-y-2 p-0">
        {apps.map(a => {
          const left = Date.parse(a.dueAt) - now;
          const done = left <= 0;
          return (
            <li key={a.ref} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] px-3 py-2">
              <div className="min-w-0"><b>{inr(a.amount)}</b> · {a.label} <span className="text-[var(--muted)]">({a.institution})</span><div className="text-[12px] text-[var(--muted)]">Ref {a.ref}</div></div>
              {done ? <span className="chip chip-green">✓ Credited</span> : <span className="chip chip-amber">Arrives in {fmt(left)}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
const fmt = (ms: number) => { const s = Math.ceil(ms / 1000); return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`; };

// ---- 5. Keep: desk sheet and the family message ---------------------------------------------------------
function Keep({ state }: { state: State }) {
  const [lang, setLang] = useState<'en' | 'hi'>('en');
  const sent = state.outbox[state.outbox.length - 1];
  return (
    <div className="grid gap-5">
      <div className="card print-area p-5">
        <div className="no-print mb-2 flex items-center justify-between">
          <h2 className="m-0 text-[20px] font-bold">For the hospital desk</h2>
          <button className="btn" onClick={() => window.print()}>Print</button>
        </div>
        <div className="sheet"><Markdown text={state.deskSheet ?? ''} /></div>
      </div>
      <div className="card p-5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-[20px] font-bold">Message for family</h2>
          <div role="tablist" className="flex gap-1">
            <button role="tab" className="tab" aria-selected={lang === 'en'} onClick={() => setLang('en')}>English</button>
            <button role="tab" className="tab" aria-selected={lang === 'hi'} onClick={() => setLang('hi')}>हिंदी</button>
          </div>
        </div>
        <p className="m-0 whitespace-pre-wrap rounded-xl bg-[var(--bg)] p-4 text-[16px]">{state.message?.[lang]}</p>
        <p className="mb-0 mt-3 text-[14px]">
          {sent ? <span className="chip chip-green">✓ Sent to {sent.to} after your approval</span> : <span className="text-[var(--muted)]">Ask Curefund to tell a relative. It will ask for your approval first.</span>}
        </p>
      </div>
    </div>
  );
}

function Activity({ events }: { events: State['events'] }) {
  const shown = useMemo(() => events.filter(e => e.kind !== 'case').slice(-6).reverse(), [events]);
  if (!shown.length) return null;
  return (
    <details className="card p-5">
      <summary className="cursor-pointer font-semibold">What happened (audit trail)</summary>
      <ul className="mb-0 mt-3 list-none space-y-1 p-0 text-[14px] text-[var(--muted)]">
        {shown.map((e, i) => <li key={i}><span className="tabular-nums">{new Date(e.at).toLocaleTimeString()}</span> · {e.text}</li>)}
      </ul>
    </details>
  );
}

function Footer() {
  return (
    <footer className="mt-10 text-center text-[13px] text-[var(--muted)]">
      Curefund plans with your family's own money and never moves it without your approval. Banks, insurer, EPFO and messages are simulated in this demo.
      Rules and their sources: <a className="text-[var(--teal)]" href="https://github.com/hannielvinu/CureFund/blob/main/RUBRIC.md">RUBRIC.md</a>.
    </footer>
  );
}
