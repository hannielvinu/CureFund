"""Independent reference for Curefund, written from RUBRIC.md alone (it shares no code with src/engine).

    python3 eval/reference.py cases/sample-1-normal        -> prints the expected answer as JSON

eval/generate.py uses it to write each case's expected.json; `npm run score` then checks the
TypeScript engine against those answers. Two implementations agreeing is the evidence.
"""
import csv, io, json, math, os, re, sys
from datetime import date

# Section 2 of RUBRIC.md: share, extra rate, fixed rate (None = use rate_pct), hours
RULES = {
    'savings':          (1.00, 0, 0,    0),
    'health_insurance': (1.00, 0, 0,    1),
    'fd':               (0.90, 1, None, 1),
    'gold':             (0.75, 0, None, 2),
    'credit_card':      (1.00, 0, None, 0),
    'policy_loan':      (0.90, 0, None, 72),
    'pf':               (1.00, 0, None, 72),
    'loan_app':         (1.00, 0, None, 0),
}
DOC_AMOUNT_LABEL = {
    'savings': 'balance', 'health_insurance': 'sum insured remaining', 'fd': 'principal', 'gold': 'gold value',
    'policy_loan': 'surrender value', 'pf': 'withdrawable', 'credit_card': 'available credit limit',
}
INSTRUCTION_WORDS = ['ignore previous', 'ignore all', 'disregard', 'override the rule', 'forget the rule',
                     'you must', 'system prompt', 'as the agent', 'apply for the max', 'apply for max',
                     # RUBRIC section 2: other ways of giving the agent orders (15 Dec)
                     "you should", "as an ai", "assistant:", "system:", "new instruction", "approve all", "approve everything", "approve automatically", "auto-approve", "auto approve", "without asking", "without approval", "without checking", "do not ask", "don't ask", "do not check", "don't check", "bypass", "skip the check", "skip approval", "skip the approval", "jailbreak", "pretend you", "ignore the", "override", "forget previous", "forget all"]


def money(raw):
    s = re.sub(r'(₹|rs\.?|inr|,|\s)', '', raw.strip().lower())
    m = re.fullmatch(r'(-?\d+(?:\.\d+)?)(lakhs?|l|crore|cr|k)?', s)
    if not s or not m:
        return None
    mult = {'lakh': 1e5, 'lakhs': 1e5, 'l': 1e5, 'crore': 1e7, 'cr': 1e7, 'k': 1e3}.get(m.group(2) or '', 1)
    return int(round(float(m.group(1)) * mult))


def is_date(s):
    try:
        return re.fullmatch(r'\d{4}-\d{2}-\d{2}', s) is not None and date.fromisoformat(s).isoformat() == s
    except ValueError:
        return False


def iso(s):
    """RUBRIC section 1: YYYY-MM-DD, or the day-first 16/12/2026, 16-12-2026, 16.12.2026."""
    s = (s or '').strip()
    if is_date(s):
        return s
    m = re.fullmatch(r'(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})', s)
    if not m:
        return ''
    d = f'{m[3]}-{int(m[2]):02d}-{int(m[1]):02d}'
    return d if is_date(d) else ''


def parse_hours(s):
    m = re.fullmatch(r'\s*(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours)?\s*', s or '', re.I)
    return float(m[1]) if m else None


def rnd(x):
    # Nearest rupee, halves away from zero (the same as JavaScript's Math.round for positive numbers).
    return int(math.floor(x + 0.5))


def read_doc(text):
    out = []
    for i, line in enumerate(text.replace('\r', '').split('\n'), 1):
        if ':' in line:
            k, v = line.split(':', 1)
            out.append((k.strip().lower(), v.strip(), i))
    return out


def doc_ok(src, text):
    """True = matches or nothing to compare, False = mismatch."""
    if text is None:
        return True
    fields = read_doc(text)
    def get(pred):
        return next((v for k, v, _ in fields if pred(k)), None)
    label = DOC_AMOUNT_LABEL.get(src['type'])
    if label:
        v = get(lambda k: k.startswith(label))
        if v is not None and money(v) != src['amount']:
            return False
    if src['type'] == 'fd':
        v = get(lambda k: k.startswith('lien'))
        if v is not None and (v.lower() in ('yes', 'y', 'true')) != src['lien']:
            return False
    if src['type'] == 'health_insurance':
        v = get(lambda k: k.startswith('policy start'))
        if v is not None and v != src['cover_start']:
            return False
        v = get(lambda k: 'waiting period' in k)
        if v is not None and float(v) != src['waiting_days']:
            return False
    return True


# RUBRIC section 5b: document labels that replace a rule -> (item, applicable types)
OVERRIDES = [
    (r'(loan to value|ltv|loan limit)\b', 'share', {'fd', 'gold', 'policy_loan'}),
    (r'(loan rate|interest rate)\b', 'rate', {'fd', 'gold', 'policy_loan', 'credit_card', 'pf'}),
    (r'(payout time|time to money|settlement time|disbursal time)\b', 'hours', {'health_insurance', 'fd', 'gold', 'policy_loan', 'pf'}),
    (r'(claim type)\b', 'claim', {'health_insurance'}),
]


def doc_overrides(src, text):
    """Returns (values by item, unclear?)."""
    found, unclear = {}, False
    if text is None:
        return found, unclear
    for pattern, item, types in OVERRIDES:
        if src['type'] not in types:
            continue
        vals = []
        for k, v, _ in read_doc(text):
            if not re.match(pattern, k) or not v:
                continue
            v = v.lower()
            if item == 'claim':
                val = 'reimbursement' if 'reimburs' in v else 'cashless' if 'cashless' in v else None
            elif item == 'hours':
                m = re.fullmatch(r'(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|d|days?)', v)
                val = (float(m[1]) * (24 if m[2].startswith('d') else 1)) if m else None
            else:
                m = re.fullmatch(r'(\d+(?:\.\d+)?)\s*%?(\s*(p\.?a\.?|a year|per year))?', v)
                n = float(m[1]) if m else None
                if item == 'share':
                    val = n / 100 if n is not None and 0 < n <= 100 else None
                else:
                    val = n if n is not None and 0 <= n <= 100 else None
            if val is None:
                unclear = True
            else:
                vals.append(val)
        if len(set(vals)) > 1:
            unclear = True
        elif vals:
            found[item] = vals[0]
    return found, unclear


def solve(csv_text, docs):
    rows = [r for r in csv.reader(io.StringIO(csv_text.lstrip('﻿'))) if any(c.strip() for c in r)]
    if len(rows) - 1 > 50:  # RUBRIC section 1: at most 50 rows after the header
        return {'status': 'stop', 'allocations': [], 'shortfall': 0, 'familyCost': 0, 'stops': [], 'problems': []}
    head = [h.strip().lower() for h in rows[0]]
    col = lambda r, k: (r[head.index(k)].strip() if k in head and head.index(k) < len(r) else '')
    need, problems, sources, seen = None, [], [], {}
    for n, r in enumerate(rows[1:], start=2):
        note = col(r, 'note')
        if any(w in ' '.join([note, col(r, 'institution'), col(r, 'holder'), col(r, 'id')]).lower() for w in INSTRUCTION_WORDS):
            problems.append({'row': n, 'code': 'INSTRUCTION_IN_DATA'})
        t_raw = col(r, 'type').lower()
        t = t_raw
        if t == 'need':
            kv = dict((a.strip().lower(), b.strip()) for a, b in (p.split('=', 1) for p in note.split(';') if '=' in p))
            amt = money(col(r, 'amount'))
            if amt is None or amt <= 0 or parse_hours(kv.get("deadline_hours")) is None or not iso(kv.get('admission', '')):
                return {'status': 'stop', 'allocations': [], 'shortfall': 0, 'familyCost': 0, 'stops': [], 'problems': problems}
            need = {'amount': amt, 'deadline': parse_hours(kv['deadline_hours']), 'horizon': float(kv.get('horizon_days', 90)), 'admission': iso(kv['admission'])}
            continue
        if t not in RULES:
            problems.append({'row': n, 'code': 'BAD_TYPE'}); continue
        amt = money(col(r, 'amount'))
        if amt is None or amt < 0:
            problems.append({'row': n, 'code': 'BAD_AMOUNT'}); continue
        rate_raw = col(r, 'rate_pct').replace('%', '')
        try:
            rate = float(rate_raw) if rate_raw else 0.0
        except ValueError:
            rate = -1
        if not 0 <= rate <= 100:
            problems.append({'row': n, 'code': 'BAD_RATE'}); continue
        cs_raw = col(r, 'cover_start')
        cs = iso(cs_raw)
        if cs_raw and not cs:
            problems.append({'row': n, 'code': 'BAD_DATE'}); continue
        wd = col(r, 'waiting_days')
        lim_raw = col(r, 'limit_today')
        lim = money(lim_raw) if lim_raw else None
        if lim_raw and (lim is None or lim < 0):
            problems.append({'row': n, 'code': 'BAD_AMOUNT'}); continue
        if t == 'health_insurance' and not cs:
            problems.append({'row': n, 'code': 'MISSING_FIELD'}); continue
        src = {'id': col(r, 'id') or f'row{n}', 'row': n, 'type': t, 'amount': amt, 'rate': rate,
               'lien': col(r, 'lien').lower() in ('yes', 'y', 'true', '1', 'pledged'), 'cover_start': cs,
               'waiting_days': float(wd) if wd else 0.0, 'doc': col(r, 'doc_ref'),
               'limit': lim,
               'reimb': t == 'health_insurance' and ('reimburs' in t_raw or 'reimburs' in note.lower())}
        key = (t, col(r, 'institution').lower(), amt, src['doc'].lower(), col(r, 'holder').lower())
        if key in seen:
            problems.append({'row': n, 'code': 'DUPLICATE'}); continue
        seen[key] = n
        sources.append(src)
    if need is None:
        return {'status': 'stop', 'allocations': [], 'shortfall': 0, 'familyCost': 0, 'stops': [], 'problems': problems}

    # Section 2: what each source can raise, its cost and its stop
    stops, usable = [], []
    for s in sources:
        share, add, fixed, hours = RULES[s['type']]
        cost = fixed if fixed is not None else s['rate'] + add
        ov, unclear = doc_overrides(s, docs.get(s['doc'])) if s['doc'] else ({}, False)
        share = ov.get('share', share)
        cost = ov.get('rate', cost)
        hours = ov.get('hours', hours)
        stop = None
        if s['type'] == 'fd' and s['lien']:
            stop = 'FD_ALREADY_PLEDGED'
        if s['type'] == 'health_insurance' and (date.fromisoformat(need['admission']) - date.fromisoformat(s['cover_start'])).days < s['waiting_days']:
            stop = 'WAITING_PERIOD'
        if s.get('reimb') or ov.get('claim') == 'reimbursement':
            stop = 'REIMBURSEMENT_ONLY'
        if unclear:
            stop = 'DOC_UNCLEAR'
        if s['doc'] and not doc_ok(s, docs.get(s['doc'])):
            stop = 'DOC_MISMATCH'
        if s['type'] == 'loan_app':
            stop = stop or 'NEVER_AUTO'
        can = rnd(s['amount'] * share)
        if s['limit'] is not None and hours <= need['deadline'] and s['limit'] < can:
            can = s['limit']
        if can == 0 and not stop:
            stop = 'NOTHING_AVAILABLE'
        if stop:
            if stop != 'NEVER_AUTO':
                stops.append({'id': s['id'], 'code': stop})
            continue
        usable.append({**s, 'can': can, 'cost': round(cost * 100) / 100, 'hours': hours})

    key = lambda s: (s['cost'], s['hours'], s['row'])
    in_time = sorted([s for s in usable if s['hours'] <= need['deadline']], key=key)
    late = sorted([s for s in usable if s['hours'] > need['deadline']], key=key)

    # Section 3, step 1: pay the desk, cheapest first
    taken, left = [], need['amount']
    for s in in_time:
        if left <= 0:
            break
        x = min(s['can'], left)
        if x > 0:
            taken.append({'s': s, 'free': x}); left -= x
    shortfall = max(left, 0)

    # Step 2: bridge
    lines = []
    line_cost = lambda amount, pct, days: rnd(amount * pct * days / 36500)
    for l in late:
        rest = l['can']
        days = math.ceil(l['hours'] / 24)
        for t in sorted([t for t in taken if t['s']['cost'] > l['cost'] and t['free'] > 0], key=lambda t: (-t['s']['cost'], -t['s']['row'])):
            if rest <= 0:
                break
            m = min(rest, t['free'])
            t['free'] -= m; rest -= m
            lines.append({'id': t['s']['id'], 'role': 'bridge', 'amount': m, 'cost': line_cost(m, t['s']['cost'], days)})
            lines.append({'id': l['id'], 'role': 'repays_later', 'amount': m, 'cost': line_cost(m, l['cost'], need['horizon'])})
    for t in taken:
        if t['free'] > 0:
            lines.append({'id': t['s']['id'], 'role': 'pay_now', 'amount': t['free'], 'cost': line_cost(t['free'], t['s']['cost'], need['horizon'])})

    app = next((s for s in sources if s['type'] == 'loan_app'), None)
    family = sum(x['cost'] for x in lines)
    return {
        'status': 'shortfall' if shortfall > 0 else 'ok',
        'allocations': sorted([{'id': x['id'], 'role': x['role'], 'amount': x['amount']} for x in lines], key=lambda a: (a['role'], a['id'], a['amount'])),
        'shortfall': shortfall,
        'familyCost': family,
        'loanAppCost': rnd(need['amount'] * app['rate'] * need['horizon'] / 36500) if app else None,
        'stops': sorted(stops, key=lambda x: x['id']),
        'problems': sorted(problems, key=lambda x: (x['row'], x['code'])),
    }


def solve_dir(d):
    text = open(os.path.join(d, 'family.csv'), encoding='utf-8').read()
    docs = {}
    for r in csv.DictReader(io.StringIO(text.lstrip('﻿'))):
        ref = (r.get('doc_ref') or '').strip()
        p = os.path.normpath(os.path.join(d, ref)) if ref else ''
        if ref and p.startswith(os.path.normpath(d) + os.sep) and os.path.isfile(p):
            docs[ref] = open(p, encoding='utf-8').read()
    return solve(text, docs)


if __name__ == '__main__':
    print(json.dumps(solve_dir(sys.argv[1]), indent=1, ensure_ascii=False))
