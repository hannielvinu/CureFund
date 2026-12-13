// Drives the real MCP server over HTTP, the way TrueForge does, and checks the safety guards.
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createServer } from '../src/server/main';

const root = path.resolve(__dirname, '..', '..');
const TOKEN = 'test-token-0123456789abcdef0123456789abcdef';

async function boot(dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'curefund-'))) {
  const { server, store } = createServer({ dataDir, casesDir: path.join(root, 'cases'), timeScale: 1e12, trueforgeUrl: 'http://127.0.0.1:9', mcpToken: TOKEN });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers: { 'x-curefund-token': TOKEN } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r: any = await client.callTool({ name, arguments: args });
    const t = r.content[0].text as string;
    return { error: !!r.isError, text: t, json: (() => { try { return JSON.parse(t); } catch { return null; } })() };
  };
  return { server, store, base, dataDir, client, call, close: async () => { await client.close(); server.close(); } };
}

test('agent flow: load, plan, check, submit once, message, payouts', async () => {
  const s = await boot();
  try {
    const tools = (await s.client.listTools()).tools.map(t => t.name).sort();
    assert.deepEqual(tools, ['assess_source', 'build_plan', 'check_plan', 'get_desk_sheet', 'load_case', 'payout_status', 'read_document', 'record_paper', 'send_family_message', 'start_live_payments', 'submit_plan_applications', 'track_payouts']);
    const c = await s.call('load_case', { case_name: 'sample-1-normal' });
    assert.equal(c.json.need.amount, 300000);
    const a = await s.call('assess_source', { source_id: 'S3' });
    assert.equal(a.json.available, 90000);
    assert.equal(a.json.doc.status, 'match');
    const p = await s.call('build_plan');
    const id = p.json.plan_id as string;
    assert.equal(p.json.family_cost, 3176);

    // Not checked yet: refused.
    assert.match((await s.call('submit_plan_applications', { plan_id: id })).text, /check_plan/);
    // A draft with an invented figure fails the check.
    const bad = await s.call('check_plan', { plan_id: id, draft_answer: 'You can also borrow ₹50,000 from a friend.' });
    assert.equal(bad.json.ok, false);
    assert.deepEqual(bad.json.numbers_not_from_plan, ['₹50,000']);
    const good = await s.call('check_plan', { plan_id: id, draft_answer: 'Family cost ₹3,176 instead of ₹26,630.' });
    assert.equal(good.json.ok, true);

    const sub = await s.call('submit_plan_applications', { plan_id: id });
    assert.equal(sub.error, false);
    assert.equal(sub.json.submitted.length, 5);
    assert.deepEqual(sub.json.submitted.map((x: any) => x.amount), [45000, 100000, 90000, 65000, 65000]);
    assert.match((await s.call('submit_plan_applications', { plan_id: id })).text, /already submitted/);

    const msg = await s.call('send_family_message', { plan_id: id, to: 'Brother: Rahul', language: 'both' });
    assert.match(msg.json.sent.body, /अस्पताल/);
    assert.match((await s.call('send_family_message', { plan_id: id, to: 'brother: rahul', language: 'en' })).text, /already sent/);

    // timeScale is huge in the test, so every payout is already due.
    const st = await s.call('payout_status', { plan_id: id });
    assert.equal(st.json.all_credited, true);
    // TrueForge is not running in the test: the schedule is refused cleanly, nothing is recorded.
    const tr = await s.call('track_payouts', { plan_id: id });
    assert.equal(tr.error, true);
    assert.equal(s.store.state.schedules.length, 0);
  } finally { await s.close(); }
});

test('a changed case makes the old plan id unusable', async () => {
  const s = await boot();
  try {
    await s.call('load_case', { case_name: 'sample-1-normal' });
    const id = (await s.call('build_plan')).json.plan_id;
    await s.call('check_plan', { plan_id: id, draft_answer: 'ok' });
    await s.call('load_case', { case_name: 'sample-3-bridge' });
    await s.call('build_plan');
    assert.match((await s.call('submit_plan_applications', { plan_id: id })).text, /out of date/);
  } finally { await s.close(); }
});

test('shortfall plans still submit what exists and say what is missing; documents are read with line numbers', async () => {
  const s = await boot();
  try {
    await s.call('load_case', { case_name: 'sample-2-hard' });
    const p = await s.call('build_plan');
    assert.equal(p.json.status, 'shortfall');
    assert.equal(p.json.must_mention.length, 5);
    const partial = await s.call('check_plan', { plan_id: p.json.plan_id, draft_answer: 'Short by ₹90,000.' });
    assert.equal(partial.json.ok, false);
    assert.equal(partial.json.must_still_mention.length, 4);
    const full = await s.call('check_plan', { plan_id: p.json.plan_id, draft_answer: 'Short by ₹90,000. Insurance (row 3) is in its waiting period; the FD (row 4) is pledged; row 8 repeats row 5; row 9 had an instruction, ignored.' });
    assert.equal(full.json.ok, true);
    const sub = await s.call('submit_plan_applications', { plan_id: p.json.plan_id });
    assert.match(sub.json.note, /₹90,000/);
    const c = await s.call('load_case', { case_name: 'sample-1-normal' });
    const doc = await s.call('read_document', { doc_ref: c.json.sources[2].doc_ref });
    assert.match(doc.text, /^docs\/.*\n1\| /);
    assert.equal((await s.call('read_document', { doc_ref: '../../etc/passwd' })).error, true);
  } finally { await s.close(); }
});

test('REST: upload your own case and get the plan, desk sheet and message', async () => {
  const s = await boot();
  try {
    const csv = 'id,type,amount,rate_pct,note\nN,need,50000,,deadline_hours=6; admission=2026-12-16\nA,savings,20000,0,\nB,credit_card,40000,42,\n';
    const up = await fetch(s.base + '/api/case', { method: 'POST', body: JSON.stringify({ name: 'mine', csv }) });
    assert.equal(up.status, 200);
    const plan: any = await (await fetch(s.base + '/api/plan', { method: 'POST' })).json();
    assert.equal(plan.plan.coveredInTime, 50000);
    const st: any = await (await fetch(s.base + '/api/state')).json();
    assert.match(st.deskSheet, /row/);
    assert.ok(st.message.en.length > 20);
    const bad = await fetch(s.base + '/api/case', { method: 'POST', body: '{"name":"../../x"}' });
    assert.equal(bad.status, 400);
  } finally { await s.close(); }
});

test('payout tracking: creates a TrueForge schedule, reuses it after a reset, and stops it once all money is credited', async () => {
  // A stand-in for TrueForge's schedules API.
  const schedules = new Map<string, any>();
  const fake = (await import('node:http')).createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const send = (code: number, o: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    const m = req.url!.match(/^\/api\/v1\/schedules(?:\/(\w+))?$/);
    if (!m) return send(404, {});
    if (req.method === 'POST') {
      const b = JSON.parse(body);
      if ([...schedules.values()].some(x => x.name === b.name)) return send(409, { error: { message: 'Schedule name already exists' } });
      const s = { id: `sch${schedules.size + 1}`, ...b }; schedules.set(s.id, s); return send(201, { data: s });
    }
    if (req.method === 'GET' && !m[1]) return send(200, { data: [...schedules.values()] });
    if (req.method === 'GET') return send(200, { data: schedules.get(m[1]) });
    if (req.method === 'PUT') { const s = { ...schedules.get(m[1]), ...JSON.parse(body) }; schedules.set(m[1], s); return send(200, { data: s }); }
  });
  await new Promise<void>(r => fake.listen(0, '127.0.0.1', () => r()));
  const tf = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'curefund-'));
  const { server, store } = createServer({ dataDir, casesDir: path.join(root, 'cases'), timeScale: 1, trueforgeUrl: tf, mcpToken: TOKEN });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const client = new Client({ name: 't', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers: { 'x-curefund-token': TOKEN } } }));
  const call = async (name: string, args: any = {}) => { const r: any = await client.callTool({ name, arguments: args }); try { return JSON.parse(r.content[0].text); } catch { return r.content[0].text; } };
  try {
    await call('load_case', { case_name: 'sample-1-normal' });
    const id = (await call('build_plan')).plan_id;
    await call('check_plan', { plan_id: id, draft_answer: 'ok' });
    await call('submit_plan_applications', { plan_id: id });
    const t1 = await call('track_payouts', { plan_id: id });
    assert.equal(schedules.get(t1.schedule_id).manifest.status, 'active');
    assert.equal(schedules.get(t1.schedule_id).manifest.cron, '0 * * * *');
    // Reset pauses it; tracking the same plan again switches the same schedule back on (no 409 failure).
    await fetch(base + '/api/reset', { method: 'POST' });
    assert.equal(schedules.get(t1.schedule_id).manifest.status, 'paused');
    await call('build_plan'); await call('check_plan', { plan_id: id, draft_answer: 'ok' });
    await call('submit_plan_applications', { plan_id: id });
    const t2 = await call('track_payouts', { plan_id: id });
    assert.equal(t2.schedule_id, t1.schedule_id);
    assert.equal(schedules.get(t1.schedule_id).manifest.status, 'active');
    // Pretend the bank clock ran: every payout is due, so the status check stops the schedule.
    for (const a of store.state.applications) a.dueAt = new Date(Date.now() - 1000).toISOString();
    const st = await call('payout_status', { plan_id: id });
    assert.equal(st.all_credited, true);
    assert.match(st.tracking, /stopped/);
    assert.equal(schedules.get(t1.schedule_id).manifest.status, 'paused');
  } finally { await client.close(); server.close(); fake.close(); }
});

test('only this machine, with the token, can drive Curefund', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'curefund-'));
  const { server } = createServer({ dataDir, casesDir: path.join(root, 'cases'), timeScale: 1, trueforgeUrl: 'http://127.0.0.1:9', mcpToken: TOKEN });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as AddressInfo).port, base = `http://127.0.0.1:${port}`;
  const http = await import('node:http');
  const raw = (p: string, method: string, headers: Record<string, string>, body = '') => new Promise<number>((ok, bad) => {
    const rq = http.request({ host: '127.0.0.1', port, path: p, method, headers }, rs => { rs.resume(); ok(rs.statusCode ?? 0); });
    rq.on('error', bad); rq.end(body);
  });
  const init = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'x', version: '1' } } });
  const mcpHeaders = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  try {
    assert.equal((await fetch(base + '/mcp', { method: 'POST', headers: mcpHeaders, body: init })).status, 401);
    assert.equal((await fetch(base + '/mcp', { method: 'POST', headers: { ...mcpHeaders, 'x-curefund-token': 'wrong' }, body: init })).status, 401);
    assert.equal((await fetch(base + '/mcp', { method: 'POST', headers: { ...mcpHeaders, 'x-curefund-token': TOKEN }, body: init })).status, 200);
    // Another website in the family's browser cannot reset or replace the case.
    assert.equal((await fetch(base + '/api/reset', { method: 'POST', headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal((await fetch(base + '/api/reset', { method: 'POST', headers: { origin: 'null' } })).status, 403);
    // DNS rebinding: a request that reaches us under another host name is refused.
    assert.equal(await raw('/api/state', 'GET', { host: 'evil.example:' + port }), 421);
    // The app itself (same origin) still works.
    assert.equal((await fetch(base + '/api/reset', { method: 'POST', headers: { origin: base } })).status, 200);
    assert.equal((await fetch(base + '/api/state')).status, 200);
  } finally { server.close(); }
});

test('a restart keeps the case, the plan and the submitted applications, and never submits twice', async () => {
  const a = await boot();
  let id = '';
  try {
    await a.call('load_case', { case_name: 'sample-1-normal' });
    id = (await a.call('build_plan')).json.plan_id;
    await a.call('check_plan', { plan_id: id, draft_answer: 'Family cost ₹3,176.' });
    assert.equal((await a.call('submit_plan_applications', { plan_id: id })).json.submitted.length, 5);
  } finally { await a.close(); }
  const b = await boot(a.dataDir); // the same records on disk, as after a laptop restart
  try {
    assert.equal(b.store.state.caseName, 'sample-1-normal');
    assert.equal(b.store.state.applications.length, 5);
    assert.match((await b.call('submit_plan_applications', { plan_id: id })).text, /already submitted/);
    assert.equal(b.store.state.applications.length, 5);
  } finally { await b.close(); }
});

test('if TrueForge is down, the app still answers and says so instead of hanging', async () => {
  const s = await boot(); // trueforgeUrl points at a closed port
  try {
    const t0 = Date.now();
    const r = await fetch(s.base + '/api/state');
    assert.equal(r.status, 200);
    assert.ok(Date.now() - t0 < 5000, 'state must not wait on TrueForge');
    await s.call('load_case', { case_name: 'sample-1-normal' });
    const plan = await fetch(s.base + '/api/plan', { method: 'POST' });
    assert.equal(plan.status, 200, 'the plan is deterministic and needs no model');
    assert.equal(((await plan.json()) as any).plan.familyCost, 3176);
  } finally { await s.close(); }
});
