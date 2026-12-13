// End-to-end run of the live network, through the public gateway, exactly as the phones use it:
//   voice need -> 3 photographed papers read by TrueForge -> plan checked -> family approves ->
//   the insurer's officer DECLINES -> Curefund re-plans in TrueForge on its own -> family approves ->
//   lender approves -> relatives pay their links (Razorpay test UPI) -> the hospital clears the deposit.
// Needs "npm start" running. Uses about 6 model turns (well under $0.05 on Haiku).
//   npm run live
import fs from 'node:fs';
import path from 'node:path';
import { root, env } from './env.mjs';

const G = env('PUBLIC_GATEWAY_LOCAL', `http://127.0.0.1:${env('GATEWAY_PORT', '8800')}`);
const K = fs.readFileSync(path.join(root, 'data', 'demo-key'), 'utf8').trim();
const t0 = Date.now();
const say = s => console.log(`[${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s] ${s}`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function api(p, body) {
  const r = await fetch(`${G}${p}${p.includes('?') ? '&' : '?'}k=${K}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json', origin: G }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${p}: ${r.status} ${j.error ?? ''}`);
  return j;
}
const pub = async (p, body) => (await fetch(`${G}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: G }, body: JSON.stringify(body) })).json();

await api('/api/live/reset', {});
say('Reset. Family says: "My father is at City Hospital, they want 3 lakh in 6 hours."');
await api('/api/live/need', { amount: 300000, hours: 6, patient: 'My father', hospital: 'City Hospital' });

const dir = path.join(root, 'samples', 'papers');
const ids = [];
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.jpg')).sort()) {
  const p = await api('/api/live/paper', { image: 'data:image/jpeg;base64,' + fs.readFileSync(path.join(dir, f)).toString('base64') });
  ids.push(p.id); say(`Camera: ${f} sent to the TrueForge reader (${p.id})`);
}
for (const id of ids) {
  let p; for (let i = 0; i < 60; i++) { p = await api(`/api/live/paper/${id}`); if (p.status !== 'reading') break; await sleep(2000); }
  if (p.status !== 'read') throw new Error(`${id} not read: ${p.error}`);
  await api(`/api/live/paper/${id}/confirm`, {});
  say(`Read + confirmed: ${p.kind}, ${p.holder}, ${p.fields.map(x => `${x.label} ${x.value} (line ${x.line})`).join('; ')}`);
}
const pl = await api('/api/live/plan', {});
say(`TrueForge session ${pl.session_id} started; the agent is planning.`);

let declinedOnce = false, approvals = 0; const done = new Set();
while (Date.now() - t0 < 12 * 60_000) {
  const s = await api('/api/live/state');
  if (s.clearedAt) { say(`HOSPITAL: deposit cleared at ${s.clearedAt}. Received ₹${s.paidNow.toLocaleString('en-IN')}.`); break; }
  if (s.pending && !done.has(s.pending.callId)) {
    done.add(s.pending.callId); approvals++;
    say(`TrueForge asks for approval: ${s.pending.tool}(${JSON.stringify(s.pending.args)}) -> family shows thumbs-up`);
    await api('/api/live/approve', { allow: true, via: 'gesture', call_id: s.pending.callId });
  }
  for (const i of s.items) {
    const k = `${i.key}:${i.status}`; if (done.has(k)) continue;
    if (i.kind === 'preauth' && i.status === 'pending' && !declinedOnce) {
      done.add(k); declinedOnce = true;
      const r = await api(`/bank/starhealth/api/requests/${i.ref}/decline`, { reason: 'Room category not covered under this policy (test)' });
      say(`INSURER officer declines cashless ${i.ref} (₹${i.amount.toLocaleString('en-IN')}): ${r.request?.status}`);
    } else if (i.kind === 'loan' && i.status === 'pending' && i.ref) {
      done.add(k);
      const slug = i.ref.split('-')[0].toLowerCase();
      await api(`/bank/${slug}/api/requests/${i.ref}/approve`, {});
      say(`LENDER officer approves ${i.ref} (₹${i.amount.toLocaleString('en-IN')})`);
    } else if (i.kind === 'payment' && i.status === 'pending' && i.payUrl) {
      done.add(k);
      const id = i.payUrl.split('/pay/')[1];
      const r = await pub(`/hospital/api/pay/${id}/offline`, { vpa: 'success@razorpay' });
      say(`${i.holder} opens the link on their phone and pays ₹${i.amount.toLocaleString('en-IN')} with success@razorpay: ${r.status}`);
    } else if (['paid', 'approved', 'declined', 'failed'].includes(i.status)) {
      done.add(k); say(`  status: ${i.holder} ${i.kind} ₹${i.amount.toLocaleString('en-IN')} -> ${i.status}${i.reason ? ' (' + i.reason + ')' : ''}`);
    }
  }
  await sleep(2500);
}
const s = await api('/api/live/state');
console.log('\nTimeline (from Curefund):'); for (const e of s.events.slice(-14)) console.log('  ' + e.text);
const ok = !!s.clearedAt && declinedOnce && approvals >= 2;
console.log(`\n${ok ? 'PASS' : 'FAIL'}: cleared=${!!s.clearedAt}, re-planned after a refusal=${declinedOnce && approvals >= 2}, approvals=${approvals}`);
process.exit(ok ? 0 : 1);
