---
name: curefund-money-rules
description: Curefund's money rules for a hospital deposit emergency in India - what each kind of family money can raise, what it costs per year, how fast it reaches the hospital desk, and when it must not be used. Use when planning, explaining or checking an emergency medical payment plan.
---

# Curefund money rules

Use these rules exactly. Never estimate a figure yourself: the `curefund` MCP tools (`assess_source`, `build_plan`, `check_plan`) apply them and give every number with its citation.

## The table

| type | can raise | yearly cost used | hours to the hospital desk |
|---|---|---|---|
| savings | 100% | 0% | 0 |
| health_insurance | 100% | 0% | 1 |
| fd | 90% | rate_pct + 1 | 1 |
| gold | 75% | rate_pct | 2 |
| credit_card | 100% | rate_pct | 0 |
| policy_loan | 90% | rate_pct | 72 |
| pf | 100% | rate_pct | 72 |
| loan_app | never used | rate_pct | 0 |

## Never use a source when

- `fd` has `lien = yes` (already pledged)
- `health_insurance` is still in its waiting period on the admission date
- `health_insurance` is reimbursement only (it pays after discharge, never the deposit)
- its document disagrees with family.csv, or states a rule value that is unreadable or given twice differently (ask the family)
- it is a `loan_app` (shown only to compare what panic would cost)

## A document beats the table

If a source's document states its own `Loan to value`, `Loan rate`, `Settlement time` (or `Payout time`) or `Claim type`, that value replaces the table above for that source. Say so and cite the line, for example: "your EPF slip says 3 hours (docs/pf.txt line 2), so the PF pays the desk now".

## How the plan is made

1. Money that reaches the desk before the deadline, cheapest first, until the deposit is covered. What is still missing is the shortfall: say it, with the safe next steps (ask the hospital for a payment plan or a lower deposit; check government schemes such as PM-JAY if eligible; never an unregistered lender).
2. Cheaper money that arrives after the deadline repays the most expensive money taken, which then only has to be kept for `ceil(hours / 24)` days.
3. Each line costs `amount × yearly % × days / 36500`, rounded to the rupee.

## Where the rules come from

- Cashless health claims: IRDAI master circular on health insurance (29 May 2024) asks insurers to decide cashless requests within one hour. Waiting periods run from the policy start date.
- Loan against FD: banks commonly lend up to 90% at the FD rate plus about 1 point; Curefund uses exactly 90% and +1.
- Gold loan: 75% of the gold value (a common loan-to-value cap).
- Loan against life policy: up to 90% of the surrender value; 3 days to pay out.
- Provident fund: EPF allows withdrawal for medical treatment; the family states the withdrawable amount; 3 days to pay out. EPFO rules changed in Oct 2025, so the current limit should be confirmed with EPFO.

The full rubric, with a worked example, is in RUBRIC.md.
