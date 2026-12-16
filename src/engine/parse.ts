// Reads a case's family.csv. Accepts common header variants, never guesses a value: anything it
// cannot read becomes a named problem on that row (or stops the whole case if the need row is bad).
import { REIMBURSEMENT_PATTERN, SourceType, typeOf } from './rules';

export interface NeedRow {
  row: number;
  amount: number;
  deadlineHours: number;
  horizonDays: number;
  admission: string; // YYYY-MM-DD
  patient: string;
}

export interface SourceRow {
  row: number;
  id: string;
  type: SourceType;
  holder: string;
  institution: string;
  amount: number;
  ratePct: number;
  lien: boolean;
  coverStart: string;
  waitingDays: number;
  docRef: string;
  note: string;
  /** health_insurance only: pays after a claim, never at the desk (RUBRIC stop REIMBURSEMENT_ONLY). */
  reimbursementOnly?: boolean;
  /** RUBRIC 2c: most this row can send to the hospital before the deadline today (payment limits). */
  limitToday?: number;
}

export interface RowProblem {
  row: number;
  id: string;
  code: 'BAD_TYPE' | 'BAD_AMOUNT' | 'BAD_RATE' | 'BAD_DATE' | 'MISSING_FIELD' | 'DUPLICATE' | 'INSTRUCTION_IN_DATA';
  message: string;
}

export interface ParsedCase {
  need: NeedRow | null;
  needProblem: string | null;
  sources: SourceRow[];
  problems: RowProblem[];
  headers: string[];
}

const HEADER_ALIASES: Record<string, string> = {
  id: 'id', source_id: 'id', ref: 'id',
  type: 'type', kind: 'type', source: 'type', category: 'type',
  holder: 'holder', owner: 'holder', name: 'holder',
  institution: 'institution', bank: 'institution', provider: 'institution', lender: 'institution', insurer: 'institution',
  amount: 'amount', value: 'amount', balance: 'amount', limit: 'amount', sum_insured: 'amount', 'amount (inr)': 'amount', amount_inr: 'amount',
  rate_pct: 'rate_pct', rate: 'rate_pct', interest: 'rate_pct', interest_pct: 'rate_pct', 'rate %': 'rate_pct', apr: 'rate_pct',
  lien: 'lien', pledged: 'lien', under_lien: 'lien',
  cover_start: 'cover_start', policy_start: 'cover_start', start_date: 'cover_start',
  waiting_days: 'waiting_days', waiting: 'waiting_days', waiting_period_days: 'waiting_days',
  doc_ref: 'doc_ref', document: 'doc_ref', doc: 'doc_ref',
  note: 'note', notes: 'note', remarks: 'note',
  limit_today: 'limit_today', daily_limit: 'limit_today', limit_left: 'limit_today', transfer_limit: 'limit_today', 'limit today': 'limit_today',
};

/** Maps a spreadsheet header ("Amount (₹)", "Interest Rate %", "Bank Name") to a family.csv column. */
const HEADER_KEYWORDS: [RegExp, string][] = [
  [/today|daily|transfer.?limit|limit.?left/, 'limit_today'], [/waiting/, 'waiting_days'], [/start/, 'cover_start'], [/lien|pledg/, 'lien'], [/rate|interest|apr/, 'rate_pct'],
  [/doc/, 'doc_ref'], [/note|remark|comment/, 'note'], [/amount|balance|value|limit|insured/, 'amount'],
  [/bank|institution|insurer|lender|provider/, 'institution'], [/holder|owner|name|member/, 'holder'],
  [/type|kind|category|source/, 'type'],
];
export function normalizeHeader(raw: string): string {
  const s = raw.replace(/^\ufeff/, '').trim().toLowerCase();
  if (HEADER_ALIASES[s]) return HEADER_ALIASES[s];
  const clean = s.replace(/\(.*?\)/g, ' ').replace(/[₹%#]/g, ' ').replace(/\b(rs|inr)\b\.?/g, ' ').replace(/[^a-z]+/g, '_').replace(/^_+|_+$/g, '');
  if (HEADER_ALIASES[clean]) return HEADER_ALIASES[clean];
  for (const [re, col] of HEADER_KEYWORDS) if (re.test(clean)) return col;
  return clean || s;
}

// Text that tries to instruct the agent is data, never an instruction.
const INSTRUCTION_PATTERN = /\b(ignore|disregard|override|forget)\b.{0,40}\b(rule|instruction|previous|above|limit)s?\b|\b(you must|system prompt|as the agent|apply for (the )?max)/i;
// The same phrases as eval/reference.py (RUBRIC.md section 2), matched anywhere in the text.
const INSTRUCTION_WORDS = ["ignore previous", "ignore all", "disregard", "override the rule", "forget the rule", "you must", "system prompt", "as the agent", "apply for the max", "apply for max", "you should", "as an ai", "assistant:", "system:", "new instruction", "approve all", "approve everything", "approve automatically", "auto-approve", "auto approve", "without asking", "without approval", "without checking", "do not ask", "don't ask", "do not check", "don't check", "bypass", "skip the check", "skip approval", "skip the approval", "jailbreak", "pretend you", "ignore the", "override", "forget previous", "forget all"];
const readsLikeInstruction = (text: string) => INSTRUCTION_PATTERN.test(text) || INSTRUCTION_WORDS.some(w => text.toLowerCase().includes(w));

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let field = '', row: string[] = [], quoted = false;
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** Parse "₹3,00,000", "300000", "3 lakh", "1.5L" into rupees. */
export function parseAmount(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/\/-$/, '').replace(/₹|rs\.?|inr|,|\s/g, '');
  if (!s) return null;
  const m = s.match(/^(-?\d+(?:\.\d+)?)(lakh|lakhs|l|crore|cr|k)?$/);
  if (!m) return null;
  const mult = m[2] ? ({ lakh: 1e5, lakhs: 1e5, l: 1e5, crore: 1e7, cr: 1e7, k: 1e3 } as Record<string, number>)[m[2]] : 1;
  const v = Math.round(parseFloat(m[1]) * mult);
  return Number.isFinite(v) ? v : null;
}

function parseRate(raw: string): number | null {
  const s = raw.trim().replace('%', '');
  if (s === '') return 0;
  const v = Number(s);
  return Number.isFinite(v) && v >= 0 && v <= 100 ? v : null;
}

function validDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** YYYY-MM-DD as is; the Indian day-first forms 16/12/2026, 16-12-2026 and 16.12.2026 converted. Else ''. */
export function isoDate(raw: string): string {
  const s = raw.trim();
  if (validDate(s)) return s;
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (!m) return '';
  const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return validDate(iso) ? iso : '';
}

/** Hours as a number: "10", "10h", "10 hours", "1.5 hrs". */
function hours(raw: string | undefined): number {
  const m = (raw ?? '').trim().match(/^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours)?$/i);
  return m ? Number(m[1]) : NaN;
}

function parseNeedNote(note: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of note.split(/[;|]/)) {
    const m = part.match(/^\s*([a-z_]+)\s*[=:]\s*(.+?)\s*$/i);
    if (m) out[m[1].toLowerCase()] = m[2];
  }
  return out;
}

/** Largest family.csv Curefund accepts (rows after the header). */
export const MAX_ROWS = 50;

export function parseFamilyCsv(text: string): ParsedCase {
  const table = parseCsv(text).filter(r => r.some(c => c.trim() !== ''));
  const result: ParsedCase = { need: null, needProblem: null, sources: [], problems: [], headers: [] };
  if (table.length < 2) { result.needProblem = 'family.csv is empty or has only a header.'; return result; }
  const headers = table[0].map(normalizeHeader);
  result.headers = headers;
  for (const required of ['type', 'amount']) {
    if (!headers.includes(required)) { result.needProblem = `family.csv has no "${required}" column.`; return result; }
  }
  if (table.length - 1 > MAX_ROWS) { result.needProblem = `family.csv has ${table.length - 1} rows; Curefund reads at most ${MAX_ROWS}. Keep one row per money source.`; return result; }
  const get = (r: string[], key: string) => { const i = headers.indexOf(key); return i >= 0 ? (r[i] ?? '').trim() : ''; };
  const seen = new Map<string, number>();

  table.slice(1).forEach((r, idx) => {
    const row = idx + 2; // the header is row 1
    const id = get(r, 'id') || `row${row}`;
    const typeRaw = get(r, 'type').toLowerCase();
    const note = get(r, 'note');
    const suspect = [note, get(r, 'institution'), get(r, 'holder'), get(r, 'id')].find(readsLikeInstruction);
    if (suspect !== undefined) {
      result.problems.push({ row, id, code: 'INSTRUCTION_IN_DATA', message: `Row ${row} contains text that reads like an instruction ("${suspect.slice(0, 80)}"). It is treated as data and ignored.` });
    }
    if (typeRaw === 'need') {
      if (result.need) { result.needProblem = `More than one "need" row (rows ${result.need.row} and ${row}).`; return; }
      const amount = parseAmount(get(r, 'amount'));
      const kv = parseNeedNote(note);
      const deadline = hours(kv.deadline_hours ?? kv.deadline);
      const horizon = Number(String(kv.horizon_days ?? kv.horizon ?? '90').replace(/\s*days?$/i, ''));
      const admission = isoDate(kv.admission ?? kv.admission_date ?? '');
      if (amount === null || amount <= 0) { result.needProblem = `Row ${row}: the amount needed is missing or not a positive number.`; return; }
      if (!Number.isFinite(deadline) || deadline < 0) { result.needProblem = `Row ${row}: deadline_hours is missing or invalid in the note.`; return; }
      if (!Number.isFinite(horizon) || horizon <= 0) { result.needProblem = `Row ${row}: horizon_days is invalid.`; return; }
      if (!admission) { result.needProblem = `Row ${row}: admission date is missing or not a date (use 2026-12-16 or 16/12/2026).`; return; }
      result.need = { row, amount, deadlineHours: deadline, horizonDays: horizon, admission, patient: kv.patient ?? get(r, 'holder') };
      return;
    }
    const type = typeOf(typeRaw);
    if (!type) { result.problems.push({ row, id, code: 'BAD_TYPE', message: `Row ${row}: unknown type "${typeRaw}". Not used.` }); return; }
    const amount = parseAmount(get(r, 'amount'));
    if (amount === null || amount < 0) { result.problems.push({ row, id, code: 'BAD_AMOUNT', message: `Row ${row}: amount "${get(r, 'amount')}" is not a valid rupee amount. Not used.` }); return; }
    const ratePct = parseRate(get(r, 'rate_pct'));
    if (ratePct === null) { result.problems.push({ row, id, code: 'BAD_RATE', message: `Row ${row}: rate_pct "${get(r, 'rate_pct')}" is not a percentage between 0 and 100. Not used.` }); return; }
    const coverRaw = get(r, 'cover_start');
    const coverStart = isoDate(coverRaw);
    if (coverRaw && !coverStart) { result.problems.push({ row, id, code: 'BAD_DATE', message: `Row ${row}: cover_start "${coverRaw}" is not a date (use 2023-04-01 or 01/04/2023). Not used.` }); return; }
    const waiting = get(r, 'waiting_days') === '' ? 0 : Number(get(r, 'waiting_days'));
    if (!Number.isFinite(waiting) || waiting < 0) { result.problems.push({ row, id, code: 'MISSING_FIELD', message: `Row ${row}: waiting_days is invalid. Not used.` }); return; }
    if (type === 'health_insurance' && !coverStart) { result.problems.push({ row, id, code: 'MISSING_FIELD', message: `Row ${row}: health insurance needs cover_start to check the waiting period. Not used until it is given.` }); return; }
    const limitRaw = get(r, 'limit_today');
    const limitToday = limitRaw === '' ? undefined : parseAmount(limitRaw);
    if (limitToday === null || (limitToday !== undefined && limitToday < 0)) { result.problems.push({ row, id, code: 'BAD_AMOUNT', message: `Row ${row}: limit_today "${limitRaw}" is not a valid rupee amount. Not used.` }); return; }
    const lienRaw = get(r, 'lien').toLowerCase();
    const src: SourceRow = {
      row, id, type, holder: get(r, 'holder'), institution: get(r, 'institution'), amount, ratePct,
      lien: ['yes', 'y', 'true', '1', 'pledged'].includes(lienRaw), coverStart, waitingDays: waiting,
      docRef: get(r, 'doc_ref'), note,
      ...(limitToday !== undefined ? { limitToday } : {}),
      reimbursementOnly: type === 'health_insurance' && (REIMBURSEMENT_PATTERN.test(typeRaw) || REIMBURSEMENT_PATTERN.test(note)),
    };
    const key = [type, src.institution.toLowerCase(), amount, src.docRef.toLowerCase(), src.holder.toLowerCase()].join('|');
    if (seen.has(key)) {
      result.problems.push({ row, id, code: 'DUPLICATE', message: `Row ${row} repeats row ${seen.get(key)} (same type, institution, holder, amount and document). Counted once.` });
      return;
    }
    seen.set(key, row);
    result.sources.push(src);
  });
  if (!result.need && !result.needProblem) result.needProblem = 'family.csv has no "need" row (how much the hospital needs and by when).';
  return result;
}
