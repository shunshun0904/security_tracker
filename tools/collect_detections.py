"""攻撃に使われたと公に報告されているIPのうち、東京都内と推定されるものを抜き出す。

使い方:
  python tools/collect_detections.py find   --lists DIR --geo DIR [--fetch] [--to 呼びかけ]   → tokyo/data/detections.json, listed.json
    --fetch を付けると、下の SOURCES の一覧を DIR に取り直す。付けなければ、保存済みの一覧だけを使う。
    detections.json は都内のIP。listed.json は世界全体のIPで、ページが部署のログと照合するときに使う。
  python tools/collect_detections.py ranges --geo DIR                         → tokyo/data/ranges.json
    都内に割り当てられたIPの範囲と、回線の事業者の表。ページがログのIPを調べるときに使う。
  python tools/collect_detections.py sample                                   → tokyo/data/sample.json
    説明用のIP（203.0.113.0/24 など）だけで作った見本。detections.json がないとき、ページはこれを使う。
  --geo には npm の @ip-location-db/dbip-city-mmdb と @ip-location-db/asn-mmdb の *.mmdb を置く。

守っていること:
  - 相手のIPには接続しない。名前引きも、応答の確認も、開いている口の調査もしない。公開された一覧を読むだけ。
  - 所在地は回線の割り当てからの推定で、分かるのは区市くらいまで。建物や持ち主は分からない。
  - detections.json と listed.json にはIPがそのまま入る。公開のリポジトリには入れない（.gitignore で外してある）。
必要なもの: maxminddb, pyproj
"""
import argparse, base64, bisect, collections, datetime as dt, ipaddress, json, pathlib, random, re, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'tokyo' / 'data'
JST = dt.timezone(dt.timedelta(hours=9))
FRESH = dt.timedelta(hours=24)   # リストの取得前、この時間のうちに観測されたものを「新しい」とみなす
NAMELESS = '名前の分からない事業者'   # 事業者の番号だけが、DataPlane.org の記録から分かるもの
ROUGH = 1_000_000   # 同じ座標にこれより多くのアドレスが登録されていたら、事業者の代表地点とみなし、区は不明として扱う

# 攻撃の種類。番号はビットの位置
KINDS = [
    ('ssh', 'SSHへの攻撃'), ('mail', 'メール送信への攻撃'), ('imap', 'メール受信への攻撃'), ('web', 'Webサーバーへの攻撃'), ('login', 'Webログインの総当たり'),
    ('ftp', 'FTPへの攻撃'), ('sip', 'IP電話への攻撃'), ('bot', '不正な自動投稿・ボット'), ('c2', 'マルウェアの指令サーバー'), ('remote', 'Telnet・VNCへの侵入の試み'), ('scan', '不審な通信（種類の記載なし）'), ('strong', '長期間の大量攻撃'),
]
KEY = [k for k, _ in KINDS]
B, D = 'https://lists.blocklist.de/lists/', 'https://dataplane.org/signals/'
# 一覧を出している組織ごとにまとめる。同じ組織の一覧が重なっても「2つのリストが一致した」とは数えない
SOURCES = [
    dict(id='blocklist', name='blocklist.de', site='https://www.blocklist.de/', about='世界の利用者が送った、過去48時間の攻撃の報告',
         files=[(B + f + '.txt', k) for f, k in (('ssh', 'ssh'), ('mail', 'mail'), ('imap', 'imap'), ('apache', 'web'), ('bruteforcelogin', 'login'), ('ftp', 'ftp'), ('sip', 'sip'), ('bots', 'bot'), ('strongips', 'strong'), ('all', None))]),
    dict(id='dataplane', name='DataPlane.org', site='https://dataplane.org/', about='世界300か所以上の観測機器に届いた、不審な接続の記録', terms='非商用の利用に限られ、許可のない再配布はできません',
         files=[(D + f + '.txt', k) for f, k in (('sshpwauth', 'ssh'), ('telnetlogin', 'remote'), ('vncrfb', 'remote'), ('sipregistration', 'sip'), ('sipinvitation', 'sip'), ('sipquery', 'sip'))]),
    dict(id='cins', name='CINS Army', site='https://cinsscore.com/', about='Sentinel IPS の監視網での評判がとても悪く、ほかではまだ悪いと認定されていないIP', files=[('https://cinsscore.com/list/ci-badguys.txt', 'scan')]),
    dict(id='feodo', name='Feodo Tracker', site='https://feodotracker.abuse.ch/', about='Emotet や QakBot など、5種類のマルウェアの指令サーバー', empty='公式の説明では、摘発が進み、動いている指令サーバーがないため、空です',
         files=[('https://feodotracker.abuse.ch/downloads/ipblocklist.json', 'c2')]),
]


def ip(s):
    try: a = ipaddress.ip_address(s.strip().strip('"').strip('[]'))
    except ValueError: return None
    return str(a) if a.is_global else None


def parse(url, text):
    """一覧1つ → {IP: 補足}。補足は分かるときだけ（最後に観測した時刻、事業者の番号、初めて見つかった日、マルウェアの名前、ポート）"""
    out = {}
    if url.endswith('.json'):
        for r in json.loads(text or '[]'):
            if a := ip(str(r.get('ip_address', ''))): out[a] = {k: v for k, v in dict(first=str(r.get('first_seen') or '')[:10], last=str(r.get('last_online') or '')[:10], malware=r.get('malware'), port=r.get('port'), status=r.get('status')).items() if v}
    elif 'dataplane.org' in url:   # AS番号 | 事業者 | IP | 最後に観測した時刻（UTC） | 種類
        for l in text.splitlines():
            r = [x.strip() for x in l.split('|')]
            if not l.startswith('#') and len(r) > 4 and (a := ip(r[2])) and re.fullmatch(r'\d{4}-\d\d-\d\d \d\d:\d\d:\d\d', r[3]): out[a] = dict(seen=r[3].replace(' ', 'T') + 'Z', **({'asn': int(r[0])} if r[0].isdigit() else {}))
    else:
        for l in text.splitlines():
            l = l.split('#')[0].strip()
            if l and (a := ip(l)): out.setdefault(a, {})
    return out


name = lambda url: re.sub(r'[^A-Za-z0-9._-]+', '_', url.split('://')[1]).strip('_')


def fetch(folder):
    folder.mkdir(parents=True, exist_ok=True); log = {}
    for s in SOURCES:
        for url, _ in s['files']:
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (compatible; blocklist-reader)'}), timeout=60) as r: body = r.read()
                (folder / name(url)).write_bytes(body); log[url] = dict(at=dt.datetime.now(JST).isoformat(timespec='seconds'), bytes=len(body))
            except OSError as e: log[url] = dict(at=dt.datetime.now(JST).isoformat(timespec='seconds'), error=str(e))
            print(url, log[url])
    (folder / 'log.json').write_text(json.dumps(log, indent=1))


def merge(folder):
    """IPごとに、どの組織の・どの種類の一覧に載っているかをまとめる"""
    seen = collections.defaultdict(lambda: dict(src={}, kind=set(), note={})); info = []; log = json.loads((folder / 'log.json').read_text()) if (folder / 'log.json').exists() else {}
    for i, s in enumerate(SOURCES):
        got, at = set(), []
        for url, kind in s['files']:
            p = folder / name(url)
            if not p.exists() or 'error' in log.get(url, {}): continue
            for a, note in parse(url, p.read_text('utf-8', 'replace')).items():
                e = seen[a]; got.add(a); mine = e['src'].setdefault(i, set()); e['note'].update({k: v for k, v in note.items() if k not in ('seen', 'asn') or note['seen'] > e['note'].get('seen', '')})   # 時刻と番号は、いちばん新しい記録のもの
                if kind: mine.add(KEY.index(kind))
            at.append(log.get(url, {}).get('at') or dt.datetime.fromtimestamp(p.stat().st_mtime, JST).isoformat(timespec='seconds'))
        for a in got: seen[a]['kind'] |= (mine := seen[a]['src'][i] or {KEY.index('scan')}); seen[a]['src'][i] = mine   # 種類の記載がないものは「不審な通信」
        info.append(dict({k: s[k] for k in ('id', 'name', 'site', 'about', 'terms', 'empty') if k in s}, n=len(got), at=max(at) if at else None))
    return dict(seen), info


class Geo:
    """IP → 国・都道府県・市区・座標・回線の事業者（DB-IP City Lite、RouteViews・NRO・DB-IP の事業者表）"""
    def __init__(self, folder):
        import maxminddb
        f = lambda n: maxminddb.open_database(str(next(folder.rglob(n)))); self.city = {4: f('dbip-city-ipv4.mmdb'), 6: f('dbip-city-ipv6.mmdb')}; self.asn = {4: f('asn-ipv4.mmdb'), 6: f('asn-ipv6.mmdb')}

    def __call__(self, a): v = ipaddress.ip_address(a).version; return self.city[v].get(a) or {}, self.asn[v].get(a) or {}

    def tokyo(self):
        """都内に割り当てられたIPv4の範囲：[先頭, 数, 座標, 市区]"""
        return [(int(n.network_address), n.num_addresses, (round(v['latitude'], 4), round(v['longitude'], 4)), v.get('city')) for n, v in self.city[4] if v and v.get('state1') == 'Tokyo']

    def crowd(self, points):
        """同じ座標に、東京のIPv4アドレスがいくつ割り当てられているか。東京と日本の合計も返す"""
        n, jp = collections.Counter(), 0
        for a, v in self.city[4]:
            if not v or v.get('country_code') != 'JP': continue
            jp += a.num_addresses
            if v.get('state1') == 'Tokyo': n[(round(v['latitude'], 4), round(v['longitude'], 4))] += a.num_addresses
        return {p: n[p] for p in points}, sum(n.values()), jp


vague = lambda city: city in ('', None, 'Tokyo')   # 「東京」としか分からないもの


def ward_of():
    """緯度経度 → 区市の番号（tokyo/data/map.json の並び）"""
    from pyproj import Transformer
    m = json.loads((ROOT / 'tokyo/data/map.json').read_text()); x0, z0 = m['box'][:2]
    t = Transformer.from_pipeline('+proj=pipeline +step +proj=unitconvert +xy_in=deg +xy_out=rad +step +proj=tmerc +lat_0=36 +lon_0=139.833333333333 +k=0.9999 +x_0=0 +y_0=0 +ellps=GRS80'); e0, n0 = t.transform(139.767125, 35.681236); rings = []
    for w in m['wards']:
        b = base64.b64decode(w['rings']); v, x, k = [], 0, 0
        for c in b:
            x |= (c & 127) << k; k += 7
            if c < 128: v.append(x); x = k = 0
        p, out = 1, []
        for _ in range(v[0]):
            n = v[p]; p += 1; q, a, c = [], x0, z0
            for _ in range(n): a += v[p] >> 1 if v[p] % 2 == 0 else -((v[p] + 1) >> 1); c += v[p + 1] >> 1 if v[p + 1] % 2 == 0 else -((v[p + 1] + 1) >> 1); q.append((a, c)); p += 2
            out.append(q)
        rings.append(out)
    def inside(q, x, z): return sum((q[i][1] > z) != (q[i - 1][1] > z) and x < (q[i - 1][0] - q[i][0]) * (z - q[i][1]) / (q[i - 1][1] - q[i][1]) + q[i][0] for i in range(len(q))) % 2 == 1
    def find(lat, lon):
        e, n = t.transform(lon, lat); x, z = e - e0, n0 - n
        return next((i for i, w in enumerate(rings) if any(inside(q, x, z) for q in w)), -1)
    return find, [w['name'] for w in m['wards']]


stamp = lambda s: dt.datetime.fromisoformat(s.replace('Z', '+00:00')).timestamp()


def level(src, kind, seen=None, now=None):
    """確認の順番。同じ組織の一覧がいくつ重なっても、1つと数える
    2 要確認 = 3つ以上の組織が一致、2つの組織が一致して取得前24時間以内に観測、または指令サーバー
    1 注意 = 2つの組織が一致、1つの組織の中で2種類以上、または長期の大量攻撃
    0 保留 = 1つの組織の、1種類だけ"""
    if len(src) > 2 or KEY.index('c2') in kind or len(src) > 1 and seen and stamp(now) - stamp(seen) <= FRESH.total_seconds(): return 2
    return 1 if len(src) > 1 or len(kind) > 1 or KEY.index('strong') in kind else 0


order = lambda r: (-r['lv'], -(KEY.index('c2') in r['kind']), -len(r['src']), -stamp(r['note']['seen']) if r.get('note', {}).get('seen') else 0, -len(r['kind']), int(ipaddress.ip_address(r['ip'])))
GEO = dict(name='DB-IP City Lite', date='2026-06', url='https://db-ip.com', licence='CC BY 4.0')
ASN = dict(name='RouteViews、NRO、DB-IP の事業者表', date='2026-06', licence='CC BY 4.0')


def varint(vs):
    out = bytearray()
    for v in vs:
        while v > 127: out.append(v & 127 | 128); v >>= 7
        out.append(v)
    return base64.b64encode(bytes(out)).decode()


def sky(cells):
    """世界の分布。アドレスの上2桁（/16）ごとの件数だけにして、IPそのものは残さない"""
    out, last = [], 0
    for k in sorted(cells): out += [k - last, *cells[k]]; last = k
    return varint(out)


def catalog(seen):
    """世界全体の一覧。IPv4 は数の順に [前との差, 組織のビット, 種類のビット]"""
    bits = lambda s: sum(1 << i for i in s); v4, v6, last = [], [], 0
    for a in sorted(seen, key=lambda a: (ipaddress.ip_address(a).version, int(ipaddress.ip_address(a)))):
        n = ipaddress.ip_address(a); e = seen[a]
        if n.version == 4: v4 += [int(n) - last, bits(e['src']), bits(e['kind'])]; last = int(n)
        else: v6.append([a, bits(e['src']), bits(e['kind'])])
    return dict(n=len(v4) // 3, b64=varint(v4), v6=v6)


def build(seen, info, geo, find, names, now):
    jp = collections.Counter(); rows, pts, ops = [], {}, {}; cells = collections.defaultdict(lambda: [0, 0, 0])
    for a, e in seen.items():
        c, n = geo(a); v4 = ipaddress.ip_address(a).version == 4; cell = cells[int(ipaddress.ip_address(a)) >> 16] if v4 else [0, 0, 0]; cell[0] += 1
        if c.get('country_code') != 'JP': continue
        jp['jp'] += 1; cell[1] += 1
        if c.get('state1') != 'Tokyo': continue
        cell[2] += 1
        pt = (round(c['latitude'], 4), round(c['longitude'], 4)); w = -1 if vague(c.get('city')) else find(*pt)
        key = (pt, w); pts.setdefault(key, len(pts)); num = n.get('autonomous_system_number'); note = dict(e['note']); own = note.pop('asn', None)
        op = (num, n.get('autonomous_system_organization') or '不明') if num or not own else (own, NAMELESS); ops.setdefault(op, len(ops))
        if num and own and own != num: note['asn'] = own   # 表より新しい記録では、番号が違うもの
        rows.append(dict(ip=a, ward=w, pt=pts[key], op=ops[op], src=sorted(e['src']), by=[sorted(e['src'][i]) for i in sorted(e['src'])], kind=sorted(e['kind']), lv=level(e['src'], e['kind'], note.get('seen'), now), **({'note': note} if note else {})))
        for s in e['src']: jp[s] += 1
    crowd, total, japan = geo.crowd([k[0] for k in pts]); rows.sort(key=order)
    for i, s in enumerate(info): s['tokyo'] = jp[i]
    return dict(asOf=now, world=len(seen), jp=jp['jp'], tokyo=len(rows), sources=info, kinds=[[k, n] for k, n in KINDS], wards=names, operators=[list(o) for o in ops], total=total, japan=japan,
                points=[dict(lat=k[0][0], lon=k[0][1], ward=k[1], addresses=crowd[k[0]], rough=k[1] < 0 or crowd[k[0]] >= ROUGH) for k in pts], ips=rows, sky=sky(cells),
                geo=GEO, asn=ASN)


def ranges(geo, find, names):
    """都内のIPv4の範囲ごとに、区（分からなければ -1）と回線の事業者を付け、続きの範囲はまとめる"""
    T = geo.tokyo(); n = collections.Counter()
    for _, k, p, _ in T: n[p] += k
    ward = {p: -1 if n[p] >= ROUGH else find(*p) for p in n}; A = [(int(x.network_address), x.num_addresses, (v.get('autonomous_system_number'), v.get('autonomous_system_organization') or '不明')) for x, v in geo.asn[4] if v]; st = [a[0] for a in A]; B = []
    for s, k, p, city in T:
        w = -1 if vague(city) else ward[p]; e = s + k; i = max(0, bisect.bisect_right(st, s) - 1)
        while s < e:
            while i < len(A) and A[i][0] + A[i][1] <= s: i += 1
            inn = i < len(A) and A[i][0] <= s; q = min(e, A[i][0] + A[i][1]) if inn else min(e, A[i][0]) if i < len(A) else e; op = A[i][2] if inn else (None, '不明')
            if B and B[-1][1] == s and B[-1][2:] == [w, op]: B[-1][1] = q
            else: B.append([s, q, w, op])
            s = q
    ops = [o for o, _ in collections.Counter(b[3] for b in B).most_common()]; ix = {o: i for i, o in enumerate(ops)}; v, last = [], 0
    for s, e, w, op in B: v += [s - last, e - s, w + 1, ix[op]]; last = e
    return dict(n=len(B), wards=names, operators=[list(o) for o in ops], geo=GEO, asn=ASN, b64=varint(v))


SAMPLE = '2026-12-26T12:00:00+09:00'


def sample():
    """説明用のIPだけで作った見本。区・事業者・種類は乱数で、実在の何とも関係がない"""
    r = random.Random(126); find, names = ward_of(); ips = [f'{n}.{k}' for n in ('203.0.113', '198.51.100', '192.0.2') for k in range(1, 255)]; r.shuffle(ips); cells = collections.defaultdict(lambda: [0, 0, 0]); rows = []
    ops = [[64496 + i, f'見本の事業者{c}'] for i, c in enumerate('ABCDEFGHIJKL')]; W = [-1] * 60 + [0] * 5 + [2] * 6 + [3] * 6 + [1] * 3 + [8] * 3 + [12] * 5 + [15] * 2 + [11] * 2 + [10] * 2 + [14] * 2 + [6, 22, 18, 19]; pts = {}
    for a in ips[:236]:
        w = r.choice(W); k = {r.choices(range(12), (30, 14, 6, 14, 8, 3, 3, 7, .4, 4, 20, 2))[0]}; src = {2 if 10 in k else 3 if 8 in k else 1 if 9 in k else 0: k}
        if 0 in src and r.random() < .16: k.add(r.choice([0, 1, 3, 4]))
        if r.random() < .08: src = {0: {r.choice([1, 3, 4]), 0}, 1: {0}}
        k = set().union(*src.values()); pts.setdefault(w, len(pts)); rows.append(dict(ip=a, ward=w, pt=pts[w], op=min(11, int(r.expovariate(.4))), src=sorted(src), by=[sorted(src[i]) for i in sorted(src)], kind=sorted(k), lv=level(src, k, seen := f'2026-12-{25 if len(src) > 1 and r.random() < .7 else r.randrange(20, 25)}T{r.randrange(4, 24):02}:{r.randrange(60):02}:{r.randrange(60):02}Z' if 1 in src else None, SAMPLE), **({'note': dict(seen=seen)} if seen else {})))
    for _ in range(41000): cells[int(min(223, max(1, r.gauss(120, 62)))) * 256 + int(abs(r.gauss(0, 60)) + r.randrange(40)) % 256][0] += 1
    keys = r.sample(sorted(cells), 400)
    for i in range(612):
        c = cells[r.choice(keys)]; c[1] = min(c[0], c[1] + 1)
        if i < 236: c[2] = min(c[1], c[2] + 1)
    rows.sort(key=order); info = [dict({k: s[k] for k in ('id', 'name', 'site', 'about', 'terms', 'empty') if k in s}, n=n, tokyo=sum(i in q['src'] for q in rows), at=SAMPLE) for i, (s, n) in enumerate(zip(SOURCES, (26400, 9800, 15000, 12)))]
    return dict(sample=True, asOf=SAMPLE, world=41000, jp=612, tokyo=len(rows), sources=info, kinds=[[k, n] for k, n in KINDS], wards=names, operators=ops, total=166595620, japan=203143352,
                points=[dict(lat=0, lon=0, ward=w, addresses=5_000_000 if w < 0 else 900, rough=w < 0) for w in pts], ips=rows, sky=sky(cells), geo=GEO, asn=ASN)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('step', choices=['find', 'ranges', 'sample']); ap.add_argument('--lists', type=pathlib.Path); ap.add_argument('--geo', type=pathlib.Path); ap.add_argument('--fetch', action='store_true'); ap.add_argument('--to', help='報告の相手の呼び方。例: 隊長'); a = ap.parse_args()
    def put(n, d): p = OUT / n; p.write_text(json.dumps(d, ensure_ascii=False, separators=(',', ':'))); print(p, p.stat().st_size // 1024, 'KB')
    if a.step == 'sample': return put('sample.json', sample())
    find, names = ward_of()
    if a.step == 'ranges': return put('ranges.json', ranges(Geo(a.geo), find, names))
    if a.fetch: fetch(a.lists)
    seen, info = merge(a.lists); at = [s['at'] for s in info if s['at']]
    if not at: raise SystemExit('読める一覧がありません')
    d = build(seen, info, Geo(a.geo), find, names, max(at)); d |= {'to': a.to} if a.to else {}; put('detections.json', d); put('listed.json', dict(asOf=d['asOf'], sources=d['sources'], kinds=d['kinds'], **catalog(seen)))
    print('世界', d['world'], '日本', d['jp'], '東京', d['tokyo'], '要確認', sum(r['lv'] == 2 for r in d['ips'])); print('区ごと', collections.Counter('区は不明' if d['points'][r['pt']]['rough'] else names[r['ward']] for r in d['ips']).most_common(12)); print('種類', collections.Counter(KINDS[k][1] for r in d['ips'] for k in r['kind']).most_common()); print([(s['name'], s['n'], s['tokyo']) for s in info])


if __name__ == '__main__': main()
