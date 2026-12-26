"""PLATEAU（国土交通省の3D都市モデル）から、東京23区の建物1棟ずつの足元の形と高さを取り出す。

使い方: python tools/tokyo_buildings.py --work DIR
  1. 公開カタログから23区の建築物モデル（LOD1）を調べ、DIR/lod1/ に保存する（約12GB）
  2. 1棟ずつ、屋根の外形・地面の高さ・建物の高さ・用途を読み取り、DIR/bldg_<区コード>.npz に書き出す
必要なもの: DracoPy, numpy, pyproj
座標は平面直角座標系第9系（EPSG:6677）。東京駅を原点とし、x=東、z=南（メートル）。
"""
import argparse, concurrent.futures as cf, glob, json, os, pathlib, struct, time, urllib.parse, urllib.request
import numpy as np

CATALOG = 'https://api.plateauview.mlit.go.jp/datacatalog/plateau-datasets'
ORIGIN = (139.767125, 35.681236)   # 東京駅
GEOID = 36.7                       # 東京付近の「楕円体高 − 標高」（m）


def get(url, path, tries=4):
    if path.exists() and path.stat().st_size:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    for k in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                part = path.with_name(path.name + '.part'); part.write_bytes(r.read()); part.replace(path); return
        except OSError:
            if k == tries - 1: raise
            time.sleep(2 ** k)


def uris(node):
    c = node.get('content') or {}
    if u := c.get('uri') or c.get('url'): yield u
    for k in node.get('children', []): yield from uris(k)


def download(work):
    cat = work / 'catalog.json'; get(CATALOG, cat); jobs = []
    for d in json.loads(cat.read_text())['datasets']:
        if d['pref_code'] == '13' and d['type_en'] == 'bldg' and d['city'].endswith('区') and d['lod'] == '1' and d['year'] == 2025:
            t = work / 'lod1' / d['city_code'] / 'tileset.json'; get(d['url'], t)
            jobs += [(urllib.parse.urljoin(d['url'], u), t.parent / u) for u in uris(json.loads(t.read_text())['root'])]
    with cf.ThreadPoolExecutor(8) as ex: list(ex.map(lambda j: get(*j), jobs))
    return len(jobs)


def table(j, view):
    """EXT_structural_metadata の表から、文字列の列を取り出す"""
    t = j['extensions']['EXT_structural_metadata']['propertyTables'][0]; n = t['count']; ty = {'UINT8': 'u1', 'UINT16': '<u2', 'UINT32': '<u4', 'UINT64': '<u8'}
    def col(k):
        if k not in t['properties']: return [None] * n
        q = t['properties'][k]; o = np.frombuffer(view(q['stringOffsets']), ty[q.get('stringOffsetType', 'UINT32')]); v = view(q['values']); r = [v[o[i]:o[i + 1]].decode() for i in range(n)]
        return [None if x == '\uffff' else x for x in r]
    return n, {k: col(k) for k in ('gml_id', 'bldg:usage', 'bldg:address', 'gml:name')}


def tile(path):
    """b3dm / glb 1枚 → [(id, 用途, 住所, 名前, 地面, 高さ, 外形)]"""
    import DracoPy
    b = open(path, 'rb').read(); bt = None
    if b[:4] == b'b3dm':
        fj, fb, bj, bb = struct.unpack('<4I', b[12:28]); o = 28; n = json.loads(b[o:o + fj])['BATCH_LENGTH']; o += fj + fb; bt = json.loads(b[o:o + bj]); b = b[o + bj + bb:]
    jl, = struct.unpack('<I', b[12:16]); j = json.loads(b[20:20 + jl]); bn = b[28 + jl:]; view = lambda k: (lambda v: bn[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']])(j['bufferViews'][k])
    if bt is None: n, bt = table(j, view)
    if n == 0: return []
    rtc = j.get('extensions', {}).get('CESIUM_RTC', {}).get('center'); tr = j['nodes'][0].get('translation', [0, 0, 0]); c = np.array(rtc if rtc else [tr[0], -tr[2], tr[1]]); out = []
    for pr in (p for m in j['meshes'] for p in m['primitives']):
        e = pr['extensions']['KHR_draco_mesh_compression']; m = DracoPy.decode(view(e['bufferView'])); P = np.asarray(m.points, float); F = np.asarray(m.faces); fid = e['attributes'].get('_BATCHID', e['attributes'].get('_FEATURE_ID_0'))
        bid = next(np.asarray(a['data']).ravel() for a in m.attributes if a['unique_id'] == fid).astype(int)
        E, N, h = PROJ.transform(P[:, 0] + c[0], -P[:, 2] + c[1], P[:, 1] + c[2]); x = E - E0; z = N0 - N; h = h - GEOID
        top = np.full(n, -1e9); np.maximum.at(top, bid, h); bot = np.full(n, 1e9); np.minimum.at(bot, bid, h)
        up = F[(h[F] > top[bid[F[:, 0]], None] - 0.05).all(1)]                                    # 屋根の三角形
        a, d1, d2 = (np.stack([x[up[:, k]], z[up[:, k]]], 1) for k in range(3)); cr = (d1 - a)[:, 0] * (d2 - a)[:, 1] - (d1 - a)[:, 1] * (d2 - a)[:, 0]
        up = up[np.abs(cr) > 1e-4]; cr = cr[np.abs(cr) > 1e-4]; up[cr < 0] = up[cr < 0][:, ::-1]
        key = np.stack([bid, np.round(x * 50).astype(int), np.round(z * 50).astype(int)], 1); _, first, vid = np.unique(key, axis=0, return_index=True, return_inverse=True); vid = vid.ravel()
        ed = np.concatenate([vid[up[:, [0, 1]]], vid[up[:, [1, 2]]], vid[up[:, [2, 0]]]]); M = len(first); code = ed[:, 0].astype(np.int64) * M + ed[:, 1]
        ed = ed[~np.isin(code, ed[:, 1].astype(np.int64) * M + ed[:, 0])]; nxt = {}
        for p, q in ed.tolist(): nxt.setdefault(p, []).append(q)
        loops = {}
        while nxt:
            s0 = next(iter(nxt)); L = [s0]; q = s0
            while q in nxt:
                r = nxt[q].pop()
                if not nxt[q]: del nxt[q]
                if r == s0: break
                L.append(r); q = r
            if len(L) > 2:
                f = first[L]; pts = np.stack([x[f], z[f]], 1); ar = abs(np.sum(pts[:, 0] * np.roll(pts[:, 1], -1) - np.roll(pts[:, 0], -1) * pts[:, 1])) / 2; k = int(bid[f[0]])
                if ar > loops.get(k, (0,))[0]: loops[k] = (ar, pts)
        use = bt.get('bldg:usage') or [None] * n; adr = bt.get('bldg:address') or [None] * n; nm = bt.get('gml:name') or [None] * n
        out += [(bt['gml_id'][k], use[k], adr[k], nm[k], float(bot[k]), float(top[k] - bot[k]), pts) for k, (ar, pts) in loops.items()]
    return out


def slim(P, tol=0.35):
    """ほぼ一直線上の頂点を落とす"""
    P = list(map(tuple, P)); again = True
    while again and len(P) > 4:
        again = False; k = 0
        while k < len(P) and len(P) > 4:
            a, b, c = P[k - 1], P[k], P[(k + 1) % len(P)]; dx, dz = c[0] - a[0], c[1] - a[1]; L = (dx * dx + dz * dz) ** .5
            if L < 1e-6 or abs(dx * (b[1] - a[1]) - dz * (b[0] - a[0])) / L < tol: P.pop(k); again = True
            else: k += 1
    return P


def setup():
    global PROJ, E0, N0
    from pyproj import Transformer
    PROJ = Transformer.from_pipeline('+proj=pipeline +step +inv +proj=cart +ellps=GRS80 +step +proj=tmerc +lat_0=36 +lon_0=139.833333333333 +k=0.9999 +x_0=0 +y_0=0 +ellps=GRS80')
    E0, N0 = Transformer.from_pipeline('+proj=pipeline +step +proj=unitconvert +xy_in=deg +xy_out=rad +step +proj=tmerc +lat_0=36 +lon_0=139.833333333333 +k=0.9999 +x_0=0 +y_0=0 +ellps=GRS80').transform(*ORIGIN)


def ward(args):
    work, code = args; setup(); seen = {}
    fs = [f for f in glob.glob(f'{work}/lod1/{code}/**/*', recursive=True) if f.endswith(('.b3dm', '.glb'))]
    for f in sorted(fs, key=lambda f: (len(f.split('/')[-3]), f)):   # 細かい段のタイルをあとに読み、上書きする
        for r in tile(f): seen[r[0]] = r
    R = list(seen.values()); polys = [slim(r[6]) for r in R]; us = sorted({r[1] or '' for r in R}); ad = sorted({r[2] or '' for r in R})
    np.savez_compressed(f'{work}/bldg_{code}.npz', n=np.array([len(p) for p in polys], np.uint16), xz=np.array([v for p in polys for v in p], np.float32), base=np.array([r[4] for r in R], np.float32),
                        h=np.array([r[5] for r in R], np.float32), use=np.array([us.index(r[1] or '') for r in R], np.uint8), uses=np.array(us), adr=np.array([ad.index(r[2] or '') for r in R], np.uint16), adrs=np.array(ad),
                        name=np.array([r[3] or '' for r in R]), id=np.array([r[0] for r in R]))
    return code, len(R)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--work', type=pathlib.Path, required=True); ap.add_argument('--jobs', type=int, default=os.cpu_count()); ap.add_argument('--only', default=''); a = ap.parse_args()
    if not a.only: print(download(a.work), '枚')
    codes = a.only.split(',') if a.only else sorted(p.name for p in (a.work / 'lod1').iterdir())
    with cf.ProcessPoolExecutor(a.jobs) as ex:
        for code, n in ex.map(ward, [(str(a.work), c) for c in codes]): print(code, n, '棟', flush=True)
