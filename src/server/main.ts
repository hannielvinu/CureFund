// One local process: /mcp (tools for the TrueForge agent), /api (the web app), and the built web app.
import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Store } from './store';
import { buildMcp, ToolEnv } from './tools';
import { deskSheet, familyMessage, summarize, parseFamilyCsv } from '../engine';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };

export function createServer(opts: Partial<ToolEnv> & { dataDir?: string; casesDir?: string } = {}) {
  const store = opts.store ?? new Store(opts.dataDir ?? path.join(ROOT, 'data'), opts.casesDir ?? path.join(ROOT, 'cases'));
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
      const s = store.state;
      const latest = s.latestPlanId ? s.plans[s.latestPlanId] : null;
      const now = Date.now();
      return json(res, 200, {
        case: s.caseName, parsed: s.caseCsv ? parseFamilyCsv(s.caseCsv) : null,
        planId: s.latestPlanId, plan: latest?.plan ?? null, checked: latest?.checked ?? false,
        deskSheet: latest ? deskSheet(latest.plan) : null, message: latest ? familyMessage(latest.plan) : null,
        applications: s.applications.filter(a => a.planId === s.latestPlanId).map(a => ({ ...a, status: Date.parse(a.dueAt) <= now ? 'credited' : 'pending' })),
        outbox: s.outbox.filter(m => m.planId === s.latestPlanId), schedules: s.schedules.filter(x => x.planId === s.latestPlanId),
        events: s.events.slice(-40), timeScale: env.timeScale, trueforgeUrl: env.trueforgeUrl, agentName: env.agentName,
      });
    }
    if (p === '/api/reset' && req.method === 'POST') {
      Object.assign(store.state, { applications: [], outbox: [], schedules: [], plans: {}, latestPlanId: null });
      store.log('reset', 'Demo records cleared.');
      return json(res, 200, { ok: true });
    }
    if (p === '/api/health') return json(res, 200, { ok: true, cases: store.listCases().length });
    return json(res, 404, { error: 'Not found' });
  }

  async function mcp(req: http.IncomingMessage, res: http.ServerResponse) {
    if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }).end(); return; }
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

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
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
