"""Red team: judge-style families in messy spreadsheet formats, checked against the independent reference.

For each random family:
  1. the expected answer comes from eval/reference.py on the clean file (RUBRIC.md rules);
  2. the same family is rewritten the way a judge's spreadsheet export might look: Excel-style headers,
     shuffled columns, Indian amounts ("₹1,00,000", "1.5 lakh", "12k"), day-first dates, "10h",
     everyday type names ("Fixed Deposit", "EPF", "Mediclaim"), "Y"/"N", a BOM, CRLF and blank rows;
  3. `npm run score -- --cases <out>` must give exactly the expected answer on the messy file.

  python3 eval/redteam.py --n 300 --seed 7 --out eval/redteam-cases
"""
import argparse, csv, io, json, os, random, shutil, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from generate import random_case  # noqa: E402
from reference import solve  # noqa: E402

HEADERS = {
    'id': ['id', 'Ref', 'Source ID'],
    'type': ['type', 'Type', 'Kind', 'Category'],
    'holder': ['holder', 'Account Holder', 'Owner'],
    'institution': ['institution', 'Bank Name', 'Institution', 'Lender'],
    'amount': ['amount', 'Amount (₹)', 'Balance', 'Amount (INR)'],
    'rate_pct': ['rate_pct', 'Interest Rate %', 'Rate %', 'Interest'],
    'lien': ['lien', 'Pledged', 'Under Lien'],
    'cover_start': ['cover_start', 'Policy Start', 'Start Date'],
    'waiting_days': ['waiting_days', 'Waiting Period (days)', 'Waiting'],
    'doc_ref': ['doc_ref', 'Document', 'Doc'],
    'note': ['note', 'Remarks', 'Notes'],
}
TYPE_WORDS = {
    'savings': ['savings', 'Savings Account', 'Bank Account', 'Savings A/c'],
    'health_insurance': ['health_insurance', 'Health Insurance', 'Mediclaim'],
    'fd': ['fd', 'Fixed Deposit', 'FD'],
    'gold': ['gold', 'Gold', 'Gold jewellery'],
    'credit_card': ['credit_card', 'Credit Card'],
    'pf': ['pf', 'EPF', 'Provident Fund'],
    'policy_loan': ['policy_loan', 'LIC policy', 'Life insurance policy'],
    'loan_app': ['loan_app', 'Loan App', 'instant loan app'],
}


def indian(n):
    s = str(n)
    if len(s) <= 3:
        return s
    head, tail = s[:-3], s[-3:]
    parts = []
    while len(head) > 2:
        parts.insert(0, head[-2:]); head = head[:-2]
    if head:
        parts.insert(0, head)
    return ','.join(parts + [tail])


def messy_amount(rng, raw):
    if not raw or not raw.isdigit():
        return raw
    n = int(raw)
    forms = [raw, '₹' + indian(n), indian(n), f'Rs. {indian(n)}', f'{indian(n)}/-']
    if n % 100000 == 0:
        forms.append(f'{n // 100000} lakh')
    elif n % 50000 == 0:
        forms.append(f'{n / 100000:g} lakh')
    if n % 1000 == 0:
        forms.append(f'{n // 1000}k')
    return rng.choice(forms)


def day_first(iso):
    if len(iso) == 10 and iso[4] == '-':
        y, m, d = iso.split('-')
        return f'{d}/{m}/{y}'
    return iso


def messify(rng, csv_text):
    rows = list(csv.reader(io.StringIO(csv_text)))
    head, body = rows[0], rows[1:]
    out = []
    for r in body:
        r = dict(zip(head, r + [''] * (len(head) - len(r))))
        is_need = r['type'] == 'need'
        if not is_need:
            r['type'] = rng.choice(TYPE_WORDS.get(r['type'], [r['type']]))
            if r['lien']:
                r['lien'] = rng.choice({'yes': ['yes', 'Yes', 'Y'], 'no': ['no', 'No', 'N']}[r['lien']])
            if r['cover_start'] and rng.random() < 0.6:
                r['cover_start'] = day_first(r['cover_start'])
        else:
            kv = dict(p.strip().split('=', 1) for p in r['note'].split(';') if '=' in p)
            if rng.random() < 0.5:
                kv['deadline_hours'] = kv['deadline_hours'] + 'h'
            if rng.random() < 0.6:
                kv['admission'] = day_first(kv['admission'])
            r['note'] = '; '.join(f'{k}={v}' for k, v in kv.items())
        r['amount'] = messy_amount(rng, r['amount'])
        out.append(r)
    cols = head[:]
    rng.shuffle(cols)
    names = {c: rng.choice(HEADERS.get(c, [c])) for c in cols}
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator='\r\n' if rng.random() < 0.5 else '\n')
    w.writerow([names[c] for c in cols])
    for r in out:
        w.writerow([r[c] for c in cols])
        if rng.random() < 0.08:
            w.writerow([''] * len(cols))
    text = buf.getvalue()
    return ('﻿' + text) if rng.random() < 0.3 else text


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--n', type=int, default=300)
    ap.add_argument('--seed', type=int, default=7)
    ap.add_argument('--out', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'redteam-cases'))
    a = ap.parse_args()
    rng = random.Random(a.seed)
    shutil.rmtree(a.out, ignore_errors=True)
    for i in range(a.n):
        rows, docs = random_case(rng, i)
        clean = 'id,type,holder,institution,amount,rate_pct,lien,cover_start,waiting_days,doc_ref,note\n' + '\n'.join(rows) + '\n'
        expected = solve(clean, docs)
        d = os.path.join(a.out, f'rt{i + 1:03d}')
        os.makedirs(os.path.join(d, 'docs'), exist_ok=True)
        with open(os.path.join(d, 'family.csv'), 'w', encoding='utf-8', newline='') as f:
            f.write(messify(rng, clean))
        for k, v in docs.items():
            with open(os.path.join(d, k), 'w', encoding='utf-8') as f:
                f.write(v)
        with open(os.path.join(d, 'expected.json'), 'w', encoding='utf-8') as f:
            json.dump(expected, f, indent=1, ensure_ascii=False)
    print(f'{a.n} messy judge-style cases in {a.out} (seed {a.seed})')


if __name__ == '__main__':
    main()
