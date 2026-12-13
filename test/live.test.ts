// The live network's separate systems, tested over real HTTP with no keys and no model:
// hospital billing (payment links, idempotency, test UPI, deposit cleared), the gateway's door rules,
// Razorpay signature checks, the paper reader's deterministic rules, and re-planning around a refusal.
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { AddressInfo } from 'node:net';

process.env.CUREFUND_INTERNAL_TOKEN = 'internal-test-token-0123456789abcdef0123';
process.env.CUREFUND_DEMO_KEY = 'demo-test-key-0123456789abcdef0123456789';
delete process.env.RAZORPAY_KEY_ID; delete process.env.RAZORPAY_KEY_SECRET;

import { createHospital, validSignature } from '../src/systems/hospital';
import { route } from '../src/systems/gateway';
import { deriveRow, Paper } from '../src/server/papers';
import { parseFamilyCsv, buildPlan, recheck } from '../src/engine';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'curefund-live-'));
const listen = (s: http.Server) => new Promise<string>(r => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));
const post = async (url: string, body: unknown, internal = false) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(internal ? { 'x-internal-token': process.env.CUREFUND_INTERNAL_TOKEN! } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() as any };
};

test('hospital: internal API needs the token; payment link pays once; deposit clears and calls back', async () => {
  const hooks: any[] = [];
  const cb = http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { hooks.push(JSON.parse(b)); res.end('{}'); }); });
  const cbUrl = await listen(cb);
  const { server } = createHospital({ dataFile: path.join(tmp(), 'h.json') });
  const H = await listen(server);
  try {
    assert.equal((await post(`${H}/api/admissions`, { patient: 'P', amount: 100 })).status, 403, 'no token, no admission');
    const a = (await post(`${H}/api/admissions`, { patient: 'Test patient', amount: 300000, deadline_at: new Date(Date.now() + 3.6e6).toISOString(), callback: `${cbUrl}/hook` }, true)).json.admission;
    const req1 = { admission_id: a.id, payer: 'Ravi', amount: 200000, source_id: 'S1', idempotency_key: 'k1' };
    const p1 = (await post(`${H}/api/payment-requests`, req1, true)).json;
    const p2 = (await post(`${H}/api/payment-requests`, req1, true)).json;
    assert.equal(p1.request.id, p2.request.id, 'same idempotency key -> same payment link');
    assert.match(p1.pay_url, /\/hospital\/pay\/pr_/);
    const id = p1.request.id;
    assert.equal((await post(`${H}/api/pay/${id}/offline`, { vpa: 'someone@okbank' })).status, 400, 'only Razorpay test UPI IDs');
    assert.equal((await post(`${H}/api/pay/${id}/offline`, { vpa: 'success@razorpay' })).json.status, 'paid');
    assert.equal((await post(`${H}/api/pay/${id}/offline`, { vpa: 'failure@razorpay' })).json.status, 'paid', 'a settled payment never changes');
    const q = (await post(`${H}/api/payment-requests`, { admission_id: a.id, payer: 'Lakshmi', amount: 100000, source_id: 'G1', idempotency_key: 'k2' }, true)).json.request.id;
    assert.equal((await post(`${H}/api/pay/${q}/offline`, { vpa: 'failure@razorpay' })).json.status, 'failed');
    const r = (await post(`${H}/api/payment-requests`, { admission_id: a.id, payer: 'Lakshmi', amount: 100000, source_id: 'G1', idempotency_key: 'k3' }, true)).json.request.id;
    await post(`${H}/api/pay/${r}/offline`, { vpa: 'success@razorpay' });
    await new Promise(x => setTimeout(x, 300));
    const events = hooks.map(h => h.event);
    assert.deepEqual(events.filter(e => e === 'payment.paid').length, 2);
    assert.ok(events.includes('payment.failed'));
    assert.equal(events.filter(e => e === 'admission.cleared').length, 1, 'cleared exactly once');
    const st = await (await fetch(`${H}/api/state`)).json() as any;
    assert.equal(st.received, 300000);
    assert.ok(st.admission.clearedAt);
  } finally { server.close(); cb.close(); }
});

test('Razorpay checkout signature: HMAC-SHA256(order_id|payment_id) with the key secret', () => {
  const sig = crypto.createHmac('sha256', 'secret_x').update('order_1|pay_1').digest('hex');
  assert.equal(validSignature('order_1', 'pay_1', sig, 'secret_x'), true);
  assert.equal(validSignature('order_1', 'pay_2', sig, 'secret_x'), false);
  assert.equal(validSignature('order_1', 'pay_1', sig.slice(0, -1) + (sig.endsWith('0') ? '1' : '0'), 'secret_x'), false);
  assert.equal(validSignature('order_1', 'pay_1', 'short', 'secret_x'), false);
});

test('gateway: capability links are open, screens need the demo key, internal APIs are never exposed', () => {
  assert.equal(route('/hospital/pay/pr_abc')?.open, true);
  assert.equal(route('/hospital/api/pay/pr_abc/offline')?.open, true);
  assert.equal(route('/r/CR7Xzo5Ha7CP')?.open, true);
  assert.equal(route('/hospital/')?.open, false);
  assert.equal(route('/bank/sbi/')?.open, false);
  assert.equal(route('/family')?.open, false);
  assert.equal(route('/api/live/state')?.open, false);
  for (const p of ['/hospital/api/admissions', '/hospital/api/payment-requests', '/hospital/api/preauth', '/hospital/api/reset', '/bank/sbi/api/requests', '/bank/sbi/api/reset', '/bank/nope/', '/mcp', '/api/case', '/r/x', '/hooks/live'])
    assert.equal(route(p), null, `${p} must not be reachable from outside`);
});

const paper = (kind: Paper['kind'], lines: string[]): Paper => ({ id: 'paper000001', createdAt: '', status: 'read', error: null, kind, holder: 'Ravi', institution: 'Bank', lines: lines.map(text => ({ text, box: [0, 0, 1, 0.1] })), fields: [], row: null, confirmed: false } as Paper);

test('paper reader rules: amounts, transfer limits, cover dates and reimbursement come from copied lines only', () => {
  const s = deriveRow(paper('savings', ['SBI passbook', 'Available balance: Rs 2,40,000.00', 'UPI daily limit left: Rs 1,00,000', 'Debit card POS limit: Rs 1,00,000']));
  assert.equal(s.row?.amount, '240000');
  assert.equal(s.row?.limit_today, '200000');
  const h = deriveRow(paper('health_insurance', ['Sum insured: Rs 5,00,000', 'Policy start: 10-01-2025', 'Claim type: Reimbursement only']));
  assert.equal(h.row?.amount, '500000');
  assert.equal(h.row?.cover_start, '2025-01-10');
  assert.match(h.row?.note ?? '', /reimburs/i);
  const g = deriveRow(paper('gold', ['Gold weight: 42 g', 'Loan eligible: Rs 1,50,000']));
  assert.equal(g.row, null, 'no guessing when the expected line is missing');
  assert.match(g.problem ?? '', /Gold value/);
  const g2 = deriveRow(paper('gold', ['Gold value: Rs 2,00,000']));
  assert.equal(g2.row, null, 'a loan without its printed rate is not given a made-up cost');
  assert.match(g2.problem ?? '', /interest rate/);
  const g3 = deriveRow(paper('gold', ['Gold value: Rs 2,00,000', 'Interest rate: 9.9% per year']));
  assert.equal(g3.row?.rate_pct, '9.9');
});

test('a refused source is planned around, and the independent check agrees only when it knows', () => {
  const csv = fs.readFileSync(path.join(__dirname, '..', '..', 'cases', 'sample-1-normal', 'family.csv'), 'utf8');
  const parsed = parseFamilyCsv(csv);
  const before = buildPlan(parsed, {});
  const first = before.allocations[0].id;
  const after = buildPlan(parsed, {}, { [first]: 'Ravi said he cannot pay' });
  assert.ok(!after.allocations.some(a => a.id === first), 'declined source not used');
  assert.equal(after.assessed.find(a => a.id === first)?.stop?.code, 'DECLINED');
  assert.equal(recheck(csv, after, {}, { [first]: 'x' }).ok, true);
  assert.equal(recheck(csv, after, {}).ok, after.allocations.length === before.allocations.length && JSON.stringify(after.allocations) === JSON.stringify(before.allocations));
});
