// Papers read by the phone camera. The photo goes to the "curefund-reader" agent in TrueForge (so the
// model call is in TrueForge, like every other). The model only copies each printed line exactly and
// says where it is on the photo (record_paper). Curefund's own code then takes the numbers out of
// those lines with the same parser and document rules as an uploaded case, and the family confirms
// them before they are used. The copied lines become the paper's document, so every figure in the
// plan cites "docs/<paper>.txt line N", and that line's box lights up on the photo (proof you can see).
import * as crypto from 'node:crypto';
import { Store } from './store';
import { AMOUNT_KEYS, parseAmount, isoDate, SourceType } from '../engine';

export interface PaperLine { text: string; box: [number, number, number, number] | null }
export interface Paper {
  id: string; createdAt: string; status: 'reading' | 'read' | 'failed'; error: string | null;
  kind: SourceType | null; holder: string; institution: string; lines: PaperLine[];
  fields: { label: string; value: string; line: number }[]; row: Record<string, string> | null; confirmed: boolean;
}

/** Photos stay in memory only (never written to disk or logs) and are dropped on reset or restart. */
const photos = new Map<string, string>();
export const photoOf = (id: string) => photos.get(id) ?? null;

const KIND_WORDS: [RegExp, SourceType][] = [
  [/passbook|savings|bank account|statement/i, 'savings'], [/insur|mediclaim|health|cashless|tpa/i, 'health_insurance'],
  [/fixed deposit|\bfd\b|term deposit/i, 'fd'], [/gold/i, 'gold'], [/provident|\bepf\b|\bpf\b/i, 'pf'],
  [/credit card|card statement/i, 'credit_card'], [/life|lic|policy loan|surrender/i, 'policy_loan'],
];
export function kindOf(raw: string): SourceType | null {
  if (['savings', 'health_insurance', 'fd', 'gold', 'pf', 'credit_card', 'policy_loan'].includes(raw)) return raw as SourceType;
  for (const [re, t] of KIND_WORDS) if (re.test(raw)) return t;
  return null;
}

const label = (l: string) => (l.match(/^\s*([^:]+):\s*(.+?)\s*$/) ?? []);
const findLine = (lines: PaperLine[], re: RegExp) => { for (let i = 0; i < lines.length; i++) { const m = label(lines[i].text); if (m[1] && re.test(m[1].trim())) return { value: m[2], line: i + 1 }; } return null; };

/** Deterministic: the copied lines → one family.csv row (no model involved). */
export function deriveRow(p: Paper): { row: Record<string, string> | null; fields: Paper['fields']; problem: string | null } {
  const fields: Paper['fields'] = [];
  if (!p.kind) return { row: null, fields, problem: 'Could not tell what kind of paper this is.' };
  const amt = findLine(p.lines, AMOUNT_KEYS[p.kind]);
  const WANT: Record<string, string> = { savings: 'Available balance', health_insurance: 'Sum insured', fd: 'Deposit amount or Principal', gold: 'Gold value or Market value', policy_loan: 'Surrender value', pf: 'Withdrawable amount', credit_card: 'Available credit limit' };
  if (!amt || parseAmount(amt.value) === null) return { row: null, fields, problem: `Could not find the "${WANT[p.kind] ?? 'amount'}" line on this paper. Show the part that has it, flat and closer.` };
  fields.push({ label: 'Amount', value: String(parseAmount(amt.value)), line: amt.line });
  const row: Record<string, string> = { type: p.kind, holder: p.holder || 'Family', institution: p.institution || '', amount: String(parseAmount(amt.value)), rate_pct: '', lien: '', cover_start: '', waiting_days: '', note: '', limit_today: '' };
  const rate = findLine(p.lines, /^(rate|interest|rate of interest|loan rate)\b/i);
  if (rate) { const v = Number(rate.value.replace(/[%a-z.\s]+$/i, '').replace(/[^0-9.]/g, '')); if (Number.isFinite(v)) { row.rate_pct = String(v); fields.push({ label: 'Rate % a year', value: String(v), line: rate.line }); } }
  // A loan's cost comes from the rate printed on the paper. Without it there is no honest cost, so ask again.
  if (!row.rate_pct && (p.kind === 'gold' || p.kind === 'policy_loan' || p.kind === 'fd')) return { row: null, fields, problem: 'Could not find the interest rate line on this paper. Show the part with the rate (% a year).' };
  if (p.kind === 'savings' || p.kind === 'credit_card') {
    // Every "... limit ..." line on a passbook (UPI, card, transfer) adds to what can move today.
    let total = 0; let any = false;
    p.lines.forEach((l, i) => { const m = label(l.text); if (m[1] && /limit/i.test(m[1]) && !/^available credit limit/i.test(m[1].trim())) { const v = parseAmount(m[2]); if (v !== null) { total += v; any = true; fields.push({ label: m[1].trim(), value: String(v), line: i + 1 }); } } });
    if (any) row.limit_today = String(total);
  }
  if (p.kind === 'fd') { const lien = findLine(p.lines, /^lien/i); if (lien) { row.lien = /^(yes|y|true)/i.test(lien.value) ? 'yes' : 'no'; fields.push({ label: 'Lien', value: row.lien, line: lien.line }); } }
  if (p.kind === 'health_insurance') {
    const start = findLine(p.lines, /^(policy start|cover start|start date)/i);
    if (start && isoDate(start.value)) { row.cover_start = isoDate(start.value); fields.push({ label: 'Policy start', value: row.cover_start, line: start.line }); }
    const wait = findLine(p.lines, /waiting/i);
    if (wait) { const v = Number(String(wait.value).replace(/[^0-9.]/g, '')); if (Number.isFinite(v)) { row.waiting_days = String(v); fields.push({ label: 'Waiting days', value: String(v), line: wait.line }); } }
    const claim = findLine(p.lines, /^claim type/i);
    if (claim) { fields.push({ label: 'Claim type', value: claim.value, line: claim.line }); if (/reimburs/i.test(claim.value)) row.note = 'reimbursement only'; }
    if (!row.cover_start) return { row: null, fields, problem: 'Insurance needs its policy start date to check the waiting period. Show the page that has it.' };
  }
  return { row, fields, problem: null };
}

export class Papers {
  constructor(private store: Store, private trueforgeUrl: string, private readerAgent = process.env.CUREFUND_READER_AGENT ?? 'curefund-reader') {}
  private get list(): Paper[] { const L: any = this.store.state.live; return (L.papers ??= []); }
  all(): Paper[] { return this.list; }
  get(id: string): Paper | undefined { return this.list.find(p => p.id === id); }

  /** Starts reading a photo in TrueForge; returns at once (the phone polls). */
  read(dataUrl: string): Paper {
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(dataUrl)) throw new Error('Send a JPEG, PNG or WebP photo.');
    if (dataUrl.length > 6_000_000) throw new Error('Photo too large (max about 4 MB).');
    const p: Paper = { id: 'paper' + crypto.randomBytes(3).toString('hex'), createdAt: new Date().toISOString(), status: 'reading', error: null, kind: null, holder: '', institution: '', lines: [], fields: [], row: null, confirmed: false };
    photos.set(p.id, dataUrl);
    this.list.push(p); this.store.save();
    void this.runReader(p, dataUrl);
    return p;
  }

  private async runReader(p: Paper, dataUrl: string) {
    const fail = (e: string) => { p.status = 'failed'; p.error = e; this.store.save(); };
    try {
      const s = await fetch(`${this.trueforgeUrl}/api/v1/sessions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: { name: this.readerAgent } }) });
      if (!s.ok) return fail(`TrueForge could not start the reader (${s.status}). Run npm run setup.`);
      const sid = (await s.json() as any).data.id;
      const t = await fetch(`${this.trueforgeUrl}/api/v1/sessions/${sid}/turns`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(120000),
        body: JSON.stringify({ input: [{ type: 'user.message', content: [{ type: 'text', text: `Read this paper. paper_id: ${p.id}` }, { type: 'file', name: `${p.id}.jpg`, data: dataUrl }] }] }),
      });
      if (!t.ok) return fail(`TrueForge refused the photo (${t.status}).`);
      await t.text();
      if (p.status === 'reading') fail('The reader did not record the paper. Try again with the paper flat and well lit.');
    } catch (e: any) { fail(`Reading failed: ${e?.message ?? e}`); }
  }

  /** Called by the record_paper tool (the reader agent). */
  record(paperId: string, kind: string, holder: string, institution: string, lines: PaperLine[]): Paper {
    const p = this.get(paperId);
    if (!p) throw new Error(`Unknown paper_id ${paperId}.`);
    if (p.status === 'read') return p;
    p.kind = kindOf(kind); p.holder = holder.trim().slice(0, 60); p.institution = institution.trim().slice(0, 80);
    p.lines = lines.slice(0, 40).map(l => ({ text: String(l.text).replace(/[\r\n]+/g, ' ').slice(0, 160), box: Array.isArray(l.box) && l.box.length === 4 && l.box.every(n => typeof n === 'number' && n >= 0 && n <= 1) ? l.box : null }));
    const d = deriveRow(p);
    p.fields = d.fields; p.row = d.row; p.status = d.problem ? 'failed' : 'read'; p.error = d.problem;
    this.store.save();
    return p;
  }

  confirm(id: string, edits: Record<string, string> = {}): Paper {
    const p = this.get(id); if (!p || !p.row) throw new Error('Nothing to confirm on this paper.');
    for (const [k, v] of Object.entries(edits)) if (k in p.row && /^[\w .,@%-]{0,40}$/.test(String(v))) p.row[k] = String(v);
    p.confirmed = true; this.store.save();
    return p;
  }
  remove(id: string): void { const L: any = this.store.state.live; L.papers = this.list.filter(p => p.id !== id); photos.delete(id); this.store.save(); }
  clear(): void { const L: any = this.store.state.live; L.papers = []; photos.clear(); this.store.save(); }

  /** The need (from voice, confirmed) plus every confirmed paper → family.csv and its documents. */
  compose(need: { amount: number; hours: number; patient: string; hospital: string }): { csv: string; docs: Record<string, string> } {
    const cols = ['id', 'type', 'holder', 'institution', 'amount', 'rate_pct', 'lien', 'cover_start', 'waiting_days', 'doc_ref', 'note', 'limit_today'];
    const q = (v: string) => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    const rows = [cols.join(','), ['N', 'need', need.patient, need.hospital, String(need.amount), '', '', '', '', '', `deadline_hours=${need.hours}; admission=${new Date().toISOString().slice(0, 10)}; patient=${need.patient.replace(/[;=]/g, ' ')}`, ''].map(q).join(',')];
    const docs: Record<string, string> = {};
    const prefix: Record<string, string> = { savings: 'S', health_insurance: 'H', fd: 'F', gold: 'G', pf: 'P', credit_card: 'C', policy_loan: 'L' };
    const n: Record<string, number> = {};
    for (const p of this.list.filter(x => x.confirmed && x.row)) {
      const r = p.row!; const pre = prefix[r.type] ?? 'X'; n[pre] = (n[pre] ?? 0) + 1;
      const doc = `docs/${p.id}.txt`;
      docs[doc] = p.lines.map(l => l.text).join('\n') + '\n';
      rows.push([`${pre}${n[pre]}`, r.type, r.holder, r.institution, r.amount, r.rate_pct, r.lien, r.cover_start, r.waiting_days, doc, r.note, r.limit_today].map(v => q(v ?? '')).join(','));
    }
    return { csv: rows.join('\n') + '\n', docs };
  }

  /** Tap-to-proof: which photo and which box a citation "docs/<paper>.txt line N" points at. */
  proof(doc: string, line: number): { photo: string; box: PaperLine['box']; text: string } | null {
    const id = doc.match(/^docs\/(paper[0-9a-f]+)\.txt$/)?.[1]; if (!id) return null;
    const p = this.get(id); const ph = photos.get(id); const l = p?.lines[line - 1];
    return p && ph && l ? { photo: ph, box: l.box, text: l.text } : null;
  }
}
