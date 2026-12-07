// Talk to the Curefund agent from the terminal, through a real TrueForge session (it also appears in the
// TrueForge UI). Approvals are asked here, one by one, exactly like in the UI.
//   npm run ask -- --case sample-1-normal "My father needs ₹3 lakh in 10 hours. Plan it."
//   npm run ask -- --approve-all ...      (used by the live scorer; never in front of a family)
// Prints a JSON line at the end when --json is given: session id, plan id, final text, tools used, approvals.
import readline from 'node:readline/promises';
import { TRUEFORGE_URL, CUREFUND_URL } from './env.mjs';

const args = process.argv.slice(2);
const flag = f => { const i = args.indexOf(f); if (i < 0) return undefined; args.splice(i, 1); return true; };
const opt = f => { const i = args.indexOf(f); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
const approveAll = flag('--approve-all'), denyAll = flag('--deny-all'), asJson = flag('--json'), quiet = flag('--quiet');
const caseName = opt('--case'), sessionArg = opt('--session'), timeoutS = Number(opt('--timeout') ?? 600);
const messages = args.length ? args : ['A family member is in hospital and the deposit is due. Please make the plan.'];
const say = (...a) => { if (!quiet) console.log(...a); };

async function api(method, p, body) {
  const r = await fetch(`${TRUEFORGE_URL}/api/v1${p}`, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body && JSON.stringify(body) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${t.slice(0, 400)}`);
  return t ? JSON.parse(t) : {};
}

async function* sse(p, method, body, signal) {
  const r = await fetch(`${TRUEFORGE_URL}/api/v1${p}`, { method, signal, headers: { accept: 'text/event-stream', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
  if (!r.ok || !r.body) throw new Error(`${p}: ${r.status} ${(await r.text()).slice(0, 300)}`);
  const dec = new TextDecoder(); let buf = '';
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const data = buf.slice(0, i).split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
      buf = buf.slice(i + 2);
      if (data && data !== '[DONE]') { try { yield JSON.parse(data); } catch { /* keep-alive */ } }
    }
  }
}

/** Deferred MCP tools arrive wrapped in call_tool({mcp_server, tool_name, input}); show the real tool. */
function unwrap(name, argStr) {
  let a = {}; try { a = JSON.parse(argStr || '{}'); } catch { /* partial */ }
  if (name === 'call_tool' && a.tool_name) return { name: a.tool_name, args: a.input ?? {} };
  return { name: String(name).replace(/^curefund[_.:-]+/, ''), args: a };
}

const rl = !approveAll && !denyAll && process.stdin.isTTY ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;
const result = { session_id: '', turns: [], tools: [], approvals: [], subagents: 0, final: '', status: 'done', error: null };

/** Every tool call of a session, from TrueForge's stored events (id -> {name, args, thread}). */
async function sessionToolCalls(sessionId) {
  const out = new Map();
  const ev = [];
  let cursor = '';
  for (let page = 0; page < 20; page++) {
    const r = await api('GET', `/sessions/${sessionId}/events?limit=500${cursor ? `&page_token=${encodeURIComponent(cursor)}` : ''}`);
    ev.push(...(r.data ?? []));
    cursor = r.pagination?.next_page_token ?? '';
    if (!cursor) break;
  }
  for (const w of ev) {
    const e = w.event ?? w;
    if (e.type !== 'model.message') continue;
    for (const tc of e.tool_calls ?? []) out.set(tc.id, { ...unwrap(tc.function?.name ?? '', tc.function?.arguments), thread: e.thread_id ?? 'main' });
  }
  return out;
}

async function runTurn(sessionId, message) {
  const calls = new Map();
  let turnId, lastId, terminal, text = '';
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutS * 1000);
  const handle = async e => {
    if (e.id) lastId = e.id;
    const main = !e.thread_id || e.thread_id === 'main';
    switch (e.type) {
      case 'turn.created': turnId = e.turn_id; break;
      case 'model.message.delta': if (main && e.content) { text += e.content; if (!quiet) process.stdout.write(e.content); } break;
      case 'model.message':
        for (const tc of e.tool_calls ?? []) {
          const u = unwrap(tc.tool_info?.name ?? tc.function?.name ?? '', tc.function?.arguments);
          calls.set(tc.id, u);
          result.tools.push({ thread: main ? 'main' : 'sub', name: u.name });
          say(`\n  ${main ? '→' : '  ↳'} ${u.name}(${JSON.stringify(u.args).slice(0, 120)})`);
        }
        break;
      case 'thread.created': result.subagents++; say(`\n  ⑂ subagent: ${e.title ?? e.agent_info?.name ?? ''}`); break;
      case 'tool.approval_required':
        for (const ref of e.tool_calls ?? []) {
          if (!calls.has(ref.id)) for (const [k, v] of await sessionToolCalls(sessionId).catch(() => new Map())) calls.set(k, v);
          const c = calls.get(ref.id) ?? { name: '?', args: {} };
          let allow = !!approveAll;
          if (rl) allow = /^y/i.test(await rl.question(`\n  ⚠ Approve ${c.name}(${JSON.stringify(c.args)})? [y/N] `));
          else say(`\n  ⚠ approval ${c.name}: ${allow ? 'allowed' : 'denied'}`);
          result.approvals.push({ tool: c.name, allow });
          await api('POST', `/sessions/${sessionId}/turns/${turnId}/events`, { events: [{ type: 'user.tool_approval', thread_id: e.thread_id ?? null, tool_call_id: ref.id, approval: allow ? { status: 'allow' } : { status: 'deny', reason: 'The family said no.' } }] });
        }
        break;
      case 'turn.done':
        terminal = e.state ?? { status: 'done' };
        if (!text && typeof terminal.output?.content === 'string') text = terminal.output.content;
        break;
    }
  };
  try {
    for await (const e of sse(`/sessions/${sessionId}/turns`, 'POST', { input: [{ type: 'user.message', content: message }], stream: true }, abort.signal)) { await handle(e); if (terminal) break; }
    for (let n = 0; !terminal && turnId && n < 500; n++) {
      let got = false;
      for await (const e of sse(`/sessions/${sessionId}/turns/${turnId}/subscribe${lastId ? `?after_event_id=${encodeURIComponent(lastId)}` : ''}`, 'GET', undefined, abort.signal)) { got = true; await handle(e); if (terminal) break; }
      if (!got) await new Promise(r => setTimeout(r, 300));
    }
  } catch (e) {
    if (abort.signal.aborted) { await api('POST', `/sessions/${sessionId}/cancel`, {}).catch(() => {}); terminal = { status: 'error', message: `No answer within ${timeoutS}s` }; }
    else terminal = { status: 'error', message: String(e.message ?? e) };
  } finally { clearTimeout(timer); }
  say('');
  const all = await sessionToolCalls(sessionId).catch(() => new Map());
  const before = result.tools.length;
  result.tools = [...all.values()].filter(c => !['get_tool_info', 'create_sub_agent'].includes(c.name)).map(c => ({ thread: c.thread === 'main' || !c.thread ? 'main' : 'sub', name: c.name }));
  if (!quiet) for (const c of result.tools.slice(before)) console.log(`  ${c.thread === 'main' ? '→' : '  ↳'} ${c.name}`);
  result.turns.push({ message, status: terminal?.status, text });
  result.final = text;
  if (terminal?.status !== 'done') { result.status = terminal?.status ?? 'error'; result.error = terminal?.message ?? 'stream ended'; }
}

try {
  if (caseName) {
    const r = await fetch(`${CUREFUND_URL}/api/case`, { method: 'POST', body: JSON.stringify({ name: caseName }) });
    if (!r.ok) throw new Error(`Curefund server: ${(await r.text()).slice(0, 200)}`);
  }
  const sessionId = sessionArg ?? (await api('POST', '/sessions', { agent: { name: 'curefund' } })).data.id;
  result.session_id = sessionId;
  say(`TrueForge session ${sessionId}  (${TRUEFORGE_URL})`);
  for (const m of messages) { say(`\nyou: ${m}\n`); await runTurn(sessionId, m); if (result.status !== 'done') break; }
  const st = await (await fetch(`${CUREFUND_URL}/api/state`)).json().catch(() => ({}));
  result.plan_id = st.planId ?? null; result.checked = st.checked ?? false;
  const s = await api('GET', `/sessions/${sessionId}`).catch(() => null);
  result.metrics = s?.data?.metrics ?? null;
} catch (e) { result.status = 'error'; result.error = String(e.message ?? e); }
rl?.close();
if (asJson) console.log('\n' + JSON.stringify(result));
else if (result.error) console.error(`\n${result.error}`);
process.exit(result.status === 'done' ? 0 : 1);
