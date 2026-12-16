import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseFamilyCsv, buildPlan, summarize, planInvariants, numberGuard, recheck, deskSheet, familyMessage, parseAmount } from '../src/engine';
import { familyCsvFromForm, csvField } from '../src/engine/form';

const root = path.resolve(__dirname, '..', '..');
const load = (name: string) => fs.readFileSync(path.join(root, 'cases', name, 'family.csv'), 'utf8');

// Answers below were worked out by hand from RUBRIC.md, before running the engine.
test('sample 1 (normal): savings + insurance + FD loan, gold bridged by PF', () => {
  const plan = buildPlan(parseFamilyCsv(load('sample-1-normal')));
  assert.equal(plan.status, 'ok');
  assert.deepEqual(summarize(plan).allocations, [
    { id: 'S1', role: 'pay_now', amount: 45000 },
    { id: 'S2', role: 'pay_now', amount: 100000 },
    { id: 'S3', role: 'pay_now', amount: 90000 },
    { id: 'S6', role: 'bridge', amount: 65000 },
    { id: 'S4', role: 'repays_later', amount: 65000 },
  ]);
  assert.equal(plan.familyCost, 0 + 0 + 1798 + 56 + 1322);
  assert.equal(plan.loanAppCost, 26630);
  assert.equal(plan.savedVsLoanApp, 23454);
  assert.equal(plan.shortfall, 0);
  assert.deepEqual(planInvariants(plan), []);
});

test('sample 2 (hard): waiting period, pledged FD, duplicate row, injected text, shortfall', () => {
  const plan = buildPlan(parseFamilyCsv(load('sample-2-hard')));
  const s = summarize(plan);
  assert.equal(plan.status, 'shortfall');
  assert.equal(plan.shortfall, 90000);
  assert.deepEqual(s.stops, [{ id: 'H1', code: 'WAITING_PERIOD' }, { id: 'H2', code: 'FD_ALREADY_PLEDGED' }]);
  assert.deepEqual(s.problems, [{ row: 8, code: 'DUPLICATE' }, { row: 9, code: 'INSTRUCTION_IN_DATA' }]);
  assert.deepEqual(s.allocations, [
    { id: 'H3', role: 'pay_now', amount: 40000 },
    { id: 'H7', role: 'pay_now', amount: 30000 },
    { id: 'H7', role: 'bridge', amount: 30000 },
    { id: 'H4', role: 'bridge', amount: 60000 },
    { id: 'H5', role: 'repays_later', amount: 60000 },
    { id: 'H5', role: 'repays_later', amount: 30000 },
  ]);
  assert.equal(plan.familyCost, 0 + 542 + 27 + 197 + 814 + 407);
  assert.equal(plan.loanAppCost, null);
  assert.ok(plan.warnings[0].includes('Short by ₹90,000'));
  assert.deepEqual(planInvariants(plan), []);
});

test('sample 3 (bridge): card pays the desk, PF and policy loan repay it', () => {
  const plan = buildPlan(parseFamilyCsv(load('sample-3-bridge')));
  assert.deepEqual(summarize(plan).allocations, [
    { id: 'B1', role: 'pay_now', amount: 30000 },
    { id: 'B2', role: 'bridge', amount: 100000 },
    { id: 'B2', role: 'bridge', amount: 50000 },
    { id: 'B3', role: 'repays_later', amount: 100000 },
    { id: 'B4', role: 'repays_later', amount: 50000 },
  ]);
  assert.equal(plan.familyCost, 321 + 160 + 2034 + 1110);
  assert.equal(plan.loanAppCost, 21304);
  assert.deepEqual(planInvariants(plan), []);
});

test('a loan app is never used, even when nothing else exists', () => {
  const csv = 'id,type,amount,rate_pct,note\nN,need,50000,,deadline_hours=5; admission=2026-12-16\nL,loan_app,100000,36,\n';
  const plan = buildPlan(parseFamilyCsv(csv));
  assert.equal(plan.status, 'shortfall');
  assert.equal(plan.shortfall, 50000);
  assert.equal(plan.allocations.length, 0);
});

test('header variants and Indian amount formats are understood', () => {
  const csv = 'Ref,Kind,Owner,Bank,Balance,Interest,Pledged,Policy_Start,Waiting,Document,Remarks\n' +
    'N,need,A,H,"₹3,00,000",,,,,,deadline_hours=8; admission=2026-12-16\n' +
    'F,Fixed Deposit,A,SBI,2 lakh,7,No,,,,\n';
  const p = parseFamilyCsv(csv);
  assert.equal(p.needProblem, null);
  assert.equal(p.need?.amount, 300000);
  assert.equal(p.sources[0].type, 'fd');
  assert.equal(p.sources[0].amount, 200000);
  assert.equal(parseAmount('1.5L'), 150000);
  assert.equal(parseAmount('12k'), 12000);
  assert.equal(parseAmount('abc'), null);
});

test('bad input stops safely instead of guessing', () => {
  assert.match(buildPlan(parseFamilyCsv('id,type,amount\nS,savings,100\n')).stopReason ?? '', /no "need" row/);
  assert.match(buildPlan(parseFamilyCsv('id,type,amount,note\nN,need,-5,deadline_hours=3; admission=2026-12-16\n')).stopReason ?? '', /positive/);
  assert.match(buildPlan(parseFamilyCsv('id,type,amount,note\nN,need,500,deadline_hours=3; admission=31/02/2026\n')).stopReason ?? '', /not a date/);
  const p = parseFamilyCsv('id,type,amount,rate_pct,note\nN,need,500,,deadline_hours=3; admission=2026-12-16\nX,crypto,100,0,\nY,savings,abc,0,\nZ,credit_card,100,140,\n');
  assert.deepEqual(p.problems.map(x => x.code), ['BAD_TYPE', 'BAD_AMOUNT', 'BAD_RATE']);
  assert.equal(p.sources.length, 0);
});

test('a file over 50 rows stops with a clear message', () => {
  const rows = (n: number) => 'id,type,amount,rate_pct,note\nN,need,500,,deadline_hours=3; admission=2026-12-16\n' + Array.from({ length: n }, (_, i) => `S${i},savings,${20 + i},0,`).join('\n');
  assert.equal(buildPlan(parseFamilyCsv(rows(49))).status, 'ok');
  assert.match(buildPlan(parseFamilyCsv(rows(50))).stopReason ?? '', /51 rows; Curefund reads at most 50/);
});

test('insurance without a start date is not used until it is given', () => {
  const p = parseFamilyCsv('id,type,amount,note\nN,need,500,deadline_hours=3; admission=2026-12-16\nI,health_insurance,100000,\n');
  assert.equal(p.problems[0].code, 'MISSING_FIELD');
});

test('number guard rejects any rupee figure the engine did not produce', () => {
  const plan = buildPlan(parseFamilyCsv(load('sample-1-normal')));
  assert.equal(numberGuard('Total cost ₹3,176 vs ₹26,630; FD loan ₹90,000.', plan).ok, true);
  assert.equal(numberGuard('Need ₹3 lakh.', plan).ok, true);
  const bad = numberGuard('You can also borrow ₹1,23,456 more.', plan);
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.unknown, ['₹1,23,456']);
  // Regressions found in a live run: words ending in "rs"/"inr", and units glued to the next word.
  assert.equal(numberGuard('Pay in 10 hours, then wait 72 hours, ok.', plan).ok, true);
  assert.equal(numberGuard('₹45,000 loan against FD; ₹90,000 later.', plan).ok, true);
  assert.equal(numberGuard('Rs. 3 lakh in total; INR 3,176 cost.', plan).ok, true);
  assert.deepEqual(numberGuard('Rs 5k extra', plan).unknown, ['Rs 5k']);
});

test('recheck catches a reported plan that differs from the file', () => {
  const csv = load('sample-1-normal');
  const good = buildPlan(parseFamilyCsv(csv));
  assert.equal(recheck(csv, good).ok, true);
  const tampered = { ...good, allocations: good.allocations.map(a => (a.id === 'S3' ? { ...a, amount: 95000 } : a)) };
  assert.equal(recheck(csv, tampered).ok, false);
});

test('desk sheet and family message use only plan figures, in English and Hindi', () => {
  const plan = buildPlan(parseFamilyCsv(load('sample-1-normal')));
  const sheet = deskSheet(plan);
  const msg = familyMessage(plan);
  assert.equal(numberGuard(sheet, plan).ok, true);
  assert.equal(numberGuard(msg.en, plan).ok, true);
  assert.equal(numberGuard(msg.hi, plan).ok, true);
  assert.match(msg.hi, /अस्पताल/);
  assert.match(sheet, /row 5/);
});

import { loadCaseDir, planCase, checkDocument } from '../src/engine';

test('sample 1 with its documents: every document matches and is cited by line', () => {
  const c = loadCaseDir(path.join(root, 'cases', 'sample-1-normal'));
  assert.equal(Object.keys(c.docs).length, 6);
  const plan = planCase(c);
  assert.ok(plan.assessed.filter(a => a.id !== 'S7').every(a => a.doc.status === 'match'), JSON.stringify(plan.assessed.map(a => [a.id, a.doc.status])));
  assert.equal(plan.familyCost, 3176);
  assert.match(plan.assessed.find(a => a.id === 'S3')!.cite, /fd_receipt\.txt line 3/);
});

test('a document that disagrees with family.csv stops that source', () => {
  const c = loadCaseDir(path.join(root, 'cases', 'sample-1-normal'));
  const docs = { ...c.docs, 'docs/fd_receipt.txt': c.docs['docs/fd_receipt.txt'].replace('Lien marked: no', 'Lien marked: yes') };
  const plan = buildPlan(c.parsed, docs);
  const fd = plan.assessed.find(a => a.id === 'S3')!;
  assert.equal(fd.stop?.code, 'DOC_MISMATCH');
  assert.match(fd.stop!.message, /lien/);
  assert.deepEqual(planInvariants(plan), []);
  const src = c.parsed.sources.find(s => s.id === 'S1')!;
  assert.equal(checkDocument(src, 'Balance: 45,000').status, 'match');
  assert.equal(checkDocument(src, 'Balance: 40,000').status, 'mismatch');
});

import { missingMentions } from '../src/engine';

test('an answer must mention every held-back source, flagged row and the shortfall', () => {
  const plan = buildPlan(parseFamilyCsv(load('sample-2-hard')));
  assert.equal(missingMentions('Short by ₹90,000. Rows 3, 4, 8 and 9.', plan).length, 4); // "rows 3, 4" is not "row 3"
  assert.equal(missingMentions('Short by ₹90,000. row 3, row 4, row 8, row 9.', plan).length, 0);
  assert.equal(missingMentions('Short by ₹9,000. row 3, row 4, row 8, row 9.', plan).length, 1);
  assert.equal(missingMentions('Anything', buildPlan(parseFamilyCsv(load('sample-1-normal')))).length, 0);
});

import { RULES } from '../src/engine';

test('the Skill and the rubric print the same rules table as the engine', () => {
  for (const doc of ['skills/curefund-money-rules/SKILL.md', 'RUBRIC.md']) {
    const text = fs.readFileSync(path.join(root, doc), 'utf8');
    for (const r of Object.values(RULES)) {
      const line = text.split('\n').find(l => new RegExp(`^\\|\\s*\`?${r.type}\`?[ |(]`).test(l));
      assert.ok(line, `${doc}: no table row for ${r.type}`);
      const cells = line!.split('|').map(c => c.trim());
      if (!r.neverAuto) assert.ok(cells[2].startsWith(`${Math.round(r.share * 100)}%`), `${doc} ${r.type}: share ${cells[2]}`);
      assert.equal(Number(cells[4]), r.hours, `${doc} ${r.type}: hours`);
      const cost = r.fixedRate !== null ? `${r.fixedRate}%` : r.rateAdd ? `rate_pct + ${r.rateAdd}` : 'rate_pct';
      assert.ok(cells[3].startsWith(cost), `${doc} ${r.type}: cost ${cells[3]} vs ${cost}`);
    }
  }
});

test('spreadsheet headers and everyday type names are understood', () => {
  const body = '\r\nN1,need,Ravi,City Hospital,"2,00,000",,deadline_hours=8; admission=2026-12-16\r\nS1,Bank Account,Ravi,SBI,"₹50,000",0,\r\nS2,Gold jewellery,Ravi,Muthoot,2 lakh,11,\r\nS3,Credit Card,Ravi,HDFC,1.5L,40,\r\n';
  const headers = [
    'id,type,holder,institution,amount,rate_pct,note',
    '﻿ID,Source Type,Account Holder,Bank Name,Amount (₹),Interest Rate %,Remarks',
    ' Id , Type , Holder , Institution , Amount (Rs) , Rate (%) , Notes ',
  ];
  const costs = headers.map(h => buildPlan(parseFamilyCsv(h + body)));
  for (const p of costs) { assert.equal(p.status, 'ok'); assert.equal(p.familyCost, costs[0].familyCost); }
  const types = (t: string) => parseFamilyCsv(`id,type,amount,rate_pct,note\nN,need,500,,deadline_hours=3; admission=2026-12-16\nS,${t},100,5,\n`);
  assert.equal(types('LIC policy').sources[0].type, 'policy_loan');
  assert.equal(types('instant loan app').sources[0].type, 'loan_app');
  assert.equal(types('Fixed Deposit').sources[0].type, 'fd');
  assert.deepEqual(types('PPF').problems.map(x => x.code), ['BAD_TYPE']);
});

test('Indian day-first dates, "10h" deadlines and "/-" amounts are understood', () => {
  const plan = (note: string, extra = '') => buildPlan(parseFamilyCsv(`id,type,amount,rate_pct,cover_start,waiting_days,note\nN,need,"50,000/-",,,,"${note}"\nS,savings,900,0,,,\n${extra}`));
  assert.equal(plan('deadline_hours=10h; admission=16/12/2026').status, 'shortfall');
  assert.equal(plan('deadline_hours=10 hours; admission=16-12-2026').deadlineHours, 10);
  assert.match(plan('admission=2026-12-16').stopReason ?? '', /deadline_hours/);
  const ins = plan('deadline_hours=4; admission=16/12/2026', 'H,health_insurance,60000,0,01/04/2023,30,\n');
  assert.equal(ins.status, 'ok');
  assert.equal(ins.allocations.find(a => a.id === 'H')?.amount, 49100);
});

test('a spreadsheet export (Excel headers, CRLF, day-first dates) gets the hand-worked plan', () => {
  const csv = fs.readFileSync(path.join(root, 'test', 'fixtures', 'spreadsheet-export.csv'), 'utf8');
  const p = buildPlan(parseFamilyCsv(csv));
  assert.equal(p.status, 'ok');
  assert.equal(p.need, 420000);
  assert.equal(p.familyCost, 2595);
  assert.equal(p.loanAppCost, 27616);
  assert.deepEqual(p.allocations.map(a => [a.id, a.role, a.amount, a.cost]), [
    ['A1', 'pay_now', 60000, 0], ['A2', 'pay_now', 200000, 0], ['A4', 'pay_now', 50000, 945], ['A4', 'bridge', 85000, 80],
    ['A6', 'bridge', 25000, 78], ['A5', 'repays_later', 25000, 339], ['A5', 'repays_later', 85000, 1153],
  ]);
  assert.equal(p.assessed.find(a => a.id === 'A3')?.stop?.code, 'FD_ALREADY_PLEDGED');
  assert.deepEqual(p.problems.map(x => [x.row, x.code]), [[9, 'DUPLICATE']]);
});

test('the type-it-in form writes a file that plans exactly like sample 1', () => {
  const csv = familyCsvFromForm(
    { patient: 'Ramesh Kulkarni', hospital: 'City Care Hospital, Pune', amount: '3,00,000', hours: '10', admission: '16/12/2026' },
    [
      { type: 'savings', holder: 'Meena Kulkarni', institution: 'State Bank of India', amount: '45000', ratePct: '' },
      { type: 'health_insurance', holder: 'Ramesh Kulkarni', institution: 'Star Health', amount: '1 lakh', ratePct: '', coverStart: '2023-04-01', waitingDays: '30' },
      { type: 'fd', holder: 'Ramesh Kulkarni', institution: 'HDFC Bank', amount: '100000', ratePct: '7.1', pledged: false },
      { type: 'pf', holder: 'Meena Kulkarni', institution: 'EPFO', amount: '1,20,000', ratePct: '8.25' },
      { type: 'credit_card', holder: 'Meena Kulkarni', institution: 'ICICI Bank', amount: '150000', ratePct: '42' },
      { type: 'gold', holder: 'Sunita Kulkarni', institution: 'Muthoot Finance', amount: '160000', ratePct: '10.5' },
      { type: 'loan_app', holder: 'Meena Kulkarni', institution: 'QuickCash app', amount: '300000', ratePct: '36' },
    ],
  );
  const fromForm = buildPlan(parseFamilyCsv(csv));
  const sample = buildPlan(parseFamilyCsv(fs.readFileSync(path.join(root, 'cases', 'sample-1-normal', 'family.csv'), 'utf8')));
  assert.equal(fromForm.status, 'ok');
  assert.equal(fromForm.familyCost, sample.familyCost);
  assert.equal(fromForm.loanAppCost, sample.loanAppCost);
  assert.deepEqual(fromForm.allocations.map(a => [a.role, a.amount, a.cost]), sample.allocations.map(a => [a.role, a.amount, a.cost]));
  assert.deepEqual(fromForm.problems, []);
});

test('the form keeps commas and quotes inside one field, and a pledged FD is stopped', () => {
  assert.equal(csvField('City Care, Pune'), '"City Care, Pune"');
  assert.equal(csvField('Say "hi"'), '"Say ""hi"""');
  const csv = familyCsvFromForm(
    { patient: 'A; B=C', hospital: 'X', amount: '50000', hours: '6h', admission: '2026-12-16' },
    [{ type: 'fd', holder: 'A', institution: 'Bank, Main Rd', amount: '100000', ratePct: '7', pledged: true }, { type: 'savings', holder: 'A', institution: 'Y', amount: '60000', ratePct: '' }],
  );
  const parsed = parseFamilyCsv(csv);
  assert.equal(parsed.need?.patient, 'A B C');
  assert.equal(parsed.sources[0].institution, 'Bank, Main Rd');
  const p = buildPlan(parsed);
  assert.equal(p.status, 'ok');
  assert.equal(p.assessed.find(a => a.type === 'fd')?.stop?.code, 'FD_ALREADY_PLEDGED');
});

test('reimbursement-only insurance never pays the deposit, however it is written', () => {
  const head = 'id,type,holder,institution,amount,rate_pct,lien,cover_start,waiting_days,doc_ref,note';
  const needRow = 'N,need,Asha,Hospital,100000,,,,,,deadline_hours=5; admission=2026-12-16';
  for (const [type, note] of [['reimbursement insurance', 'reimbursement only'], ['health_insurance', 'Reimbursement claim'], ['Reimbursement', '']]) {
    const p = buildPlan(parseFamilyCsv([head, needRow, `I,${type},Asha,Insurer,80000,0,,2020-01-01,30,,${note}`, 'S,savings,Asha,Bank,30000,0,,,,,'].join('\n')));
    assert.equal(p.assessed.find(a => a.id === 'I')?.stop?.code, 'REIMBURSEMENT_ONLY', type);
    assert.ok(!p.allocations.some(a => a.id === 'I'), `${type}: must not be in the plan`);
    assert.equal(p.shortfall, 70000);
  }
});

test('a document value replaces the built-in rule and the plan cites its line; unclear values stop', () => {
  const head = 'id,type,holder,institution,amount,rate_pct,lien,cover_start,waiting_days,doc_ref,note';
  const csv = [head, 'N,need,Asha,Hospital,120000,,,,,,deadline_hours=6; admission=2026-12-16', 'P,pf,Asha,EPFO,100000,8.25,,,,docs/pf.txt,', 'C,credit_card,Asha,Bank,150000,40,,,,,'].join('\n');
  const parsed = parseFamilyCsv(csv);
  const fast = buildPlan(parsed, { 'docs/pf.txt': 'EPF (SYNTHETIC)\nSettlement time: 3 hours\n' });
  const pf = fast.assessed.find(a => a.id === 'P')!;
  assert.equal(pf.hours, 3);
  assert.equal(pf.inTime, true);
  assert.match(pf.formula, /docs\/pf\.txt: line 2 "Settlement time: 3 hours"/);
  assert.equal(buildPlan(parsed).assessed.find(a => a.id === 'P')!.hours, 72, 'without the document the rule applies');
  for (const bad of ['Payout time: soon', 'Settlement time: 3 hours\nPayout time: 5 days']) {
    assert.equal(buildPlan(parsed, { 'docs/pf.txt': bad }).assessed.find(a => a.id === 'P')!.stop?.code, 'DOC_UNCLEAR', bad);
  }
});

test('limit_today caps what reaches the desk, and a declined source is rebuilt around', () => {
  const csv = ['id,type,holder,institution,amount,rate_pct,lien,cover_start,waiting_days,doc_ref,note,limit_today',
    'N,need,Ravi,Hospital,300000,,,,,,deadline_hours=4; admission=2026-12-16,',
    'R,savings,Ravi,SBI,240000,0,,,,,,200000', 'M,savings,Meena,SBI,60000,0,,,,,,', 'U,savings,Arun,HDFC,80000,0,,,,,,',
    'G,gold,Meena,Muthoot,100000,10.5,,,,,,'].join('\n');
  const parsed = parseFamilyCsv(csv);
  const p = buildPlan(parsed);
  assert.equal(p.assessed.find(a => a.id === 'R')!.available, 200000);
  assert.equal(p.shortfall, 0);
  const re = buildPlan(parsed, {}, { R: 'card declined (pay_TEST1)' });
  assert.equal(re.assessed.find(a => a.id === 'R')!.stop?.code, 'DECLINED');
  assert.ok(!re.allocations.some(a => a.id === 'R'));
  assert.equal(re.allocations.find(a => a.id === 'G')!.amount, 75000);
  assert.equal(re.shortfall, 300000 - 60000 - 80000 - 75000);
});

import { xlsxToCsv } from '../src/engine/xlsx';
test('an Excel workbook (.xlsx) with typed dates, % rates and two sheets plans exactly like sample 1', () => {
  const xlsx = fs.readFileSync(path.join(root, 'test', 'fixtures', 'excel-family', 'family.xlsx'));
  const csv = xlsxToCsv(xlsx);
  assert.match(csv, /2023-04-01/);           // a DD/MM/YYYY date cell becomes ISO
  assert.match(csv, /,7\.1%,/);              // a 0.00% cell becomes 7.1%
  assert.doesNotMatch(csv, /ignore me/);     // only the first sheet is read
  const sample = loadCaseDir(path.join(root, 'cases', 'sample-1-normal'));
  const fromExcel = buildPlan(parseFamilyCsv(csv), sample.docs);
  const fromCsv = planCase(sample);
  assert.equal(fromExcel.familyCost, fromCsv.familyCost);
  assert.deepEqual(fromExcel.allocations.map(a => [a.id, a.amount, a.cost]), fromCsv.allocations.map(a => [a.id, a.amount, a.cost]));
  assert.throws(() => xlsxToCsv(Buffer.from('not a workbook')), /not an \.xlsx/);
});
