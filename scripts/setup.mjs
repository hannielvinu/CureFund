// Loads the model, the Curefund MCP server and the Curefund agent into a running TrueForge.
//   npm run setup               primary model from .env
//   npm run setup -- --backup   the backup model from .env
//   npm run setup -- --break    primary endpoint made unreachable on purpose (to show a safe failure)
import fs from 'node:fs';
import path from 'node:path';
import { root, env, TRUEFORGE_URL, CUREFUND_URL, curefundToken } from './env.mjs';

const RELAY = `http://127.0.0.1:${env('CUREFUND_RELAY_PORT', '8792')}`;
const UPSTREAMS = { 'generativelanguage.googleapis.com': 'gemini', 'api.groq.com': 'groq', 'api.openai.com': 'openai', 'openrouter.ai': 'openrouter', 'integrate.api.nvidia.com': 'nvidia', [process.env.TRUEFOUNDRY_HOST || 'iitb-trueforge.truefoundry.cloud']: 'truefoundry' };

async function call(method, p, body) {
  const r = await fetch(`${TRUEFORGE_URL}/api/v1${p}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${t.slice(0, 500)}`);
  return t ? JSON.parse(t) : {};
}

/** Route through the relay when asked (or always for Gemini, which needs thought signatures kept). */
export function viaRelay(baseUrl) {
  const u = new URL(baseUrl);
  const name = UPSTREAMS[u.host];
  if (!name || (env('USE_RELAY') !== '1' && name !== 'gemini')) return baseUrl;
  // GEMINI_NATIVE=1: for keys that work only on Gemini's native API (the relay translates).
  if (name === 'gemini' && env('GEMINI_NATIVE') === '1') return `${RELAY}/gemini-native/v1`;
  return `${RELAY}/${name}${u.pathname.replace(/\/+$/, '')}`;
}

const slug = id => id.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

export async function setup({ backup = false, breakPrimary = false, quiet = false } = {}) {
  const log = quiet ? () => {} : console.log;
  const which = backup ? 'BACKUP' : 'MODEL';
  const baseUrl = env(`${which}_BASE_URL`), apiKey = env(`${which}_API_KEY`), id = env(backup ? 'BACKUP_MODEL_ID' : 'MODEL_ID');
  if (!baseUrl || !id) throw new Error(`Set ${which}_BASE_URL and ${backup ? 'BACKUP_MODEL_ID' : 'MODEL_ID'} in .env`);
  await call('GET', '/capabilities').catch(() => { throw new Error(`TrueForge is not reachable at ${TRUEFORGE_URL}. Run: npm start`); });

  // Update the agent in place when possible, so existing sessions keep working. TrueForge refuses to
  // change a provider whose model an agent uses; only then is the agent removed and created again.
  let existing = (await call('GET', '/agents')).data.find(a => a.name === 'curefund');
  // Both agents use the provider; remove the reader first if the provider must change.
  const readerNow = (await call('GET', '/agents')).data.find(a => a.name === 'curefund-reader');

  const providerName = backup ? 'backup' : 'primary';
  const type = backup ? 'custom' : env('MODEL_PROVIDER_TYPE', 'custom');
  const manifest = {
    type,
    ...(type === 'custom' ? { name: providerName } : {}),
    base_url: breakPrimary ? 'http://127.0.0.1:9/v1' : viaRelay(baseUrl),
    ...(apiKey ? { auth: { api_key: apiKey } } : {}),
    models: [{ model_id: id, name: slug(id), properties: { context_length: 131072, max_output_tokens: 8192 } }],
  };
  try { await call('PUT', '/settings/model-providers', { manifest }); }
  catch (e) {
    if (!existing) throw e;
    await call('DELETE', `/agents/${existing.id}`);
    if (readerNow) await call('DELETE', `/agents/${readerNow.id}`);
    existing = undefined;
    await call('PUT', '/settings/model-providers', { manifest });
  }
  const models = (await call('GET', '/models')).data.map(m => m.name);
  const model = models.find(m => m.endsWith('/' + slug(id)) && (type !== 'custom' || m.startsWith(providerName + '/'))) ?? models.find(m => m.endsWith('/' + slug(id)));
  if (!model) throw new Error(`TrueForge did not list the model. Models: ${models.join(', ')}`);
  log(`model: ${model}  (${manifest.base_url})${breakPrimary ? '  <- unreachable on purpose' : ''}`);

  await call('PUT', '/settings/mcp-servers', { manifest: { type: 'remote', name: 'curefund', url: `${CUREFUND_URL}/mcp`, auth: { type: 'header', headers: { 'x-curefund-token': curefundToken() } }, description: 'Curefund: the family case, money rules, plan checks, and (with approval) applications, family message and payout tracking.' } });
  log(`mcp server: curefund -> ${CUREFUND_URL}/mcp`);

  const agent = JSON.parse(fs.readFileSync(path.join(root, 'agent', 'curefund.agent.json'), 'utf8'));
  agent.manifest.model.name = model;
  if (existing) await call('PUT', `/agents/${existing.id}`, { description: agent.description, manifest: agent.manifest });
  else await call('POST', '/agents', agent);
  log(`agent: curefund (approval needed for ${agent.manifest.mcp_servers[0].require_approval_for_tools.join(', ')})`);

  // The paper reader: one photo in, exact lines + boxes out, through the record_paper tool only.
  const reader = JSON.parse(fs.readFileSync(path.join(root, 'agent', 'curefund-reader.agent.json'), 'utf8'));
  reader.manifest.model.name = model;
  const oldReader = (await call('GET', '/agents')).data.find(a => a.name === reader.name);
  if (oldReader) await call('PUT', `/agents/${oldReader.id}`, { description: reader.description, manifest: reader.manifest });
  else await call('POST', '/agents', reader);
  log('agent: curefund-reader (reads photographed papers; tool: record_paper)');
  return model;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  setup({ backup: process.argv.includes('--backup'), breakPrimary: process.argv.includes('--break') })
    .catch(e => { console.error(String(e.message ?? e)); process.exit(1); });
}
