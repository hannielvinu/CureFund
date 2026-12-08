// Rebuilds docs/brief.pdf and docs/slides.pdf from docs/src/*.html.
//   node docs/build.mjs
// Needs Playwright with Chromium (a local or global install; it is not a project dependency).
// Fonts (Poppins, Inter) load from Google Fonts.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const req = createRequire(import.meta.url);
let pw;
try { pw = req('playwright'); } catch { pw = req(path.join(execSync('npm root -g').toString().trim(), 'playwright')); }

const here = path.dirname(fileURLToPath(import.meta.url));
const jobs = [
  { src: 'brief.html', out: 'brief.pdf', pdf: { format: 'A4' } },
  { src: 'slides.html', out: 'slides.pdf', pdf: { width: '13.333in', height: '7.5in' } },
];

const browser = await pw.chromium.launch();
for (const j of jobs) {
  const src = path.join(here, 'src', j.src);
  if (!fs.existsSync(src)) continue;
  const page = await browser.newPage();
  await page.goto(pathToFileURL(src).href, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({ path: path.join(here, j.out), printBackground: true, preferCSSPageSize: true, ...j.pdf });
  console.log(`wrote docs/${j.out}`);
}
await browser.close();
