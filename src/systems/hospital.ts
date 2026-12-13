// City Hospital billing system: a separate service with its own database. It holds the patient's
// deposit account, takes payments through Razorpay (test mode) as the merchant, sends cashless
// pre-authorisation requests to the insurer's system, and shows the billing desk a live ledger.
// Without Razorpay keys it uses its own offline test gateway that follows Razorpay's test rules
// (success@razorpay pays, failure@razorpay is refused) and says so on every screen.
import * as http from 'node:http';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { JsonDb, Hub, json, html, readJson, isInternal, newId, callInternal, inr, esc, BASE_CSS, DATA, publicUrl } from './common';

export interface Admission { id: string; patient: string; hospital: string; required: number; deadlineAt: string; createdAt: string; clearedAt: string | null; callback: string }
export interface PaymentRequest {
  id: string; admissionId: string; payer: string; amount: number; purpose: string; sourceId: string; idempotencyKey: string;
  mode: 'razorpay' | 'offline'; orderId: string; status: 'pending' | 'paid' | 'failed'; paymentId: string | null; method: string | null;
  failure: string | null; createdAt: string; updatedAt: string;
}
export interface Preauth { id: string; admissionId: string; insurer: string; insurerUrl: string; amount: number; sourceId: string; idempotencyKey: string; status: 'pending' | 'approved' | 'rejected'; ref: string | null; reason: string | null; createdAt: string; updatedAt: string }
interface HospitalData { admissions: Admission[]; payments: PaymentRequest[]; preauths: Preauth[]; log: { at: string; text: string }[] }

const RZP = 'https://api.razorpay.com/v1';
const keyId = () => process.env.RAZORPAY_KEY_ID ?? '';
const keySecret = () => process.env.RAZORPAY_KEY_SECRET ?? '';
export const razorpayLive = () => /^rzp_test_/.test(keyId()) && keySecret().length > 0;

async function rzp(method: string, p: string, body?: unknown): Promise<any> {
  const r = await fetch(RZP + p, {
    method, signal: AbortSignal.timeout(15000),
    headers: { authorization: 'Basic ' + Buffer.from(`${keyId()}:${keySecret()}`).toString('base64'), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Razorpay ${method} ${p}: ${r.status} ${t?.error?.description ?? ''}`);
  return t;
}

/** Razorpay's documented checkout signature: HMAC-SHA256(order_id + "|" + payment_id, key_secret). */
export function validSignature(orderId: string, paymentId: string, signature: string, secret = keySecret()): boolean {
  const want = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
  return typeof signature === 'string' && signature.length === want.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(signature));
}

export function createHospital(opts: { dataFile?: string; name?: string } = {}) {
  const name = opts.name ?? process.env.HOSPITAL_NAME ?? 'City Hospital';
  const db = new JsonDb<HospitalData>(opts.dataFile ?? path.join(DATA, 'hospital.json'), () => ({ admissions: [], payments: [], preauths: [], log: [] }));
  const hub = new Hub();

  const log = (text: string) => { db.data.log.push({ at: new Date().toISOString(), text }); db.data.log = db.data.log.slice(-200); db.save(); hub.send({ type: 'log', text }); };
  const admission = (id?: string) => (id ? db.data.admissions.find(a => a.id === id) : db.data.admissions[db.data.admissions.length - 1]) ?? null;
  const paid = (a: Admission) => db.data.payments.filter(p => p.admissionId === a.id && p.status === 'paid').reduce((s, p) => s + p.amount, 0)
    + db.data.preauths.filter(p => p.admissionId === a.id && p.status === 'approved').reduce((s, p) => s + p.amount, 0);
  const view = (a: Admission | null) => a && ({
    admission: a, received: paid(a),
    payments: db.data.payments.filter(p => p.admissionId === a.id), preauths: db.data.preauths.filter(p => p.admissionId === a.id),
    gateway: razorpayLive() ? 'razorpay-test' : 'offline-test',
  });
  const push = (a: Admission) => hub.send({ type: 'state', ...view(a) });
  const notify = (a: Admission, event: string, data: unknown) => { if (a.callback) void callInternal(a.callback, { event, admission_id: a.id, ...data as object }); };

  function checkCleared(a: Admission) {
    if (!a.clearedAt && paid(a) >= a.required) {
      a.clearedAt = new Date().toISOString(); db.save();
      log(`DEPOSIT CLEARED for ${a.patient}: ${inr(paid(a))} received. Admission confirmed.`);
      notify(a, 'admission.cleared', { received: paid(a), cleared_at: a.clearedAt });
    }
  }

  function settle(p: PaymentRequest, status: 'paid' | 'failed', info: { paymentId?: string | null; method?: string | null; failure?: string | null }) {
    if (p.status !== 'pending') return; // a payment is settled once; repeats are ignored
    p.status = status; p.paymentId = info.paymentId ?? p.paymentId; p.method = info.method ?? p.method; p.failure = info.failure ?? null; p.updatedAt = new Date().toISOString();
    db.save();
    const a = admission(p.admissionId)!;
    log(status === 'paid' ? `${inr(p.amount)} received from ${p.payer} by ${p.method ?? 'payment'} (${p.paymentId}).` : `Payment of ${inr(p.amount)} from ${p.payer} FAILED: ${p.failure}.`);
    notify(a, status === 'paid' ? 'payment.paid' : 'payment.failed', { request_id: p.id, source_id: p.sourceId, payer: p.payer, amount: p.amount, payment_id: p.paymentId, method: p.method, reason: p.failure });
    push(a); checkCleared(a); push(a);
  }

  /** Razorpay is the source of truth: ask it what happened to this order. */
  async function reconcile(p: PaymentRequest) {
    if (p.mode !== 'razorpay' || p.status !== 'pending') return;
    const list = await rzp('GET', `/orders/${p.orderId}/payments`);
    const items: any[] = list.items ?? [];
    const ok = items.find(x => x.status === 'captured' || x.status === 'authorized');
    if (ok) return settle(p, 'paid', { paymentId: ok.id, method: ok.method + (ok.vpa ? ` ${ok.vpa}` : '') });
    const bad = items.find(x => x.status === 'failed');
    if (bad) return settle(p, 'failed', { paymentId: bad.id, method: bad.method, failure: bad.error_description || bad.error_reason || 'refused by the payment network' });
  }
  const poller = setInterval(() => { for (const p of db.data.payments.filter(x => x.mode === 'razorpay' && x.status === 'pending')) reconcile(p).catch(() => {}); }, 5000);
  poller.unref();

  async function api(req: http.IncomingMessage, res: http.ServerResponse, url: URL, base: string) {
    const p = url.pathname;
    // ----- public (capability links, reached through the gateway by the payer's phone) -----
    let m = p.match(/^\/pay\/([a-z0-9_]+)$/);
    if (m && req.method === 'GET') { const pr = db.data.payments.find(x => x.id === m![1]); return pr ? html(res, payPage(pr, base)) : json(res, 404, { error: 'Unknown payment link.' }); }
    m = p.match(/^\/api\/pay\/([a-z0-9_]+)\/(status|verify|failed|offline)$/);
    if (m) {
      const pr = db.data.payments.find(x => x.id === m![1]);
      if (!pr) return json(res, 404, { error: 'Unknown payment link.' });
      if (m[2] === 'status') return json(res, 200, { status: pr.status, amount: pr.amount, failure: pr.failure, payment_id: pr.paymentId });
      if (req.method !== 'POST') return json(res, 405, {});
      const b = await readJson(req, 10_000);
      if (m[2] === 'verify') {
        if (pr.mode !== 'razorpay' || b.razorpay_order_id !== pr.orderId || !validSignature(pr.orderId, String(b.razorpay_payment_id), String(b.razorpay_signature))) return json(res, 400, { error: 'Payment signature did not verify. Nothing was recorded.' });
        await reconcile(pr); // confirm with Razorpay's API, not just the browser
        if (pr.status === 'pending') { const pay = await rzp('GET', `/payments/${b.razorpay_payment_id}`); if (pay.order_id === pr.orderId && ['captured', 'authorized'].includes(pay.status)) settle(pr, 'paid', { paymentId: pay.id, method: pay.method }); }
        return json(res, 200, { status: pr.status });
      }
      if (m[2] === 'failed') {
        if (pr.mode === 'razorpay') {
          if (!b.razorpay_payment_id) return json(res, 400, {});
          const pay = await rzp('GET', `/payments/${b.razorpay_payment_id}`);
          if (pay.order_id === pr.orderId && pay.status === 'failed') settle(pr, 'failed', { paymentId: pay.id, method: pay.method, failure: pay.error_description || 'refused' });
        }
        return json(res, 200, { status: pr.status });
      }
      if (m[2] === 'offline') {
        if (pr.mode !== 'offline') return json(res, 400, { error: 'This link is paid through Razorpay.' });
        const vpa = String(b.vpa ?? '').trim().toLowerCase();
        if (vpa === 'success@razorpay') settle(pr, 'paid', { paymentId: newId('pay_offline', 7), method: `upi ${vpa}` });
        else if (vpa === 'failure@razorpay') settle(pr, 'failed', { paymentId: newId('pay_offline', 7), method: `upi ${vpa}`, failure: 'Payment declined by the payer\'s bank (test failure)' });
        else return json(res, 400, { error: 'Use success@razorpay or failure@razorpay (Razorpay test UPI IDs).' });
        return json(res, 200, { status: pr.status });
      }
    }
    // ----- the billing desk screen (opened through the gateway with the demo key) -----
    if (p === '/' && req.method === 'GET') return html(res, deskPage(name, base));
    if (p === '/events') return hub.attach(req, res, { type: 'state', ...view(admission()), hospital: name });
    if (p === '/api/state') return json(res, 200, { hospital: name, ...(view(admission()) ?? {}) });
    if (p === '/health') return json(res, 200, { ok: true, hospital: name, gateway: razorpayLive() ? 'razorpay-test' : 'offline-test' });

    // ----- internal API (Curefund and the insurer, on this machine only) -----
    if (!isInternal(req)) return json(res, 403, { error: 'Internal API.' });
    if (req.method !== 'POST') return json(res, 405, {});
    const b = await readJson(req, 50_000);
    if (p === '/api/admissions') {
      const a: Admission = { id: newId('adm', 5), patient: String(b.patient || 'Patient'), hospital: name, required: Math.round(Number(b.amount)), deadlineAt: String(b.deadline_at), createdAt: new Date().toISOString(), clearedAt: null, callback: String(b.callback || '') };
      if (!(a.required > 0) || Number.isNaN(Date.parse(a.deadlineAt))) return json(res, 400, { error: 'amount and deadline_at are required.' });
      db.data.admissions.push(a); db.save();
      log(`Admission ${a.id}: ${a.patient}. Deposit required ${inr(a.required)} by ${new Date(a.deadlineAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}.`);
      push(a);
      return json(res, 200, { admission: a });
    }
    if (p === '/api/payment-requests') {
      const a = admission(b.admission_id); if (!a) return json(res, 404, { error: 'Unknown admission.' });
      const key = String(b.idempotency_key || '');
      const dup = key && db.data.payments.find(x => x.idempotencyKey === key);
      if (dup) return json(res, 200, { request: dup, pay_url: `${publicUrl()}/hospital/pay/${dup.id}`, duplicate: true });
      const amount = Math.round(Number(b.amount));
      if (!(amount > 0)) return json(res, 400, { error: 'amount must be positive.' });
      const pr: PaymentRequest = {
        id: newId('pr', 12), admissionId: a.id, payer: String(b.payer || 'Family'), amount, purpose: String(b.purpose || 'Admission deposit'), sourceId: String(b.source_id || ''), idempotencyKey: key,
        mode: razorpayLive() ? 'razorpay' : 'offline', orderId: '', status: 'pending', paymentId: null, method: null, failure: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      if (pr.mode === 'razorpay') {
        const order = await rzp('POST', '/orders', { amount: amount * 100, currency: 'INR', receipt: pr.id.slice(0, 40), notes: { admission: a.id, payer: pr.payer, source: pr.sourceId } });
        pr.orderId = order.id;
      } else pr.orderId = newId('order_offline', 7);
      db.data.payments.push(pr); db.save();
      log(`Payment link for ${inr(amount)} sent to ${pr.payer} (${pr.mode === 'razorpay' ? `Razorpay ${pr.orderId}` : 'offline test gateway'}).`);
      push(a);
      return json(res, 200, { request: pr, pay_url: `${publicUrl()}/hospital/pay/${pr.id}` });
    }
    if (p === '/api/preauth') {
      const a = admission(b.admission_id); if (!a) return json(res, 404, { error: 'Unknown admission.' });
      const key = String(b.idempotency_key || '');
      const dup = key && db.data.preauths.find(x => x.idempotencyKey === key);
      if (dup) return json(res, 200, { preauth: dup, duplicate: true });
      const pa: Preauth = { id: newId('pa', 5), admissionId: a.id, insurer: String(b.insurer || 'Insurer'), insurerUrl: String(b.insurer_url || ''), amount: Math.round(Number(b.amount)), sourceId: String(b.source_id || ''), idempotencyKey: key, status: 'pending', ref: null, reason: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      db.data.preauths.push(pa); db.save();
      log(`TPA desk: cashless pre-authorisation for ${inr(pa.amount)} sent to ${pa.insurer}.`);
      push(a);
      // The hospital's TPA desk files the request with the insurer's own system.
      if (pa.insurerUrl) {
        const own = `http://127.0.0.1:${process.env.HOSPITAL_PORT ?? 8801}/api/preauth/${pa.id}/decision`;
        const r = await callInternal(`${pa.insurerUrl}/api/requests`, { kind: 'cashless_preauth', amount: pa.amount, applicant: a.patient, source_id: pa.sourceId, idempotency_key: `preauth:${pa.id}`, callback: own, note: `${name}, admission ${a.id}` });
        if (r?.request?.ref) { pa.ref = r.request.ref; db.save(); push(a); }
      }
      return json(res, 200, { preauth: pa });
    }
    m = p.match(/^\/api\/preauth\/([a-z0-9_]+)\/decision$/);
    if (m) {
      const pa = db.data.preauths.find(x => x.id === m![1]); if (!pa) return json(res, 404, {});
      if (pa.status !== 'pending') return json(res, 200, { preauth: pa });
      pa.status = b.status === 'approved' ? 'approved' : 'rejected'; pa.reason = b.reason ?? null; pa.ref = b.ref ?? pa.ref; pa.updatedAt = new Date().toISOString(); db.save();
      const a = admission(pa.admissionId)!;
      log(pa.status === 'approved' ? `${pa.insurer} APPROVED cashless ${inr(pa.amount)} (ref ${pa.ref}).` : `${pa.insurer} REJECTED cashless: ${pa.reason}.`);
      notify(a, pa.status === 'approved' ? 'preauth.approved' : 'preauth.rejected', { preauth_id: pa.id, source_id: pa.sourceId, amount: pa.amount, ref: pa.ref, reason: pa.reason });
      push(a); checkCleared(a); push(a);
      return json(res, 200, { preauth: pa });
    }
    if (p === '/api/reset') { db.data = { admissions: [], payments: [], preauths: [], log: [] }; db.save(); hub.send({ type: 'reset' }); return json(res, 200, { ok: true }); }
    return json(res, 404, { error: 'Not found' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const base = String(req.headers['x-base-path'] ?? '').replace(/[^a-z0-9/_-]/gi, '');
    try { await api(req, res, url, base); } catch (e: any) { if (!res.headersSent) json(res, 502, { error: String(e?.message ?? e) }); }
  });
  server.on('close', () => clearInterval(poller));
  return { server, db, hub };
}

function payPage(p: PaymentRequest, base: string): string {
  const live = p.mode === 'razorpay';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pay City Hospital</title>
<style>${BASE_CSS}:root{--brand:#0b5cad}main{max-width:460px}.amt{font:800 40px Poppins,Inter,sans-serif;margin:6px 0}input{width:100%;font:16px Inter;padding:12px;border:1px solid var(--line);border-radius:10px;margin:8px 0;background:var(--card);color:var(--ink)}button{width:100%;margin-top:6px}</style>
${live ? '<script src="https://checkout.razorpay.com/v1/checkout.js"></script>' : ''}</head><body>
<header><h1>City Hospital</h1><small>Admission deposit</small></header><main>
<div class="card"><div class="muted">From ${esc(p.payer)} · ${esc(p.purpose)}</div><div class="amt">${inr(p.amount)}</div>
<div id="st"><span class="pill warn">Waiting for payment</span></div></div>
<div class="card" id="box">${live
    ? `<button id="pay">Pay ${inr(p.amount)} with Razorpay</button><p class="sim">Razorpay test mode: no real money. Use UPI <b>success@razorpay</b> to pay or <b>failure@razorpay</b> to see a refusal.</p>`
    : `<label class="muted">UPI ID</label><input id="vpa" placeholder="success@razorpay" autocomplete="off"><button id="pay">Pay ${inr(p.amount)}</button>
<p class="sim">Offline test gateway (Razorpay keys are not set on this laptop). It follows Razorpay's test rules: <b>success@razorpay</b> pays, <b>failure@razorpay</b> is refused. No real money.</p>`}</div>
<script>
const B=${JSON.stringify(base)}, ID=${JSON.stringify(p.id)};
const st=document.getElementById('st');
const show=s=>{st.innerHTML=s.status==='paid'?'<span class="pill ok">PAID ✓</span> <span class="muted">'+(s.payment_id||'')+'</span>':s.status==='failed'?'<span class="pill bad">FAILED</span> <span class="muted">'+(s.failure||'')+'</span>':'<span class="pill warn">Waiting for payment</span>';if(s.status!=='pending')document.getElementById('box').style.display='none'};
const post=(what,b)=>fetch(B+'/hospital/api/pay/'+ID+'/'+what,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(r=>r.json());
setInterval(()=>fetch(B+'/hospital/api/pay/'+ID+'/status').then(r=>r.json()).then(show),2500);
${live ? `document.getElementById('pay').onclick=()=>{const r=new Razorpay({key:${JSON.stringify(keyId())},order_id:${JSON.stringify(p.orderId)},amount:${p.amount * 100},currency:'INR',name:'City Hospital',description:'Admission deposit',prefill:{name:${JSON.stringify(p.payer)}},
handler:x=>post('verify',x).then(show),modal:{confirm_close:true}});r.on('payment.failed',e=>post('failed',{razorpay_payment_id:e.error&&e.error.metadata&&e.error.metadata.payment_id}).then(show));r.open()};`
    : `document.getElementById('pay').onclick=()=>post('offline',{vpa:document.getElementById('vpa').value}).then(s=>s.error?alert(s.error):show(s));`}
</script></main></body></html>`;
}

function deskPage(name: string, base: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(name)} billing desk</title>
<style>${BASE_CSS}:root{--brand:#0b5cad}.grid{display:grid;grid-template-columns:1.2fr 1fr;gap:14px}@media(max-width:800px){.grid{grid-template-columns:1fr}}
.cleared{display:none;text-align:center;padding:22px;border-radius:14px;background:#0f8a4b;color:#fff;font:800 30px Poppins,Inter,sans-serif;margin-bottom:14px}
.clock{font:800 28px Poppins,Inter,sans-serif}</style></head><body>
<header><h1>${esc(name)}</h1><small>Billing &amp; admissions desk · live</small><span style="margin-left:auto" id="gw" class="pill"></span></header><main>
<div class="cleared" id="cleared">DEPOSIT CLEARED · ADMISSION CONFIRMED</div>
<div id="empty" class="card muted">No admission yet. Waiting for Curefund to open one.</div>
<div id="adm" style="display:none"><div class="grid"><div class="card">
<div class="muted">Patient</div><div style="font:700 22px Poppins,Inter" id="patient"></div>
<div style="display:flex;justify-content:space-between;align-items:end;margin-top:10px"><div><div class="muted">Received</div><div class="big" id="recv"></div><div class="muted" id="req"></div></div>
<div style="text-align:right"><div class="muted">Time left</div><div class="clock" id="clock"></div></div></div>
<div class="bar" style="margin-top:12px"><i id="bar" style="width:0"></i></div></div>
<div class="card"><b>Cashless (TPA desk)</b><table><tbody id="pa"></tbody></table></div></div>
<div class="card"><b>Payments</b><table><thead><tr><th>Time</th><th>From</th><th>Amount</th><th>Method</th><th>Reference</th><th>Status</th></tr></thead><tbody id="pay"></tbody></table></div></div>
<div class="card"><b>Desk log</b><div id="log" class="muted" style="font-size:13px;max-height:180px;overflow:auto"></div></div>
<script>
const B=${JSON.stringify(base)};let S=null,seen=new Set();
const inr=n=>'₹'+Math.round(n).toLocaleString('en-IN');const t=s=>new Date(s).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
const pill=s=>'<span class="pill '+({paid:'ok',approved:'ok',failed:'bad',rejected:'bad'}[s]||'warn')+'">'+s.toUpperCase()+'</span>';
function render(){if(!S||!S.admission){return}document.getElementById('empty').style.display='none';document.getElementById('adm').style.display='block';
const a=S.admission;document.getElementById('patient').textContent=a.patient+' · '+a.id;document.getElementById('recv').textContent=inr(S.received);
document.getElementById('req').textContent='of '+inr(a.required)+' required';document.getElementById('bar').style.width=Math.min(100,S.received/a.required*100)+'%';
document.getElementById('gw').textContent=S.gateway==='razorpay-test'?'Razorpay · TEST MODE':'Offline test gateway';
document.getElementById('cleared').style.display=a.clearedAt?'block':'none';if(a.clearedAt)document.getElementById('cleared').textContent='DEPOSIT CLEARED at '+t(a.clearedAt)+' · ADMISSION CONFIRMED';
document.getElementById('pay').innerHTML=S.payments.map(p=>{const k=p.id+p.status,n=!seen.has(k);seen.add(k);return '<tr class="'+(n?'new':'')+'"><td>'+t(p.updatedAt)+'</td><td>'+p.payer+'</td><td>'+inr(p.amount)+'</td><td>'+(p.method||'—')+'</td><td class="muted">'+(p.paymentId||p.orderId)+'</td><td>'+pill(p.status)+(p.failure?'<div class="bad" style="font-size:12px">'+p.failure+'</div>':'')+'</td></tr>'}).join('')||'<tr><td colspan=6 class="muted">No payments yet</td></tr>';
document.getElementById('pa').innerHTML=S.preauths.map(p=>'<tr><td>'+p.insurer+'</td><td>'+inr(p.amount)+'</td><td class="muted">'+(p.ref||'')+'</td><td>'+pill(p.status)+'</td></tr>').join('')||'<tr><td class="muted">None</td></tr>'}
setInterval(()=>{if(!S||!S.admission)return;const ms=Date.parse(S.admission.deadlineAt)-Date.now();const c=document.getElementById('clock');if(S.admission.clearedAt){c.textContent='Cleared';c.className='clock ok';return}
c.textContent=ms<=0?'OVERDUE':(Math.floor(ms/3600000)+'h '+String(Math.floor(ms%3600000/60000)).padStart(2,'0')+'m '+String(Math.floor(ms%60000/1000)).padStart(2,'0')+'s');c.className='clock '+(ms<1800000?'bad':'')},1000);
const L=document.getElementById('log');const add=x=>{const d=document.createElement('div');d.textContent=new Date().toLocaleTimeString('en-IN')+'  '+x;L.prepend(d)};
const es=new EventSource(B+'/hospital/events');es.onmessage=e=>{const m=JSON.parse(e.data);if(m.type==='state'){S=m;render()}else if(m.type==='log')add(m.text);else if(m.type==='reset'){S=null;location.reload()}};
</script></main></body></html>`;
}

if (require.main === module) {
  const port = Number(process.env.HOSPITAL_PORT ?? 8801);
  const { server } = createHospital();
  server.listen(port, '127.0.0.1', () => console.log(`City Hospital billing system on http://127.0.0.1:${port} (${razorpayLive() ? 'Razorpay test mode' : 'offline test gateway: set RAZORPAY_KEY_ID/RAZORPAY_KEY_SECRET for Razorpay'})`));
}
