// One local process: /mcp (tools for the TrueForge agent), /api (the web app), and the built web app.
import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Store } from './store';
import { buildMcp, ToolEnv, setScheduleStatus } from './tools';
import { deskSheet, familyMessage, summarize, parseFamilyCsv, planCase } from '../engine';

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

export function createServer(opts: Partial<ToolEnv> & { dataDir?: string; casesDir?: string; mcpToken?: string } = {}) {
  const store = opts.store ?? new Store(opts.dataDir ?? path.join(ROOT, 'data'), opts.casesDir ?? path.join(ROOT, 'cases'));
  const token = opts.mcpToken ?? mcpToken(opts.dataDir);
  const env: ToolEnv = {
    store,
    timeScale: opts.timeScale ?? Number(process.env.DEMO_TIME_SCALE ?? 60),
    trueforgeUrl: opts.trueforgeUrl ?? (process.env.TRUEFORGE_URL ?? 'http://127.0.0.1:8790'),
    agentName: opts.agentName ?? (process.env.CUREFUND_AGENT ?? 'curefund'),
  };
  const webDir = path.join(ROOT, 'web', 'dist');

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
      const ev = ((await tf(`/sessions/${sess.id}/events?limit=60`)).data ?? []).map((w: any) => w.event ?? w);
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
      if (b.name && !b.csv) store.useCaseDir(String(b.name));
      else if (typeof b.csv === 'string') {
        const docs: Record<string, string> = {};
        for (const [k, v] of Object.entries(b.docs ?? {})) if (typeof v === 'string' && v.length < 200_000) docs[k] = v;
        store.setCase(String(b.name || 'uploaded'), b.csv, docs);
      } else return json(res, 400, { error: 'Send {name} for a sample case or {csv, docs} for your own.' });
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
      if (url.pathname.startsWith('/mcp')) return await mcp(req, res);
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      serveStatic(res, url);
    } catch (e: any) {
      if (!res.headersSent) json(res, 400, { error: String(e?.message ?? e) });
    }
  });
  return { server, store, env };
}

if (require.main === module) {
  const port = Number(process.env.CUREFUND_PORT ?? 8794);
  const { server, store } = createServer();
  if (!store.state.caseName && store.listCases().includes('sample-1-normal')) store.useCaseDir('sample-1-normal');
  server.listen(port, '127.0.0.1', () => console.log(`Curefund on http://127.0.0.1:${port}  (MCP: /mcp)`));
}
