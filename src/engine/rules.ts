// The money rules. One table, used by the engine, served to the agent, and printed in RUBRIC.md and
// the Skill, so the judges' hand calculation, the code and the agent never disagree.

export type SourceType =
  | 'savings'
  | 'health_insurance'
  | 'fd'
  | 'gold'
  | 'policy_loan'
  | 'pf'
  | 'credit_card'
  | 'loan_app';

export interface SourceRule {
  type: SourceType;
  label: string;
  /** Share of the stated amount the family can actually raise (1 = all of it). */
  share: number;
  /** Extra yearly cost added to the row's rate_pct, in percentage points. */
  rateAdd: number;
  /** Fixed yearly cost that overrides rate_pct (null = use rate_pct + rateAdd). */
  fixedRate: number | null;
  /** Hours from asking to money at the hospital desk. */
  hours: number;
  /** Plain-language note shown to the family: what this money costs them later. */
  downside: string;
  /** Where the rule comes from (shown in RUBRIC.md and the Skill). */
  basis: string;
  /** True for sources the plan must never pick on its own. */
  neverAuto?: boolean;
}

export const RULES: Record<SourceType, SourceRule> = {
  savings: {
    type: 'savings', label: 'Savings account', share: 1, rateAdd: 0, fixedRate: 0, hours: 0,
    downside: 'Your emergency cushion shrinks by this amount.',
    basis: 'Money already in the account; available immediately.',
  },
  health_insurance: {
    type: 'health_insurance', label: 'Health insurance (cashless)', share: 1, rateAdd: 0, fixedRate: 0, hours: 1,
    downside: 'Uses this year\'s cover; less cover is left for later illness this year.',
    basis: 'Cashless claims at a network hospital; IRDAI master circular on health insurance (29 May 2024) asks insurers to decide cashless requests within one hour. Waiting periods apply from the policy start date.',
  },
  fd: {
    type: 'fd', label: 'Loan against fixed deposit', share: 0.9, rateAdd: 1, fixedRate: null, hours: 1,
    downside: 'The deposit is held as security until the loan is repaid.',
    basis: 'Banks commonly lend up to 90% of the deposit at the FD rate plus about 1 percentage point; our rule uses exactly 90% and +1.',
  },
  gold: {
    type: 'gold', label: 'Gold loan', share: 0.75, rateAdd: 0, fixedRate: null, hours: 2,
    downside: 'The jewellery is pledged until the loan is repaid.',
    basis: 'Our rule lends 75% of the stated gold value (a common loan-to-value cap); the row\'s rate_pct is the lender\'s yearly rate.',
  },
  policy_loan: {
    type: 'policy_loan', label: 'Loan against life policy', share: 0.9, rateAdd: 0, fixedRate: null, hours: 72,
    downside: 'If unpaid, the loan and interest are deducted from the policy payout.',
    basis: 'Insurers typically lend up to 90% of the surrender value; our rule uses exactly 90% and 3 days to pay out.',
  },
  pf: {
    type: 'pf', label: 'Provident fund (medical withdrawal)', share: 1, rateAdd: 0, fixedRate: null, hours: 72,
    downside: 'Retirement savings stop growing on this amount (rate_pct = the growth given up).',
    basis: 'EPF allows withdrawal for medical treatment; our rule takes the withdrawable amount as stated in the row and assumes 3 days to pay out. EPFO rules changed in Oct 2025; check the current limit with EPFO.',
  },
  credit_card: {
    type: 'credit_card', label: 'Credit card', share: 1, rateAdd: 0, fixedRate: null, hours: 0,
    downside: 'Card interest is among the most expensive money; repay it first.',
    basis: 'Available limit can be paid at the desk immediately; rate_pct = the card\'s yearly interest.',
  },
  loan_app: {
    type: 'loan_app', label: 'Instant loan app', share: 1, rateAdd: 0, fixedRate: null, hours: 0,
    downside: 'Often the costliest option; check the lender is RBI-regulated before borrowing.',
    basis: 'Shown only to compare what panic would cost. Curefund never picks it.',
    neverAuto: true,
  },
};

export const TYPE_ALIASES: Record<string, SourceType> = {
  savings: 'savings', saving: 'savings', bank: 'savings', 'savings account': 'savings',
  health_insurance: 'health_insurance', insurance: 'health_insurance', 'health insurance': 'health_insurance', mediclaim: 'health_insurance', cashless: 'health_insurance',
  fd: 'fd', 'fixed deposit': 'fd', fixed_deposit: 'fd', deposit: 'fd',
  gold: 'gold', 'gold loan': 'gold', gold_loan: 'gold', jewellery: 'gold', jewelry: 'gold',
  policy_loan: 'policy_loan', 'policy loan': 'policy_loan', lic: 'policy_loan', life_policy: 'policy_loan', 'life policy': 'policy_loan',
  pf: 'pf', epf: 'pf', provident_fund: 'pf', 'provident fund': 'pf',
  credit_card: 'credit_card', 'credit card': 'credit_card', card: 'credit_card',
  loan_app: 'loan_app', 'loan app': 'loan_app', instant_loan: 'loan_app', 'instant loan': 'loan_app',
};

export const ROUNDING_NOTE = 'All rupee amounts are rounded to the nearest rupee at the end of each line.';

/** Understands a type written in the family's own words ("LIC policy", "Bank Account", "instant loan app"). */
const TYPE_KEYWORDS: [RegExp, SourceType][] = [
  [/loan.?app|instant|payday|quick.?cash/, 'loan_app'],
  [/\blic\b|life|endowment|policy.?loan|surrender/, 'policy_loan'],
  [/insur|mediclaim|cashless|health|reimburs/, 'health_insurance'],
  [/fixed|\bfd\b|term.?deposit|deposit/, 'fd'],
  [/gold|jewel/, 'gold'],
  [/card/, 'credit_card'],
  [/provident|\be?pf\b/, 'pf'],
  [/saving|account|cash|bank|balance/, 'savings'],
];
export function typeOf(raw: string): SourceType | undefined {
  const s = raw.trim().toLowerCase();
  if (TYPE_ALIASES[s]) return TYPE_ALIASES[s];
  const clean = s.replace(/[_-]+/g, ' ');
  if (TYPE_ALIASES[clean]) return TYPE_ALIASES[clean];
  for (const [re, t] of TYPE_KEYWORDS) if (re.test(clean)) return t;
  return undefined;
}

/** Insurance that pays only after a claim is settled cannot pay the desk. Matched in the row's type or note. */
export const REIMBURSEMENT_PATTERN = /reimburs/i;
