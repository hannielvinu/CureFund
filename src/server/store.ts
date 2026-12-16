// Persistent state for the server: the active case, the latest plan, and the mock institutions'
// records (applications, outbox, schedule). Saved to data/state.json so a restart loses nothing.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { LoadedCase, Plan, loadCaseDir, planCase, parseFamilyCsv } from '../engine';

export interface Application {
  ref: string;
  planId: string;
  sourceId: string;
  institution: string;
  label: string;
  amount: number;
  role: string;
  hours: number;
  submittedAt: string;
  /** Real hours scaled by DEMO_TIME_SCALE (60 = an hour passes in a minute) so payouts can be watched live. */
  dueAt: string;
}

export interface OutboxMessage { id: string; planId: string; to: string; language: string; body: string; sentAt: string }

export interface ServerState {
  caseName: string | null;
  caseCsv: string | null;
  caseDocs: Record<string, string>;
  plans: Record<string, { plan: Plan; builtAt: string; checked: boolean }>;
  latestPlanId: string | null;
  applications: Application[];
  outbox: OutboxMessage[];
  schedules: { planId: string; scheduleId: string; createdAt: string; stoppedAt?: string }[];
  events: { at: string; kind: string; text: string }[];
  /** Sources the agent (or a subagent) has checked for the active case, for the live Money Map. */
  assessedIds: string[];
  /** Live mode: real services (hospital, lenders, insurer, relatives' phones). See src/server/live.ts. */
  live: LiveState;
}

export interface LiveItem {
  key: string; sourceId: string; holder: string; type: string; role: string; amount: number;
  kind: 'payment' | 'preauth' | 'loan' | 'late';
  status: 'requested' | 'pending' | 'disbursed' | 'paid' | 'approved' | 'failed' | 'declined';
  ref: string; payUrl: string; reason: string | null; at: string;
}
export interface LiveState {
  admissionId: string | null; deadlineAt: string | null; clearedAt: string | null;
  declined: Record<string, string>; items: LiveItem[];
  relatives: Record<string, { code: string; chatId?: number; inbox: { at: string; text: string; payUrl?: string; itemKey?: string }[] }>;
  need: { amount: number; hours: number; patient: string; hospital: string } | null;
  sessionId: string | null;
  /** Papers read by the camera (see papers.ts); photos themselves are kept in memory only. */
  papers?: unknown[];
}
export const emptyLive = (): LiveState => ({ admissionId: null, deadlineAt: null, clearedAt: null, declined: {}, items: [], relatives: {}, need: null, sessionId: null });

const empty = (): ServerState => ({ caseName: null, caseCsv: null, caseDocs: {}, plans: {}, latestPlanId: null, applications: [], outbox: [], schedules: [], events: [], assessedIds: [], live: emptyLive() });

export class Store {
  state: ServerState;
  readonly casesDir: string;
  private file: string;

  constructor(readonly dataDir: string, casesDir: string) {
    this.casesDir = casesDir;
    fs.mkdirSync(dataDir, { recursive: true });
    this.file = path.join(dataDir, 'state.json');
    this.state = fs.existsSync(this.file) ? { ...empty(), ...JSON.parse(fs.readFileSync(this.file, 'utf8')) } : empty();
  }

  save(): void {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 1));
    fs.renameSync(tmp, this.file);
  }

  log(kind: string, text: string): void {
    this.state.events.push({ at: new Date().toISOString(), kind, text });
    if (this.state.events.length > 500) this.state.events.splice(0, this.state.events.length - 500);
    this.save();
  }

  listCases(): string[] {
    if (!fs.existsSync(this.casesDir)) return [];
    return fs.readdirSync(this.casesDir).filter(d => ['family.csv', 'family.xlsx'].some(f => fs.existsSync(path.join(this.casesDir, d, f)))).sort();
  }

  /** Make a case folder from cases/ the active case. */
  useCaseDir(name: string): LoadedCase {
    const dir = path.resolve(this.casesDir, name);
    if (!dir.startsWith(path.resolve(this.casesDir) + path.sep)) throw new Error('Unknown case.');
    const c = loadCaseDir(dir);
    this.setCase(c.name, c.csv, c.docs);
    return c;
  }

  /** An uploaded case (the judges' input): family.csv text plus any documents. */
  setCase(name: string, csv: string, docs: Record<string, string>): void {
    this.state.caseName = name;
    this.state.caseCsv = csv;
    this.state.caseDocs = docs;
    this.state.latestPlanId = null;
    this.state.assessedIds = [];
    this.state.live = { ...emptyLive(), relatives: this.state.live?.relatives ?? {}, need: this.state.live?.need ?? null, papers: this.state.live?.papers ?? [] };
    this.log('case', `Case "${name}" loaded (${Object.keys(docs).length} documents).`);
  }

  activeCase(): LoadedCase {
    if (!this.state.caseCsv || !this.state.caseName) throw new Error('No case is loaded. Load a family.csv in the Curefund app or call load_case with a case name.');
    return { dir: '', name: this.state.caseName, csv: this.state.caseCsv, docs: this.state.caseDocs, parsed: parseFamilyCsv(this.state.caseCsv) };
  }

  buildPlan(): { planId: string; plan: Plan } {
    const c = this.activeCase();
    const plan = planCase(c, this.state.live.declined);
    const planId = 'P-' + createHash('sha256').update(c.csv + JSON.stringify(c.docs) + JSON.stringify(plan.allocations)).digest('hex').slice(0, 10);
    this.state.plans[planId] = { plan, builtAt: new Date().toISOString(), checked: this.state.plans[planId]?.checked ?? false };
    this.state.latestPlanId = planId;
    this.log('plan', `Plan ${planId}: ${plan.status}, covered ₹${plan.coveredInTime} of ₹${plan.need}, family cost ₹${plan.familyCost}.`);
    return { planId, plan };
  }

  getPlan(planId?: string): { planId: string; plan: Plan; checked: boolean } {
    const id = planId || this.state.latestPlanId;
    if (!id || !this.state.plans[id]) throw new Error('No plan yet. Call build_plan first.');
    return { planId: id, ...this.state.plans[id] };
  }
}
