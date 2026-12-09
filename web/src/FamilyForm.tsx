// "Type it in": for a family that has no spreadsheet. Writes family.csv (same parser, same checks as an upload).
import { useState, type ReactNode, type ChangeEvent } from 'react';
import { FORM_KINDS, familyCsvFromForm, type FormNeed, type FormSource, type FormType } from '../../src/engine/form';
import { Icon } from './visuals';

const today = () => new Date().toISOString().slice(0, 10);

function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return <label className={`ff-field ${wide ? 'sm:col-span-2' : ''}`}><span>{label}</span>{children}</label>;
}

export function FamilyForm({ onDone, onCancel }: { onDone: (csv: string) => Promise<void>; onCancel: () => void }) {
  const [need, setNeed] = useState<FormNeed>({ patient: '', hospital: '', amount: '', hours: '', admission: today() });
  const [sources, setSources] = useState<FormSource[]>([]);
  const [busy, setBusy] = useState(false);
  const setN = (k: keyof FormNeed) => (e: ChangeEvent<HTMLInputElement>) => setNeed({ ...need, [k]: e.target.value });
  const add = (type: FormType) => {
    const k = FORM_KINDS.find(x => x.type === type)!;
    setSources([...sources, { type, holder: '', institution: type === 'pf' ? 'EPFO' : '', amount: '', ratePct: k.rate?.value ?? '', pledged: false, coverStart: '', waitingDays: '30' }]);
  };
  const set = (i: number, patch: Partial<FormSource>) => setSources(sources.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const remove = (i: number) => setSources(sources.filter((_, j) => j !== i));

  const missing = [
    !need.amount.trim() && 'the deposit',
    !need.hours.trim() && 'how many hours',
    !sources.length && 'at least one money source',
    sources.some(s => !s.amount.trim()) && 'an amount for every source',
  ].filter(Boolean) as string[];
  const csv = () => familyCsvFromForm(need, sources);
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv()], { type: 'text/csv' }));
    a.download = 'family.csv'; a.click(); URL.revokeObjectURL(a.href);
  };

  return (
    <section className="card p-6 sm:p-8" aria-label="Tell Curefund what your family has">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="m-0 text-[26px] font-bold leading-tight sm:text-[32px]">Tell us what your family has</h1>
          <p className="m-0 mt-1 text-[16px] text-[var(--muted)]">Two minutes. Amounts can be written as 3,00,000, 3 lakh or 300000. Nothing is sent anywhere without your yes.</p>
        </div>
        <button className="btn" onClick={onCancel}>Back</button>
      </div>

      <h2 className="ff-h"><span className="ff-n">1</span>The hospital</h2>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Deposit the hospital wants (₹)"><input inputMode="decimal" placeholder="3,00,000" value={need.amount} onChange={setN('amount')} required /></Field>
        <Field label="Needed within (hours)"><input inputMode="numeric" placeholder="10" value={need.hours} onChange={setN('hours')} required /></Field>
        <Field label="Patient"><input placeholder="Name" value={need.patient} onChange={setN('patient')} /></Field>
        <Field label="Admission date"><input type="date" value={need.admission} onChange={setN('admission')} /></Field>
      </div>

      <h2 className="ff-h"><span className="ff-n">2</span>Where the family's money is</h2>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Add a money source">
        {FORM_KINDS.map(k => (
          <button key={k.type} className="btn ff-add" onClick={() => add(k.type)}><Icon type={k.type} size={18} />{k.label}</button>
        ))}
      </div>
      {!sources.length && <p className="mt-3 text-[14px] text-[var(--muted)]">Tap each kind of money the family has. Add the loan app too if one is offering money: Curefund shows what it would cost.</p>}

      <div className="mt-4 grid gap-3">
        {sources.map((s, i) => {
          const k = FORM_KINDS.find(x => x.type === s.type)!;
          return (
            <div key={i} className={`ff-row ${s.type === 'loan_app' ? 'ff-row-warn' : ''}`}>
              <div className="ff-row-head">
                <span className="tile-icon tile-icon-used"><Icon type={s.type} size={20} /></span>
                <b>{k.label}</b>
                <button className="ff-x" aria-label={`Remove ${k.label}`} onClick={() => remove(i)}>Remove</button>
              </div>
              <div className="grid gap-3 sm:grid-cols-4">
                <Field label={`${k.amountLabel} (₹)`}><input inputMode="decimal" value={s.amount} onChange={e => set(i, { amount: e.target.value })} /></Field>
                <Field label="Whose"><input placeholder="Name" value={s.holder} onChange={e => set(i, { holder: e.target.value })} /></Field>
                <Field label={k.place}><input value={s.institution} onChange={e => set(i, { institution: e.target.value })} /></Field>
                {k.rate && <Field label={k.rate.label}><input inputMode="decimal" value={s.ratePct} onChange={e => set(i, { ratePct: e.target.value })} /></Field>}
                {s.type === 'fd' && (
                  <label className="ff-check sm:col-span-2"><input type="checkbox" checked={!!s.pledged} onChange={e => set(i, { pledged: e.target.checked })} />Already pledged for another loan</label>
                )}
                {s.type === 'health_insurance' && <>
                  <Field label="Policy start date"><input type="date" value={s.coverStart} onChange={e => set(i, { coverStart: e.target.value })} /></Field>
                  <Field label="Waiting period (days)"><input inputMode="numeric" value={s.waitingDays} onChange={e => set(i, { waitingDays: e.target.value })} /></Field>
                </>}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button className="btn btn-primary" disabled={!!missing.length || busy} onClick={async () => { setBusy(true); try { await onDone(csv()); } finally { setBusy(false); } }}>
          {busy ? 'Reading…' : 'Make the plan'}
        </button>
        <button className="btn" disabled={!!missing.length} onClick={download}>Save as family.csv</button>
        {!!missing.length && <span className="text-[14px] text-[var(--muted)]">Still needed: {missing.join(', ')}.</span>}
      </div>
    </section>
  );
}
