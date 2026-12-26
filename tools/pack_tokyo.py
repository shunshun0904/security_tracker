"""東京のデータを、ページで読める大きさにまとめて tokyo/data/ に書き出す。

使い方: python tools/pack_tokyo.py --work DIR
先に tokyo_buildings.py と tokyo_map.py を動かしておく。DIR/lod2/<区コード>/ に建築物モデル LOD2、
DIR/ubld/<区コード>/ に地下街モデル LOD4 のタイルを置くと、高層ビルと地下街も書き出す。
- buildings.json : 建物の足元の形・地面の高さ・建物の高さ（1km四方ごと、大きい順）
- towers.json    : 高さ80m以上の建物の立体（LOD2 を約1m単位に間引いたもの）
- map.json       : 標高・区市の境・鉄道・駅・道路・水面
- under.json     : 地下街の形
数は可変長の整数で詰め、base64 の文字列にしている。長さの単位は 0.25m。
"""
import argparse, base64, collections, concurrent.futures as cf, glob, json, pathlib, struct
import numpy as np
import tokyo_buildings as tb

OUT = pathlib.Path(__file__).resolve().parent.parent / 'tokyo' / 'data'
Q, CELL, TALL = 0.25, 1000, 80
LANDMARK = {'東京スカイツリー', '東京都庁第一本庁舎', 'サンシャインシティ'}   # 名前を出すのは、位置の目印にするものだけ
UNDER = {'13101': '八重洲', '13104': '新宿', '13113': '渋谷', '13116': '池袋'}


def varint(a):
    """0以上の整数の列 → 7ビットずつの可変長"""
    a = np.asarray(a, np.int64).ravel(); out = np.zeros((len(a), 4), np.uint8); use = np.zeros((len(a), 4), bool)
    for k in range(4):
        rest = a >> (7 * (k + 1)); out[:, k] = (a >> (7 * k)) & 127; use[:, k] = True if k == 0 else (a >> (7 * k)) > 0; out[:, k] |= np.where(rest > 0, 128, 0).astype(np.uint8)
    assert (a >= 0).all() and (a < 2 ** 28).all(); return out[use].tobytes()


zig = lambda a: np.where(np.asarray(a, np.int64) < 0, -2 * np.asarray(a, np.int64) - 1, 2 * np.asarray(a, np.int64))
b64 = lambda b: base64.b64encode(b).decode()
dump = lambda n, o: ((OUT / n).write_text(json.dumps(o, ensure_ascii=False, separators=(',', ':'))), print(n, (OUT / n).stat().st_size // 1024, 'KB'))


def area(P): x, z = P[:, 0], P[:, 1]; return abs(np.dot(x, np.roll(z, -1)) - np.dot(z, np.roll(x, -1))) / 2


def keep(r, h, a):
    """中心ほど細かく、外側は大きな建物だけを残す"""
    return a > 28 if r < 3600 else (h > 9 or a > 95) if r < 5600 else (h > 11.5 or a > 190) if r < 9000 else (h > 14 or a > 420)


def buildings(work, codes, skip):
    cells = collections.defaultdict(list); total = kept = 0
    for w, code in enumerate(codes):
        d = np.load(work / f'bldg_{code}.npz'); o = np.concatenate([[0], np.cumsum(d['n'].astype(int))]); xz = d['xz'].astype(float); total += len(d['h'])
        for i, (h, base, gid) in enumerate(zip(d['h'].tolist(), d['base'].tolist(), d['id'].tolist() if 'id' in d else [''] * len(d['h']))):
            P = xz[o[i]:o[i + 1]]; a = area(P); c = P.mean(0); r = np.hypot(c[0] + 2000, c[1])
            if h < 2.5 or gid in skip or not keep(r, h, a): continue
            if r > 5600: P = np.array(tb.slim(P, 0.8))
            s = np.dot(P[:, 0], np.roll(P[:, 1], -1)) - np.dot(P[:, 1], np.roll(P[:, 0], -1))
            if s < 0: P = P[::-1]
            cx, cz = int(np.floor(c[0] / CELL)), int(np.floor(c[1] / CELL)); K = np.round((P - [(cx - .5) * CELL, (cz - .5) * CELL]) / Q).astype(int); K = K[np.any(K != np.roll(K, 1, 0), 1)]
            if len(K) < 3 or K.min() < 0: continue
            kept += 1; cells[cx, cz].append((max(h, .8 * a ** .5), w, base, h, K))
    out, idx, off = [], [], 0
    for (cx, cz), L in sorted(cells.items()):
        L.sort(key=lambda t: -t[0]); v = []
        for _, w, base, h, K in L:
            v += [len(K), w, int(round((base + 20) * 4)), int(round(h * 4)), K[0, 0], K[0, 1]]; D = zig(np.diff(K, axis=0)).ravel().tolist(); v += D
        b = varint(v); idx.append([cx, cz, len(L), off]); off += len(b); out.append(b)
    dump('buildings.json', dict(cell=CELL, q=Q, total=total, kept=kept, cells=idx, b64=b64(b''.join(out)))); print('建物', kept, '/', total, 'マス', len(cells)); return total


# ---- 立体（LOD2・LOD4）
def meshes(path):
    import DracoPy
    b = open(path, 'rb').read(); bt = None
    if b[:4] == b'b3dm':
        fj, fb, bj, bb = struct.unpack('<4I', b[12:28]); o = 28; n = json.loads(b[o:o + fj])['BATCH_LENGTH']; o += fj + fb; bt = json.loads(b[o:o + bj]); b = b[o + bj + bb:]
    jl, = struct.unpack('<I', b[12:16]); j = json.loads(b[20:20 + jl]); bn = b[28 + jl:]; view = lambda k: (lambda v: bn[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']])(j['bufferViews'][k])
    if bt is None: n, bt = tb.table(j, view)
    if n == 0: return
    rtc = j.get('extensions', {}).get('CESIUM_RTC', {}).get('center'); tr = j['nodes'][0].get('translation', [0, 0, 0]); c = np.array(rtc if rtc else [tr[0], -tr[2], tr[1]])
    for pr in (p for m in j['meshes'] for p in m['primitives']):
        e = pr['extensions']['KHR_draco_mesh_compression']; m = DracoPy.decode(view(e['bufferView'])); P = np.asarray(m.points, float); F = np.asarray(m.faces); fid = e['attributes'].get('_BATCHID', e['attributes'].get('_FEATURE_ID_0'))
        bid = next(np.asarray(a['data']).ravel() for a in m.attributes if a['unique_id'] == fid).astype(int)
        E, N, h = tb.PROJ.transform(P[:, 0] + c[0], -P[:, 2] + c[1], P[:, 1] + c[2]); yield bt, bid, np.stack([E - tb.E0, h - tb.GEOID, tb.N0 - N], 1), F


def weld(T, q, small):
    """格子に丸めて頂点をまとめ、つぶれた面と小さな飾りを落とす"""
    K = np.round(T.reshape(-1, 3) / q).astype(np.int64); V, inv = np.unique(K, axis=0, return_inverse=True); F = inv.reshape(-1, 3); F = F[(F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 2] != F[:, 0])]; p = np.arange(len(V))
    def root(a):
        while p[a] != a: p[a] = p[p[a]]; a = p[a]
        return a
    for a, b, c in F.tolist(): ra = root(a); p[root(b)] = ra; p[root(c)] = ra
    c = np.array([root(i) for i in range(len(V))]); ok = np.zeros(len(F), bool)
    for r in np.unique(c[F[:, 0]]):
        m = c[F[:, 0]] == r; e = V[F[m].ravel()] * q; d = e.max(0) - e.min(0); ok |= m & (max(d) > small)
    F = F[ok]; _, i = np.unique(np.sort(F, 1), axis=0, return_index=True); return V * q, F[np.sort(i)]


def edges(V, F, ang=25, least=2.0):
    """折れ目と縁だけを線として取り出す"""
    n = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]); L = np.linalg.norm(n, axis=1); F = F[L > 1e-6]; n = n[L > 1e-6] / L[L > 1e-6][:, None]
    E = np.sort(np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]), 1); f = np.tile(np.arange(len(F)), 3); o = np.lexsort((E[:, 1], E[:, 0])); E = E[o]; f = f[o]
    st = np.flatnonzero(np.r_[True, (E[1:] != E[:-1]).any(1)]); en = np.r_[st[1:], len(E)]; cs = np.cos(np.radians(ang)); out = []
    for i, j in zip(st.tolist(), en.tolist()):
        g = n[f[i:j]]
        if (j - i == 1 or np.abs(g @ g.T).min() < cs) and np.linalg.norm(V[E[i, 0]] - V[E[i, 1]]) >= least: out.append(E[i])
    return np.array(out, int).reshape(-1, 2)


def mesh(V, F, E, org, q):
    """使う頂点だけに詰め直し、差分にして返す"""
    use = np.unique(np.concatenate([F.ravel(), E.ravel()]).astype(int)); K = np.round((V[use] - org) / q).astype(int); o = np.lexsort((K[:, 1], K[:, 2], K[:, 0])); use = use[o]; K = K[o]; m = np.zeros(len(V), int); m[use] = np.arange(len(use))
    f = m[F]; f = f[np.argsort(f[:, 0])]; e = np.sort(m[E], 1); e = e[np.argsort(e[:, 0])]; d = lambda a: zig(np.diff(a, prepend=0)).tolist()
    return [len(K), len(f), len(e)] + zig(np.diff(K, axis=0, prepend=np.zeros((1, 3), int))).ravel().tolist() + d(f[:, 0]) + zig(f[:, 1] - f[:, 0]).tolist() + zig(f[:, 2] - f[:, 0]).tolist() + d(e[:, 0]) + (e[:, 1] - e[:, 0]).tolist()


def tall(args):
    work, code = args; tb.setup(); best = {}
    for f in glob.glob(f'{work}/lod2/{code}/**/*', recursive=True):
        if not f.endswith(('.b3dm', '.glb')): continue
        for bt, bid, P, F in meshes(f):
            n = len(bt['gml_id']); top = np.full(n, -1e9); np.maximum.at(top, bid, P[:, 1]); bot = np.full(n, 1e9); np.minimum.at(bot, bid, P[:, 1])
            for k in np.flatnonzero(top - bot >= TALL):   # 塔のように、箱型（LOD1）では低く表される建物も拾う
                g = bt['gml_id'][k]; t = F[bid[F[:, 0]] == k]
                if len(t) > best.get(g, (0,))[0]: best[g] = (len(t), P[t.ravel()].reshape(-1, 3, 3), (bt.get('gml:name') or {k: None})[k], float(bot[k]), float(top[k]))
    out = []
    for g, (n, T, name, base, top) in best.items():
        V, F = weld(T, .5 if n < 700 else 1.0, 6 if n < 700 else 9)
        if len(F) > 5: out.append((g, code, (base, top - base), name, V, F, edges(V, F, 25, 3.0)))   # 取り出せない建物は箱のまま使う
    return out


def towers(work, codes):
    T = []
    with cf.ProcessPoolExecutor() as ex:
        for r in ex.map(tall, [(str(work), c) for c in codes if (work / 'lod2' / c).is_dir()]): T += r
    T.sort(key=lambda t: -t[2][1]); v = []; rows = []
    for g, code, (base, h), name, V, F, E in T:
        org = np.floor(V[:, [0, 1, 2]].min(0)); org[1] = np.floor(base); v += mesh(V, F, E, org, .5); rows.append([codes.index(code), *map(int, org), round(base, 1), round(h, 1)] + ([name] if name in LANDMARK else []))
    dump('towers.json', dict(q=.5, rows=rows, b64=b64(varint(v)))); print('高層', len(T), '面', sum(len(t[5]) for t in T), '線', sum(len(t[6]) for t in T)); return {t[0] for t in T}


def under(work):
    tb.setup(); out = []
    for code, name in UNDER.items():
        acc = {}
        for f in glob.glob(f'{work}/ubld/{code}/**/*.b3dm', recursive=True):
            for bt, bid, P, F in meshes(f):
                for k, (g, t) in enumerate(zip(bt['gml_id'], bt['feature_type'])):
                    m = F[bid[F[:, 0]] == k]
                    if len(m) > len(acc.get((g, t), ((),))[0]): acc[g, t] = (P[m.ravel()].reshape(-1, 3, 3), t.split(':')[1])
        full = code == '13101'; v = []; rows = []
        kinds = ('FloorSurface', 'InteriorWallSurface', 'CeilingSurface', 'Door', 'ClosureSurface') if full else ('InteriorWallSurface', 'FloorSurface')
        for t in kinds:
            A = [a for a, s in acc.values() if s == t]
            if not A: continue
            V, F = weld(np.concatenate(A), .05 if full else .25, .3 if full else 5); E = edges(V, F, 25, .25 if full else 4); org = np.floor(V.min(0))
            if not full: F = F[:0]
            rows.append([t, *map(int, org), len(F), len(E)]); v += mesh(V, F, E, org, .05 if full else .25)
        out.append(dict(code=code, name=name, q=.05 if full else .25, parts=rows, b64=b64(varint(v)))); print(name, rows)
    dump('under.json', out)


def reach(work, codes, step=250, n=120):
    """東京駅から step メートルごとに、そこまでに建物が何棟あるか（全棟）"""
    c = np.zeros(n + 1, int)
    for code in codes:
        d = np.load(work / f'bldg_{code}.npz'); o = np.concatenate([[0], np.cumsum(d['n'].astype(int))]); xz = d['xz'].astype(float); m = np.add.reduceat(xz, o[:-1]) / d['n'].astype(int)[:, None]
        c += np.bincount(np.minimum(np.ceil(np.hypot(m[:, 0], m[:, 1]) / step).astype(int), n), minlength=n + 1)
    return dict(step=step, n=np.cumsum(c).tolist())


def city_map(work, total, codes):
    m = json.loads((work / 'map.json').read_text()); x0, z0 = m['box'][:2]
    def L(ls, q=1):
        ls = [p for p in ls if any(x0 < p[i] < m['box'][2] and z0 < p[i + 1] < m['box'][3] for i in range(0, len(p), 2))]; v = [len(ls)]
        for p in ls: a = np.round((np.array(p).reshape(-1, 2) - [x0, z0]) / q).astype(int); v += [len(a)] + zig(np.diff(a, axis=0, prepend=np.zeros((1, 2), int))).ravel().tolist()
        return b64(varint(v))
    for w in m['wards']: w['rings'] = L(w['rings'])
    for r in m['rails']: r['p'] = L(r['p'])
    g = np.array(m['ground']); m['ground'] = b64(varint(zig(np.diff(g, prepend=0)))); m['roads'] = {k: L(v) for k, v in m['roads'].items()}; m['water'] = [L(q) for q in m['water']]
    m['stations'] = [[s['name'], s['n'], *s['p']] for s in m['stations'] if s['n'] > 0]; m.pop('lanes'); m['buildings'] = total; m['reach'] = reach(work, codes); dump('map.json', m)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--work', type=pathlib.Path, required=True); ap.add_argument('--only', default=''); a = ap.parse_args(); OUT.mkdir(parents=True, exist_ok=True)
    codes = sorted(p.stem[5:] for p in a.work.glob('bldg_*.npz')); on = lambda k: not a.only or k in a.only.split(',')
    got = towers(a.work, codes) if on('towers') else set()
    if on('buildings'): (a.work / 'total.txt').write_text(str(buildings(a.work, codes, got)))
    if on('under'): under(a.work)
    if on('map'): city_map(a.work, int((a.work / 'total.txt').read_text()), codes)
