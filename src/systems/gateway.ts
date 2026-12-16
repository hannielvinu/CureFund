// The one public door. Phones reach every separate system through here (via the https tunnel):
//   open to anyone with the link:   /hospital/pay/<id>, /hospital/api/pay/<id>/*, /r/<code>  (capability URLs)
//   needs the demo key (QR code):  /hospital/*, /bank/<slug>/*, /family, /live, /api/live/*
// Everything else (internal APIs, MCP, TrueForge) is never exposed.
import http from 'node:http';
import { INSTITUTIONS } from './institution';
import { demoKey, same, INTERNAL_HEADER } from './common';

const COOKIE = 'cf_demo';

export function route(pathname: string): { port: number; path: string; open: boolean } | null {
  // Never forward a path that tries to climb out (../, encoded dots or slashes, backslashes).
  if (/\.\.|%2e|%2f|%5c|\\/i.test(pathname)) return null;
  const hp = Number(process.env.HOSPITAL_PORT ?? 8801), cp = Number(process.env.CUREFUND_PORT ?? 8794);
  let m = pathname.match(/^\/hospital(\/.*)?$/);
  if (m) {
    const rest = m[1] || '/';
    if (/^\/api\/(admissions|payment-requests|preauth|reset)/.test(rest)) return null; // internal only
    return { port: hp, path: rest, open: /^\/(pay\/[\w-]+|api\/pay\/[\w-]+\/(status|verify|failed|offline))$/.test(rest) };
  }
  m = pathname.match(/^\/bank\/([a-z]+)(\/.*)?$/);
  if (m) {
    const inst = INSTITUTIONS[m[1]]; if (!inst) return null;
    const rest = m[2] || '/';
    if (rest === '/api/requests' || rest === '/api/reset') return null;
    return { port: inst.port, path: rest, open: false };
  }
  if (/^\/r\/[\w-]{8,}(\/(state|cant))?$/.test(pathname)) return { port: cp, path: pathname, open: true };
  if (pathname === '/family' || pathname === '/live' || /^\/api\/live\/[\w/-]+$/.test(pathname)) return { port: cp, path: pathname, open: false };
  return null;
}

function hasKey(req: http.IncomingMessage, url: URL): 'query' | 'cookie' | null {
  const k = demoKey();
  const q = url.searchParams.get('k');
  if (q && same(q, k)) return 'query';
  const c = String(req.headers.cookie ?? '').split(/;\s*/).find(x => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  return c && same(decodeURIComponent(c), k) ? 'cookie' : null;
}

export function createGateway() {
  return http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://gateway');
    const deny = (code: number, msg: string) => { res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' }); res.end(msg); };
    if (url.pathname === '/' ) return deny(200, 'Curefund live network. Scan the QR code on the screen to open your page.');
    if (url.pathname === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"ok":true}'); }
    const r = route(url.pathname);
    if (!r) return deny(404, 'Not found');
    // Writes must come from our own pages (blocks other sites posting with the cookie).
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin && origin !== 'null' && new URL(origin).host !== req.headers.host) return deny(403, 'Cross-site request refused.');
    }
    const key = r.open ? null : hasKey(req, url);
    if (!r.open && !key) return deny(401, 'This screen needs the demo key. Scan the QR code on the presenter screen.');
    url.searchParams.delete('k');
    const headers: http.OutgoingHttpHeaders = { ...req.headers, host: `127.0.0.1:${r.port}`, 'x-base-path': '' };
    for (const h of ['origin', 'referer', 'cookie', INTERNAL_HEADER, 'x-curefund-token']) delete headers[h];
    const up = http.request({ host: '127.0.0.1', port: r.port, method: req.method, path: r.path + (url.search || ''), headers }, u => {
      const out: http.OutgoingHttpHeaders = { ...u.headers, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
      if (key === 'query') out['set-cookie'] = `${COOKIE}=${encodeURIComponent(demoKey())}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;
      res.writeHead(u.statusCode ?? 502, out);
      u.pipe(res);
    });
    up.on('error', () => { if (!res.headersSent) deny(502, 'That system is not running. Start everything with: npm start'); else res.end(); });
    req.pipe(up);
  });
}

if (require.main === module) {
  const port = Number(process.env.GATEWAY_PORT ?? 8800);
  const host = process.env.GATEWAY_HOST ?? '0.0.0.0';
  createGateway().listen(port, host, () => console.log(`Public gateway on http://${host}:${port} (demo key in data/demo-key)`));
}
