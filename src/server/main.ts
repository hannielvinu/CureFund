// One local process: /mcp (tools for the TrueForge agent), /api (the web app), and the built web app.
import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Store } from './store';
import { buildMcp, ToolEnv, setScheduleStatus } from './tools';
import { deskSheet, familyMessage, summarize, parseFamilyCsv, planCase, xlsxToCsv } from '../engine';
import { Relay } from './relay';
import { Papers, photoOf } from './papers';
import { LiveEnv, onHook, liveSummary, resetLive, tellAgent } from './live';
import { isInternal, readJson, demoKey, publicUrl } from '../systems/common';
import { familyPage, livePage, relativePage } from './pages';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };

export const MCP_TOKEN_HEADER = 'x-curefund-token';

/** The secret TrueForge must send to /mcp. Kept in the git-ignored data folder so `npm run setup` finds it too. */
export function mcpToken(dataDir = path.join(ROOT, 'data')): string {
  if (process.env.CUREFUND_MCP_TOKEN) return process.env.CUREFUND_MCP_TOKEN;
  const f = path.join(dataDir, 'mcp-token');
  try { const t = fs.readFileSync(f, 'utf8').trim(); if (t.length >= 32) return t; } catch { /* first run */ }
  const t = crypto.randomBytes(24).toString('hex');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(f, t + '\n', { mode: 0o600 });
  return t;
}

const sameSecret = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;

export function createServer(opts: Partial<ToolEnv> & { dataDir?: string; casesDir?: string; mcpToken?: string; hospitalUrl?: string; telegramToken?: string } = {}) {
  const store = opts.store ?? new Store(opts.dataDir ?? path.join(ROOT, 'data'), opts.casesDir ?? path.join(ROOT, 'cases'));
  const token = opts.mcpToken ?? mcpToken(opts.dataDir);
  const env: ToolEnv = {
    store,
    timeScale: opts.timeScale ?? Number(process.env.DEMO_TIME_SCALE ?? 60),
    trueforgeUrl: opts.trueforgeUrl ?? (process.env.TRUEFORGE_URL ?? 'http://127.0.0.1:8790'),
    agentName: opts.agentName ?? (process.env.CUREFUND_AGENT ?? 'curefund'),
  };
  const webDir = path.join(ROOT, 'web', 'dist');
  const port = Number(process.env.CUREFUND_PORT ?? 8794);
  const relay = new Relay(store, opts.telegramToken ?? process.env.TELEGRAM_BOT_TOKEN ?? '');
  const papers = new Papers(store, env.trueforgeUrl);
  const live: LiveEnv = { store, trueforgeUrl: env.trueforgeUrl, agentName: env.agentName, timeScale: env.timeScale, relay, hospitalUrl: opts.hospitalUrl ?? `http://127.0.0.1:${process.env.HOSPITAL_PORT ?? 8801}`, selfUrl: `http://127.0.0.1:${port}` };
  env.live = live; env.papers = papers;
  // A payer pressed "I can't pay" (Telegram or their web page): treat it like a refused payment.
  relay.onCant = (key, who) => {
    const it = store.state.live.items.find(i => i.key === key && i.kind === 'payment' && i.status === 'pending');
    if (it) void onHook(live, { event: 'payment.failed', request_id: it.ref, reason: `${who} said they cannot pay` });
  };

  /** The approval TrueForge is waiting for in the newest session, with what is needed to answer it. */
  async function pendingApproval(): Promise<{ sessionId: string; turnId: string; threadId: string | null; callId: string; tool: string; args: Record<string, unknown> } | null> {
    try {
      const tf = async (p: string) => (await fetch(`${env.trueforgeUrl}/api/v1${p}`, { signal: AbortSignal.timeout(2000) })).json() as Promise<any>;
      // The family's live session first (reader sessions for photos are newer but never ask for approval).
      const sid = store.state.live.sessionId;
      const sess = (sid ? (await tf(`/sessions/${sid}`)).data : null) ?? (await tf('/sessions?limit=1')).data?.[0];
      if (sess?.last_turn_details?.state?.status !== 'paused') return null;
      // Newest events first: a long session has more than one page.
      const ev = ((await tf(`/sessions/${sess.id}/events?limit=100&order=desc`)).data ?? []).map((w: any) => ({ ...(w.event ?? w), _turn: w.turn_id ?? (w.event ?? w).turn_id }));
      const ask = ev.find((e: any) => e.type === 'tool.approval_required');
      const callId = ask?.tool_calls?.[0]?.id; if (!callId) return null;
      const turnId = ask._turn ?? sess.last_turn_details?.id ?? sess.last_turn_id ?? ev.find((e: any) => e.type === 'turn.created')?.turn_id;
      for (const e of ev) for (const tc of (e.type === 'model.message' ? e.tool_calls ?? [] : [])) {
        if (tc.id !== callId) continue;
        let a: any = {}; try { a = JSON.parse(tc.function?.arguments || '{}'); } catch { /* partial */ }
        const tool = a.tool_name ?? String(tc.tool_info?.name ?? tc.function?.name ?? '').replace(/^curefund[_.:-]+/, '');
        return { sessionId: sess.id, turnId, threadId: ask.thread_id ?? null, callId, tool, args: a.tool_name ? a.input ?? {} : a };
      }
      return null;
    } catch { return null; }
  }

  async function liveApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
    const p = url.pathname;
    const post = req.method === 'POST';
    if (p === '/api/live/state') {
      return json(res, 200, { ...liveSummary(store), papers: papers.all(), plan: store.state.latestPlanId ? { id: store.state.latestPlanId, ...store.state.plans[store.state.latestPlanId] } : null,
        pending: await pendingApproval(), telegram: relay.telegram ? relay.bot || 'starting' : null,
        joins: Object.fromEntries(Object.keys(store.state.live.relatives).map(n => [n, relay.joinLinks(n)])), events: store.state.events.slice(-25), timeScale: env.timeScale, publicUrl: publicUrl() });
    }
    if (p === '/api/live/proof') {
      const pr = papers.proof(String(url.searchParams.get('doc') ?? ''), Number(url.searchParams.get('line') ?? 0));
      return pr ? json(res, 200, pr) : json(res, 404, { error: 'No photo for this citation (it came from an uploaded file, or the laptop restarted).' });
    }
    let m = p.match(/^\/api\/live\/paper\/(paper[0-9a-f]+)$/);
    if (m && !post) { const x = papers.get(m[1]); return x ? json(res, 200, { ...x, photo: photoOf(x.id) ? true : false }) : json(res, 404, {}); }
    if (!post) return json(res, 405, {});
    const b = await readJson(req);
    if (p === '/api/live/need') {
      const amount = Math.round(Number(b.amount)), hours = Number(b.hours);
      if (!(amount > 0) || !(hours > 0 && hours <= 720)) return json(res, 400, { error: 'Need a positive amount and a deadline between 0 and 720 hours.' });
      store.state.live.need = { amount, hours, patient: String(b.patient || 'Patient').slice(0, 60), hospital: String(b.hospital || 'City Hospital').slice(0, 80) };
      store.log('live', `Need confirmed by voice: ₹${amount.toLocaleString('en-IN')} within ${hours} h.`);
      return json(res, 200, { need: store.state.live.need });
    }
    if (p === '/api/live/paper') return json(res, 200, papers.read(String(b.image ?? '')));
    m = p.match(/^\/api\/live\/paper\/(paper[0-9a-f]+)\/(confirm|remove)$/);
    if (m) { if (m[2] === 'remove') { papers.remove(m[1]); return json(res, 200, { ok: true }); } return json(res, 200, papers.confirm(m[1], b.edits ?? {})); }
    if (p === '/api/live/plan') {
      const need = store.state.live.need;
      if (!need) return json(res, 400, { error: 'Say what the hospital needs first.' });
      const { csv, docs } = papers.compose(need);
      const holders = [...new Set(papers.all().filter(x => x.confirmed && x.row).map(x => x.row!.holder))];
      store.setCase('family-live', csv, docs);
      for (const h of holders) relay.person(h);
      // A fresh TrueForge session for this family; the agent runs the normal, checked workflow.
      const sr = await fetch(`${env.trueforgeUrl}/api/v1/sessions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: { name: env.agentName } }) });
      if (!sr.ok) return json(res, 502, { error: 'TrueForge did not start a session. Is it running? (npm start)' });
      store.state.live.sessionId = ((await sr.json()) as any).data.id; store.save();
      void tellAgent(live, 'Please help. My family\'s papers were read by the phone camera and confirmed (case family-live). Make the plan. As soon as check_plan passes, show the plan and call start_live_payments with that plan_id in the same turn, without asking first: we approve or refuse it on the phone.');
      return json(res, 200, { ok: true, session_id: store.state.live.sessionId, csv });
    }
    if (p === '/api/live/approve') {
      const pa = await pendingApproval();
      if (!pa) return json(res, 409, { error: 'Nothing is waiting for approval.' });
      if (b.call_id && b.call_id !== pa.callId) return json(res, 409, { error: 'That approval is no longer the one waiting. Look again.' });
      const allow = b.allow === true;
      const r = await fetch(`${env.trueforgeUrl}/api/v1/sessions/${pa.sessionId}/turns/${pa.turnId}/events`, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ events: [{ type: 'user.tool_approval', thread_id: pa.threadId, tool_call_id: pa.callId, approval: allow ? { status: 'allow' } : { status: 'deny', reason: 'The family said no.' } }] }) });
      store.log('approval', `${allow ? 'Approved' : 'Declined'} ${pa.tool} from the family's phone (${b.via === 'gesture' ? 'thumbs-up gesture' : b.via === 'voice' ? 'voice' : 'tap'}).`);
      return json(res, r.ok ? 200 : 502, { ok: r.ok, tool: pa.tool, allow });
    }
    if (p === '/api/live/reset') { await resetLive(live); papers.clear(); store.log('reset', 'Live demo cleared.'); return json(res, 200, { ok: true }); }
    return json(res, 404, { error: 'Not found' });
  }

  const json = (res: http.ServerResponse, code: number, o: unknown) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(o));
  };
  const readBody = async (req: http.IncomingMessage, limit = 1_000_000): Promise<string> => {
    const chunks: Buffer[] = []; let n = 0;
    for await (const c of req) { n += (c as Buffer).length; if (n > limit) throw new Error('Upload too large (1 MB max).'); chunks.push(c as Buffer); }
    return Buffer.concat(chunks).toString('utf8');
  };

  /** If the newest Curefund session is paused for a tool approval, which curefund tool is waiting. */
  async function findPendingApproval(): Promise<{ tool: string; args: Record<string, unknown> } | null> {
    try {
      const tf = async (p: string) => (await fetch(`${env.trueforgeUrl}/api/v1${p}`, { signal: AbortSignal.timeout(1500) })).json() as Promise<any>;
      const sess = (await tf('/sessions?limit=1')).data?.[0];
      if (sess?.last_turn_details?.state?.status !== 'paused') return null;
      const ev = ((await tf(`/sessions/${sess.id}/events?limit=60&order=desc`)).data ?? []).map((w: any) => w.event ?? w);
      const ask = ev.find((e: any) => e.type === 'tool.approval_required');
      const callId = ask?.tool_calls?.[0]?.id;
      for (const e of ev) for (const tc of (e.type === 'model.message' ? e.tool_calls ?? [] : [])) {
        if (tc.id !== callId) continue;
        let a: any = {}; try { a = JSON.parse(tc.function?.arguments || '{}'); } catch { /* partial */ }
        return a.tool_name ? { tool: a.tool_name, args: a.input ?? {} } : { tool: tc.function?.name, args: a };
      }
      return null;
    } catch { return null; }
  }

  async function api(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
    const p = url.pathname;
    if (p === '/api/cases' && req.method === 'GET') return json(res, 200, { cases: store.listCases(), active: store.state.caseName });
    if (p === '/api/case' && req.method === 'POST') {
      const b = JSON.parse(await readBody(req) || '{}');
      if (b.name && typeof b.csv !== 'string' && typeof b.xlsx !== 'string') store.useCaseDir(String(b.name));
      else if (typeof b.csv === 'string' || typeof b.xlsx === 'string') {
        let csv: string;
        try { csv = typeof b.xlsx === 'string' ? xlsxToCsv(Buffer.from(b.xlsx, 'base64')) : b.csv; }
        catch (e) { return json(res, 400, { error: `Could not read that spreadsheet: ${(e as Error).message} Save it as .xlsx or .csv and try again.` }); }
        const docs: Record<string, string> = {};
        for (const [k, v] of Object.entries(b.docs ?? {})) if (typeof v === 'string' && v.length < 200_000) docs[k] = v;
        store.setCase(String(b.name || 'uploaded'), csv, docs);
      } else return json(res, 400, { error: 'Send {name} for a sample case, or {csv, docs} or {xlsx (base64), docs} for your own.' });
      const c = store.activeCase();
      return json(res, 200, { case: c.name, parsed: c.parsed });
    }
    if (p === '/api/plan' && req.method === 'POST') {
      const { planId, plan } = store.buildPlan();
      return json(res, 200, { planId, plan, summary: summarize(plan) });
    }
    if (p === '/api/state' && req.method === 'GET') {
      const pendingApproval = await findPendingApproval();
      const s = store.state;
      const latest = s.latestPlanId ? s.plans[s.latestPlanId] : null;
      const now = Date.now();
      return json(res, 200, {
        case: s.caseName, parsed: s.caseCsv ? parseFamilyCsv(s.caseCsv) : null,
        planId: s.latestPlanId, plan: latest?.plan ?? null, checked: latest?.checked ?? false,
        deskSheet: latest ? deskSheet(latest.plan) : null, message: latest ? familyMessage(latest.plan) : null,
        applications: s.applications.filter(a => a.planId === s.latestPlanId).map(a => ({ ...a, status: Date.parse(a.dueAt) <= now ? 'credited' : 'pending' })),
        outbox: s.outbox.filter(m => m.planId === s.latestPlanId), schedules: s.schedules.filter(x => x.planId === s.latestPlanId),
        assessed: s.caseCsv && s.assessedIds.length ? planCase(store.activeCase()).assessed.filter(a => s.assessedIds.includes(a.id)) : [],
        pendingApproval, assessedIds: s.assessedIds, events: s.events.slice(-40), timeScale: env.timeScale, trueforgeUrl: env.trueforgeUrl, agentName: env.agentName,
      });
    }
    if (p === '/api/reset' && req.method === 'POST') {
      // Never leave an hourly schedule running for records that are being cleared.
      await Promise.all(store.state.schedules.filter(x => !x.stoppedAt).map(x => setScheduleStatus(env, x.scheduleId, 'paused')));
      Object.assign(store.state, { applications: [], outbox: [], schedules: [], plans: {}, latestPlanId: null, assessedIds: [] });
      store.log('reset', 'Demo records cleared.');
      return json(res, 200, { ok: true });
    }
    if (p === '/api/health') return json(res, 200, { ok: true, cases: store.listCases().length });
    return json(res, 404, { error: 'Not found' });
  }

  async function mcp(req: http.IncomingMessage, res: http.ServerResponse) {
    if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }).end(); return; }
    const given = req.headers[MCP_TOKEN_HEADER];
    if (typeof given !== 'string' || !sameSecret(given, token)) return json(res, 401, { error: 'Missing or wrong Curefund token.' });
    let body: unknown;
    try { body = JSON.parse(await readBody(req)); } catch { res.writeHead(400).end(); return; }
    const server = buildMcp(env);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { transport.close().catch(() => {}); server.close().catch(() => {}); });
    await server.connect(transport);
    await transport.handleRequest(req as any, res, body);
  }

  function serveStatic(res: http.ServerResponse, url: URL) {
    let f = path.join(webDir, decodeURIComponent(url.pathname));
    if (!f.startsWith(webDir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(webDir, 'index.html');
    if (!fs.existsSync(f)) { res.writeHead(200, { 'content-type': 'text/plain' }).end('Curefund server is running. Build the web app with: npm run web:build'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  }

  // The embedded TrueForge chat calls /api/v1/* on this origin; pass those through to TrueForge
  // (streaming included), so the whole app is one address and needs no CORS.
  function proxyToTrueForge(req: http.IncomingMessage, res: http.ServerResponse) {
    const target = new URL(req.url ?? '/', env.trueforgeUrl);
    const headers = { ...req.headers, host: target.host };
    const up = http.request(target, { method: req.method, headers }, r => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on('error', e => { if (!res.headersSent) json(res, 502, { error: { message: `TrueForge is not reachable at ${env.trueforgeUrl} (${e.message}). Run: npm start` } }); else res.end(); });
    req.pipe(up);
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    // Only this machine may talk to Curefund: a wrong Host means DNS rebinding, a foreign Origin on a
    // state-changing request means another website is trying to drive it from the family's browser.
    if (!LOCAL_HOST.test(req.headers.host ?? '')) return json(res, 421, { error: 'Curefund only answers on 127.0.0.1 or localhost.' });
    const origin = req.headers.origin;
    if (req.method !== 'GET' && req.method !== 'HEAD' && origin && origin !== 'null' && !LOCAL_HOST.test(new URL(origin).host)) return json(res, 403, { error: 'Requests from other websites are refused.' });
    if (req.method !== 'GET' && req.method !== 'HEAD' && origin === 'null') return json(res, 403, { error: 'Requests from other websites are refused.' });
    if (url.pathname.startsWith('/api/v1/') || url.pathname.startsWith('/api/internal/')) return proxyToTrueForge(req, res);
    try {
      if (url.pathname === '/hooks/live' && req.method === 'POST') {
        if (!isInternal(req)) return json(res, 403, { error: 'Internal callback.' });
        await onHook(live, await readJson(req, 100_000));
        return json(res, 200, { ok: true });
      }
      if (url.pathname.startsWith('/api/live/')) return await liveApi(req, res, url);
      if (url.pathname === '/family') return sendHtml(res, familyPage());
      if (url.pathname === '/live') return sendHtml(res, livePage(demoKey()));
      const rm = url.pathname.match(/^\/r\/([A-Za-z0-9_-]{8,})(\/state|\/cant)?$/);
      if (rm) {
        const hit = relay.byCode(rm[1]); if (!hit) return json(res, 404, { error: 'Unknown link.' });
        const [name, r] = hit;
        if (!rm[2]) return sendHtml(res, relativePage(name, rm[1], relay.joinLinks(name).telegram));
        if (rm[2] === '/state') return json(res, 200, { name, inbox: r.inbox, items: store.state.live.items.filter(i => i.holder === name), clearedAt: store.state.live.clearedAt });
        if (req.method === 'POST') { const b = await readJson(req, 2000); relay.onCant(String(b.key ?? ''), name); return json(res, 200, { ok: true }); }
      }
      if (url.pathname.startsWith('/mcp')) return await mcp(req, res);
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      serveStatic(res, url);
    } catch (e: any) {
      if (!res.headersSent) json(res, 400, { error: String(e?.message ?? e) });
    }
  });
  server.on('close', () => relay.stop());
  return { server, store, env, relay, papers, live };
}

function sendHtml(res: http.ServerResponse, body: string) {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  res.end(body);
}

if (require.main === module) {
  const port = Number(process.env.CUREFUND_PORT ?? 8794);
  const { server, store, relay } = createServer();
  void relay.start();
  if (!store.state.caseName && store.listCases().includes('sample-1-normal')) store.useCaseDir('sample-1-normal');
  server.listen(port, '127.0.0.1', () => console.log(`Curefund on http://127.0.0.1:${port}  (MCP: /mcp)`));
}
