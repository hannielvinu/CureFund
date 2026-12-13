// Live mode: the verified plan is carried out against separate systems, each over its own HTTP API.
//   - City Hospital billing system (src/systems/hospital.ts): admission, payment links (Razorpay test
//     mode or its offline test gateway), cashless pre-authorisation with the insurer.
//   - Lenders and EPFO (src/systems/institution.ts): loan and withdrawal requests, decided by an officer
//     or automatically after their usual time.
//   - Relatives' phones (src/server/relay.ts): each payer gets their own job and payment link.
// Every result comes back as a signed callback (/hooks/live). A refusal marks the source DECLINED and
// tells the agent in its TrueForge session, which rebuilds and re-checks the plan and asks the family
// to approve only what is new. Nothing here invents a number: amounts come from the engine's plan.
import { Store, LiveItem, emptyLive } from './store';
import { Plan } from '../engine';
import { callInternal, inr } from '../systems/common';
import { INSTITUTIONS } from '../systems/institution';
import { Relay } from './relay';

export interface LiveEnv { store: Store; trueforgeUrl: string; agentName: string; timeScale: number; relay: Relay; hospitalUrl: string; selfUrl: string }

const INST_FOR: Record<string, string> = { fd: 'sbi', gold: 'muthoot', health_insurance: 'starhealth', pf: 'epfo', policy_loan: 'lic' };
const instUrl = (slug: string) => `http://127.0.0.1:${INSTITUTIONS[slug].port}`;

export function liveSummary(store: Store) {
  const L = store.state.live;
  const paidNow = L.items.filter(i => i.status === 'paid' || (i.kind === 'preauth' && i.status === 'approved')).reduce((s, i) => s + i.amount, 0);
  return { ...L, relatives: Object.fromEntries(Object.entries(L.relatives).map(([k, v]) => [k, { code: v.code, telegram: !!v.chatId }])), paidNow };
}

/** Carry out the money that must reach the desk now (and file the slow money that repays later). */
export async function startLive(env: LiveEnv, planId: string, plan: Plan): Promise<{ created: LiveItem[]; skipped: string[]; admissionId: string }> {
  const { store } = env;
  const L = store.state.live;
  if (!L.admissionId) {
    const deadlineAt = new Date(Date.now() + (plan.deadlineHours * 3_600_000) / env.timeScale).toISOString();
    const r = await callInternal(`${env.hospitalUrl}/api/admissions`, { patient: plan.patient || L.need?.patient || 'Patient', amount: plan.need, deadline_at: deadlineAt, callback: `${env.selfUrl}/hooks/live` });
    if (!r?.admission) throw new Error('The hospital billing system did not answer. Is it running? (npm start starts it.)');
    L.admissionId = r.admission.id; L.deadlineAt = deadlineAt; store.save();
  }
  const created: LiveItem[] = [], skipped: string[] = [];
  const committed = (sourceId: string) => L.items.filter(i => i.sourceId === sourceId && !['failed', 'declined'].includes(i.status)).reduce((s, i) => s + i.amount, 0);
  const holderOf = (id: string) => plan.assessed.find(a => a.id === id)?.holder || 'Family';

  // What each source must deliver under this plan (a source can have a pay-now and a bridge line).
  const toDesk = new Map<string, { amount: number; type: string; role: string }>();
  const later = new Map<string, { amount: number; type: string }>();
  for (const a of plan.allocations) {
    if (a.role === 'repays_later') { const x = later.get(a.id) ?? { amount: 0, type: a.type }; x.amount += a.amount; later.set(a.id, x); continue; }
    const x = toDesk.get(a.id) ?? { amount: 0, type: a.type, role: a.role }; x.amount += a.amount; toDesk.set(a.id, x);
  }
  for (const [sourceId, x] of toDesk) {
    const missing = x.amount - committed(sourceId);
    if (missing <= 0) { skipped.push(`${sourceId} already in progress`); continue; }
    const holder = holderOf(sourceId);
    const key = `${L.admissionId}:${sourceId}:${committed(sourceId)}:${missing}`;
    const item: LiveItem = { key, sourceId, holder, type: x.type, role: x.role, amount: missing, kind: 'payment', status: 'requested', ref: '', payUrl: '', reason: null, at: new Date().toISOString() };
    if (x.type === 'savings' || x.type === 'credit_card') {
      await requestPayment(env, item, x.type === 'credit_card' ? 'Card payment' : 'Bank transfer / UPI');
    } else if (x.type === 'health_insurance') {
      item.kind = 'preauth';
      const r = await callInternal(`${env.hospitalUrl}/api/preauth`, { admission_id: L.admissionId, insurer: INSTITUTIONS.starhealth.name, insurer_url: instUrl('starhealth'), amount: missing, source_id: sourceId, idempotency_key: key });
      if (!r?.preauth) throw new Error('The hospital could not file the cashless request.');
      item.ref = r.preauth.ref || r.preauth.id; item.status = 'pending';
    } else {
      item.kind = 'loan';
      const slug = INST_FOR[x.type];
      const r = await callInternal(`${instUrl(slug)}/api/requests`, { kind: INSTITUTIONS[slug].kind, amount: missing, applicant: holder, source_id: sourceId, idempotency_key: key, callback: `${env.selfUrl}/hooks/live`, note: `For ${plan.patient || 'the patient'}'s hospital deposit` });
      if (!r?.request) throw new Error(`${INSTITUTIONS[slug].name}'s system did not answer.`);
      item.ref = r.request.ref; item.status = 'pending';
      env.relay.notify(holder, `${INSTITUTIONS[slug].name}: your ${INSTITUTIONS[slug].label.toLowerCase()} of ${inr(missing)} was applied for (ref ${item.ref}). When it is paid into your account, you will get a link to pay the hospital.`);
    }
    L.items.push(item); created.push(item); store.save();
  }
  for (const [sourceId, x] of later) {
    if (L.items.some(i => i.sourceId === sourceId && i.kind === 'late' && !['failed', 'declined'].includes(i.status))) continue;
    const slug = INST_FOR[x.type]; if (!slug) continue;
    const key = `${L.admissionId}:${sourceId}:late`;
    const r = await callInternal(`${instUrl(slug)}/api/requests`, { kind: INSTITUTIONS[slug].kind, amount: x.amount, applicant: holderOf(sourceId), source_id: sourceId, idempotency_key: key, callback: `${env.selfUrl}/hooks/live`, note: 'Repays the short bridge loan when it arrives' });
    if (r?.request) { const item: LiveItem = { key, sourceId, holder: holderOf(sourceId), type: x.type, role: 'repays_later', amount: x.amount, kind: 'late', status: 'pending', ref: r.request.ref, payUrl: '', reason: null, at: new Date().toISOString() }; L.items.push(item); created.push(item); }
  }
  store.log('live', `Live plan ${planId}: ${created.length} request${created.length === 1 ? "" : "s"} sent to the hospital, lenders and relatives.`);
  return { created, skipped, admissionId: L.admissionId! };
}

async function requestPayment(env: LiveEnv, item: LiveItem, purpose: string) {
  const L = env.store.state.live;
  const r = await callInternal(`${env.hospitalUrl}/api/payment-requests`, { admission_id: L.admissionId, payer: item.holder, amount: item.amount, purpose, source_id: item.sourceId, idempotency_key: item.key });
  if (!r?.request) throw new Error('The hospital billing system could not create the payment link.');
  item.ref = r.request.id; item.payUrl = r.pay_url; item.status = 'pending';
  env.relay.notify(item.holder, `City Hospital needs ${inr(item.amount)} from you now for the admission deposit. Tap to pay.`, item.payUrl, item.key);
}

/** Callbacks from the hospital and institutions. */
export async function onHook(env: LiveEnv, b: any): Promise<void> {
  const { store } = env;
  const L = store.state.live;
  const find = (pred: (i: LiveItem) => boolean) => L.items.find(pred);
  switch (b.event) {
    case 'payment.paid': {
      const it = find(i => i.ref === b.request_id); if (!it || it.status === 'paid') return;
      it.status = 'paid'; it.reason = null; store.log('live', `${it.holder} paid ${inr(it.amount)} (${b.payment_id}).`);
      env.relay.notify(it.holder, `Received: ${inr(it.amount)} reached City Hospital (${b.payment_id}). Thank you.`);
      break;
    }
    case 'payment.failed': {
      const it = find(i => i.ref === b.request_id); if (!it || it.status === 'failed') return;
      it.status = 'failed'; it.reason = b.reason || 'refused';
      await declineAndReplan(env, it, `${it.holder}'s payment of ${inr(it.amount)} failed: ${it.reason} (${b.payment_id || it.ref})`);
      break;
    }
    case 'preauth.approved': { const it = find(i => i.kind === 'preauth' && i.sourceId === b.source_id && i.status === 'pending'); if (it) { it.status = 'approved'; it.ref = b.ref || it.ref; store.log('live', `Insurer approved cashless ${inr(it.amount)} (${it.ref}).`); } break; }
    case 'preauth.rejected': { const it = find(i => i.kind === 'preauth' && i.sourceId === b.source_id && i.status === 'pending'); if (it) { it.status = 'declined'; it.reason = b.reason; await declineAndReplan(env, it, `the insurer rejected cashless ${inr(it.amount)}: ${b.reason}`); } break; }
    case 'request.approved': {
      const it = find(i => i.ref === b.ref); if (!it || it.status !== 'pending') return;
      if (it.kind === 'late') { it.status = 'disbursed'; store.log('live', `${b.institution} settled ${inr(it.amount)} (${it.ref}); it repays the bridge loan.`); env.relay.notify(it.holder, `${b.institution} has paid ${inr(it.amount)} (${it.ref}). Use it to repay the short gold loan first.`); break; }
      it.status = 'disbursed'; store.log('live', `${b.institution} disbursed ${inr(it.amount)} to ${it.holder} (${it.ref}).`);
      // The loan is in the holder's account; now it has to reach the hospital counter.
      const pay: LiveItem = { ...it, key: `${it.key}:pay`, kind: 'payment', status: 'requested', ref: '', payUrl: '', at: new Date().toISOString() };
      L.items.push(pay); store.save();
      await requestPayment(env, pay, `${b.institution} loan (${it.ref}) to the hospital`);
      break;
    }
    case 'request.declined': {
      const it = find(i => i.ref === b.ref); if (!it || it.status !== 'pending') return;
      it.status = 'declined'; it.reason = b.reason;
      await declineAndReplan(env, it, `${b.institution} declined ${it.holder}'s request for ${inr(it.amount)}: ${b.reason}`);
      break;
    }
    case 'admission.cleared': {
      L.clearedAt = b.cleared_at; store.log('live', `City Hospital: deposit cleared (${inr(b.received)}). Admission confirmed.`);
      for (const name of Object.keys(L.relatives)) env.relay.notify(name, `Good news: City Hospital confirms the deposit is cleared (${inr(b.received)}). The admission is confirmed.`);
      await tellAgent(env, `[Live update] City Hospital confirms the deposit is cleared (${inr(b.received)} received). Tell the family in two short sentences. Do not call any tool.`);
      break;
    }
  }
  store.save();
}

async function declineAndReplan(env: LiveEnv, it: LiveItem, what: string) {
  const { store } = env;
  store.state.live.declined[it.sourceId] = what;
  store.log('live', `REFUSED: ${what}. Re-planning without it.`);
  env.relay.notify(it.holder, `Your part (${inr(it.amount)}) did not go through. Curefund is re-planning; you may get a new request.`);
  await tellAgent(env, `[Live update] ${what}. The source ${it.sourceId} is now marked DECLINED. Call build_plan (it leaves ${it.sourceId} out), write a short update for the family and check it with check_plan, then call start_live_payments with the new plan_id: it only requests the money that is still missing. If there is a shortfall, say the exact amount and the safe next step.`);
}

/** Puts a message into the family's TrueForge session, so the agent reacts on its own (visible in TrueForge). */
export async function tellAgent(env: LiveEnv, text: string): Promise<boolean> {
  const sid = env.store.state.live.sessionId ?? await newestSession(env);
  if (!sid) return false;
  for (let i = 0; i < 40; i++) { // the session may be busy finishing a turn: retry for up to about 2 minutes
    try {
      const r = await fetch(`${env.trueforgeUrl}/api/v1/sessions/${sid}/turns`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream' }, body: JSON.stringify({ input: [{ type: 'user.message', content: text }], stream: true }) });
      if (r.ok) { void drain(r); return true; }
    } catch { /* TrueForge restarting */ }
    await new Promise(r => setTimeout(r, 3000));
  }
  env.store.log('live', 'Could not reach the TrueForge session to report a live update.');
  return false;
}
async function drain(r: Response) { try { for await (const _ of r.body as any) { /* the UI shows the turn; we only keep the stream open */ } } catch { /* closed */ } }
async function newestSession(env: LiveEnv): Promise<string | null> {
  try {
    const j: any = await (await fetch(`${env.trueforgeUrl}/api/v1/sessions?limit=10`, { signal: AbortSignal.timeout(3000) })).json();
    const s = (j.data ?? []).find((x: any) => (x.agent?.name ?? x.agent_name ?? x.manifest?.name) === env.agentName) ?? j.data?.[0];
    return s?.id ?? null;
  } catch { return null; }
}

export async function resetLive(env: LiveEnv): Promise<void> {
  await callInternal(`${env.hospitalUrl}/api/reset`, {}, 1);
  for (const slug of Object.keys(INSTITUTIONS)) await callInternal(`${instUrl(slug)}/api/reset`, {}, 1);
  const keep = env.store.state.live.relatives;
  for (const r of Object.values(keep)) r.inbox = [];
  env.store.state.live = { ...emptyLive(), relatives: keep };
  env.store.save();
}
