# Input card

Curefund reads one file, `family.csv`, and optional documents next to it. Use it to make your own case.

**Excel works too.** Save the same columns as `family.xlsx` (first sheet; a header row, then one row per source) and upload it, or put it in a case folder instead of `family.csv`. Dates typed as Excel dates and rates typed as percentages (`7.1%`) are read correctly. Test: [test/fixtures/excel-family/family.xlsx](test/fixtures/excel-family/family.xlsx) plans exactly like sample 1.

## family.csv columns

| column | required | example | meaning |
|---|---|---|---|
| `id` | yes | `S3` | your name for the row |
| `type` | yes | `fd` | `need`, `savings`, `health_insurance`, `fd`, `gold`, `credit_card`, `policy_loan`, `pf`, `loan_app` |
| `holder` | no | `Ramesh Kulkarni` | whose money it is |
| `institution` | no | `HDFC Bank` | bank, insurer or lender |
| `amount` | yes | `100000`, `₹1,00,000`, `1 lakh`, `1L`, `100k` | for `need`: the deposit; otherwise the balance, sum insured, deposit, gold value, surrender value, withdrawable PF or available card limit |
| `rate_pct` | for loans | `7.1` | yearly %: FD rate, gold-loan rate, card interest, policy-loan rate, PF growth given up, loan-app rate |
| `lien` | fd only | `yes` / `no` | FD already pledged for another loan |
| `cover_start` | health_insurance | `2023-04-01` | policy start date |
| `waiting_days` | health_insurance | `30` | waiting period before a claim is allowed |
| `note` | no | `reimbursement only` | for health_insurance, write "reimbursement" if the policy is not cashless at this hospital: it is then never counted toward the deposit |
| `limit_today` | no | `100000` | the most this person can send today (UPI, card or transfer limit left in their bank app); caps what this row pays the desk |
| `doc_ref` | no | `docs/fd_receipt.txt` | a supporting document in the case folder |
| `note` | need row | `deadline_hours=10; admission=2026-12-16; horizon_days=90; patient=Ramesh` | anything else; for the need row it carries the deadline |

Size: one header row and at most **50 rows** (one per money source, plus the need row). A larger file stops with a clear message.

Header names are flexible: spreadsheet headers such as `Amount (₹)`, `Interest Rate %`, `Bank Name`, `Account Holder`, `Remarks` or `Policy Start` are understood. Types can be written in everyday words too: `Bank Account`, `Fixed Deposit`, `LIC policy`, `EPF`, `Mediclaim`, `instant loan app`. A type Curefund has no rule for (for example PPF or crypto) is flagged by row and not used.

## The need row

```
N1,need,Ramesh Kulkarni,City Care Hospital Pune,300000,,,,,,deadline_hours=10; horizon_days=90; admission=2026-12-16; patient=Ramesh Kulkarni
```

- `deadline_hours`: hours until the hospital needs the money, e.g. `10` or `10h` (required)
- `admission`: admission date, `2026-12-16` or day-first `16/12/2026` (required; used for insurance waiting periods). Dates in `cover_start` work the same way.
- `horizon_days`: how long the family will take to repay, default 90

## Documents (optional)

Plain text, one `Label: value` per line, for example `docs/fd_receipt.txt`:

```
HDFC Bank: fixed deposit receipt
Principal: 100000
Lien marked: no
```

If a document disagrees with family.csv, that source is held back until the family confirms. A document can also state the lender's own terms (`Loan to value: 70%`, `Loan rate: 9.5%`, `Settlement time: 3 hours`, `Claim type: Reimbursement`); these replace Curefund's default rules and are cited by line. If such a value is unreadable or given twice differently, Curefund stops and asks. Labels Curefund reads are listed in [RUBRIC.md](RUBRIC.md#5-documents-optional).

## Three samples

| folder | what it shows |
|---|---|
| [`cases/sample-1-normal`](cases/sample-1-normal) | savings + insurance + loan against FD pay now; a gold loan bridges until the PF withdrawal arrives. Family cost ₹3,176 vs ₹26,630 on a loan app. With six documents, all cited by line. |
| [`cases/sample-2-hard`](cases/sample-2-hard) | insurance still in its waiting period, an FD already pledged, a duplicate row, an instruction hidden in a note, and an honest ₹90,000 shortfall. |
| [`cases/sample-3-bridge`](cases/sample-3-bridge) | only a credit card is fast enough; PF and a policy loan repay it within days, cutting card interest. |

## Try your own

- In the app: **Use my own file** → pick a family.csv (and its documents).
- In TrueForge: open the `curefund` agent, then say "Load my case" after uploading it in the app, or name a folder: "Use case sample-2-hard".
- In the terminal: copy a folder into `cases/`, then `npm run ask -- --case <folder> "Make the plan."`
