// Renders the small markdown the desk sheet uses: one heading, paragraphs with **bold**, and one table.
import { Fragment, ReactNode } from 'react';

const bold = (s: string): ReactNode[] => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : <Fragment key={i}>{p}</Fragment>));
const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());

export function Markdown({ text }: { text: string }) {
  const out: ReactNode[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    if (l.startsWith('# ')) { out.push(<h1 key={i}>{l.slice(2)}</h1>); continue; }
    if (l.trim().startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) { if (!/^\|[\s|:-]+\|$/.test(lines[i].trim())) rows.push(cells(lines[i])); i++; }
      i--;
      const [head, ...body] = rows;
      out.push(
        <div key={i} className="overflow-x-auto">
          <table>
            <thead><tr>{head.map((c, j) => <th key={j}>{c}</th>)}</tr></thead>
            <tbody>{body.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j}>{bold(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    out.push(<p key={i}>{bold(l)}</p>);
  }
  return <>{out}</>;
}
