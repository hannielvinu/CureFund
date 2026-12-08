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
}

const AMOUNT_KEYS: Record<string, RegExp> = {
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
  if (!src.docRef) return { ...base, status: 'no_document', checks: [], message: 'No document referenced; family.csv is used as stated.' };
  if (docText === undefined) return { ...base, status: 'no_document', checks: [], message: `${src.docRef} was not provided; family.csv is used as stated.` };
  const lines = docText.replace(/\r/g, '').split('\n');
  const checks: DocCheck['checks'] = [];
  const find = (re: RegExp) => {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*([^:]+):\s*(.+?)\s*$/);
      if (m && re.test(m[1].trim())) return { value: m[2], line: i + 1 };
    }
    return null;
  };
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
  if (!checks.length) return { ...base, status: 'unreadable', checks, message: `${src.docRef} has no field Curefund can compare; family.csv is used as stated.` };
  const bad = checks.filter(c => !c.ok);
  if (bad.length) {
    return { ...base, status: 'mismatch', checks, message: `${src.docRef} disagrees with family.csv on ${bad.map(b => `${b.field} (file: ${b.csv}, document line ${b.line}: ${b.doc})`).join(', ')}. Not used until the family confirms.` };
  }
  return { ...base, status: 'match', checks, message: `${src.docRef} matches family.csv (${checks.map(c => `${c.field} line ${c.line}`).join(', ')}).` };
}
