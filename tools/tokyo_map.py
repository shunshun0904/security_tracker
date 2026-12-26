"""東京23区の鉄道・駅・区境・道路・水面・標高を1つの座標にそろえ、DIR/map.json に書き出す。

使い方: python tools/tokyo_map.py --work DIR
出典: 国土数値情報（鉄道 N02-24・行政区域 N03-2025・駅別乗降客数 S12-25、いずれも CC BY 4.0）、
      国土地理院 ベクトルタイル（道路・水面）と標高タイル（10mメッシュ）
座標: 東京駅を原点、x=東、z=南（メートル）。高さは標高。
必要なもの: numpy, pyproj, shapely, mapbox-vector-tile, pillow
"""
import argparse, collections, concurrent.futures as cf, io, json, math, pathlib, re, urllib.error, urllib.request, zipfile
import numpy as np
from pyproj import Transformer
import shapely
from shapely import geometry as sg, ops, make_valid

KSJ = 'https://nlftp.mlit.go.jp/ksj/gml/data/'
FILES = {'rail': ('N02/N02-24/N02-24_GML.zip', r'UTF-8/N02-24_RailroadSection\.geojson$'), 'station': ('N02/N02-24/N02-24_GML.zip', r'UTF-8/N02-24_Station\.geojson$'),
         'ward': ('N03/N03-2025/N03-20250101_13_GML.zip', r'\.geojson$'), 'riders': ('S12/S12-25/S12-25_GML.zip', r'UTF-8/.*\.geojson$')}
GSI = 'https://cyberjapandata.gsi.go.jp/xyz/'
ORIGIN = (139.767125, 35.681236)
TM = '+proj=pipeline +step +proj=unitconvert +xy_in=deg +xy_out=rad +step +proj=tmerc +lat_0=36 +lon_0=139.833333333333 +k=0.9999 +x_0=0 +y_0=0 +ellps=GRS80'
FWD = Transformer.from_pipeline(TM); E0, N0 = FWD.transform(*ORIGIN)
BOX = (-19400, -16100, 14600, 18500)   # x0, z0, x1, z1
STEP = 100                             # 標高の格子（m）


def xz(lon, lat): e, n = FWD.transform(np.asarray(lon, float), np.asarray(lat, float)); return e - E0, N0 - n
def place(g): return shapely.transform(shapely.force_2d(sg.shape(g)), lambda A: np.stack(xz(A[:, 0], A[:, 1]), 1))
def lonlat(x, z): return FWD.transform(np.asarray(x, float) + E0, N0 - np.asarray(z, float), direction='INVERSE')


def fetch(work, url):
    p = work / 'src' / url.replace(GSI, 'gsi/').replace(KSJ, 'ksj/')
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        try:
            with urllib.request.urlopen(url, timeout=60) as r: b = r.read()
        except urllib.error.HTTPError as e:
            if e.code != 404: raise
            b = b''
        p.write_bytes(b)
    return p.read_bytes()


def ksj(work, key):
    path, pat = FILES[key]; z = zipfile.ZipFile(io.BytesIO(fetch(work, KSJ + path))); n = next(n for n in z.namelist() if re.search(pat, n.replace('\\', '/')))
    return json.loads(z.read(n).decode('utf-8'))['features']


def tiles(z):
    P = [lonlat(BOX[i], BOX[j]) for i, j in ((0, 1), (2, 3), (0, 3), (2, 1))]; X = [(float(p[0]) + 180) / 360 * 2 ** z for p in P]; Y = [(1 - math.asinh(math.tan(math.radians(float(p[1])))) / math.pi) / 2 * 2 ** z for p in P]
    return [(z, x, y) for x in range(int(min(X)), int(max(X)) + 1) for y in range(int(min(Y)), int(max(Y)) + 1)]


def dem(work):
    from PIL import Image
    T = tiles(14); xs = sorted({t[1] for t in T}); ys = sorted({t[2] for t in T}); A = np.zeros((len(ys) * 256, len(xs) * 256), np.float32)
    with cf.ThreadPoolExecutor(6) as ex:
        for (z, x, y), b in zip(T, ex.map(lambda t: fetch(work, f'{GSI}dem_png/{t[0]}/{t[1]}/{t[2]}.png'), T)):
            if not b: continue
            p = np.asarray(Image.open(io.BytesIO(b)).convert('RGB')).astype(np.int64); v = p[..., 0] * 65536 + p[..., 1] * 256 + p[..., 2]; v = np.where(v == 2 ** 23, 0, np.where(v > 2 ** 23, v - 2 ** 24, v)) * 0.01
            r, c = ys.index(y) * 256, xs.index(x) * 256; A[r:r + 256, c:c + 256] = v
    n = 2 ** 14 * 256; ox, oy = xs[0] * 256, ys[0] * 256
    def sample(x, z):
        x, z = np.atleast_1d(x), np.atleast_1d(z); lo, la = lonlat(x, z); px = (lo + 180) / 360 * n - ox - .5; py = (1 - np.arcsinh(np.tan(np.radians(la))) / np.pi) / 2 * n - oy - .5
        i = np.clip(px.astype(int), 0, A.shape[1] - 2); j = np.clip(py.astype(int), 0, A.shape[0] - 2); u = np.clip(px - i, 0, 1); w = np.clip(py - j, 0, 1)
        return (A[j, i] * (1 - u) + A[j, i + 1] * u) * (1 - w) + (A[j + 1, i] * (1 - u) + A[j + 1, i + 1] * u) * w
    return sample


def vector(work, z, layers):
    import mapbox_vector_tile as mvt
    T = tiles(z); out = collections.defaultdict(list); n = 2 ** z
    with cf.ThreadPoolExecutor(6) as ex: B = list(ex.map(lambda t: fetch(work, f'{GSI}experimental_bvmap/{t[0]}/{t[1]}/{t[2]}.pbf'), T))
    for (_, tx, ty), b in zip(T, B):
        if not b: continue
        d = mvt.decode(b, default_options={'y_coord_down': True})
        for L in layers:
            for f in d.get(L, {}).get('features', []):
                ext = d[L]['extent']
                conv = lambda A: np.stack(xz((tx + A[:, 0] / ext) / n * 360 - 180, np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (ty + A[:, 1] / ext) / n))))), 1)
                g = sg.shape(f['geometry'])
                if not g.is_empty: out[L].append((f['properties'], shapely.transform(g, conv)))
    return out


def lines(g): return [l for l in (g.geoms if hasattr(g, 'geoms') else [g]) if l.geom_type == 'LineString' and l.length > 1]
def polys(g): return [p for p in (g.geoms if hasattr(g, 'geoms') else [g]) if p.geom_type == 'Polygon']
def flat(c): return [int(round(v)) for p in c for v in p[:2]]
def merge(L):
    m = ops.linemerge(ops.unary_union(L)) if L else None; return lines(m) if m is not None and not m.is_empty else []


def main(work):
    box = sg.box(*BOX); H = dem(work); out = {'box': BOX, 'step': STEP}
    gx = np.arange(BOX[0], BOX[2] + 1, STEP); gz = np.arange(BOX[1], BOX[3] + 1, STEP); G = H(*np.meshgrid(gx, gz)); out['grid'] = [len(gx), len(gz)]; out['ground'] = np.clip(np.round((G + 5) * 4), 0, 255).astype(int).ravel().tolist(); print('標高', G.min(), G.max())

    W = collections.defaultdict(list)
    for f in ksj(work, 'ward'):
        p = f['properties']; code = p['N03_007'] or ''
        if '13101' <= code <= '13229': W[code, p['N03_004'] or p['N03_005']].append(place(f['geometry']))
    wards = []
    for (code, name), P in sorted(W.items()):
        u = ops.unary_union([make_valid(p) for p in P]); big = max(polys(u), key=lambda p: p.area); c = big.representative_point() if not big.contains(big.centroid) else big.centroid
        wards.append(dict(code=code, name=name, c=[round(c.x), round(c.y)], y=round(float(H(c.x, c.y)[0]), 1), area=round(u.area / 1e6, 2), rings=[flat(q.simplify(9).exterior.coords) for q in polys(u) if q.area > 2e4]))
    out['wards'] = wards; print('区市', len(wards))

    R = collections.defaultdict(list)
    for f in ksj(work, 'rail'):
        p = f['properties']; g = place(f['geometry'])
        if g.intersects(box): R[p['N02_004'], p['N02_003'], p['N02_002']] += lines(g.intersection(box))
    metro = lambda op, ln: op == '東京地下鉄' or (op == '東京都' and '号線' in ln) or op == '東京臨海高速鉄道' or op == '埼玉高速鉄道'
    out['rails'] = [dict(op=o, line=l, sub=int(metro(o, l)), p=[flat(q.simplify(3).coords) for q in merge(L)]) for (o, l, _), L in sorted(R.items())]; print('路線', len(out['rails']), sum(len(r['p']) for r in out['rails']))

    S = {}
    for f in ksj(work, 'riders'):
        p = f['properties']; c = sg.shape(f['geometry']).centroid; x, z = map(float, xz(c.x, c.y)); 
        if not (BOX[0] < x < BOX[2] and BOX[1] < z < BOX[3]): continue
        s = S.setdefault(p['S12_001g'], dict(name=p['S12_001'], n=0, xs=[], zs=[])); s['xs'].append(x); s['zs'].append(z)
        if p['S12_058'] == 1 and p['S12_061']: s['n'] += int(p['S12_061'])   # 2024年度。重複の行は数えない
    out['stations'] = [dict(name=s['name'], n=s['n'], p=[round(np.mean(s['xs'])), round(np.mean(s['zs']))]) for s in sorted(S.values(), key=lambda s: -s['n'])]; print('駅', len(S), [(s['name'], s['n']) for s in out['stations'][:5]])

    V = vector(work, 14, ['road', 'waterarea']); road = collections.defaultdict(list)
    for p, g in V['road']:
        if p.get('ftCode') not in (2701, 2703, 2704): continue
        w, cat = p.get('rnkWidth', 0), p.get('rdCtg'); k = 3 if p.get('motorway') == 1 or cat == 3 else 2 if cat == 0 or w == 4 else 1 if cat == 1 or w == 3 else 0
        road[k] += lines(g)
    out['roads'] = {str(k): [flat(q.simplify(2.5).coords) for q in merge(L) if q.length > 25] for k, L in sorted(road.items()) if k}
    print('道路', {k: (len(v), sum(len(q) for q in v) // 2) for k, v in out['roads'].items()}); small = merge(road[0]); out['lanes'] = [flat(q.simplify(2).coords) for q in small if q.length > 20]; print('細い道', len(out['lanes']))
    wa = ops.unary_union([make_valid(g).buffer(.6) for _, g in V['waterarea']]).buffer(-.6).intersection(box)
    out['water'] = [[flat(q.exterior.coords)] + [flat(h.coords) for h in q.interiors if sg.Polygon(h).area > 900] for q in polys(wa.simplify(3)) if q.area > 1500]; print('水面', len(out['water']), sum(len(r) for q in out['water'] for r in q) // 2)
    (work / 'map.json').write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':'))); print((work / 'map.json').stat().st_size // 1024, 'KB')


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--work', type=pathlib.Path, required=True); main(ap.parse_args().work)
