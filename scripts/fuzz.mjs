// Fuzz check: thousands of random families in messy spreadsheet formats; the engine must match
// the independent Python reference (eval/reference.py, written from RUBRIC.md) on every one.
//   npm run fuzz                    (4 seeds x 2,000 families)
//   npm run fuzz -- --n 500 --seeds 7
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { root } from './env.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const n = Number(arg('--n', '2000'));
const seeds = arg('--seeds', '11,1,2,3').split(',').map(Number);
execFileSync('npx', ['tsc', '-p', '.'], { cwd: root, stdio: 'inherit' });
let pass = 0, total = 0;
for (const seed of seeds) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `curefund-fuzz-${seed}-`));
  execFileSync('python3', ['eval/redteam.py', '--n', String(n), '--seed', String(seed), '--out', dir], { cwd: root, stdio: 'ignore' });
  const r = spawnSync(process.execPath, ['out/scripts/score.js', '--cases', dir], { cwd: root, encoding: 'utf8' });
  const m = /Score: (\d+)\/(\d+)/.exec(r.stdout) ?? [0, 0, n];
  pass += Number(m[1]); total += Number(m[2]);
  console.log(`seed ${seed}: ${m[1]}/${m[2]}`);
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`\nFuzz: ${pass}/${total} random messy families match the independent reference`);
process.exit(pass === total ? 0 : 1);
