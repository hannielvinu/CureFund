// One command for everything: the Curefund server, the model relay (if used), TrueForge (pinned),
// then loads the agent. Ctrl+C stops all of it.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { root, env, TRUEFORGE_URL, CUREFUND_URL } from './env.mjs';
import { setup } from './setup.mjs';

const kids = [];
const run = (name, cmd, args, extraEnv = {}) => {
  const c = spawn(cmd, args, { cwd: root, env: { ...process.env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
  // TrueForge logs every HTTP request at info level; show only warnings, errors and startup lines.
  const quiet = l => name === 'trueforge' && / info (request|Controller)/.test(l);
  const out = d => String(d).split('\n').filter(l => l && !quiet(l)).forEach(l => console.log(`[${name}] ${l}`));
  c.stdout.on('data', out); c.stderr.on('data', out);
  c.on('exit', code => { if (!stopping) { console.log(`[${name}] exited (${code}). Stopping.`); stop(1); } });
  kids.push(c);
};
let stopping = false;
const stop = (code = 0) => { stopping = true; for (const k of kids) k.kill('SIGTERM'); setTimeout(() => process.exit(code), 300); };
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

async function waitFor(url, label, ms = 180_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if ((await fetch(url)).ok) return; } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 1000));
  }
  throw new Error(`${label} did not start within ${ms / 1000}s (${url}).`);
}

const usesRelay = env('USE_RELAY') === '1' || /generativelanguage\.googleapis\.com/.test(env('MODEL_BASE_URL') + env('BACKUP_BASE_URL'));
run('curefund', process.execPath, [path.join(root, 'out', 'src', 'server', 'main.js')]);
if (usesRelay) run('relay', process.execPath, [path.join(root, 'scripts', 'model-relay.mjs')]);
run('trueforge', 'npx', ['-y', `@truefoundry/trueforge@${env('TRUEFORGE_VERSION', '0.188.0')}`], {
  // TrueForge blocks private addresses by default; allow only this machine, so it can reach Curefund's MCP server.
  OUTBOUND_URL_ALLOWED_HOSTS: env('OUTBOUND_URL_ALLOWED_HOSTS', '["127.0.0.1","localhost"]'),
  MODEL_HTTP_HEADERS_TIMEOUT_MS: env('MODEL_HTTP_HEADERS_TIMEOUT_MS', '300000'),
  MODEL_HTTP_BODY_TIMEOUT_MS: env('MODEL_HTTP_BODY_TIMEOUT_MS', '300000'),
  // No silent re-sends of paid model calls.
  MODEL_HTTP_MAX_RETRIES: env('MODEL_HTTP_MAX_RETRIES', '0'),
});

try {
  await waitFor(`${CUREFUND_URL}/api/health`, 'Curefund server');
  await waitFor(`${TRUEFORGE_URL}/api/v1/capabilities`, 'TrueForge');
  await setup();
  console.log(`\nReady.\n  Curefund app:  ${CUREFUND_URL}\n  TrueForge:     ${TRUEFORGE_URL}  (agent "curefund")\n  Stop:          Ctrl+C\n`);
} catch (e) {
  console.error(String(e.message ?? e));
  stop(1);
}
