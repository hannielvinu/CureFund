// Checks that the finale deliverables are present and that no secret is committed.
//   node scripts/check-deliverables.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { root } from './env.mjs';

const problems = [];
const must = [
  'README.md', 'RUBRIC.md', 'INPUT_CARD.md', '.env.example', 'agent/curefund.agent.json',
  'cases/sample-1-normal/family.csv', 'cases/sample-2-hard/family.csv', 'cases/sample-3-bridge/family.csv',
];
for (const f of must) if (!fs.existsSync(path.join(root, f))) problems.push(`missing ${f}`);

const countDir = d => fs.existsSync(path.join(root, d)) ? fs.readdirSync(path.join(root, d)).length : 0;
const cases = countDir('cases') + countDir(path.join('eval', 'cases'));
if (cases < 10) problems.push(`only ${cases} test cases (need at least 10)`);

// README setup: at most 10 commands in the "Run it" block.
const readme = fs.existsSync(path.join(root, 'README.md')) ? fs.readFileSync(path.join(root, 'README.md'), 'utf8') : '';
const setup = readme.match(/<!-- setup -->([\s\S]*?)<!-- \/setup -->/);
if (readme && !setup) problems.push('README has no <!-- setup --> block');
if (setup) {
  const cmds = setup[1].split('\n').filter(l => l.trim() && !l.trim().startsWith('```') && !l.trim().startsWith('#'));
  if (cmds.length > 10) problems.push(`README setup has ${cmds.length} commands (max 10)`);
}

// Secrets: tracked files only.
const tracked = execSync('git ls-files', { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
if (tracked.includes('.env')) problems.push('.env is committed');
const KEY = /(sk-[A-Za-z0-9_-]{20,}|gsk_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|nvapi-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;
for (const f of tracked) {
  const p = path.join(root, f);
  if (!fs.existsSync(p) || fs.statSync(p).size > 2_000_000 || /\.(png|jpg|pdf|mp4|woff2?)$/i.test(f)) continue;
  const m = fs.readFileSync(p, 'utf8').match(KEY);
  if (m) problems.push(`possible secret in ${f}: ${m[0].slice(0, 8)}…`);
}

if (problems.length) { console.error('Deliverables check failed:\n  ' + problems.join('\n  ')); process.exit(1); }
console.log(`Deliverables check passed: ${must.length} required files, ${cases} test cases, setup block ok, no secrets in ${tracked.length} tracked files.`);
