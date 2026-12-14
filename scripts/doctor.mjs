// One command before every demo: is everything ready? Prints GO or NO-GO, with the fix for each failed line.
//   npm run doctor               all checks, including one tiny model call (about $0.0001)
//   npm run doctor -- --no-model skip the model call (no credits used)
//   npm run doctor -- --reset    also clear the demo records (applications, messages, schedules)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { root, env, TRUEFORGE_URL, CUREFUND_URL, curefundToken } from './env.mjs';

const args = new Set(process.argv.slice(2));
const results = [];
const check = async (name, fn) => {
  try {
    const r = await fn();
    results.push({ name, ok: r.ok, detail: r.detail ?? '', fix: r.fix ?? '' });
  } catch (e) {
    const code = String(e?.cause?.code ?? e?.name ?? '');
    const down = /ECONNREFUSED|ECONNRESET|TimeoutError|ENOTFOUND/.test(code) || /ECONNREFUSED/.test(String(e?.message));
    results.push({ name, ok: false, detail: String(e?.cause?.code ?? e?.message ?? e).slice(0, 160),
      fix: name.startsWith('Model') ? 'The model cannot be reached: check the Wi-Fi or hotspot and MODEL_BASE_URL in .env, or switch with npm run setup -- --backup'
        : down ? 'Start the stack with npm start in another terminal, wait for "Ready", then run npm run doctor again' : '' });
  }
};
const get = async (url, opts = {}) => fetch(url, { signal: AbortSignal.timeout(opts.timeout ?? 4000), ...opts });
const tf = async p => (await get(`${TRUEFORGE_URL}/api/v1${p}`)).json();

// 1. This machine
await check('Node.js 22.14 or newer', async () => {
  // TrueForge needs >= 22.14; on 22.13 `npx @truefoundry/trueforge` segfaults instead of saying so.
  const [major, minor] = process.versions.node.split('.').map(Number);
  return { ok: major > 22 || (major === 22 && minor >= 14), detail: `v${process.versions.node}`, fix: 'Install the latest Node.js 22 LTS (22.14 or newer) from nodejs.org or `nvm install 22`' };
});
await check('.env has the model settings', async () => {
  const missing = ['MODEL_BASE_URL', 'MODEL_ID'].filter(k => !env(k));
  const keyNeeded = !/127\.0\.0\.1|localhost/.test(env('MODEL_BASE_URL'));
  if (keyNeeded && !env('MODEL_API_KEY')) missing.push('MODEL_API_KEY');
  return { ok: missing.length === 0, detail: missing.length ? `missing: ${missing.join(', ')}` : env('MODEL_ID'), fix: 'cp .env.example .env, then fill in the missing values' };
});
await check('.env is never committed', async () => {
  let ignored = true;
  try { execFileSync('git', ['check-ignore', '-q', '.env'], { cwd: root }); } catch { ignored = false; }
  let tracked = false;
  try { tracked = execFileSync('git', ['ls-files', '.env'], { cwd: root, encoding: 'utf8' }).trim() !== ''; } catch { /* not a git checkout */ }
  return { ok: ignored && !tracked, detail: tracked ? '.env is tracked by git' : ignored ? 'ignored by git' : 'not in .gitignore', fix: 'git rm --cached .env, and keep ".env" in .gitignore' };
});
await check('Engine passes every test case (offline)', async () => {
  const score = path.join(root, 'out', 'scripts', 'score.js');
  if (!fs.existsSync(score)) return { ok: false, detail: 'not built', fix: 'npm run build' };
  let out = '';
  try { out = execFileSync(process.execPath, [score], { cwd: root, encoding: 'utf8' }); } catch (e) { out = String(e.stdout ?? ''); }
  const m = out.match(/Score: (\d+)\/(\d+)/);
  return { ok: !!m && m[1] === m[2], detail: m ? `${m[1]}/${m[2]}` : 'no score printed', fix: 'npm run build && npm run score, and read the failing case' };
});

// 2. The running stack
await check('Curefund server is up', async () => {
  const r = await (await get(`${CUREFUND_URL}/api/health`)).json();
  return { ok: r.ok === true, detail: `${CUREFUND_URL}, ${r.cases} cases`, fix: 'npm start (in another terminal)' };
});
await check('Curefund tools refuse callers without the token', async () => {
  const r = await get(`${CUREFUND_URL}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
  return { ok: r.status === 401 || r.status === 403, detail: `HTTP ${r.status} without token`, fix: 'Restart with npm start; do not set CUREFUND_MCP_TOKEN to an empty value' };
});
await check('TrueForge is up', async () => {
  const r = await get(`${TRUEFORGE_URL}/api/v1/capabilities`);
  return { ok: r.ok, detail: `${TRUEFORGE_URL} HTTP ${r.status}`, fix: 'npm start (it starts TrueForge too)' };
});
await check('Agent "curefund" is loaded, with approvals', async () => {
  const agent = (await tf('/agents')).data?.find(a => a.name === 'curefund');
  if (!agent) return { ok: false, detail: 'no agent named curefund', fix: 'npm run setup' };
  const full = await tf(`/agents/${agent.id}`);
  const m = full.manifest ?? agent.manifest ?? {};
  const want = JSON.parse(fs.readFileSync(path.join(root, 'agent', 'curefund.agent.json'), 'utf8')).manifest.mcp_servers[0].require_approval_for_tools;
  const have = (m.mcp_servers ?? []).find(s => s.name === 'curefund')?.require_approval_for_tools ?? [];
  const missing = want.filter(t => !have.includes(t));
  return { ok: missing.length === 0, detail: missing.length ? `no approval on: ${missing.join(', ')}` : `model ${m.model?.name}; approval on ${have.length} actions`, fix: 'npm run setup' };
});
await check('TrueForge can reach the Curefund tools', async () => {
  const list = (await tf('/settings/mcp-servers')).data ?? [];
  const s = list.find(x => (x.manifest?.name ?? x.name) === 'curefund');
  const url = s?.manifest?.url ?? s?.url ?? '';
  return { ok: url === `${CUREFUND_URL}/mcp`, detail: url || 'not registered', fix: 'npm run setup' };
});
if (env('USE_RELAY') === '1') {
  await check('Model relay is up', async () => {
    const port = env('CUREFUND_RELAY_PORT', '8792');
    await get(`http://127.0.0.1:${port}/`).catch(e => { throw new Error(`relay not listening on ${port} (${e?.cause?.code ?? e})`); });
    return { ok: true, detail: `port ${port}` };
  });
}

// 2b. The live network: each system is its own process with its own database.
const LIVE = [['City Hospital billing', env('HOSPITAL_PORT', '8801')], ['SBI (FD loans)', '8811'], ['Muthoot (gold loans)', '8812'], ['Star Health (cashless)', '8813'], ['EPFO (PF withdrawal)', '8814'], ['LIC (policy loans)', '8815']];
await check('Live network systems are up', async () => {
  const down = [];
  for (const [n, port] of LIVE) { try { if (!(await get(`http://127.0.0.1:${port}/health`)).ok) down.push(n); } catch { down.push(n); } }
  return { ok: !down.length, detail: down.length ? `not answering: ${down.join(', ')}` : `${LIVE.length} systems`, fix: 'Start everything with npm start (it starts the hospital, the 5 institutions and the gateway)' };
});
await check('Public gateway guards the screens', async () => {
  const g = `http://127.0.0.1:${env('GATEWAY_PORT', '8800')}`;
  const a = (await get(`${g}/family`)).status, b = (await get(`${g}/hospital/api/admissions`)).status;
  return { ok: a === 401 && b === 404, detail: `/family without key: ${a}; internal API: ${b}`, fix: 'Restart with npm start' };
});
await check('Agent "curefund-reader" is loaded (reads photographed papers)', async () => {
  const a = (await tf('/agents')).data?.find(x => x.name === 'curefund-reader');
  return { ok: !!a, detail: a ? 'tool: record_paper' : 'missing', fix: 'npm run setup' };
});
await check('Phones can open the screens over https (camera + microphone need it)', async () => {
  let u = env('PUBLIC_URL'); try { u ||= fs.readFileSync(path.join(root, 'data', 'public-url'), 'utf8').trim(); } catch { /* none */ }
  if (!u) return { ok: false, detail: 'no public https address yet', fix: 'Run npm run tunnel in a second terminal (needs cloudflared), or set PUBLIC_URL in .env' };
  const r = await get(`${u}/health`, { timeout: 8000 }).catch(e => ({ ok: false, status: e?.cause?.code ?? 'error' }));
  return { ok: u.startsWith('https://') && r.ok, detail: `${u} -> ${r.status}`, fix: 'Restart npm run tunnel; the quick-tunnel address changes each time' };
});
if (env('RAZORPAY_KEY_ID') || env('RAZORPAY_KEY_SECRET')) {
  await check('Razorpay test keys work (test mode only)', async () => {
    const id = env('RAZORPAY_KEY_ID');
    if (!id.startsWith('rzp_test_')) return { ok: false, detail: 'RAZORPAY_KEY_ID is not a test key', fix: 'Use Test Mode keys (they start with rzp_test_). Live keys are refused: no real money moves.' };
    const r = await get('https://api.razorpay.com/v1/orders?count=1', { headers: { authorization: 'Basic ' + Buffer.from(`${id}:${env('RAZORPAY_KEY_SECRET')}`).toString('base64') }, timeout: 8000 });
    return { ok: r.ok, detail: `HTTP ${r.status}`, fix: r.status === 401 ? 'Key id or secret is wrong: regenerate Test Mode keys in the Razorpay dashboard' : 'Check the internet connection' };
  });
} else results.push({ name: 'Razorpay test keys (optional)', ok: true, detail: 'not set: payment links use the offline test gateway (success@razorpay / failure@razorpay)' });
if (env('TELEGRAM_BOT_TOKEN')) {
  await check('Telegram bot answers', async () => {
    const r = await (await get(`https://api.telegram.org/bot${env('TELEGRAM_BOT_TOKEN')}/getMe`, { timeout: 8000 })).json();
    return { ok: !!r.ok, detail: r.ok ? `@${r.result.username}` : r.description, fix: 'Get a token from @BotFather and put it in TELEGRAM_BOT_TOKEN' };
  });
} else results.push({ name: 'Telegram bot (optional)', ok: true, detail: 'not set: relatives use their web page links' });

// 3. The model (one tiny call; costs about $0.0001). Skipped with --no-model.
if (!args.has('--no-model')) {
  await check('Model answers (one tiny call)', async () => {
    const base = env('MODEL_BASE_URL').replace(/\/+$/, '');
    const t0 = Date.now();
    const r = await get(`${base}/chat/completions`, {
      method: 'POST', timeout: 30000,
      headers: { 'content-type': 'application/json', ...(env('MODEL_API_KEY') ? { authorization: `Bearer ${env('MODEL_API_KEY')}` } : {}) },
      body: JSON.stringify({ model: env('MODEL_ID'), max_tokens: 5, messages: [{ role: 'user', content: 'Reply with the word ok.' }] }),
    });
    const ms = Date.now() - t0;
    if (r.status === 401 || r.status === 403) return { ok: false, detail: `key rejected (HTTP ${r.status})`, fix: 'The key is wrong or expired: put a fresh one in .env, or switch to the backup with npm run setup -- --backup' };
    if (r.status === 429) return { ok: false, detail: 'rate limited or out of credits (HTTP 429)', fix: 'Wait a minute, check credits on the dashboard, or npm run setup -- --backup' };
    if (!r.ok) return { ok: false, detail: `HTTP ${r.status}: ${(await r.text()).slice(0, 120)}`, fix: 'Check MODEL_BASE_URL and MODEL_ID in .env, or npm run setup -- --backup' };
    return { ok: true, detail: `${env('MODEL_ID')} in ${ms} ms` };
  });
}

// 4. Clean demo state
if (args.has('--reset')) {
  await check('Demo records cleared', async () => {
    const r = await get(`${CUREFUND_URL}/api/reset`, { method: 'POST' });
    return { ok: r.ok, detail: `HTTP ${r.status}`, fix: 'Start the stack first (npm start)' };
  });
}

const failed = results.filter(r => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? ' ok ' : 'FAIL'}  ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
  if (!r.ok && r.fix) console.log(`        fix: ${r.fix}`);
}
console.log(failed.length ? `\nNO-GO: ${failed.length} of ${results.length} checks failed.` : `\nGO: all ${results.length} checks passed.`);
process.exit(failed.length ? 1 : 0);
