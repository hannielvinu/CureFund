// The plan: cheapest money that reaches the hospital desk before the deadline, with late cheaper
// money repaying expensive money when it arrives. Pure arithmetic: no model ever touches a number.
import { ParsedCase, SourceRow, RowProblem } from './parse';
import { RULES, SourceType } from './rules';
import { checkDocument, DocCheck } from './docs';

export interface Assessed {
  id: string;
  row: number;
  type: SourceType;
  label: string;
  institution: string;
  holder: string;
  stated: number;
  available: number;
  ratePct: number;
  hours: number;
  inTime: boolean;
  usable: boolean;
  stop: { code: string; message: string } | null;
  downside: string;
  formula: string;
  cite: string;
  doc: DocCheck;
}

export interface Allocation {
  id: string;
  row: number;
  type: SourceType;
  label: string;
  institution: string;
  amount: number;
  ratePct: number;
  hours: number;
  days: number;
  cost: number;
  role: 'pay_now' | 'bridge' | 'repays_later';
  repays?: string;
  cite: string;
}

export interface Plan {
  status: 'ok' | 'shortfall' | 'stop';
  stopReason: string | null;
  patient: string;
  need: number;
  deadlineHours: number;
  horizonDays: number;
  admission: string;
  assessed: Assessed[];
  allocations: Allocation[];
  coveredInTime: number;
  shortfall: number;
  familyCost: number;
  loanAppCost: number | null;
  savedVsLoanApp: number | null;
  problems: RowProblem[];
  warnings: string[];
  cite: { need: string };
}

const rupees = (n: number) => Math.round(n);

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000);
}

export function assess(src: SourceRow, admission: string, deadlineHours: number, docText?: string, declined?: string): Assessed {
  const rule = RULES[src.type];
  const doc = checkDocument(src, docText);
  const ov = (f: string) => doc.overrides.find(o => o.field === f);
  const shareO = ov('share'), rateO = ov('rate'), hoursO = ov('hours'), claimO = ov('claim');
  const share = shareO ? (shareO.value as number) : rule.share;
  const rate = rateO ? (rateO.value as number) : rule.fixedRate !== null ? rule.fixedRate : src.ratePct + rule.rateAdd;
  const hours = hoursO ? (hoursO.value as number) : rule.hours;
  let available = rupees(src.amount * share);
  let stop: Assessed['stop'] = null;
  let formula = share === 1 ? `${src.amount}` : `${Math.round(share * 10000) / 100}% × ${src.amount} = ${available}`;
  const used = [shareO, rateO, hoursO].filter((o): o is NonNullable<typeof o> => !!o);
  if (used.length) formula += ` (from ${src.docRef}: ${used.map(o => `line ${o.line} "${o.text}"`).join('; ')}; replaces the built-in rule)`;
  if (src.type === 'fd' && src.lien) {
    stop = { code: 'FD_ALREADY_PLEDGED', message: `This FD is already pledged (lien = yes), so it cannot secure a new loan.` };
  }
  if (src.type === 'health_insurance') {
    const served = daysBetween(src.coverStart, admission);
    if (served < src.waitingDays) {
      stop = { code: 'WAITING_PERIOD', message: `Cover started ${src.coverStart}; on admission (${admission}) only ${served} of the ${src.waitingDays} waiting days have passed, so this cover cannot be used for this treatment.` };
    }
  }
  if (src.type === 'health_insurance' && (src.reimbursementOnly || claimO?.value === 'reimbursement')) {
    stop = { code: 'REIMBURSEMENT_ONLY', message: 'This policy pays back only after the bill is settled and the claim approved, so it cannot pay the deposit. Not counted. Claim it after discharge and use it to repay the costliest loan first. If the insurer confirms cashless at this hospital, change the row\'s type to cashless.' };
  }
  if (src.limitToday !== undefined && hours <= deadlineHours && src.limitToday < available) {
    formula += ` → capped at today's payment limit ${src.limitToday}`;
    available = src.limitToday;
  }
  if (declined) {
    stop = { code: 'DECLINED', message: `Refused when it was tried: ${declined}. Not counted; the plan was rebuilt without it.` };
  }
  if (doc.unclear) {
    stop = { code: 'DOC_UNCLEAR', message: doc.unclear };
  }
  if (doc.status === 'mismatch') {
    stop = { code: 'DOC_MISMATCH', message: doc.message };
  }
  if (rule.neverAuto) {
    stop = stop ?? { code: 'NEVER_AUTO', message: 'Shown only to compare costs. Curefund never borrows from a loan app for you.' };
  }
  if (available === 0 && !stop) stop = { code: 'NOTHING_AVAILABLE', message: 'Nothing available from this source.' };
  const usable = stop === null;
  if (!usable) { formula += ' → not usable'; }
  return {
    id: src.id, row: src.row, type: src.type, label: rule.label, institution: src.institution, holder: src.holder,
    stated: src.amount, available: usable ? available : 0, ratePct: Math.round(rate * 100) / 100, hours,
    inTime: hours <= deadlineHours, usable, stop, downside: rule.downside, formula,
    cite: `family.csv row ${src.row}${doc.status === 'match' ? ` · ${src.docRef} line ${(doc.checks[0] ?? doc.overrides[0])?.line ?? 1}` : ''}`,
    doc,
  };
}

const lineCost = (amount: number, ratePct: number, days: number) => (amount * ratePct * days) / (100 * 365);

export function buildPlan(parsed: ParsedCase, docs: Record<string, string> = {}, declined: Record<string, string> = {}): Plan {
  const base = {
    patient: parsed.need?.patient ?? '', need: parsed.need?.amount ?? 0, deadlineHours: parsed.need?.deadlineHours ?? 0,
    horizonDays: parsed.need?.horizonDays ?? 0, admission: parsed.need?.admission ?? '',
    problems: parsed.problems, cite: { need: parsed.need ? `family.csv row ${parsed.need.row}` : '' },
  };
  if (!parsed.need || parsed.needProblem) {
    return { ...base, status: 'stop', stopReason: parsed.needProblem ?? 'No need row.', assessed: [], allocations: [], coveredInTime: 0, shortfall: 0, familyCost: 0, loanAppCost: null, savedVsLoanApp: null, warnings: [] };
  }
  const { amount: need, deadlineHours, horizonDays, admission } = parsed.need;
  const assessed = parsed.sources.map(s => assess(s, admission, deadlineHours, s.docRef ? docs[s.docRef] : undefined, declined[s.id]));
  const order = (a: Assessed, b: Assessed) => a.ratePct - b.ratePct || a.hours - b.hours || a.row - b.row;

  // 1. In time: cheapest first until the need is met.
  const inTime = assessed.filter(a => a.usable && a.inTime).sort(order);
  const used: { a: Assessed; amount: number }[] = [];
  let remaining = need;
  for (const a of inTime) {
    if (remaining <= 0) break;
    const take = Math.min(a.available, remaining);
    if (take > 0) { used.push({ a, amount: take }); remaining -= take; }
  }
  const coveredInTime = need - Math.max(remaining, 0);
  const shortfall = Math.max(remaining, 0);

  // 2. Bridge: late, cheaper money repays the most expensive in-time money when it arrives.
  const allocations: Allocation[] = [];
  const pool = used.map(u => ({ ...u, unbridged: u.amount }));
  const late = assessed.filter(a => a.usable && !a.inTime).sort(order);
  for (const l of late) {
    let lateLeft = l.available;
    const bridgeDays = Math.ceil(l.hours / 24);
    const targets = pool.filter(p => p.a.ratePct > l.ratePct && p.unbridged > 0).sort((x, y) => y.a.ratePct - x.a.ratePct || y.a.row - x.a.row);
    for (const t of targets) {
      if (lateLeft <= 0) break;
      const m = Math.min(lateLeft, t.unbridged);
      if (m <= 0) continue;
      t.unbridged -= m;
      lateLeft -= m;
      allocations.push({ id: t.a.id, row: t.a.row, type: t.a.type, label: t.a.label, institution: t.a.institution, amount: m, ratePct: t.a.ratePct, hours: t.a.hours, days: bridgeDays, cost: rupees(lineCost(m, t.a.ratePct, bridgeDays)), role: 'bridge', repays: l.id, cite: t.a.cite });
      allocations.push({ id: l.id, row: l.row, type: l.type, label: l.label, institution: l.institution, amount: m, ratePct: l.ratePct, hours: l.hours, days: horizonDays, cost: rupees(lineCost(m, l.ratePct, horizonDays)), role: 'repays_later', repays: t.a.id, cite: l.cite });
    }
  }
  for (const p of pool) {
    if (p.unbridged > 0) {
      allocations.push({ id: p.a.id, row: p.a.row, type: p.a.type, label: p.a.label, institution: p.a.institution, amount: p.unbridged, ratePct: p.a.ratePct, hours: p.a.hours, days: horizonDays, cost: rupees(lineCost(p.unbridged, p.a.ratePct, horizonDays)), role: 'pay_now', cite: p.a.cite });
    }
  }
  // Stable, readable order: pay-now money cheapest first, then bridges, then the late money.
  const roleRank = { pay_now: 0, bridge: 1, repays_later: 2 } as const;
  allocations.sort((x, y) => roleRank[x.role] - roleRank[y.role] || x.ratePct - y.ratePct || x.row - y.row);

  const familyCost = allocations.reduce((s, a) => s + a.cost, 0);
  const loanApp = assessed.find(a => a.type === 'loan_app');
  const loanAppCost = loanApp ? rupees(lineCost(need, loanApp.ratePct, horizonDays)) : null;
  const warnings: string[] = [];
  if (shortfall > 0) {
    warnings.push(`Short by ₹${shortfall.toLocaleString('en-IN')} before the deadline. Ask the hospital's billing desk for a payment plan or a lower deposit, and check government schemes such as Ayushman Bharat PM-JAY if eligible. Do not borrow from unregistered lenders.`);
  }
  for (const a of assessed) if (a.usable && !a.inTime && !allocations.some(x => x.id === a.id)) {
    warnings.push(`${a.label} (row ${a.row}) arrives in about ${a.hours} hours, after the deadline, and is not cheaper than the money already planned, so it is kept as a reserve.`);
  }
  return {
    ...base, status: shortfall > 0 ? 'shortfall' : 'ok', stopReason: shortfall > 0 ? `Short by ₹${shortfall}` : null,
    assessed, allocations, coveredInTime, shortfall, familyCost,
    loanAppCost, savedVsLoanApp: loanAppCost !== null ? loanAppCost - familyCost : null, warnings,
  };
}
