// Loads a case folder: family.csv plus any supporting documents it references.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseFamilyCsv, ParsedCase } from './parse';
import { buildPlan, Plan } from './plan';
import { xlsxToCsv } from './xlsx';

export interface LoadedCase { dir: string; name: string; csv: string; docs: Record<string, string>; parsed: ParsedCase }

export function loadCaseDir(dir: string): LoadedCase {
  const csvPath = path.join(dir, 'family.csv');
  // A case folder may hold the spreadsheet itself (family.xlsx) instead of family.csv.
  const csv = fs.existsSync(csvPath) ? fs.readFileSync(csvPath, 'utf8') : xlsxToCsv(fs.readFileSync(path.join(dir, 'family.xlsx')));
  const parsed = parseFamilyCsv(csv);
  const docs: Record<string, string> = {};
  for (const s of parsed.sources) {
    if (!s.docRef || docs[s.docRef] !== undefined) continue;
    const p = path.resolve(dir, s.docRef);
    if (p.startsWith(path.resolve(dir) + path.sep) && fs.existsSync(p) && fs.statSync(p).size < 200_000) docs[s.docRef] = fs.readFileSync(p, 'utf8');
  }
  return { dir, name: path.basename(dir), csv, docs, parsed };
}

export function planCase(c: LoadedCase, declined: Record<string, string> = {}): Plan {
  return buildPlan(c.parsed, c.docs, declined);
}
