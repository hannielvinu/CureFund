# Curefund

**When the hospital wants a deposit before treatment, Curefund finds the cheapest money that reaches the desk in time, and acts only with your yes.**

A TrueForge finance agent. It reads one file of what a family has (savings, health insurance, fixed deposits, gold, provident fund, credit cards), finds the money that can reach the hospital before the deadline, lets slower and cheaper money repay the expensive part, checks every rupee against the file, and asks the family before it sends a single application.

> 2 a.m., a cardiac ward in Pune. The desk needs ₹3,00,000 in 10 hours. The phone already shows a loan-app ad: ₹3 lakh "instantly" at 36% a year. Curefund shows the family they don't need it: their own money covers the deposit in time for **₹3,176**, instead of **₹26,630**.

| | |
|---|---|
| Try a case in 60 seconds | [Run it](#run-it) → open http://127.0.0.1:8794 → pick "Ramesh, heart attack" → type "Please help" |
| Make your own case | [INPUT_CARD.md](INPUT_CARD.md): one `family.csv`, three samples |
| How a case is judged | [RUBRIC.md](RUBRIC.md): every rule, a worked example, what counts as correct |
| Score it | `npm run score` (engine, 45 cases) · `npm run score -- --live` (the agent in TrueForge) |
| The TrueForge agent | [agent/curefund.agent.json](agent/curefund.agent.json) · Skill: [skills/curefund-money-rules](skills/curefund-money-rules/SKILL.md) |

All people, banks and amounts in this repo are synthetic. Banks, insurer, EPFO and the message outbox are simulated; no real money moves.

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

Other ways in:

```bash
npm run ask -- --case sample-2-hard "Please make the plan."   # a TrueForge session from the terminal
npm test                                                       # 19 unit and server tests
npm run score                                                  # the engine on all 45 cases
npm run score -- --live --limit 5                              # the agent in TrueForge, plan only
```
