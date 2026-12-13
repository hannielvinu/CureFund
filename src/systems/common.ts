// Shared plumbing for Curefund's separate systems (hospital, lenders, insurer, gateway): a JSON
// database per system, live updates over Server-Sent Events, and the shared internal secret that
// lets the systems on this machine trust each other's calls.
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import * as crypto from 'node:crypto';

export const ROOT = path.resolve(__dirname, '..', '..', '..');
export const DATA = process.env.CUREFUND_DATA_DIR ?? path.join(ROOT, 'data');
export const INTERNAL_HEADER = 'x-internal-token';

function secretFile(name: string, envName: string): string {
  if (process.env[envName]) return process.env[envName]!;
  const f = path.join(DATA, name);
  try { const t = fs.readFileSync(f, 'utf8').trim(); if (t.length >= 32) return t; } catch { /* first run */ }
  const t = crypto.randomBytes(24).toString('hex');
  fs.mkdirSync(DATA, { recursive: true });
  try { fs.writeFileSync(f, t + '\n', { mode: 0o600, flag: 'wx' }); } catch { return fs.readFileSync(f, 'utf8').trim(); }
  return t;
}
/** Secret the systems on this machine send each other (never leaves the machine). */
export const internalToken = () => secretFile('internal-token', 'CUREFUND_INTERNAL_TOKEN');
/** Key that opens the family app, desk and officer screens through the public gateway (shown as a QR code). */
export const demoKey = () => secretFile('demo-key', 'CUREFUND_DEMO_KEY');

export const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const isInternal = (req: http.IncomingMessage) => {
  const t = req.headers[INTERNAL_HEADER];
  return typeof t === 'string' && same(t, internalToken());
};
export const newId = (prefix: string, bytes = 6) => `${prefix}_${crypto.randomBytes(bytes).toString('hex')}`;

/** Public address phones use: the tunnel's https URL if one is running, else the gateway on this machine. */
export function publicUrl(): string {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  try { const u = fs.readFileSync(path.join(DATA, 'public-url'), 'utf8').trim(); if (u) return u; } catch { /* no tunnel */ }
  return `http://127.0.0.1:${process.env.GATEWAY_PORT ?? 8800}`;
}

/** A small JSON database: whole-file atomic writes, so a crash or restart never leaves half a record. */
export class JsonDb<T extends object> {
  data: T;
  constructor(private file: string, empty: () => T) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.data = fs.existsSync(file) ? { ...empty(), ...JSON.parse(fs.readFileSync(file, 'utf8')) } : empty();
  }
  save(): void {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    fs.renameSync(tmp, this.file);
  }
}

/** Live updates to every open screen (desk, officer console, live board, phones). */
export class Hub {
  private clients = new Set<http.ServerResponse>();
  attach(req: http.IncomingMessage, res: http.ServerResponse, hello: unknown): void {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write(`data: ${JSON.stringify(hello)}\n\n`);
    this.clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    req.on('close', () => { clearInterval(ping); this.clients.delete(res); });
  }
  send(o: unknown): void { const s = `data: ${JSON.stringify(o)}\n\n`; for (const c of this.clients) c.write(s); }
  get size(): number { return this.clients.size; }
}

export const json = (res: http.ServerResponse, code: number, o: unknown) => {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(o));
};
export const html = (res: http.ServerResponse, body: string) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  res.end(body);
};
export async function readJson(req: http.IncomingMessage, limit = 8_000_000): Promise<any> {
  const chunks: Buffer[] = []; let n = 0;
  for await (const c of req) { n += (c as Buffer).length; if (n > limit) throw new Error('Request too large.'); chunks.push(c as Buffer); }
  const t = Buffer.concat(chunks).toString('utf8');
  return t ? JSON.parse(t) : {};
}

/** POST to another system on this machine, with the internal secret; retried, never throws. */
export async function callInternal(url: string, body: unknown, tries = 3): Promise<any | null> {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', [INTERNAL_HEADER]: internalToken() }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
      if (r.ok) return await r.json().catch(() => ({}));
      if (r.status < 500) return null;
    } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 500 * (i + 1)));
  }
  return null;
}

export const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Shared look for every system's screen (each system still has its own colour). */
export const BASE_CSS = `
*{box-sizing:border-box}body{margin:0;font:15px/1.45 Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--ink)}
:root{--bg:#f6f7f9;--card:#fff;--ink:#14181f;--muted:#5b6472;--line:#e3e6eb;--ok:#0f8a4b;--bad:#c0262d;--warn:#a15c00}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#0e1116;--card:#171b22;--ink:#e8ebf0;--muted:#9aa3b2;--line:#2a303a}}
header{display:flex;align-items:center;gap:12px;padding:14px 18px;color:#fff;background:var(--brand)}
header h1{font:700 18px/1.2 Poppins,Inter,sans-serif;margin:0}header small{opacity:.85}
main{max-width:1100px;margin:0 auto;padding:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;margin-bottom:14px}
.muted{color:var(--muted)}.big{font:800 34px/1.1 Poppins,Inter,sans-serif}.ok{color:var(--ok)}.bad{color:var(--bad)}.warn{color:var(--warn)}
table{width:100%;border-collapse:collapse}td,th{padding:8px 6px;border-bottom:1px solid var(--line);text-align:left;font-size:14px}th{color:var(--muted);font-weight:600}
.pill{display:inline-block;padding:2px 9px;border-radius:99px;font-size:12px;font-weight:700;background:var(--line);white-space:nowrap}header .pill{background:rgba(255,255,255,.22);color:#fff}
.pill.ok{background:#d9f5e6;color:#0b6b3a}.pill.bad{background:#fde1e1;color:#9b1c22}.pill.warn{background:#fff0d6;color:#8a4b00}
button{font:600 15px Inter,sans-serif;border:0;border-radius:10px;padding:10px 14px;cursor:pointer;background:var(--brand);color:#fff}
button.ghost{background:transparent;color:var(--ink);border:1px solid var(--line)}button.no{background:var(--bad)}
.bar{height:16px;border-radius:99px;background:var(--line);overflow:hidden}.bar>i{display:block;height:100%;background:var(--ok);transition:width .8s}
@keyframes flash{from{background:#fff7c2}to{background:transparent}}tr.new td{animation:flash 2.5s}
.sim{font-size:12px;color:var(--muted)}
`;
