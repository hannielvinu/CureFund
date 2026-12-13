// A lender's or insurer's own system (simulated: no Indian bank, NBFC, insurer or EPFO offers a public
// sandbox). Each one runs as its own process with its own database and an officer console. A request
// is decided by the officer (Approve / Decline) or automatically after the institution's usual time,
// scaled by DEMO_TIME_SCALE, and the result is posted back to whoever asked.
//   node out/src/systems/institution.js sbi
import * as http from 'node:http';
import * as path from 'node:path';
import { JsonDb, Hub, json, html, readJson, isInternal, newId, callInternal, inr, esc, BASE_CSS, DATA } from './common';

export interface InstitutionConfig { slug: string; name: string; kind: string; label: string; hours: number; port: number; brand: string; approveWord: string }
export const INSTITUTIONS: Record<string, InstitutionConfig> = {
  sbi: { slug: 'sbi', name: 'State Bank of India', kind: 'fd_loan', label: 'Loan against fixed deposit', hours: 1, port: 8811, brand: '#1a4fa0', approveWord: 'Disburse' },
  muthoot: { slug: 'muthoot', name: 'Muthoot Finance', kind: 'gold_loan', label: 'Gold loan', hours: 2, port: 8812, brand: '#a3121c', approveWord: 'Disburse' },
  starhealth: { slug: 'starhealth', name: 'Star Health Insurance', kind: 'cashless_preauth', label: 'Cashless pre-authorisation', hours: 1, port: 8813, brand: '#0a7d5a', approveWord: 'Approve' },
  epfo: { slug: 'epfo', name: 'EPFO', kind: 'pf_withdrawal', label: 'PF medical withdrawal', hours: 72, port: 8814, brand: '#5b3fa0', approveWord: 'Settle' },
  lic: { slug: 'lic', name: 'LIC', kind: 'policy_loan', label: 'Loan against life policy', hours: 72, port: 8815, brand: '#0d5b8c', approveWord: 'Disburse' },
};

export interface InstRequest {
  ref: string; kind: string; amount: number; applicant: string; sourceId: string; idempotencyKey: string; callback: string; note: string;
  status: 'pending' | 'approved' | 'declined'; reason: string | null; decidedBy: 'officer' | 'auto' | null; dueAt: string; createdAt: string; decidedAt: string | null;
}

export function createInstitution(cfg: InstitutionConfig, opts: { dataFile?: string; timeScale?: number } = {}) {
  const db = new JsonDb<{ requests: InstRequest[] }>(opts.dataFile ?? path.join(DATA, `inst-${cfg.slug}.json`), () => ({ requests: [] }));
  const hub = new Hub();
  const scale = () => opts.timeScale ?? Number(process.env.DEMO_TIME_SCALE ?? 60);
  const push = () => hub.send({ type: 'state', requests: db.data.requests.slice(-50) });

  function decide(r: InstRequest, status: 'approved' | 'declined', by: 'officer' | 'auto', reason: string | null) {
    if (r.status !== 'pending') return;
    r.status = status; r.decidedBy = by; r.reason = reason; r.decidedAt = new Date().toISOString(); db.save(); push();
    if (r.callback) void callInternal(r.callback, { event: status === 'approved' ? 'request.approved' : 'request.declined', institution: cfg.name, slug: cfg.slug, kind: r.kind, ref: r.ref, status, source_id: r.sourceId, amount: r.amount, reason, decided_by: by });
  }
  const timer = setInterval(() => { const now = Date.now(); for (const r of db.data.requests) if (r.status === 'pending' && Date.parse(r.dueAt) <= now) decide(r, 'approved', 'auto', null); }, 1000);
  timer.unref();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const base = String(req.headers['x-base-path'] ?? '').replace(/[^a-z0-9/_-]/gi, '');
    const p = url.pathname;
    try {
      if (p === '/' && req.method === 'GET') return html(res, consolePage(cfg, base));
      if (p === '/events') return hub.attach(req, res, { type: 'state', requests: db.data.requests.slice(-50) });
      if (p === '/health') return json(res, 200, { ok: true, institution: cfg.name, kind: cfg.kind });
      // Officer decisions come from the console (through the gateway, which checks the demo key).
      const m = p.match(/^\/api\/requests\/([A-Z0-9-]+)\/(approve|decline)$/);
      if (m && req.method === 'POST') {
        const r = db.data.requests.find(x => x.ref === m[1]); if (!r) return json(res, 404, {});
        const b = await readJson(req, 5000);
        decide(r, m[2] === 'approve' ? 'approved' : 'declined', 'officer', m[2] === 'decline' ? String(b.reason || 'Declined by the officer') : null);
        return json(res, 200, { request: r });
      }
      if (!isInternal(req)) return json(res, 403, { error: 'Internal API.' });
      if (p === '/api/requests' && req.method === 'POST') {
        const b = await readJson(req, 20000);
        const key = String(b.idempotency_key || '');
        const dup = key && db.data.requests.find(x => x.idempotencyKey === key);
        if (dup) return json(res, 200, { request: dup, duplicate: true });
        const amount = Math.round(Number(b.amount));
        if (!(amount > 0)) return json(res, 400, { error: 'amount must be positive.' });
        const now = Date.now();
        const r: InstRequest = {
          ref: `${cfg.slug.toUpperCase()}-${newId('', 3).slice(1).toUpperCase()}`, kind: String(b.kind || cfg.kind), amount, applicant: String(b.applicant || ''), sourceId: String(b.source_id || ''),
          idempotencyKey: key, callback: String(b.callback || ''), note: String(b.note || ''), status: 'pending', reason: null, decidedBy: null,
          dueAt: new Date(now + (cfg.hours * 3_600_000) / scale()).toISOString(), createdAt: new Date(now).toISOString(), decidedAt: null,
        };
        db.data.requests.push(r); db.save(); push();
        return json(res, 200, { request: r });
      }
      if (p === '/api/reset' && req.method === 'POST') { db.data.requests = []; db.save(); push(); return json(res, 200, { ok: true }); }
      return json(res, 404, { error: 'Not found' });
    } catch (e: any) { if (!res.headersSent) json(res, 400, { error: String(e?.message ?? e) }); }
  });
  server.on('close', () => clearInterval(timer));
  return { server, db };
}

function consolePage(cfg: InstitutionConfig, base: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(cfg.name)} officer console</title>
<style>${BASE_CSS}:root{--brand:${cfg.brand}}td button{padding:6px 10px;font-size:13px;margin-right:4px}</style></head><body>
<header><h1>${esc(cfg.name)}</h1><small>${esc(cfg.label)} · officer console</small><span class="pill" style="margin-left:auto">SIMULATED · no real money</span></header><main>
<div class="card"><p class="muted" style="margin-top:0">Requests arrive here from Curefund or a hospital. Decide them, or they are decided automatically after the usual ${cfg.hours} h (sped up for the demo).</p>
<table><thead><tr><th>Ref</th><th>Applicant</th><th>Amount</th><th>Received</th><th>Status</th><th></th></tr></thead><tbody id="rows"></tbody></table></div>
<script>
const B=${JSON.stringify(base)},S=${JSON.stringify('/bank/' + cfg.slug)};const inr=n=>'₹'+Math.round(n).toLocaleString('en-IN');
const pill=s=>'<span class="pill '+({approved:'ok',declined:'bad'}[s]||'warn')+'">'+s.toUpperCase()+'</span>';
const act=(ref,what)=>fetch(B+S+'/api/requests/'+ref+'/'+what,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(what==='decline'?{reason:prompt('Reason for declining?','Not eligible today')||'Declined'}:{})});
function render(rs){document.getElementById('rows').innerHTML=rs.slice().reverse().map(r=>'<tr><td>'+r.ref+'</td><td>'+r.applicant+'<div class="muted" style="font-size:12px">'+(r.note||'')+'</div></td><td>'+inr(r.amount)+'</td><td>'+new Date(r.createdAt).toLocaleTimeString('en-IN')+'</td><td>'+pill(r.status)+(r.reason?'<div class="bad" style="font-size:12px">'+r.reason+'</div>':'')+(r.decidedBy?'<div class="muted" style="font-size:12px">by '+r.decidedBy+'</div>':'')+'</td><td>'+(r.status==='pending'?'<button onclick="act(\\''+r.ref+'\\',\\'approve\\')">${esc(cfg.approveWord)}</button><button class="no" onclick="act(\\''+r.ref+'\\',\\'decline\\')">Decline</button>':'')+'</td></tr>').join('')||'<tr><td colspan=6 class="muted">No requests yet</td></tr>'}
new EventSource(B+S+'/events').onmessage=e=>{const m=JSON.parse(e.data);if(m.type==='state')render(m.requests)};
</script></main></body></html>`;
}

if (require.main === module) {
  const cfg = INSTITUTIONS[process.argv[2] ?? ''];
  if (!cfg) { console.error(`Usage: institution.js <${Object.keys(INSTITUTIONS).join('|')}>`); process.exit(1); }
  const { server } = createInstitution(cfg);
  server.listen(cfg.port, '127.0.0.1', () => console.log(`${cfg.name} (${cfg.label}) on http://127.0.0.1:${cfg.port}`));
}
