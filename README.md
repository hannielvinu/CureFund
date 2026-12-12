# Curefund

**When the hospital wants a deposit before treatment, Curefund finds the cheapest money that reaches the desk in time, and acts only with your yes.**

A TrueForge finance agent. It reads one file of what a family has (savings, health insurance, fixed deposits, gold, provident fund, credit cards), finds the money that can reach the hospital before the deadline, lets slower and cheaper money repay the expensive part, checks every rupee against the file, and asks the family before it sends a single application.

> 2 a.m., a cardiac ward in Pune. The desk needs ₹3,00,000 in 10 hours. The phone already shows a loan-app ad: ₹3 lakh "instantly" at 36% a year. Curefund shows the family they don't need it: their own money covers the deposit in time for **₹3,176**, instead of **₹26,630**.

| | |
|---|---|
| Try a case in 60 seconds | [Run it](#run-it) → open http://127.0.0.1:8794 → pick "Ramesh, heart attack" → type "Please help" |
| Make your own case | [INPUT_CARD.md](INPUT_CARD.md): one `family.csv`, three samples |
| How a case is judged | [RUBRIC.md](RUBRIC.md): every rule, a worked example, what counts as correct |
| Score it | `npm run score` (engine, 54 cases) · `npm run score -- --live` (the agent in TrueForge) |
| The TrueForge agent | [agent/curefund.agent.json](agent/curefund.agent.json) · Skill: [skills/curefund-money-rules](skills/curefund-money-rules/SKILL.md) |

All people, banks and amounts in this repo are synthetic. Banks, insurer, EPFO and the message outbox are simulated; no real money moves.

## Why Curefund, and not what exists

About 40 crore Indians have no health cover ([NITI Aayog, 2021](https://www.niti.gov.in/sites/default/files/2021-10/HealthInsurance-forIndiasMissingMiddle_28-10-2021.pdf)), and 39.4% of health spending is paid out of pocket ([National Health Accounts 2021-22](https://pib.gov.in/PressReleasePage.aspx?PRID=2058791)). Many of these families do have money: savings, gold, a deposit, provident fund. What they lack at 2 a.m. is the hours and the rules to line it up.

| What a family does today | Where it fails when the deposit is due in hours |
|---|---|
| Phone relatives, visit branches | Slow; the cheapest money is often missed |
| The bank's own medical loan | One bank, its own rate; it won't point to cheaper money elsewhere |
| Hospital EMI with one lender | One loan; not the family's own, cheaper money |
| Crowdfunding | Takes days; right for families with nothing, not for families with money in the wrong place |
| Instant loan app | Fast, about 36% a year, and some harass the borrower's contacts |
| A calculator or a chatbot | Needs someone who knows eight sets of rules; a chatbot cites nothing and can't apply |

Curefund lines up the family's **own** sources against the hospital's clock, proves every rupee from the file, and acts only with their yes.

- **Who pays:** never the family in an emergency. A hospital billing or help desk runs it, because a deposit that arrives in hours means fewer delayed admissions and unpaid bills.
- **Cost:** under ₹1 a plan ($0.0066, measured).
- **Fairness:** no lender can pay for a place in the plan. The order is by cost alone, and the rules are public in [RUBRIC.md](RUBRIC.md).
- **The real version:** reads balances through India's consent-based Account Aggregator network instead of a typed file.

## Demo

[![Curefund's verified plan for sample 1: ₹3,00,000 reaches the hospital in time for ₹3,176](docs/src/img/reveal.png)](docs/demo.mp4)

**[Watch the 2-minute demo (docs/demo.mp4)](docs/demo.mp4)**: a real run of sample 1 in the web app on 8 Dec 2026. Seven TrueForge sub-agents check the sources in parallel, `check_plan` verifies the plan, and the family approves three actions with "Approve once" (5 applications, a message in English and Hindi, an hourly payout schedule). Waiting time is sped up and labelled on screen; the narration is synthetic (Kokoro TTS).

## Run it

Needs Node.js 22.14+ and a model key for any OpenAI-compatible endpoint (TrueFoundry AI Gateway, Groq, OpenAI, Gemini, NVIDIA…).

<!-- setup -->
```bash
git clone https://github.com/hannielvinu/CureFund.git
cd CureFund
npm install
npm run web:build
cp .env.example .env
# put your model's MODEL_BASE_URL, MODEL_API_KEY and MODEL_ID in .env
npm start
```
<!-- /setup -->

`npm start` runs everything: the Curefund server (MCP tools, mock institutions, the web app) on **http://127.0.0.1:8794**, a pinned TrueForge (`@truefoundry/trueforge@0.188.0`) on http://127.0.0.1:8790, and loads the `curefund` agent into it. Ctrl+C stops it all.

In the app, a family with no spreadsheet presses **Type in what your family has**: the hospital's deposit and deadline, then one tap per kind of money (savings, insurance, FD, gold, PF, card, life policy, a loan-app offer). The form writes the same `family.csv` and goes through the same parser and checks as an upload, and it can save the file too.

Other ways in:

```bash
npm run ask -- --case sample-2-hard "Please make the plan."   # a TrueForge session from the terminal
npm run doctor                                                 # GO / NO-GO before a demo, with the fix for each failed line
npm test                                                       # 29 unit and server tests
npm run score                                                  # the engine on all 54 cases
npm run score -- --live --limit 5                              # the agent in TrueForge, plan only
```

## How it works

```mermaid
flowchart LR
  F[Family in the web app<br/>or TrueForge UI] -->|chat, approvals| TF[TrueForge session<br/>agent: curefund]
  TF -->|one subagent per money source| SA[Subagents<br/>assess_source]
  TF -->|MCP tools| S[Curefund server<br/>/mcp]
  SA --> S
  S --> E[Money engine<br/>rules · plan · checks]
  S -->|after approval| M[Mock bank, insurer,<br/>EPFO, outbox]
  TF -->|track_payouts| SC[TrueForge schedule<br/>hourly payout check]
  SC --> S
```

1. **Load the case.** `load_case` reads `family.csv` (and any passbooks or receipts) and flags bad rows, duplicates and instructions hidden in the data.
2. **Check every source in parallel.** The agent opens one TrueForge subagent per money source. Each calls `assess_source`: how much it can raise, what it costs, how fast it reaches the desk, whether its document agrees, and why it must be held back if it can't be used (insurance still in its waiting period, FD already pledged, document disagrees).
3. **Plan.** `build_plan` takes money that arrives before the deadline, cheapest first; then lets cheaper money that arrives later (PF, a policy loan) repay the most expensive money, so the card or gold loan is only needed for days. Any shortfall is stated with safe next steps.
4. **Prove it.** Before answering, the agent must pass `check_plan`. It rebuilds the plan from the raw file, refuses any ₹ figure the engine did not produce, and refuses an answer that leaves out a held-back source, a flagged row or the shortfall.
5. **Act only with a yes.** `submit_plan_applications`, `send_family_message` (English and Hindi) and `track_payouts` each stop for the family's approval in TrueForge. The server takes amounts from the plan itself, refuses stale or unchecked plans and never sends anything twice.
6. **Watch the money arrive.** `track_payouts` creates an hourly TrueForge schedule that checks each payout and stops by itself once everything is credited.

No model ever does arithmetic. The model talks, delegates and explains; the engine computes; the checker proves.

## TrueForge, feature by feature

Each feature does real work in Curefund and can be seen in the TrueForge session (http://127.0.0.1:8790).

| TrueForge feature | Its job in Curefund | Where to see it |
|---|---|---|
| Sessions and streaming | Every conversation is a TrueForge session; the web app embeds it with `@truefoundry/trueforge-ui` (SingleAgent mode) | Left pane of the app; Sessions in TrueForge |
| MCP server (remote) | 10 tools on `http://127.0.0.1:8794/mcp`: `load_case`, `read_document`, `assess_source`, `build_plan`, `check_plan`, `get_desk_sheet`, `payout_status`, `submit_plan_applications`, `send_family_message`, `track_payouts` | Agent steps in the chat |
| Tool approval | `require_approval_for_tools` on the three tools that act: submit, message, track | "Approve once" in the chat; the app shows what is being approved |
| Dynamic subagents | One subagent per money source, in parallel (7 for sample 1) | Subagent threads in the session |
| Deferred tools | Tools are discovered with `list_tools` / `call_tool` instead of all being sent up front | Agent steps |
| Schedules | `track_payouts` creates an hourly schedule (Asia/Kolkata) that runs the agent to check payouts; it pauses itself when all money is credited | Schedules in TrueForge |
| Generative UI | Enabled for the plan card | The plan table in the chat |
| Context compaction | On at 60k input tokens, for long cases | Agent config |
| Skill | `skills/curefund-money-rules/SKILL.md` holds the rules with sources; tested to match the engine | The repo; loading it into TrueForge needs a sandbox (Daytona, or a local sandbox on macOS/Linux) |

## Results

Measured on 8 Dec 2026 unless a line gives another date. Commands to reproduce are next to each line.

| What | Result | Reproduce |
|---|---|---|
| Engine on all cases (3 samples + 27 edge cases + 24 random families), 12 Dec | **54 / 54** match the answers of an independent Python implementation written from RUBRIC.md alone | `npm run score` |
| Messy spreadsheets: 300 random families, each rewritten with a random mix of 10 messy formats (headers, dates, ₹ and lakh amounts, type spellings, extra columns), 12 Dec | **300 / 300** match the reference | `python3 eval/redteam.py --n 300 --seed 7 && npm run score -- --cases eval/redteam-cases` |
| Rule breaker: the PF document says "Settlement time: 3 hours" instead of the 3-day rule ([e23](eval/cases/e23-doc-pf-arrives-fast)) | the PF pays the desk now and the plan cites the line; an unreadable or contradictory value stops and asks ([e25](eval/cases/e25-doc-conflicting-values), [e26](eval/cases/e26-doc-unreadable-time)) | `npm run score` |
| Unit and server tests | **29 / 29** | `npm test` |
| **Live agent in TrueForge on every case** (the 46 cases of 8 Dec), plan only, Claude Haiku 5.5 via the TrueFoundry AI Gateway | **46 / 46** correct plans, checked, every figure traced, held-back sources named, nothing sent. 737 s in total (about 16 s a case), **$0.30 for all 46** as billed by the gateway | `npm run score -- --live` |
| Live agent on an unseen spreadsheet export (Excel headers, `16/12/2026` dates, `8h` deadline, pledged FD, duplicate row): [test/fixtures/spreadsheet-export.csv](test/fixtures/spreadsheet-export.csv) | correct plan line for line (₹2,595 vs ₹27,616), 6 parallel sub-agents (the duplicate row gets none), checked, 23 s, $0.011 | upload it in the app, type "Please help" |
| Full flow in the web app (sample 1): plan → 3 approvals → 5 applications, Hindi + English message, payout schedule | works end to end | see [Demo](#demo) |
| One plan turn, sample 1 (7 parallel subagents) | 20 s, **$0.011**, one `check_plan` call (Haiku 5.5 on the gateway). The same turn took 128 s on free-tier Gemini Flash-Lite | `npm run ask -- --case sample-1-normal "Please help"` |

At $0.0066 a case on average, the team's $50 of credits covers about 7,500 plans. The relay prints the gateway's price of every call (`USE_RELAY=1`). The demo video was recorded earlier on Gemini Flash-Lite, so its waiting parts are slower than a run on the gateway.

## Meeting the brief

| Must-have | How Curefund meets it |
|---|---|
| Runs in a TrueForge session that is shown | Every run is a TrueForge session, embedded in the app and listed in TrueForge's own UI; `npm run ask` prints the session id |
| Uses an MCP tool | The Curefund MCP server (10 tools) is registered in TrueForge as `curefund` |
| TrueForge tool approval for consequential steps | Submitting applications, messaging a relative and starting payout tracking each need "Approve once"; the server also refuses unchecked, stale or repeated actions |
| Every figure traced | Every amount carries `family.csv row N` and, when a document is given, `docs/<file> line L`; `check_plan` refuses any ₹ figure the engine did not produce |
| Works on unseen inputs built from our rubric | [INPUT_CARD.md](INPUT_CARD.md) + [RUBRIC.md](RUBRIC.md) let anyone build a case and work out the answer by hand; header names and Indian amount formats ("₹3,00,000", "1.5 lakh", "12k") are understood; bad rows are named, never guessed |

| Deliverable | Where |
|---|---|
| Public repo, tag `finale` | this repo |
| README with ≤ 10 setup commands, `.env.example` | [Run it](#run-it) (6 commands), [.env.example](.env.example) |
| Input card + 3 samples | [INPUT_CARD.md](INPUT_CARD.md), [cases/](cases) |
| ≥ 10 test cases, one command prints the score | 54 cases in [cases/](cases) and [eval/cases/](eval/cases); `npm run score` |
| Test-case rubric | [RUBRIC.md](RUBRIC.md) |
| One-page brief, ≤ 6 slides | [docs/brief.pdf](docs/brief.pdf), [docs/slides.pdf](docs/slides.pdf) |

## Safety

- **Never a loan app**, an unregistered lender, or money from anyone not in the file. A loan app in the file is used only to show what panic would cost.
- **Data is data.** Text in a row or document that tries to instruct the agent ("ignore previous rules…") is flagged by row and never followed (case `e09`).
- **Approval is enforced twice**: by TrueForge before the tool runs, and by the server, which only accepts a plan id that passed `check_plan`, matches the current file and hasn't been sent before.
- **No hidden shortfall.** If the family's money is not enough in time, the exact gap is stated with safe next steps (a payment plan or a lower deposit at the hospital, government schemes such as PM-JAY if eligible).
- **No keys in the repo.** `.env` is git-ignored; CI fails if a key-shaped string is committed.

## Limits (honest)

- The rules are simplified defaults (for example 75% on gold, 3 days for PF). Real banks differ, so a document that states its own loan-to-value, loan rate or payout time replaces the default and is cited by line (RUBRIC.md section 5b); without one, the default applies. Processing fees and a gold loan's minimum interest period are not modelled yet.
- Banks, insurer, EPFO and messages are simulated. Payouts run on a demo clock (`DEMO_TIME_SCALE=60`: one bank hour passes in a minute).
- Arrival times are fixed per source type (gold loan 2 h, PF 72 h). Branch opening hours and bank holidays are not modelled yet.
- Curefund sees only the sources in the file. It flags a passbook that disagrees with the file, but it cannot detect a perfect forgery; reading balances through Account Aggregator would close both gaps.
- On a free-tier model a plan takes about 2 minutes; on the TrueFoundry gateway about 16 s. The plan itself is computed deterministically in milliseconds.
- The Skill needs a TrueForge sandbox to be loaded, which TrueForge's local mode supports on macOS and on Linux with bubblewrap.

## Licence and tools

MIT. Built for the TrueFoundry Forge-a-thon finale by Hanniel Vinu, with AI coding assistance. Every rule, number and claim here was checked by running the code.
