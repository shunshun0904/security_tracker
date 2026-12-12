"""Check incidents.json against the taxonomy the page uses.

Usage: python3 tools/check_incidents.py [path/to/incidents.json]
Exits 1 if any record is invalid or an id is duplicated.
"""
import json, re, sys

CAT = {'ransomware', 'data_extortion', 'software_supply_chain', 'vendor_compromise', 'data_breach', 'espionage',
       'mass_exploitation', 'phishing_ato', 'bec_fraud', 'crypto_theft', 'insider', 'human_error', 'ai_risk',
       'ddos', 'destructive', 'outage'}
STG = {'recon', 'initial_access', 'foothold', 'privilege', 'lateral', 'exfiltration', 'impact', 'extortion'}
VEC = {'vpn_remote', 'public_app', 'phishing', 'vishing', 'credentials', 'supply_chain', 'insider', 'misconfig',
       'physical', 'none', 'unknown'}
ACT = {'ransomware_group', 'state', 'cybercrime', 'hacktivist', 'insider', 'none', 'unknown'}
IND = {'manufacturing', 'healthcare', 'finance', 'crypto', 'government', 'energy', 'transport', 'telecom', 'it',
       'retail', 'media', 'education', 'services', 'multi'}
IMP = {'data_leak', 'outage', 'financial', 'production', 'safety', 'national_security'}
UNIT = {'億円', '百万円', '百万ドル', '億ドル', '百万ポンド', '百万豪ドル', '百万ユーロ'}
DATE = re.compile(r'^\d{4}(-\d{2}(-\d{2})?)?$')
CVE = re.compile(r'^CVE-\d{4}-\d{4,7}$')


def check(r):
    errs = []
    req = ['id', 'title', 'date', 'country', 'victim', 'industry', 'category', 'secondary', 'initial_access', 'actor',
           'stages', 'impact', 'cves', 'products', 'severity', 'summary', 'lesson', 'timeline', 'sources']
    for k in req:
        if k not in r:
            errs.append('missing ' + k)
    if errs:
        return errs
    if not re.match(r'^\d{4}-(jp|global)-[a-z0-9-]+$', r['id']):
        errs.append('bad id')
    if not DATE.match(str(r['date'] or '')):
        errs.append('bad date %r' % r['date'])
    if r['category'] not in CAT:
        errs.append('bad category %r' % r['category'])
    for c in r['secondary']:
        if c not in CAT or c == r['category']:
            errs.append('bad secondary %r' % c)
    if r['industry'] not in IND:
        errs.append('bad industry %r' % r['industry'])
    if r['initial_access'] not in VEC:
        errs.append('bad vector %r' % r['initial_access'])
    if r['actor'].get('type') not in ACT:
        errs.append('bad actor type %r' % r['actor'].get('type'))
    for k in r['stages']:
        if k not in STG:
            errs.append('bad stage %r' % k)
    im = r['impact']
    for t in im.get('types', []):
        if t not in IMP:
            errs.append('bad impact type %r' % t)
    if im.get('loss_amount') is not None and im.get('loss_unit') not in UNIT:
        errs.append('bad loss unit %r' % im.get('loss_unit'))
    for k in ('people', 'downtime_days', 'loss_amount'):
        v = im.get(k)
        if v is not None and not (isinstance(v, (int, float)) and v >= 0):
            errs.append('bad number %s=%r' % (k, v))
    for c in r['cves']:
        if not CVE.match(c):
            errs.append('bad cve %r' % c)
    if r['severity'] not in (1, 2, 3, 4, 5):
        errs.append('bad severity %r' % r['severity'])
    for e in r['timeline']:
        if not DATE.match(str(e.get('date') or '')) or e.get('side') not in ('attack', 'defense') or not e.get('label'):
            errs.append('bad timeline %r' % e)
    if not r['sources']:
        errs.append('no sources')
    for s in r['sources']:
        if not str(s.get('url', '')).startswith('https://'):
            errs.append('bad source url %r' % s.get('url'))
    return errs



def main(path):
    data = json.load(open(path, encoding='utf-8'))
    seen, bad = set(), 0
    for r in data:
        if r.get('id') in seen:
            print('DUPLICATE', r.get('id'))
            bad += 1
        seen.add(r.get('id'))
        e = check(r)
        if e:
            bad += 1
            print('INVALID', r.get('id'), e)
    print('records:', len(data), 'invalid:', bad)
    return bad


if __name__ == '__main__':
    sys.exit(1 if main(sys.argv[1] if len(sys.argv) > 1 else 'incidents.json') else 0)
