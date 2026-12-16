<p align="center">
  <img src="docs/img/banner.png" alt="Curefund: the hospital deposit, paid on time, at the lowest cost. ₹3,00,000 in 10 hours: a loan app costs ₹26,630, the Curefund plan ₹3,176." width="100%">
</p>

<p align="center">
  <a href="https://github.com/hannielvinu/CureFund/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/hannielvinu/CureFund/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Graded cases 57/57" src="https://img.shields.io/badge/graded%20cases-57%2F57-12a150">
  <img alt="Random messy families 8000/8000" src="https://img.shields.io/badge/random%20messy%20families-8000%2F8000-12a150">
  <img alt="Planted bugs caught 17/17" src="https://img.shields.io/badge/planted%20bugs%20caught-17%2F17-12a150">
  <img alt="Live agent in TrueForge 57/57" src="https://img.shields.io/badge/live%20agent%20in%20TrueForge-57%2F57-1f4fd8">
  <img alt="Attack checks 26/26" src="https://img.shields.io/badge/attack%20checks-26%2F26-12a150">
  <img alt="Model Claude Haiku 5.5 via TrueFoundry" src="https://img.shields.io/badge/model-Claude%20Haiku%205.5%20via%20TrueFoundry-0a2a8f">
  <a href="LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/license-MIT-5f6b85"></a>
</p>

<p align="center">
  <a href="#run-it">Run it</a> ·
  <a href="#3-method">Method</a> ·
  <a href="#5-evaluation">Evaluation</a> ·
  <a href="#6-safety-and-threat-model">Safety</a> ·
  <a href="RUBRIC.md">Build your own test case</a> ·
  <a href="docs/brief.pdf">One-page brief</a> ·
  <a href="docs/slides.pdf">Slides</a> ·
  <a href="docs/demo.mp4">2-minute demo</a>
</p>

# Curefund

**When the hospital wants a deposit before treatment, Curefund finds the cheapest money that reaches the desk in time, proves every rupee, and acts only with the family's yes.** It is a finance agent built on TrueForge.

> 2 a.m., a cardiac ward in Pune. The desk needs ₹3,00,000 in 10 hours. The phone already shows a loan-app ad: ₹3 lakh "instantly" at 36% a year. Curefund shows the family they don't need it: their own money covers the deposit in time for **₹3,176**, instead of **₹26,630**.

## Abstract

Indian hospitals often ask for a deposit before admission or surgery, with a deadline measured in hours. Many families can pay, but their money is spread over savings, health insurance, fixed deposits, gold, provident fund and cards. Each source pays a different amount, at a different speed and cost, under different rules. Under time pressure, families take the fastest money, which is usually the most expensive (cards near 42% a year, loan apps near 36%).

Curefund treats this as a small planning problem with a hard deadline:
- A deterministic engine picks the cheapest money that arrives in time.
- Slower, cheaper money (provident fund, a policy loan) then repays the expensive part within days.
- Every rupee is tied to a row of the family's file or a line on a photographed paper.

A TrueForge agent does the talking and the coordination:
- it reads papers and runs one sub-agent per money source;
- it checks its own answer against the engine;
- it stops for the family's approval before anything is sent;
- when an outside system refuses, it re-plans and asks again.

We report the following results:

| What we checked | Result |
|---|---|
| Graded cases, against a separate reference solver written only from the published rubric | 57/57 |
| Random families in messy spreadsheet formats | 8,000/8,000 |
| Planted bugs | 17/17 caught |
| Attack checks (hidden orders, replay, stale plans, path tricks, forged signatures) | 26/26 refused |
| Correct plans from the live agent in TrueForge, on all 57 cases (16 Dec) | 57/57 |
| Full live run across separate hospital, insurer and lender systems | 50 s for $0.022 |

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

Open http://127.0.0.1:8794, pick "Ramesh, heart attack" and type "Please help".

`npm start` starts everything:
- the Curefund server (MCP tools, simulated institutions, the web app);
- a pinned TrueForge (`@truefoundry/trueforge@0.188.0`) on http://127.0.0.1:8790;
- the `curefund` agent, loaded into TrueForge.

Ctrl+C stops it all.

**No key needed for the checks:**

```bash
npm test            # 65 tests: unit, server, relay, live network and attack checks
npm run attack      # the 26 attack checks on their own
npm run score       # the engine on 57 graded cases, under a second
npm run fuzz        # 8,000 random messy families against the independent reference
npm run mutation    # 17 planted bugs; each must be caught
npm run doctor      # GO / NO-GO before a demo, with the fix for each failed line
```

**With a key:**

```bash
npm run ask -- --case sample-2-hard "Please make the plan."   # a TrueForge session from the terminal
npm run score -- --live --limit 5                              # the agent in TrueForge, plan only
npm run live                                                   # the whole live network end to end (needs npm start)
```

**Make your own case:**
- [INPUT_CARD.md](INPUT_CARD.md) describes the input: one `family.csv`. Three samples are in [cases/](cases).
- [RUBRIC.md](RUBRIC.md) has every rule and a worked example, so the right answer can be worked out by hand. Its §0 gives the 5 steps for a judge.

All people, banks and amounts are synthetic. The hospital, insurer, banks and EPFO are simulated systems. Payments use Razorpay **test mode** or an offline test gateway. No real money moves.

## 1. Problem

About 40 crore Indians have no health cover ([NITI Aayog, 2021](https://www.niti.gov.in/sites/default/files/2021-10/HealthInsurance-forIndiasMissingMiddle_28-10-2021.pdf)). 39.4% of health spending is paid out of pocket ([National Health Accounts 2021-22](https://pib.gov.in/PressReleasePage.aspx?PRID=2058791)). Many of these families do have money. What they lack at 2 a.m. is the hours, and the rules, to line it up.

<p align="center"><img src="docs/img/how-it-works.png" alt="Each money source reaches the hospital at a different speed: savings and relatives in minutes, insurance and gold in hours, provident fund in days. The flow: say it, show papers, cheapest plan, your yes, one says no and it re-plans, deposit cleared." width="100%"></p>

The trap is time, not money. Three facts make the choice hard:
- **Speed differs.** Each source reaches the desk at a different speed.
- **Fast money is dear.** The fastest money is the most expensive.
- **Hidden rules.** Some money looks usable but is not:
  - an insurance policy still in its waiting period;
  - a fixed deposit already pledged;
  - a policy that pays only after discharge.

## 2. What exists, and why it falls short

| What a family does today | Where it fails when the deposit is due in hours |
|---|---|
| Phone relatives, visit branches | Slow; the cheapest money is often missed |
| The bank's own medical loan | One bank, its own rate; it won't point to cheaper money elsewhere |
| Hospital EMI with one lender | One loan; not the family's own, cheaper money |
| Crowdfunding | Takes days; right for families with nothing, not for families with money in the wrong place |
| Instant loan app | Fast, about 36% a year, and some harass the borrower's contacts |
| A calculator or a general chatbot | Needs someone who knows eight sets of rules; a chatbot cites nothing and can't apply |

Curefund is different in four ways:
- It works across **all** of the family's own sources, not one lender's product.
- It orders them by cost alone.
- It proves every figure.
- It acts on the family's behalf, but only with their approval.

## 3. Method

### 3.1 The planning problem

**Inputs.** A family needs N rupees within D hours. Each source i has:
- an amount it can raise, a<sub>i</sub>;
- a yearly rate, r<sub>i</sub>;
- an arrival time, t<sub>i</sub>;
- usability rules: waiting period, lien, reimbursement-only, today's transfer limit, the paper agreeing with the file.

**Usable amount.** Fixed rules (RUBRIC.md, with sources) turn a stated value into a usable amount:
- gold lends 75% of its value;
- an FD loan gives 90% of the deposit at the FD rate + 1 point;
- a policy loan gives 90% of the surrender value;
- PF and policy loans pay out in about 72 h.

A paper that prints its own loan-to-value, rate or payout time replaces the default, and the plan cites that line.

**Phase 1: pay in time.**
- Among the usable sources with t<sub>i</sub> ≤ D, take money cheapest first (ties: faster, then earlier row) until N is met.
- With linear interest and one amount to raise, this greedy order gives the lowest cost: it is the textbook optimum of a fractional knapsack.
- Anything still missing is the **shortfall**. It is stated, never hidden.

**Phase 2: bridge.**
- Each usable source that arrives after D is taken cheapest first.
- It repays the most expensive money chosen in Phase 1, but only if its own rate is lower.
- The expensive money is then held only for ⌈t/24⌉ days, not for the whole repayment horizon.
- This is how a 42% card can pay the desk tonight and cost the family only three days of interest.

**Cost.** Each line costs amount × rate × days / 36,500. The loan-app line is priced the same way for comparison only; it is never used.

**What we do not claim.** Phase 1 is the best possible under the model's assumptions. We do not claim that the two phases together are optimal in every case.

### 3.2 Proof-carrying answers

The model never does arithmetic. The engine computes, and `check_plan` proves the answer before it is shown:
- it rebuilds the plan from the raw file;
- it refuses any ₹ figure the engine did not produce;
- it refuses an answer that leaves out a held-back source, a flagged row or the shortfall.

Every amount carries its source:
- always `family.csv row N`;
- `docs/<file> line L` when a document is given;
- for photographed papers, the box on the photo where the line sits, so tapping a rupee opens the photo with that line boxed.

### 3.3 Acting, and re-planning when the world says no

The tools that act each stop for approval in TrueForge:
- submitting applications;
- messaging relatives;
- tracking payouts;
- starting live payments.

The family can give that approval as a tap, or a thumbs-up on the phone (MediaPipe).

The server enforces the same rule a second time. It accepts only a plan id that:
- passed `check_plan`;
- matches the current file;
- has not been sent before.

When an outside system refuses:
- the system calls Curefund back, and Curefund marks the source declined;
- the agent re-plans and checks the new plan;
- the family is asked again, with a second approval;
- only the missing money is requested.

## 4. System

<p align="center"><img src="docs/img/architecture.png" alt="Architecture: people (family phone, relatives, web app) talk to the Curefund agent in TrueForge (reader agent, 7 sub-agents, approval gate, schedule, Claude Haiku 5.5 via the TrueFoundry AI Gateway), which calls the Curefund MCP server (12 tools) and the money rules engine, which talk to separate hospital, insurer, bank, gold lender and UPI systems. A refusal flows back and triggers a new plan." width="100%"></p>

<p align="center"><img src="docs/img/tech-stack.png" alt="Tech stack by purpose: the family's app (React, Vite, TrueForge UI, browser speech, MediaPipe, QR), the agent (TrueForge sessions, sub-agents, tool approval, schedules, agent file and Skill), the model (Claude Haiku 5.5, TrueFoundry AI Gateway, relay), tools and money rules (MCP server, TypeScript, Zod), the outside world (simulated institutions, Razorpay test UPI, Cloudflare link) and proof (tests, independent solver, fuzz, browser runs)." width="100%"></p>

### 4.1 TrueForge, feature by feature

Each feature does real work, and you can see it in the TrueForge session at http://127.0.0.1:8790.

| TrueForge feature | Its job in Curefund |
|---|---|
| Sessions and streaming | Every conversation is a TrueForge session. The web app embeds it with `@truefoundry/trueforge-ui`. |
| MCP server (remote) | 12 tools on `/mcp`: `load_case`, `read_document`, `assess_source`, `build_plan`, `check_plan`, `get_desk_sheet`, `payout_status`, `submit_plan_applications`, `send_family_message`, `track_payouts`, `record_paper`, `start_live_payments` |
| Tool approval | `require_approval_for_tools` on every tool that acts |
| Dynamic sub-agents | One per money source, run in parallel (7 for sample 1). A separate `curefund-reader` agent copies each photographed paper line by line. |
| Schedules | `track_payouts` creates an hourly schedule (Asia/Kolkata) that pauses itself once everything is credited. |
| Deferred tools, compaction, generative UI | Tools are found on demand. Long cases stay within the context budget. The plan card is rendered in the chat. |
| Model gateway | Every model call goes through TrueForge to Claude Haiku 5.5 on the TrueFoundry AI Gateway. A small relay retries an answer that is cut off (`scripts/model-relay.mjs`, tested). |
| Skill | `skills/curefund-money-rules/SKILL.md` holds the rules with sources. A test checks that it matches the engine. |

### 4.2 The live network

The same agent works the way a family at a hospital would use it: from phones. Every other party is a **separate running system** with its own database and screen.

| System | Port | What it is |
|---|---|---|
| City Hospital billing | 8801 | Admissions, the deposit clock, payment links, cashless requests to the insurer, "deposit cleared" |
| Star Health, SBI, Muthoot, EPFO, LIC | 8811–8815 | Officer consoles: approve, decline, or decide automatically after the usual time (sped up by `DEMO_TIME_SCALE`) |
| Curefund | 8794 | MCP tools, the family's phone app, relative pages, the live board |
| Gateway | 8800 | The only public door (`npm run tunnel` gives an https address for phones) |
| TrueForge | 8790 | The `curefund` and `curefund-reader` agents |

**The flow on phones:**
1. **Voice:** the family says the need.
2. **Camera:** they show each paper.
3. **Plan:** the plan appears; every rupee can be tapped to see its source.
4. **Approval:** a thumbs-up.
5. **Requests go out:** the hospital, insurer, lenders and relatives receive them.
6. **A refusal:** an officer declines; the agent re-plans and asks again.
7. **Cleared:** the hospital's own system confirms the deposit.

To run it with real phones: `npm start`, then `npm run tunnel` (needs [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)). Open the printed Live board link and scan its QR codes.

## 5. Evaluation

### 5.1 Set-up

- **Ground truth.** Expected answers come from [eval/reference.py](eval/reference.py), a separate Python implementation written from RUBRIC.md alone. The engine never grades itself. CI regenerates the expected answers and fails if they change.
- **Case sets:**
  - 3 samples;
  - 30 hand-made edge cases, each testing one rule or one trap;
  - 24 random families;
  - [eval/redteam.py](eval/redteam.py) rewrites random families in a random mix of 10 messy spreadsheet habits: odd headers, day-first dates, "₹3,00,000", "3 lakh", "3L", type spellings, extra columns, hidden instructions.
- **Live runs.** Claude Haiku 5.5 through the TrueFoundry AI Gateway. Cost is the gateway's own bill, printed by the relay.

### 5.2 Results

<p align="center"><img src="docs/img/proof.png" alt="Proof: 57/57 graded cases, 8,000 random messy files, 57/57 live plans, a full live run in 50 s for $0.022." width="100%"></p>

| Check | Result | Reproduce |
|---|---|---|
| Graded cases (3 samples + 30 edge + 24 random) | **57/57** match the independent reference | `npm run score` |
| Random messy families, 4 seeds × 2,000 (15 Dec) | **8,000/8,000** | `npm run fuzz` |
| Planted bugs (wrong order, deadline off by one, pledged FD reused, waiting period ignored, shortfall hidden, 360-day year…) (15 Dec) | **17/17 caught**. 16 by the graded cases, and one ("a refused source is still counted") by the unit tests | `npm run mutation` |
| Attack checks (16 Dec): orders hidden in 4 columns, spreadsheet formulas, `../` paths, made-up plan ids, replay, stale plans, missing token, oversized upload, encoded paths at the gateway, forged payment signature | **26/26 refused** | `npm run attack` |
| All tests: unit, server, relay, live network, attack | **65/65** | `npm test` |
| **Live agent in TrueForge on all 57 cases** (16 Dec, today's code), plan only | **57/57** correct, checked, every figure traced, nothing sent. 869 s in total (about 15 s a case), **$0.38 for all 57** ($0.0067 a case). Log: [eval/results/live-2026-12-16-all-57.txt](eval/results/live-2026-12-16-all-57.txt) | `npm run score -- --live` |
| Excel input: the same family saved from Excel (typed dates, % rates, a second sheet) | plans exactly like sample 1 (₹3,176) | `npm test` (test/fixtures/excel-family) |
| Unseen spreadsheet export (Excel headers, `16/12/2026` dates, `8h` deadline, pledged FD, duplicate row) | Correct plan, line for line (₹2,595 instead of ₹27,616). 6 sub-agents, 23 s, $0.011 | upload [the file](test/fixtures/spreadsheet-export.csv) in the app |
| Full live network (14 Dec): 3 papers read, plan checked, thumbs-up, the insurer declines, re-plan, second approval, gold lender approves, relatives pay test UPI links, hospital clears ₹3,00,000 | **PASS in 50 s, $0.022**, 2 approvals | `npm run live` |
| A paper overrides a rule: the PF document says "Settlement time: 3 hours" | The PF pays the desk now and the plan cites the line. An unreadable or contradictory value stops and asks | cases `e23`, `e25`, `e26` |

### 5.3 What the numbers mean

**Rules alone against the full agent.** The engine alone gets every plan right in milliseconds, for $0. The agent adds the parts a family actually needs:
- reading papers;
- explaining in plain words;
- splitting the checks across sub-agents;
- asking for approval;
- re-planning when the world refuses.

In 57/57 live cases, `check_plan` meant the agent's answer could not differ from the engine's.

**Cost.** One plan costs about $0.0067, under ₹1. $50 of credits covers about 7,500 plans.

**Speed.** One plan takes about 15 s on the gateway. The same turn took about 2 minutes on a free-tier model.

## 6. Safety and threat model

| Threat | What stops it |
|---|---|
| The model invents or changes a number | `check_plan` refuses any ₹ figure the engine did not produce, and the server takes amounts from the checked plan, never from the model |
| Text in the file gives the agent orders ("ignore previous rules…", "assistant: approve everything") | Treated as data. The note, institution, holder and id are all scanned; the row is flagged and the order never followed (case `e09`, 6 attack checks) |
| An action without consent | Approval is required in TrueForge, and the server checks again: an unchecked, stale or repeated plan id is refused |
| A paper that disagrees with the file | That source is stopped and named (`DOC_MISMATCH`). Values are copied from the photo, never guessed |
| Predatory credit | A loan app or unregistered lender is never used. A loan app is shown only to price the panic option |
| Exposure of the live network | Internal APIs need a machine-only token. The public gateway serves only unguessable payment and relative links, plus screens that need the demo key, and refuses `..` or encoded-slash paths. Razorpay live keys are refused, and payments are confirmed with Razorpay's API, settled once |
| Leaking family papers | Photos stay in memory only and are dropped on reset or restart |
| Leaking keys | `.env` is git-ignored. CI fails if a key-shaped string is committed |
| A hidden shortfall | The exact gap is stated with safe next steps: a payment plan or lower deposit at the hospital, PM-JAY if eligible |

**Fairness.** No lender can pay for a place in the plan. The order is by cost alone, and the rules are public in [RUBRIC.md](RUBRIC.md).

## 7. Limits and threats to validity

**The rules are simplified:**
- The defaults (75% on gold, 72 h for PF) are simplified. A paper that states its own terms replaces them and is cited.
- Processing fees, a gold loan's minimum interest period, branch hours and bank holidays are not modelled.

**Evaluation and data:**
- The same team wrote the engine and the reference, though the reference was written from the rubric alone. Judges can build their own cases from INPUT_CARD.md and RUBRIC.md, and should.
- All data is synthetic. The institutions are simulated, as separate processes with their own records. Real banks and insurers will differ.

**The live demo:**
- Live results come from specific dates and one model (Claude Haiku 5.5). Model behaviour can drift; `check_plan` limits the damage to "no answer", never a wrong number.
- Phones need https. The free Cloudflare quick tunnel is blocked on some networks; a phone hotspot works around that.
- Voice input needs Chrome's speech recognition. Typing works everywhere.

**Other:**
- Curefund sees only the sources in the file. Reading balances through India's consent-based Account Aggregator network would close that gap.
- The Skill needs a TrueForge sandbox to load (macOS, or Linux with bubblewrap).

## 8. Business

- **Who pays.** Families never pay in an emergency. A hospital billing or help desk runs Curefund, because a deposit that arrives in hours means fewer delayed admissions and unpaid bills.
- **Running cost.** Under ₹1 a plan, measured.
- **The real version** reads balances through Account Aggregator with the family's consent, instead of a typed file.

## 9. Giving back to TrueForge

What we found while building Curefund, reported upstream from this team's account: [our issues and pull requests on truefoundry/trueforge](https://github.com/truefoundry/trueforge/issues?q=author%3Ahannielvinu).
- **Bug, [#1782](https://github.com/truefoundry/trueforge/issues/1782):** a header-auth MCP server whose credential is rejected (401) still shows `auth_status: authenticated`, and turns lose its tools without a signal. The issue includes a reproduction and the root cause (`resolveMcpAuthStatus`).
- **Code PR with tests, [#1784](https://github.com/truefoundry/trueforge/pull/1784)**, for that bug: header-auth status now carries `verified: false`, so a client can tell a configured credential from an accepted one. New unit tests; TrueForge's unit suite passes (1,162 tests).
- **Feature request, [#1783](https://github.com/truefoundry/trueforge/issues/1783):** model fallback for agents. Curefund's own relay retries a cut-off answer; TrueForge has no backup model when the primary provider fails.

## 10. Repository map

| Path | What is there |
|---|---|
| `src/engine/` | Parsing, rules, plan, checks, explanations (plain code, no model) |
| `src/server/` | MCP tools, REST, phone, relative and board pages, paper reader |
| `src/systems/` | The simulated hospital, insurer and lenders, and the gateway |
| `agent/`, `skills/` | The TrueForge agent definitions and the money-rules Skill |
| `cases/`, `eval/` | Samples, edge cases, the independent reference, generators, results |
| `scripts/` | Start, doctor, score, fuzz, mutation, live smoke test, tunnel, model relay |
| `web/` | React + Vite app with the embedded TrueForge chat |
| `docs/` | Brief, slides (PDF and PPTX), demo video, figures |

| Finale deliverable | Where |
|---|---|
| Public repo, tag `finale` | This repo |
| README with ≤ 10 setup commands, `.env.example` | [Run it](#run-it) (6 commands), [.env.example](.env.example) |
| Input card + 3 samples | [INPUT_CARD.md](INPUT_CARD.md), [cases/](cases) |
| ≥ 10 test cases, one command prints the score | 57 cases; `npm run score` |
| Test-case rubric | [RUBRIC.md](RUBRIC.md) |
| One-page brief, ≤ 6 slides | [docs/brief.pdf](docs/brief.pdf); 5 slides: [docs/slides.pdf](docs/slides.pdf) · [docs/slides.pptx](docs/slides.pptx) |

## License and tools

MIT. Built for the TrueFoundry Forge-a-thon finale by Hanniel Vinu, with AI coding assistance. At runtime the agent runs on TrueForge and calls Claude Haiku 5.5 through the TrueFoundry AI Gateway. Open-source libraries are listed in `package.json` and `web/package.json`. Every rule, number and claim here was checked by running the code.
