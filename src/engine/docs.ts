// Cross-checks a money source against its supporting document (optional). Documents are simple
// "Label: value" text, as printed on passbooks, receipts and policy schedules. If the document
// disagrees with family.csv, the source is not used until the family confirms which is right.
import { SourceRow, isoDate } from './parse';
import { parseAmount } from './parse';

export interface DocCheck {
  id: string;
  docRef: string;
  status: 'match' | 'mismatch' | 'no_document' | 'unreadable';
  checks: { field: string; csv: string; doc: string; line: number; ok: boolean }[];
  message: string;
  /** Values the document states that replace a built-in rule (RUBRIC section 5b), each with its line. */
  overrides: Override[];
  /** Set when an override value is unreadable or the document states it twice with different values: stop and ask. */
  unclear: string | null;
}

export interface Override { field: 'share' | 'rate' | 'hours' | 'claim'; value: number | string; line: number; text: string }

/** RUBRIC section 5b: labels whose value replaces the rule. Percent 1-100, rate 0-100, time in hours or days. */
const OVERRIDE_KEYS: { field: Override['field']; re: RegExp; types: string[] }[] = [
  { field: 'share', re: /^(loan to value|ltv|loan limit)\b/i, types: ['fd', 'gold', 'policy_loan'] },
  { field: 'rate', re: /^(loan rate|interest rate)\b/i, types: ['fd', 'gold', 'policy_loan', 'credit_card', 'pf'] },
  { field: 'hours', re: /^(payout time|time to money|settlement time|disbursal time)\b/i, types: ['health_insurance', 'fd', 'gold', 'policy_loan', 'pf'] },
  { field: 'claim', re: /^(claim type)\b/i, types: ['health_insurance'] },
];

function readOverride(field: Override['field'], raw: string): number | string | null {
  const v = raw.trim().toLowerCase();
  if (field === 'claim') return /reimburs/.test(v) ? 'reimbursement' : /cashless/.test(v) ? 'cashless' : null;
  if (field === 'hours') {
    const m = v.match(/^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|d|days?)$/);
    if (!m) return null;
    return Number(m[1]) * (m[2].startsWith('d') ? 24 : 1);
  }
  const m = v.match(/^(\d+(?:\.\d+)?)\s*%?(\s*(p\.?a\.?|a year|per year))?$/);
  if (!m) return null;
  const n = Number(m[1]);
  if (field === 'share') return n > 0 && n <= 100 ? n / 100 : null;
  return n >= 0 && n <= 100 ? n : null;
}

export const AMOUNT_KEYS: Record<string, RegExp> = {
  savings: /^(balance|available balance)\b/i,
  health_insurance: /^(sum insured remaining|remaining sum insured|sum insured)\b/i,
  fd: /^(principal|deposit amount|amount)\b/i,
  gold: /^(gold value|market value|value)\b/i,
  policy_loan: /^(surrender value)\b/i,
  pf: /^(withdrawable|amount withdrawable|withdrawable for medical treatment)\b/i,
  credit_card: /^(available credit limit|available limit)\b/i,
  loan_app: /^(offer|loan offer|amount)\b/i,
};

export function checkDocument(src: SourceRow, docText: string | undefined): DocCheck {
  const base = { id: src.id, docRef: src.docRef };
  if (!src.docRef) return { ...base, overrides: [], unclear: null, status: 'no_document', checks: [], message: 'No document referenced; family.csv is used as stated.' };
  if (docText === undefined) return { ...base, overrides: [], unclear: null, status: 'no_document', checks: [], message: `${src.docRef} was not provided; family.csv is used as stated.` };
  const lines = docText.replace(/\r/g, '').split('\n');
  const checks: DocCheck['checks'] = [];
  const find = (re: RegExp) => {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*([^:]+):\s*(.+?)\s*$/);
      if (m && re.test(m[1].trim())) return { value: m[2], line: i + 1 };
    }
    return null;
  };
  const overrides: Override[] = [];
  let unclear: string | null = null;
  for (const k of OVERRIDE_KEYS) {
    if (!k.types.includes(src.type)) continue;
    const seen: Override[] = [];
    lines.forEach((l, i) => {
      const m = l.match(/^\s*([^:]+):\s*(.+?)\s*$/);
      if (!m || !k.re.test(m[1].trim())) return;
      const value = readOverride(k.field, m[2]);
      if (value === null) { unclear = unclear ?? `${src.docRef} line ${i + 1} ("${l.trim()}") cannot be read as a ${k.field === 'hours' ? 'time in hours or days' : k.field === 'claim' ? 'claim type' : 'percentage'}. Not used until the family confirms the value.`; return; }
      seen.push({ field: k.field, value, line: i + 1, text: l.trim() });
    });
    if (seen.some(o => o.value !== seen[0].value)) unclear = unclear ?? `${src.docRef} states ${k.field === 'share' ? 'the loan-to-value' : k.field} twice with different values (lines ${seen.map(o => o.line).join(' and ')}). Not used until the family confirms which is right.`;
    else if (seen.length) overrides.push(seen[0]);
  }
  const amt = find(AMOUNT_KEYS[src.type]);
  if (amt) {
    const v = parseAmount(amt.value);
    checks.push({ field: 'amount', csv: String(src.amount), doc: amt.value, line: amt.line, ok: v === src.amount });
  }
  if (src.type === 'fd') {
    const lien = find(/^lien( marked)?\b/i);
    if (lien) checks.push({ field: 'lien', csv: src.lien ? 'yes' : 'no', doc: lien.value, line: lien.line, ok: /^(yes|y|true)$/i.test(lien.value.trim()) === src.lien });
  }
  if (src.type === 'health_insurance') {
    const start = find(/^policy start\b/i);
    if (start) checks.push({ field: 'cover_start', csv: src.coverStart, doc: start.value, line: start.line, ok: (isoDate(start.value) || start.value.trim()) === src.coverStart });
    const wait = find(/waiting period/i);
    if (wait) checks.push({ field: 'waiting_days', csv: String(src.waitingDays), doc: wait.value, line: wait.line, ok: Number(wait.value) === src.waitingDays });
  }
  const extra = { overrides, unclear };
  if (!checks.length && (overrides.length || unclear)) return { ...base, ...extra, status: 'match', checks, message: `${src.docRef}: ${overrides.map(o => `${o.text} (line ${o.line})`).join(', ') || 'see below'}.` };
  if (!checks.length) return { ...base, ...extra, status: 'unreadable', checks, message: `${src.docRef} has no field Curefund can compare; family.csv is used as stated.` };
  const bad = checks.filter(c => !c.ok);
  if (bad.length) {
    return { ...base, ...extra, status: 'mismatch', checks, message: `${src.docRef} disagrees with family.csv on ${bad.map(b => `${b.field} (file: ${b.csv}, document line ${b.line}: ${b.doc})`).join(', ')}. Not used until the family confirms.` };
  }
  return { ...base, ...extra, status: 'match', checks, message: `${src.docRef} matches family.csv (${checks.map(c => `${c.field} line ${c.line}`).join(', ')}).` };
}
