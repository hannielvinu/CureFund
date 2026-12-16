// Reads the first sheet of an Excel workbook (.xlsx) as CSV text, so a judge or family can hand
// Curefund the spreadsheet itself instead of exporting family.csv. No dependencies: an .xlsx is a
// zip of XML files; we read the zip directory, inflate the parts we need and walk the cells.
// Dates typed in Excel become YYYY-MM-DD; percent cells become "9.9%"; everything else is text.
import zlib from 'node:zlib';

function unzip(buf: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This is not an .xlsx file (no zip directory found).');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('The .xlsx zip directory is damaged.');
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (!/^(xl\/|\[Content_Types\])/.test(name) || size > 20_000_000) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    if (method === 0) out.set(name, raw);
    else if (method === 8) out.set(name, zlib.inflateRawSync(raw));
  }
  return out;
}

const unescapeXml = (s: string) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&amp;/g, '&');
const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
const texts = (xml: string) => [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(m => unescapeXml(m[1]!)).join('');

const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);
const BUILTIN_PCT = new Set([9, 10]);

function styleKinds(xml: string | undefined): ('date' | 'pct' | '')[] {
  if (!xml) return [];
  const custom = new Map<number, string>();
  for (const m of xml.matchAll(/<numFmt\b[^>]*>/g)) custom.set(Number(attr(m[0], 'numFmtId')), unescapeXml(attr(m[0], 'formatCode') ?? ''));
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? '';
  return [...xfs.matchAll(/<xf\b[^>]*>/g)].map(m => {
    const id = Number(attr(m[0], 'numFmtId') ?? 0);
    const code = (custom.get(id) ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    if (BUILTIN_DATE.has(id) || (custom.has(id) && /[dy]/i.test(code))) return 'date';
    if (BUILTIN_PCT.has(id) || code.includes('%')) return 'pct';
    return '';
  });
}

const serialToDate = (n: number) => new Date(Math.round((n - 25569) * 86_400_000)).toISOString().slice(0, 10);
const colIndex = (ref: string) => [...(/^[A-Z]+/.exec(ref)?.[0] ?? 'A')].reduce((s, c) => s * 26 + c.charCodeAt(0) - 64, 0) - 1;
const csvCell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function xlsxToCsv(buf: Buffer): string {
  const files = unzip(buf);
  const read = (n: string) => files.get(n)?.toString('utf8');
  // The first sheet in the workbook's own order, not the first file name.
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = read('xl/workbook.xml'), rels = read('xl/_rels/workbook.xml.rels');
  const firstSheet = wb ? /<sheet\b[^>]*>/.exec(wb)?.[0] : undefined;
  const rid = firstSheet ? (attr(firstSheet, 'r:id') ?? attr(firstSheet, 'id')) : undefined;
  if (rid && rels) {
    const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map(m => m[0]).find(t => attr(t, 'Id') === rid);
    const target = rel ? attr(rel, 'Target') : undefined;
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  }
  const sheet = read(sheetPath);
  if (!sheet) throw new Error('The workbook has no readable first sheet.');
  const shared = [...(read('xl/sharedStrings.xml') ?? '').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(m => texts(m[1]!));
  const kinds = styleKinds(read('xl/styles.xml'));

  const rows: string[][] = [];
  for (const rm of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>|<row\b[^>]*\/>/g)) {
    const cells: string[] = [];
    let next = 0;
    for (const cm of (rm[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const head = cm[1] ?? '', body = cm[2] ?? '';
      const ref = attr(head, 'r');
      const at = ref ? colIndex(ref) : next;
      next = at + 1;
      const t = attr(head, 't'), s = Number(attr(head, 's') ?? 0);
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value = '';
      if (t === 's') value = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') value = texts(body);
      else if (t === 'b') value = v === '1' ? 'yes' : 'no';
      else if (t === 'str' || t === 'e') value = unescapeXml(v ?? '');
      else if (v !== undefined && v !== '') {
        const n = Number(v);
        if (kinds[s] === 'date' && Number.isFinite(n)) value = serialToDate(n);
        else if (kinds[s] === 'pct' && Number.isFinite(n)) value = `${Math.round(n * 1e8) / 1e6}%`;
        else value = Number.isFinite(n) ? String(Math.round(n * 1e9) / 1e9) : unescapeXml(v);
      }
      cells[at] = value.trim();
    }
    rows.push(Array.from(cells, c => c ?? ''));
  }
  while (rows.length && rows[rows.length - 1]!.every(c => c === '')) rows.pop();
  const width = Math.max(0, ...rows.map(r => r.length));
  return rows.map(r => Array.from({ length: width }, (_, i) => csvCell(r[i] ?? '')).join(',')).join('\n') + '\n';
}
