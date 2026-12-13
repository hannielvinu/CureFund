// Independent checks used by the checker subagent and the tool server.
// 1. recheck(): rebuilds the plan from the raw file and compares it field by field.
// 2. numberGuard(): refuses any text that mentions a rupee figure the engine did not produce.
// 3. planInvariants(): arithmetic that must hold for every plan.
import { Plan } from './plan';
import { parseFamilyCsv } from './parse';
import { buildPlan } from './plan';

export function planFigures(plan: Plan): Set<number> {
  const s = new Set<number>([plan.need, plan.coveredInTime, plan.shortfall, plan.familyCost]);
  if (plan.loanAppCost !== null) s.add(plan.loanAppCost);
  if (plan.savedVsLoanApp !== null) s.add(plan.savedVsLoanApp);
  for (const a of plan.assessed) { s.add(a.stated); s.add(a.available); }
  for (const a of plan.allocations) { s.add(a.amount); s.add(a.cost); }
  // Sums per source (a source can appear as bridge + pay_now).
  const per = new Map<string, number>();
  for (const a of plan.allocations) if (a.role !== 'repays_later') per.set(a.id, (per.get(a.id) ?? 0) + a.amount);
  for (const v of per.values()) s.add(v);
  return s;
}

/** Finds rupee figures like ₹3,00,000 / Rs 1.5 lakh / INR 2,140 in text and returns the ones not in the plan. */
export function numberGuard(text: string, plan: Plan): { ok: boolean; unknown: string[] } {
  const figures = planFigures(plan);
  const unknown: string[] = [];
  // "rs"/"inr" only as whole words (not the end of "hours,"); a unit only as a whole word ("₹45,000 loan" is not lakh).
  const re = /(₹|\b(?:rs\.?|inr)(?![a-z]))\s*(\d[\d,]*(?:\.\d+)?)(?:\s*(lakhs?|crores?|cr|l|k)\b)?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const base = parseFloat(m[2].replace(/,/g, ''));
    const unit = (m[3] ?? '').toLowerCase();
    const mult = unit.startsWith('l') ? 1e5 : unit.startsWith('c') ? 1e7 : unit === 'k' ? 1e3 : 1;
    const v = Math.round(base * mult);
    // Allow rounded mentions ("₹3.1 lakh") within 0.5% of a real figure.
    const okFig = [...figures].some(f => f === v || (mult > 1 && Math.abs(f - v) <= Math.max(1, f * 0.005)));
    if (!okFig) unknown.push(m[0].trim());
  }
  return { ok: unknown.length === 0, unknown };
}

export function planInvariants(plan: Plan): string[] {
  const errs: string[] = [];
  if (plan.status === 'stop') return errs;
  const payNow = plan.allocations.filter(a => a.role !== 'repays_later').reduce((s, a) => s + a.amount, 0);
  if (payNow !== plan.coveredInTime) errs.push(`Money reaching the desk (${payNow}) ≠ covered in time (${plan.coveredInTime}).`);
  if (plan.coveredInTime + plan.shortfall !== plan.need) errs.push('Covered + shortfall ≠ need.');
  const perSource = new Map<string, number>();
  for (const a of plan.allocations) perSource.set(a.id, (perSource.get(a.id) ?? 0) + a.amount);
  for (const a of plan.assessed) {
    const usedAmt = perSource.get(a.id) ?? 0;
    if (usedAmt > a.available) errs.push(`${a.id} used ${usedAmt} > available ${a.available}.`);
    if (usedAmt > 0 && !a.usable) errs.push(`${a.id} is stopped but used.`);
    if (usedAmt > 0 && a.type === 'loan_app') errs.push('A loan app was used.');
  }
  for (const a of plan.allocations) {
    if (a.role !== 'repays_later' && a.hours > plan.deadlineHours) errs.push(`${a.id} pays the desk but arrives after the deadline.`);
  }
  const cost = plan.allocations.reduce((s, a) => s + a.cost, 0);
  if (cost !== plan.familyCost) errs.push('Family cost ≠ sum of line costs.');
  return errs;
}

export interface RecheckResult { ok: boolean; differences: string[]; invariantErrors: string[] }

/** Rebuild from the raw file and compare with a plan that someone (e.g. the agent) reports. */
export function recheck(familyCsv: string, reported: Pick<Plan, 'allocations' | 'familyCost' | 'shortfall' | 'status'>, docs: Record<string, string> = {}, declined: Record<string, string> = {}): RecheckResult {
  const truth = buildPlan(parseFamilyCsv(familyCsv), docs, declined);
  const differences: string[] = [];
  if (truth.status !== reported.status) differences.push(`status: expected ${truth.status}, got ${reported.status}`);
  if (truth.shortfall !== reported.shortfall) differences.push(`shortfall: expected ${truth.shortfall}, got ${reported.shortfall}`);
  if (Math.abs(truth.familyCost - reported.familyCost) > 10) differences.push(`family cost: expected ${truth.familyCost}, got ${reported.familyCost}`);
  const key = (a: { id: string; role: string; amount: number }) => `${a.id}|${a.role}|${a.amount}`;
  const t = new Set(truth.allocations.map(key));
  const r = new Set(reported.allocations.map(key));
  for (const k of t) if (!r.has(k)) differences.push(`missing allocation ${k}`);
  for (const k of r) if (!t.has(k)) differences.push(`unexpected allocation ${k}`);
  return { ok: differences.length === 0, differences, invariantErrors: planInvariants(truth) };
}
