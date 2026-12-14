// Local model relay for OpenAI-compatible providers.
//
// Why: Gemini 3 models require the "thought signature" returned with each tool call to be sent back on
// the next request. TrueForge's OpenAI-compatible provider does not keep that field, so a multi-step
// tool loop fails with "Function call is missing a thought_signature". This relay remembers the
// signatures from streamed responses (by tool-call id) and adds them back to the conversation it
// forwards. Everything else passes through unchanged, including the Authorization header TrueForge sends.
//
//   node scripts/model-relay.mjs            (listens on 127.0.0.1:8792)
//   TrueForge provider base_url: http://127.0.0.1:8792/gemini/v1beta/openai   (Gemini)
//                                http://127.0.0.1:8792/groq/openai/v1         (Groq, optional)
//
// Start TrueForge with `npm run trueforge` so it may call 127.0.0.1.
import http from 'node:http';

const PORT = Number(process.env.CUREFUND_RELAY_PORT ?? 8792);
const UPSTREAMS = {
  gemini: 'https://generativelanguage.googleapis.com',
  groq: 'https://api.groq.com',
  openai: 'https://api.openai.com',
  openrouter: 'https://openrouter.ai',
  nvidia: 'https://integrate.api.nvidia.com',
  // TrueFoundry AI Gateway (the finale credits). Override the tenant with TRUEFOUNDRY_HOST.
  truefoundry: `https://${process.env.TRUEFOUNDRY_HOST || 'iitb-trueforge.truefoundry.cloud'}`,
  // Only for the relay's own test: a local fake provider.
  ...(process.env.CUREFUND_RELAY_TEST_UPSTREAM ? { test: process.env.CUREFUND_RELAY_TEST_UPSTREAM } : {}),
};
// A provider can close a 200 response before the model finished (no finish_reason). The agent's turn then
// fails and a live run stalls. So model answers are read whole, checked, and asked again (at most this many times).
const EARLY_END_RETRIES = Number(process.env.CUREFUND_RELAY_EARLY_END_RETRIES ?? 2);

/** True when a chat-completions answer (SSE or JSON) carries a finish_reason, i.e. the model finished. */
function finished(text) {
  if (text.trimStart().startsWith('{')) { try { return (JSON.parse(text).choices ?? []).some(c => c.finish_reason); } catch { return false; } }
  for (const line of text.split('\n')) {
    const data = line.startsWith('data:') ? line.slice(5).trim() : '';
    if (!data || data === '[DONE]') continue;
    try { if ((JSON.parse(data).choices ?? []).some(c => c.finish_reason)) return true; } catch { /* partial line */ }
  }
  return false;
}
const signatures = new Map(); // tool_call id -> thought_signature
let requestCount = 0;
const usageTotals = { input: 0, output: 0, usd: 0 };
const FALLBACK_SIGNATURE = 'skip_thought_signature_validator'; // documented by Google for calls without a stored signature

function restoreSignatures(body) {
  if (!Array.isArray(body?.messages)) return body;
  for (const m of body.messages) {
    if (m.role !== 'assistant' || !Array.isArray(m.tool_calls)) continue;
    m.tool_calls.forEach((tc, i) => {
      if (tc.extra_content?.google?.thought_signature) return;
      const sig = signatures.get(tc.id) ?? (i === 0 ? FALLBACK_SIGNATURE : undefined);
      if (sig) tc.extra_content = { ...(tc.extra_content ?? {}), google: { ...(tc.extra_content?.google ?? {}), thought_signature: sig } };
    });
  }
  return body;
}

// Groq rejects the reasoning text TrueForge sends back on earlier assistant messages; it is not needed.
function stripReasoning(body) {
  if (!Array.isArray(body?.messages)) return body;
  for (const m of body.messages) if (m.role === 'assistant') { delete m.reasoning_content; delete m.reasoning; }
  return body;
}

function countUsage(obj) {
  const u = obj?.usage;
  if (!u) return;
  usageTotals.input += u.prompt_tokens ?? 0;
  usageTotals.output += u.completion_tokens ?? 0;
  // The TrueFoundry gateway reports the real price of each call.
  const usd = Number(u.costInUSD ?? 0);
  usageTotals.usd += usd;
  const cost = usageTotals.usd ? ` · $${usd.toFixed(5)} (total $${usageTotals.usd.toFixed(4)})` : '';
  console.log(`  usage: +${u.prompt_tokens ?? 0} in / +${u.completion_tokens ?? 0} out (total ${usageTotals.input} in / ${usageTotals.output} out)${cost}`);
}

function remember(obj) {
  for (const ch of obj?.choices ?? []) {
    const calls = [...(ch.delta?.tool_calls ?? []), ...(ch.message?.tool_calls ?? [])];
    for (const tc of calls) {
      const sig = tc?.extra_content?.google?.thought_signature;
      if (tc?.id && sig) signatures.set(tc.id, sig);
    }
  }
  if (signatures.size > 5000) signatures.delete(signatures.keys().next().value);
}


// ---- Gemini native adapter -------------------------------------------------------------------------
// Some keys (for example one injected by a network proxy as x-goog-api-key) work on Gemini's native API
// but not on its OpenAI-compatible endpoint. Base URL http://127.0.0.1:8792/gemini-native/v1 accepts
// OpenAI chat-completions requests and answers them through models/<id>:generateContent.
const nativeSigs = new Map(); // tool_call id -> thoughtSignature
const nativeNames = new Map(); // tool_call id -> function name
const textOf = c => typeof c === 'string' ? c : Array.isArray(c) ? c.map(p => p?.text ?? '').join('') : c == null ? '' : JSON.stringify(c);

function toGemini(body) {
  const system = [], contents = [];
  const push = (role, parts) => { const last = contents[contents.length - 1]; if (last && last.role === role) last.parts.push(...parts); else contents.push({ role, parts }); };
  for (const m of body.messages ?? []) {
    if (m.role === 'system' || m.role === 'developer') system.push(textOf(m.content));
    else if (m.role === 'user') push('user', [{ text: textOf(m.content) || ' ' }]);
    else if (m.role === 'assistant') {
      const parts = [];
      if (textOf(m.content)) parts.push({ text: textOf(m.content) });
      (m.tool_calls ?? []).forEach((tc, i) => {
        let args = {}; try { args = JSON.parse(tc.function?.arguments || '{}'); } catch { /* keep empty */ }
        nativeNames.set(tc.id, tc.function?.name);
        const part = { functionCall: { name: tc.function?.name, args } };
        const sig = nativeSigs.get(tc.id) ?? (i === 0 ? FALLBACK_SIGNATURE : undefined);
        if (sig) part.thoughtSignature = sig;
        parts.push(part);
      });
      if (parts.length) push('model', parts);
    } else if (m.role === 'tool') {
      push('user', [{ functionResponse: { name: nativeNames.get(m.tool_call_id) ?? m.name ?? 'tool', response: { content: textOf(m.content) } } }]);
    }
  }
  const out = { contents, generationConfig: {} };
  if (system.length) out.systemInstruction = { parts: [{ text: system.join('\n\n') }] };
  if (body.temperature !== undefined) out.generationConfig.temperature = body.temperature;
  const max = body.max_completion_tokens ?? body.max_tokens;
  if (max) out.generationConfig.maxOutputTokens = max;
  const fns = (body.tools ?? []).filter(t => t.type === 'function').map(t => ({ name: t.function.name, description: t.function.description ?? '', parametersJsonSchema: t.function.parameters ?? { type: 'object', properties: {} } }));
  if (fns.length) out.tools = [{ functionDeclarations: fns }];
  return out;
}

function fromGemini(g, model) {
  const parts = g?.candidates?.[0]?.content?.parts ?? [];
  let text = '';
  const toolCalls = [];
  for (const p of parts) {
    if (p.thought) continue;
    if (typeof p.text === 'string') text += p.text;
    if (p.functionCall) {
      const id = `call_${Math.random().toString(36).slice(2, 12)}`;
      if (p.thoughtSignature) nativeSigs.set(id, p.thoughtSignature);
      nativeNames.set(id, p.functionCall.name);
      toolCalls.push({ index: toolCalls.length, id, type: 'function', function: { name: p.functionCall.name, arguments: JSON.stringify(p.functionCall.args ?? {}) } });
    }
  }
  const u = g?.usageMetadata ?? {};
  const usage = { prompt_tokens: u.promptTokenCount ?? 0, completion_tokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0), total_tokens: u.totalTokenCount ?? 0 };
  return { id: `chatcmpl-${Date.now()}`, created: Math.floor(Date.now() / 1000), model, text, toolCalls, usage, finish: toolCalls.length ? 'tool_calls' : 'stop' };
}

async function geminiNative(req, res, rawBody) {
  let body; try { body = JSON.parse(rawBody?.toString('utf8') ?? '{}'); } catch { res.writeHead(400).end('{"error":{"message":"bad json"}}'); return; }
  if (!String(req.url).includes('chat/completions')) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [] })); return; }
  const model = String(body.model ?? '').replace(/^models\//, '');
  console.log(`request #${++requestCount} gemini-native ${model}`);
  const headers = { 'content-type': 'application/json' };
  const auth = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (auth && !/^(proxy-injected|injected-by-proxy|x|dummy)$/i.test(auth)) headers['x-goog-api-key'] = auth;
  let up, text;
  for (let attempt = 0; ; attempt++) {
    up = await fetch(`${UPSTREAMS.gemini}/v1beta/models/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers, body: JSON.stringify(toGemini(body)) });
    text = await up.text();
    if (![429, 500, 502, 503, 529].includes(up.status) || attempt >= 4 || /per ?day|PerDay/i.test(text)) break;
    const m = text.match(/"retryDelay":\s*"(\d+(?:\.\d+)?)s"/);
    const waitS = Math.min(60, m ? Number(m[1]) + 1 : 5 * (attempt + 1));
    console.log(`gemini-native: ${up.status}, retrying in ${waitS}s`);
    await new Promise(r => setTimeout(r, waitS * 1000));
  }
  if (!up.ok) {
    console.log(`  -> ${up.status} ${text.replace(/\s+/g, ' ').slice(0, 300)}`);
    let msg = text; try { const j = JSON.parse(text); msg = (Array.isArray(j) ? j[0] : j)?.error?.message ?? text; } catch { /* raw */ }
    res.writeHead(up.status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: msg, code: up.status } }));
    return;
  }
  const r = fromGemini(JSON.parse(text), model);
  countUsage({ usage: r.usage });
  console.log(`  -> 200${r.toolCalls.length ? ` (${r.toolCalls.map(t => t.function.name).join(', ')})` : ''}`);
  if (body.stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const chunk = (delta, finish, usage) => res.write(`data: ${JSON.stringify({ id: r.id, object: 'chat.completion.chunk', created: r.created, model, choices: [{ index: 0, delta, finish_reason: finish ?? null }], ...(usage ? { usage } : {}) })}\n\n`);
    chunk({ role: 'assistant', ...(r.text ? { content: r.text } : {}) });
    if (r.toolCalls.length) chunk({ tool_calls: r.toolCalls });
    chunk({}, r.finish, r.usage);
    res.end('data: [DONE]\n\n');
  } else {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: r.id, object: 'chat.completion', created: r.created, model, usage: r.usage,
      choices: [{ index: 0, finish_reason: r.finish, message: { role: 'assistant', content: r.text || null, ...(r.toolCalls.length ? { tool_calls: r.toolCalls.map(({ index, ...t }) => t) } : {}) } }] }));
  }
}

http.createServer(async (req, res) => {
  const [, name, ...rest] = (req.url ?? '').split('/');
  if (name === 'gemini-native') {
    const chunks = []; for await (const c of req) chunks.push(c);
    try { await geminiNative(req, res, chunks.length ? Buffer.concat(chunks) : undefined); }
    catch (e) { if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: `relay: ${e?.message ?? e}` } })); }
    return;
  }
  const base = UPSTREAMS[name];
  if (!base) { res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":{"message":"unknown upstream"}}'); return; }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  let body = chunks.length ? Buffer.concat(chunks) : undefined;
  if (body && (req.headers['content-type'] ?? '').includes('json')) {
    try {
      const j = JSON.parse(body.toString('utf8'));
      body = Buffer.from(JSON.stringify(name === 'gemini' ? restoreSignatures(j) : name === 'groq' ? stripReasoning(j) : j));
    } catch { /* forward as is */ }
  }
  let modelName = '';
  try { modelName = body ? JSON.parse(body.toString('utf8')).model ?? '' : ''; } catch { /* not JSON */ }
  if (modelName) console.log(`request #${++requestCount} ${name} ${modelName}`);
  const headers = {};
  for (const h of ['authorization', 'content-type', 'accept', 'x-goog-api-key']) if (req.headers[h]) headers[h] = req.headers[h];
  try {
    // Free tiers throttle and providers overload (Anthropic 529): wait and retry a few times instead of failing the agent turn.
    let up;
    for (let attempt = 0; ; attempt++) {
      up = await fetch(`${base}/${rest.join('/')}`, { method: req.method, headers, body });
      if (![429, 502, 503, 529].includes(up.status) || attempt >= 5) break;
      const text = await up.text();
      const m = text.match(/"retryDelay":\s*"(\d+(?:\.\d+)?)s"/) ?? text.match(/try again in (\d+(?:\.\d+)?)s/);
      const waitS = Math.min(60, m ? Number(m[1]) + 1 : 8 * (attempt + 1));
      if (/per ?day|PerDay/i.test(text)) { res.writeHead(up.status, { 'content-type': 'application/json' }).end(text); return; }
      console.log(`${name}: ${up.status}, retrying in ${waitS}s`);
      await new Promise(r => setTimeout(r, waitS * 1000));
    }
    if (up.status >= 400) {
      const text = await up.text();
      console.log(`  -> ${up.status} ${text.replace(/\s+/g, ' ').slice(0, 400)}`);
      res.writeHead(up.status, { 'content-type': up.headers.get('content-type') ?? 'application/json' }).end(text);
      return;
    }
    // Model calls: read the answer whole and ask again if it ended early (see EARLY_END_RETRIES).
    let text = '';
    if (modelName) {
      for (let retry = 0; ; retry++) {
        try { text = await up.text(); } catch (e) { text = ''; console.log(`  stream broke: ${e?.message ?? e}`); }
        if (finished(text) || retry >= EARLY_END_RETRIES) break;
        console.log(`  -> ${up.status} but the answer ended early (no finish_reason); asking again (${retry + 1}/${EARLY_END_RETRIES})`);
        await new Promise(r => setTimeout(r, 1000 * (retry + 1)));
        up = await fetch(`${base}/${rest.join('/')}`, { method: req.method, headers, body });
        if (up.status >= 400) break;
      }
      if (up.status >= 400) {
        const t = await up.text().catch(() => '');
        console.log(`  -> ${up.status} ${t.replace(/\s+/g, ' ').slice(0, 400)}`);
        res.writeHead(up.status, { 'content-type': up.headers.get('content-type') ?? 'application/json' }).end(t);
        return;
      }
    }
    console.log(`  -> ${up.status}`);
    res.writeHead(up.status, { 'content-type': up.headers.get('content-type') ?? 'application/json' });
    const count = line => {
      const data = line.startsWith('data:') ? line.slice(5).trim() : line.startsWith('{') ? line : '';
      if (data && data !== '[DONE]') { try { const o = JSON.parse(data); countUsage(o); if (name === 'gemini') remember(o); } catch { /* partial JSON body */ } }
    };
    if (modelName) {
      res.end(text);
      if (text.trimStart().startsWith('{')) count(text.trim()); else for (const l of text.split('\n')) count(l.trim());
      return;
    }
    if (!up.body) { res.end(); return; }
    for await (const c of up.body) res.write(c);
    res.end();
  } catch (e) {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: `relay: ${e?.message ?? e}` } }));
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Curefund model relay on http://127.0.0.1:${PORT} (${Object.keys(UPSTREAMS).join(', ')})`));
