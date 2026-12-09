// Turns the "type it in" form in the web app into a family.csv, so a family that has no spreadsheet can
// still get a plan. The file it writes goes through exactly the same parser and checks as an uploaded one.
// No imports: the web app bundles this file as is.

export type FormType = 'savings' | 'health_insurance' | 'fd' | 'gold' | 'credit_card' | 'pf' | 'policy_loan' | 'loan_app';

export interface FormKind { type: FormType; label: string; amountLabel: string; rate?: { label: string; value: string }; place: string }

/** The choices shown to the family, in everyday words, with typical yearly rates they can change. */
export const FORM_KINDS: FormKind[] = [
  { type: 'savings', label: 'Savings account', amountLabel: 'Balance', place: 'Bank' },
  { type: 'health_insurance', label: 'Health insurance', amountLabel: 'Sum insured', place: 'Insurer' },
  { type: 'fd', label: 'Fixed deposit', amountLabel: 'Deposit amount', rate: { label: 'FD rate % a year', value: '7' }, place: 'Bank' },
  { type: 'gold', label: 'Gold', amountLabel: 'Value of the gold', rate: { label: 'Gold-loan rate % a year', value: '10.5' }, place: 'Gold-loan company or bank' },
  { type: 'pf', label: 'Provident fund (EPF)', amountLabel: 'Amount you can withdraw', rate: { label: 'PF interest % a year', value: '8.25' }, place: 'EPFO' },
  { type: 'credit_card', label: 'Credit card', amountLabel: 'Available limit', rate: { label: 'Card interest % a year', value: '42' }, place: 'Card issuer' },
  { type: 'policy_loan', label: 'Life insurance policy', amountLabel: 'Surrender value', rate: { label: 'Policy-loan rate % a year', value: '9' }, place: 'Insurer' },
  { type: 'loan_app', label: 'Loan app offer', amountLabel: 'Amount offered', rate: { label: 'Interest % a year', value: '36' }, place: 'App name' },
];

export interface FormNeed { patient: string; hospital: string; amount: string; hours: string; admission: string }
export interface FormSource { type: FormType; holder: string; institution: string; amount: string; ratePct: string; pledged?: boolean; coverStart?: string; waitingDays?: string }

const HEADER = ['id', 'type', 'holder', 'institution', 'amount', 'rate_pct', 'lien', 'cover_start', 'waiting_days', 'doc_ref', 'note'];
const PREFIX: Record<FormType, string> = { savings: 'S', health_insurance: 'H', fd: 'F', gold: 'G', credit_card: 'C', pf: 'P', policy_loan: 'L', loan_app: 'A' };

/** One CSV field: quoted when it holds a comma, quote or line break. */
export function csvField(v: string): string {
  const s = v.replace(/\r?\n/g, ' ').trim();
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// The need row's note is "key=value; key=value", so a name must not carry ";" or "=".
const noteValue = (v: string) => v.replace(/[;=\r\n]/g, ' ').replace(/\s+/g, ' ').trim();

/** Builds family.csv from the form. Values are passed through as typed; the parser judges them. */
export function familyCsvFromForm(need: FormNeed, sources: FormSource[]): string {
  const note = [`deadline_hours=${noteValue(need.hours)}`, `admission=${noteValue(need.admission)}`, need.patient.trim() && `patient=${noteValue(need.patient)}`].filter(Boolean).join('; ');
  const rows = [HEADER, ['N1', 'need', need.patient, need.hospital, need.amount, '', '', '', '', '', note]];
  const count: Partial<Record<FormType, number>> = {};
  for (const s of sources) {
    count[s.type] = (count[s.type] ?? 0) + 1;
    rows.push([
      `${PREFIX[s.type]}${count[s.type]}`, s.type, s.holder, s.institution, s.amount,
      s.type === 'savings' || s.type === 'health_insurance' ? '0' : s.ratePct,
      s.type === 'fd' ? (s.pledged ? 'yes' : 'no') : '',
      s.type === 'health_insurance' ? s.coverStart ?? '' : '',
      s.type === 'health_insurance' ? s.waitingDays ?? '' : '',
      '', '',
    ]);
  }
  return rows.map(r => r.map(csvField).join(',')).join('\n') + '\n';
}
