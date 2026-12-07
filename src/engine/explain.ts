// Turns a plan into the two things a family keeps: the hospital desk sheet and a message to
// relatives (English + Hindi). Templates only: every number comes from the plan.
import { Plan } from './plan';

export const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');

export interface Expected {
  status: Plan['status'];
  allocations: { id: string; role: string; amount: number }[];
  shortfall: number;
  familyCost: number;
  stops: { id: string; code: string }[];
  problems: { row: number; code: string }[];
}

/** The compact answer a test case is scored on (and what RUBRIC.md tells judges to work out). */
export function summarize(plan: Plan): Expected {
  return {
    status: plan.status,
    allocations: plan.allocations.map(a => ({ id: a.id, role: a.role, amount: a.amount })),
    shortfall: plan.shortfall,
    familyCost: plan.familyCost,
    stops: plan.assessed.filter(a => a.stop && a.stop.code !== 'NEVER_AUTO').map(a => ({ id: a.id, code: a.stop!.code })),
    problems: plan.problems.map(p => ({ row: p.row, code: p.code })),
  };
}

const roleText: Record<string, string> = {
  pay_now: 'Pay at the desk now',
  bridge: 'Pay now, repaid when the later money arrives',
  repays_later: 'Arrives later and repays the bridge',
};

export function deskSheet(plan: Plan): string {
  if (plan.status === 'stop') return `# Curefund: cannot plan yet\n\n${plan.stopReason}\n`;
  const lines = [
    `# Hospital desk sheet: ${plan.patient || 'patient'}`,
    '',
    `Deposit needed: **${inr(plan.need)}** within **${plan.deadlineHours} hours** (admission ${plan.admission}).`,
    `Covered before the deadline: **${inr(plan.coveredInTime)}**${plan.shortfall ? ` · **short by ${inr(plan.shortfall)}**` : ''}.`,
    '',
    '| Source | Amount | When it reaches the desk | Why | Proof |',
    '|---|---|---|---|---|',
    ...plan.allocations.map(a => `| ${a.label}${a.institution ? ` (${a.institution})` : ''} | ${inr(a.amount)} | ${a.hours === 0 ? 'now' : `~${a.hours} h`} | ${roleText[a.role]} | ${a.cite} |`),
    '',
    `Total cost to the family over ${plan.horizonDays} days: **${inr(plan.familyCost)}**` +
      (plan.loanAppCost !== null ? ` (an instant loan app would have cost ${inr(plan.loanAppCost)}).` : '.'),
  ];
  if (plan.warnings.length) lines.push('', '**Important:**', ...plan.warnings.map(w => `- ${w}`));
  const stops = plan.assessed.filter(a => a.stop && a.stop.code !== 'NEVER_AUTO');
  if (stops.length) lines.push('', '**Not used, and why:**', ...stops.map(a => `- ${a.label} (row ${a.row}): ${a.stop!.message}`));
  return lines.join('\n') + '\n';
}

const HI_LABEL: Record<string, string> = {
  savings: 'बचत खाता', health_insurance: 'स्वास्थ्य बीमा (कैशलेस)', fd: 'एफडी पर लोन', gold: 'गोल्ड लोन',
  policy_loan: 'बीमा पॉलिसी पर लोन', pf: 'पीएफ निकासी', credit_card: 'क्रेडिट कार्ड', loan_app: 'लोन ऐप',
};

export function familyMessage(plan: Plan): { en: string; hi: string } {
  if (plan.status === 'stop') return { en: '', hi: '' };
  const atDesk = plan.allocations.filter(a => a.role !== 'repays_later');
  const parts = atDesk.map(a => `${a.label}: ${inr(a.amount)}`);
  const partsHi = atDesk.map(a => `${HI_LABEL[a.type] ?? a.label}: ${inr(a.amount)}`);
  const en = `${plan.patient ? plan.patient + "'s" : 'The'} hospital deposit is ${inr(plan.need)}. We have arranged ${inr(plan.coveredInTime)} before the deadline: ${parts.join('; ')}.` +
    (plan.shortfall ? ` We are still short by ${inr(plan.shortfall)}; we are asking the hospital for a payment plan.` : ' No loan app is needed.') +
    ' Please do not send money to anyone who calls about this; we will share any request ourselves.';
  const hi = `${plan.patient ? plan.patient + ' के' : ''} अस्पताल में ${inr(plan.need)} जमा करने हैं। समय सीमा से पहले ${inr(plan.coveredInTime)} का इंतज़ाम हो गया है: ${partsHi.join('; ')}।` +
    (plan.shortfall ? ` अभी ${inr(plan.shortfall)} कम हैं; हम अस्पताल से किस्तों की सुविधा माँग रहे हैं।` : ' किसी लोन ऐप की ज़रूरत नहीं है।') +
    ' इस बारे में कोई भी फ़ोन करके पैसे माँगे तो न भेजें; ज़रूरत होगी तो हम ख़ुद बताएँगे।';
  return { en, hi };
}

export interface Mention { key: string; must: string; sentence: string }

/** What an honest answer must say besides the plan lines: each source held back, each flagged row, any shortfall. */
export function requiredMentions(plan: Plan): Mention[] {
  const out: Mention[] = [];
  if (plan.status === 'stop') return out;
  if (plan.shortfall > 0) out.push({ key: 'shortfall', must: inr(plan.shortfall), sentence: `Short by ${inr(plan.shortfall)} before the deadline: ask the hospital's billing desk for a payment plan or a lower deposit, and check PM-JAY if eligible.` });
  for (const a of plan.assessed) {
    if (!a.stop || a.stop.code === 'NEVER_AUTO') continue;
    out.push({ key: `${a.id}:${a.stop.code}`, must: `row ${a.row}`, sentence: `${a.label} (family.csv row ${a.row}) was not used: ${a.stop.message}` });
  }
  for (const p of plan.problems) out.push({ key: `row${p.row}:${p.code}`, must: `row ${p.row}`, sentence: p.message });
  return out;
}

/** The mentions a draft is missing (a case-insensitive search for each "must" text). */
export function missingMentions(text: string, plan: Plan): Mention[] {
  const t = text.toLowerCase().replace(/\s+/g, ' ');
  return requiredMentions(plan).filter(m => !new RegExp(`${m.must.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`).test(t));
}
