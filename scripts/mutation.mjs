// Mutation check: plants one realistic bug at a time in the compiled money engine and confirms
// that the checks catch it: the case suite (npm run score) or the unit tests. A bug that slips
// through both means a missing case.
//   npm run mutation
// Edits only out/ (the compiled copy) and restores it after every bug, even on failure.
import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import { root } from './env.mjs';

const PLAN = path.join(root, 'out/src/engine/plan.js');
const RULES = path.join(root, 'out/src/engine/rules.js');

const bugs = [
  ['Most expensive money first instead of cheapest', PLAN, 'a.ratePct - b.ratePct ||', 'b.ratePct - a.ratePct ||'],
  ['Deadline ignored: late money counted as in time', PLAN, 'inTime: hours <= deadlineHours', 'inTime: true'],
  ['Off by one at the deadline (< instead of <=)', PLAN, 'inTime: hours <= deadlineHours', 'inTime: hours < deadlineHours'],
  ['A pledged FD is used again', PLAN, "src.type === 'fd' && src.lien", 'false'],
  ['Insurance waiting period ignored', PLAN, 'served < src.waitingDays', 'false'],
  ['Reimbursement-only insurance counted as cash now', PLAN, "src.reimbursementOnly || claimO?.value === 'reimbursement'", 'false'],
  ["Today's payment limit ignored", PLAN, 'src.limitToday < available', 'false'],
  ['A refused source is still counted', PLAN, 'if (declined) {', 'if (false) {'],
  ['A paper that disagrees with the file is trusted', PLAN, "if (doc.status === 'mismatch')", 'if (false)'],
  ['Loan app used as a real source', PLAN, 'if (rule.neverAuto)', 'if (false)'],
  ['No bridging: slow cheap money never repays dear money', PLAN, 'p.a.ratePct > l.ratePct', 'false'],
  ['Bridge length rounded down', PLAN, 'Math.ceil(l.hours / 24)', 'Math.floor(l.hours / 24)'],
  ['Shortfall hidden', PLAN, 'const shortfall = Math.max(remaining, 0);', 'const shortfall = 0;'],
  ['Takes the whole source, not just what is still needed', PLAN, 'Math.min(a.available, remaining)', 'a.available'],
  ['Interest on a 360-day year', PLAN, '(100 * 365)', '(100 * 360)'],
  ['Gold lends 80% instead of 75%', RULES, 'share: 0.75', 'share: 0.8'],
  ['FD loan rate missing the +1 point', RULES, 'rateAdd: 1,', 'rateAdd: 0,'],
];

execSync('npx tsc -p .', { cwd: root, stdio: 'inherit' });
const original = { [PLAN]: fs.readFileSync(PLAN, 'utf8'), [RULES]: fs.readFileSync(RULES, 'utf8') };
const restore = () => { for (const [f, s] of Object.entries(original)) fs.writeFileSync(f, s); };
process.on('exit', restore);
process.on('SIGINT', () => process.exit(130));

const score = () => spawnSync(process.execPath, ['out/scripts/score.js'], { cwd: root, encoding: 'utf8' });
const tests = () => spawnSync(process.execPath, ['--test', ...fs.readdirSync(path.join(root, 'out/test')).filter(f => f.endsWith('.test.js')).map(f => path.join('out/test', f))], { cwd: root, encoding: 'utf8' });
if (score().status !== 0 || tests().status !== 0) { console.error('The unchanged engine does not pass the cases and tests; fix that first.'); process.exit(1); }

let caught = 0;
console.log(`Curefund mutation check: ${bugs.length} planted bugs, each must be caught by the cases or the tests\n`);
for (const [name, file, from, to] of bugs) {
  const src = original[file];
  if (src.split(from).length !== 2) { console.log(`  SKIP  ${name} (pattern not found once; update this script)`); continue; }
  fs.writeFileSync(file, src.replace(from, to));
  const r = score();
  const t = tests();
  restore();
  const m = /Score: (\d+)\/(\d+)/.exec(r.stdout);
  const tf = /# fail (\d+)/.exec(t.stdout);
  const ok = r.status !== 0 || t.status !== 0;
  if (ok) caught++;
  const cases = m ? Number(m[2]) - Number(m[1]) : 0;
  console.log(`  ${ok ? 'CAUGHT' : 'MISSED'}  ${name}  (${cases} cases, ${tf ? tf[1] : 0} tests fail)`);
}
console.log(`\nCaught: ${caught}/${bugs.length}`);
process.exit(caught === bugs.length ? 0 : 1);
