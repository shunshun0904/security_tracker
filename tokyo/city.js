// data/ の記録を読み、東京23区を three.js の形に組み立てる。
import * as THREE from 'three';
import { U, BONE, dim, col, Lines, lineMat, wallMat, roofMat, meshMat, groundMat, dotMat, fewer } from './scene.js';

export const hash = s => { let h = 2166136261; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13; return (h >>> 0) / 4294967296; };
export const rng = s => { let a = Math.floor(hash(s) * 4294967296); return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/* base64 の中の可変長整数を順に読む */
export class Reader {
  constructor(s) { const b = atob(s), a = this.a = new Uint8Array(b.length); for (let j = 0; j < b.length; j++) a[j] = b.charCodeAt(j); this.p = 0; }
  u() { const a = this.a; let v = 0, k = 0, b; do { b = a[this.p++]; v |= (b & 127) << k; k += 7; } while (b > 127); return v; }
  s() { const v = this.u(); return v & 1 ? -((v + 1) >> 1) : v >> 1; }
}
const lines = (s, x0, z0) => { const r = new Reader(s), n = r.u(), out = []; for (let j = 0; j < n; j++) { const k = r.u(), P = []; let x = x0, z = z0; for (let i = 0; i < k; i++) { x += r.s(); z += r.s(); P.push([x, z]); } out.push(P); } return out; };
const area2 = P => { let a = 0; for (let j = 0, n = P.length; j < n; j++) { const p = P[j], q = P[(j + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; } return a; };
export const inside = (P, x, z) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > z) !== (P[j][1] > z) && x < (P[j][0] - P[i][0]) * (z - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };

/* 路線の色。各社が案内に使う色に寄せ、沈ませている */
const TINT = [[/山手|外回|内回/, '#8FC31F'], [/中央線|総武線.*快速/, '#F15A22'], [/総武/, '#FFD400'], [/京浜|東海道/, '#00A7DB'], [/埼京|赤羽|川越/, '#00AC9A'], [/3号線銀座/, '#FF9500'], [/4号線丸ノ内/, '#F62E36'], [/2号線日比谷/, '#B5B5AC'], [/5号線東西/, '#009BBF'], [/9号線千代田/, '#00BB85'], [/8号線有楽町/, '#C1A470'], [/11号線半蔵門/, '#8F76D6'], [/7号線南北/, '#00AC9B'], [/13号線副都心/, '#9C5E31'], [/1号線浅草/, '#EC6E65'], [/6号線三田/, '#006CB6'], [/10号線新宿/, '#B0BF1E'], [/12号線大江戸/, '#CE045B'], [/新幹線/, '#7FA8D8'], [/臨海|ゆりかもめ/, '#3F8FC4']];
const tint = n => { const t = TINT.find(([r]) => r.test(n)), c = t ? col(t[1]) : [0.62, 0.61, 0.58], g = c[0] * 0.3 + c[1] * 0.6 + c[2] * 0.1; return c.map(v => (g + (v - g) * 0.5) * 0.66 + 0.13); };

export async function loadData(base, note = () => {}) {
  const get = async p => { const r = await fetch(base + p); if (!r.ok) throw new Error(p + ' を読み込めません（' + r.status + '）'); return r.json(); };
  let done = 0; const step = async p => { const d = await get(p); note('東京のデータを受け取っています', ++done / 4); return d; };
  const [map, b, t, u] = await Promise.all(['map.json', 'buildings.json', 'towers.json', 'under.json'].map(step)), [x0, z0, x1, z1] = map.box;
  const [nx, nz] = map.grid, r = new Reader(map.ground), H = new Float32Array(nx * nz); let v = 0; for (let j = 0; j < H.length; j++) { v += r.s(); H[j] = v / 4 - 5; }
  const ground = (x, z) => { const u = Math.min(nx - 1.001, Math.max(0, (x - x0) / map.step)), w = Math.min(nz - 1.001, Math.max(0, (z - z0) / map.step)), i = u | 0, j = w | 0, a = u - i, c = w - j, k = j * nx + i; return (H[k] * (1 - a) + H[k + 1] * a) * (1 - c) + (H[k + nx] * (1 - a) + H[k + nx + 1] * a) * c; };
  const wards = map.wards.map((w, i) => ({ i, code: w.code, name: w.name, c: w.c, area: w.area, rings: lines(w.rings, x0, z0) }));
  const wardAt = (x, z) => wards.find(w => w.rings.some(q => inside(q, x, z)))?.i ?? -1;
  return { box: map.box, nx, nz, step: map.step, H, ground, wards, wardAt, total: map.buildings, reach: map.reach, rails: map.rails.map(q => ({ ...q, p: lines(q.p, x0, z0) })), roads: Object.fromEntries(Object.entries(map.roads).map(([k, s]) => [k, lines(s, x0, z0)])),
    water: map.water.map(s => lines(s, x0, z0)), stations: map.stations.map(([name, n, x, z]) => ({ name, n, x, z, y: ground(x, z) })), b, t, u };
}

const SIZE = [0, 5, 7, 9, 11, 13, 16, 20, 26, 34, 45, 60, 80]; // 建物の大きさの段。遠くでは小さい段を描かない

/* 建物。1km四方ごとに、壁の表と屋根の表を作る */
async function buildings(city, scene, tick) {
  const { b } = city, r = new Reader(b.b64), W = wallMat(), R = roofMat(), quad = new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3), chunks = []; b.b64 = null;
  let count = 0;
  for (const [cx, cz, n] of b.cells) {
    const wp = [], wq = [], wm = [], rp = [], rm = [], cutW = [], cutR = [], sizes = []; let lo = 1e9, hi = -1e9;
    for (let k = 0; k < n; k++) {
      const m = r.u(), ward = r.u(), base = r.u(), h = r.u(), P = [[r.u(), r.u()]]; for (let j = 1; j < m; j++) { const q = P[j - 1]; P.push([q[0] + r.s(), q[1] + r.s()]); }
      const ar = area2(P), size = Math.max(h / 4, 0.8 * Math.sqrt(Math.abs(ar) / 2) / 4), seed = 1 + ((hash(cx * 7919 + cz * 104729 + k) * 254) | 0); while (sizes.length < SIZE.length && size < SIZE[SIZE.length - 1 - sizes.length]) { sizes.push(1); cutW.push(wp.length / 4); cutR.push(rp.length / 4); }
      lo = Math.min(lo, base / 4 - 25); hi = Math.max(hi, (base + h) / 4 - 20);
      let u = 0; const len = P.map((p, j) => { const q = P[(j + 1) % m]; return Math.hypot(q[0] - p[0], q[1] - p[1]) / 4; });
      const bend = P.map((p, j) => { const a = P[(j + m - 1) % m], c = P[(j + 1) % m], x1 = p[0] - a[0], z1 = p[1] - a[1], x2 = c[0] - p[0], z2 = c[1] - p[1]; return Math.abs(x1 * z2 - z1 * x2) > 0.3 * Math.hypot(x1, z1) * Math.hypot(x2, z2) || x1 * x2 + z1 * z2 < 0; });
      for (let j = 0; j < m; j++) { const p = P[j], q = P[(j + 1) % m]; wp.push(p[0], p[1], q[0], q[1]); wq.push(base, h, Math.min(65535, u * 20) | 0, Math.min(65535, len[j] * 20) | 0); wm.push(ward, seed, (bend[j] ? 1 : 0) | (bend[(j + 1) % m] ? 2 : 0), 0); u += len[j]; }
      /* 屋根。へこみのない形は扇形に、ほかは耳切り法で三角形に分ける */
      let conv = true; for (let j = 0; j < m && conv; j++) { const a = P[j], c = P[(j + 1) % m], d = P[(j + 2) % m]; if ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0]) < 0) conv = false; }
      const T = conv ? Array.from({ length: m - 2 }, (_, j) => [0, j + 1, j + 2]) : THREE.ShapeUtils.triangulateShape(P.map(p => new THREE.Vector2(p[0], p[1])), []), out = (a, c) => (c === (a + 1) % m || a === (c + 1) % m ? 1 : 0), top = base + h;
      for (const [a, c, d] of T) { const f = out(c, d) | (out(d, a) << 1) | (out(a, c) << 2); for (const e of [a, c, d]) { rp.push(P[e][0], P[e][1], top, h); rm.push(ward, seed, f, 0); } }
      count++;
    }
    while (sizes.length < SIZE.length) { sizes.push(1); cutW.push(wp.length / 4); cutR.push(rp.length / 4); }
    const at = [(cx - 0.5) * b.cell, 0, (cz - 0.5) * b.cell], sph = new THREE.Sphere(new THREE.Vector3(b.cell, (lo + hi) / 2, b.cell), Math.hypot(b.cell * 0.85, (hi - lo) / 2));
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', quad); g.setIndex([0, 1, 2, 0, 2, 3]); g.setAttribute('p', new THREE.InstancedBufferAttribute(new Uint16Array(wp), 4)); g.setAttribute('q', new THREE.InstancedBufferAttribute(new Uint16Array(wq), 4)); g.setAttribute('m', new THREE.InstancedBufferAttribute(new Uint8Array(wm), 4)); g.boundingSphere = sph;
    const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.BufferAttribute(new Uint16Array(rp), 4)); q.setAttribute('m', new THREE.BufferAttribute(new Uint8Array(rm), 4)); q.boundingSphere = sph;
    const walls = new THREE.Mesh(g, W), roofs = new THREE.Mesh(q, R); for (const me of [walls, roofs]) { me.position.set(...at); me.renderOrder = 6; me.updateMatrixWorld(); me.matrixAutoUpdate = false; scene.add(me); }
    /* cut[k] = 大きさが SIZE[末尾-k] 以上の建物がどこまで並んでいるか */
    chunks.push({ x: (cx + 0.5) * b.cell, z: (cz + 0.5) * b.cell, walls, roofs, cutW: cutW.reverse(), cutR: cutR.reverse(), nw: wp.length / 4, nr: rp.length / 4 });
    await tick(count / b.kept);
  }
  return { chunks, count };
}

/* 高いビルと塔。国の3D都市モデルの詳しい立体を間引いたもの */
function towers(city, scene) {
  const { t } = city, r = new Reader(t.b64), pos = [], m = [], ix = [], L = new Lines(), list = []; t.b64 = null;
  t.rows.forEach(([ward, x, y, z, base, h, name], i) => {
    const nv = r.u(), nf = r.u(), ne = r.u(), s = pos.length / 3, V = []; let a = 0, b = 0, c = 0; for (let j = 0; j < nv; j++) { a += r.s(); b += r.s(); c += r.s(); V.push([x + a * t.q, y + b * t.q, z + c * t.q]); }
    const seed = (1 + i % 97) / 100; for (const p of V) { pos.push(...p); m.push(ward, seed, base, h); }
    const F0 = [], F1 = []; let k = 0; for (let j = 0; j < nf; j++) { k += r.s(); F0.push(k); } for (let j = 0; j < nf; j++) F1.push(F0[j] + r.s()); for (let j = 0; j < nf; j++) ix.push(s + F0[j], s + F1[j], s + F0[j] + r.s());
    const E0 = []; k = 0; for (let j = 0; j < ne; j++) { k += r.s(); E0.push(k); } const iron = h > 300 && !(h > 320 && h < 331.5 && x < -2400); for (let j = 0; j < ne; j++) L.add(V[E0[j]], V[E0[j] + r.u()], dim(iron ? 0.62 : 0.40 + 0.18 * hash(i)), { i: ward, w: iron ? 1.25 : 1.05, seed: hash(i + 't' + j), k: 2, g: base });
    list.push({ ward, x, z, base, h, name });
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('m', new THREE.BufferAttribute(new Float32Array(m), 4)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(ix), 1));
  const f = new THREE.Mesh(g, meshMat()); f.frustumCulled = false; f.renderOrder = 6; const l = L.mesh(lineMat(), 7); scene.add(f, l); return { faces: f, edges: l, list };
}

/* 上から見た「区の番号」と「水面」の絵 */
function plans(city, R) {
  const [x0, z0, x1, z1] = city.box, cam = new THREE.OrthographicCamera(x0, x1, -z0, -z1, -1, 1), sc = new THREE.Scene(); cam.up.set(0, 1, 0);
  const shape = q => { const s = new THREE.Shape(q[0].map(p => new THREE.Vector2(p[0], -p[1]))); s.holes = q.slice(1).map(h => new THREE.Path(h.map(p => new THREE.Vector2(p[0], -p[1])))); return s; };
  const bake = (n, list, filter) => { const t = new THREE.WebGLRenderTarget(n, n, { depthBuffer: false, minFilter: filter, magFilter: filter === THREE.NearestFilter ? filter : THREE.LinearFilter, generateMipmaps: filter === THREE.LinearMipmapLinearFilter }); sc.clear();
    for (const [q, v] of list) { const m = new THREE.Mesh(new THREE.ShapeGeometry(shape(q), 1), new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, depthTest: false, uniforms: { v: { value: v } }, vertexShader: 'precision highp float; uniform mat4 projectionMatrix, viewMatrix; in vec3 position; void main(){ gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }', fragmentShader: 'precision highp float; uniform float v; out vec4 o; void main(){ o = vec4(v, 0., 0., 1.); }' })); m.frustumCulled = false; sc.add(m); }
    const c = R.getClearColor(new THREE.Color()).clone(); R.setClearColor(0x000000, 1); R.setRenderTarget(t); R.clear(); R.render(sc, cam); R.setRenderTarget(null); R.setClearColor(c, 1); sc.children.forEach(m => { m.geometry.dispose(); m.material.dispose(); }); return t.texture; };
  const big = Math.min(4096, R.capabilities.maxTextureSize);
  /* 絵は上が北。テクスチャの v は下から上へ進むので、読むときに上下を入れ替えずに済むよう南北を反転して焼く */
  cam.top = -z1; cam.bottom = -z0; cam.updateProjectionMatrix();
  return { ward: bake(big / 2, city.wards.flatMap(w => w.rings.map(q => [[q], (w.i + 1) / 255])), THREE.NearestFilter), water: bake(big, city.water.map(q => [q, 1]), THREE.LinearFilter) };
}

export async function buildCity(city, R, note = () => {}) {
  const scene = new THREE.Scene(), { ground, box: [x0, z0, x1, z1], nx, nz, step, H } = city; let last = performance.now();
  const tick = async (k, s = '建物を1棟ずつ立てています') => { if (performance.now() - last > 24) { note(s, k); await new Promise(r => setTimeout(r)); last = performance.now(); } };
  /* 地面 */
  const gp = new Float32Array(nx * nz * 3), gi = new Uint32Array((nx - 1) * (nz - 1) * 6); for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k += 3) { gp[k] = x0 + i * step; gp[k + 1] = H[j * nx + i]; gp[k + 2] = z0 + j * step; }
  for (let j = 0, k = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i; gi[k++] = a; gi[k++] = a + nx; gi[k++] = a + 1; gi[k++] = a + 1; gi[k++] = a + nx; gi[k++] = a + nx + 1; }
  const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.BufferAttribute(gp, 3)); gg.setIndex(new THREE.BufferAttribute(gi, 1)); const plan = plans(city, R);
  const land = new THREE.Mesh(gg, groundMat({ tWard: { value: plan.ward }, tWater: { value: plan.water }, uBox: { value: new THREE.Vector4(x0, z0, x1 - x0, z1 - z0) } })); land.frustumCulled = false; land.renderOrder = 0; scene.add(land);

  /* 地面の上の線：長い区間は100mごとに刻んで、土地の高さに沿わせる */
  const drape = (P, up) => { const out = []; for (let j = 0; j < P.length; j++) { const p = P[j]; if (j) { const a = P[j - 1], n = Math.ceil(Math.hypot(p[0] - a[0], p[1] - a[1]) / 140); for (let k = 1; k < n; k++) { const x = a[0] + (p[0] - a[0]) * k / n, z = a[1] + (p[1] - a[1]) * k / n; out.push([x, ground(x, z) + up, z]); } } out.push([p[0], ground(p[0], p[1]) + up, p[1]]); } return out; };
  const put = (f, order, through = 0) => { const L = new Lines(); f(L); const m = L.mesh(lineMat(), order); scene.add(m); if (through) { const g = new THREE.Mesh(m.geometry, lineMat({ uDim: { value: through } }, { depthTest: false })); g.frustumCulled = false; g.renderOrder = order; m.add(g); } return m; }; // through: 建物に隠れた所をうっすら透かす濃さ
  const g0 = p => p[0][1];
  const road = put(L => { for (const [k, c, w] of [['1', 0.13, 1], ['2', 0.20, 1.1], ['3', 0.34, 1.4]]) city.roads[k].forEach((P, j) => { const Q = drape(P, 1); L.path(Q, dim(c), { k: 1, w, seed: hash(k + j), g: g0(Q) }); }); }, 1);
  const shore = put(L => city.water.forEach((q, j) => q.forEach(P => { const Q = drape([...P, P[0]], 0.5); L.path(Q, dim(0.30, [0.56, 0.78, 0.91]), { k: 1, w: 1, seed: hash('w' + j), g: g0(Q) }); })), 2);
  const border = put(L => city.wards.forEach(w => { if (w.i < 23) w.rings.forEach(P => { const Q = drape([...P, P[0]], 1); L.path(Q, dim(0.42), { i: w.i, k: 21, w: 1.1, seed: hash(w.code), g: g0(Q) }); }); }), 3, 0.35);
  const rail = put(L => city.rails.forEach(r => r.p.forEach((P, j) => { const Q = drape(P, 3); L.path(Q, tint(r.line), { k: 10, w: r.sub ? 1.4 : 1.9, seed: hash(r.line + j), g: g0(Q) }); })), 4, 0.30);
  await tick(0); const b = await buildings(city, scene, tick), t = towers(city, scene); await tick(1, '高層ビルを立てています');

  /* 駅の人出 */
  const S = city.stations, N = S.reduce((s, q) => s + Math.round(q.n / 1000), 0), pa = new Float32Array(N * 4), pm = new Float32Array(N * 4), rnd = rng('people'); let k = 0;
  for (const s of S) { const n = Math.round(s.n / 1000), rad = 70 + 15 * Math.sqrt(n); for (let j = 0; j < n; j++, k += 4) { pa.set([s.x, s.y, s.z, rad * (0.35 + 0.75 * rnd())], k); pm.set([rnd() * 6.2832, rnd(), (rnd() < 0.5 ? -1 : 1) * (0.02 + 0.03 * rnd()), (rnd() - 0.5) * 1.6], k); } }
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3)); pg.setAttribute('a', new THREE.BufferAttribute(pa, 4)); pg.setAttribute('m', new THREE.BufferAttribute(pm, 4));
  const people = new THREE.Points(pg, dotMat()); people.frustumCulled = false; people.renderOrder = 8; scene.add(people);

  /* 地下：地下鉄（深さは模式的）と、実在する地下街 */
  const depth = r => 14 + 5 * (hash(r.line + 'd') * 5 | 0), under = put(L => {
    city.rails.filter(r => r.sub).forEach(r => r.p.forEach((P, j) => { const Q = drape(P, 0).map(p => [p[0], p[1] - depth(r), p[2]]), c = tint(r.line).map(v => v * 1.5); L.path(Q, c, { k: 14, w: 2.6, seed: hash(r.line + j), g: g0(Q) + depth(r) }); }));
    /* 東京駅のまわりの地下鉄は、輪を並べてトンネルらしく見せる */
    city.rails.filter(r => r.sub).forEach(r => { const c = tint(r.line).map(v => v * 0.9), y = depth(r); r.p.forEach(P => { let left = 0; for (let j = 1; j < P.length; j++) { const [ax, az] = P[j - 1], [bx, bz] = P[j], n = Math.hypot(bx - ax, bz - az); if (!n) continue; const dx = (bx - ax) / n, dz = (bz - az) / n; for (let q = left; q < n; q += 36) { const x = ax + dx * q, z = az + dz * q; left = q + 36 - n; if (Math.hypot(x - 150, z - 50) > 1500) continue; const h = ground(x, z) - y, C = Array.from({ length: 13 }, (_, k) => { const a = k * Math.PI / 6; return [x - dz * 5.5 * Math.cos(a), h + 5.5 * Math.sin(a), z + dx * 5.5 * Math.cos(a)]; }); L.path(C, c, { k: 4, w: 1.1, g: h + y }); } if (left < 0) left = 0; } }); });
    S.forEach(s => { if (s.n > 60000) L.add([s.x, s.y, s.z], [s.x, s.y - 34, s.z], dim(0.35), { k: 4, w: 1.1, g: s.y }); });
    city.malls = city.u.map(u => { const r = new Reader(u.b64), parts = {}; let A = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
      for (const [kind, x, y, z] of u.parts) { const nv = r.u(), nf = r.u(), ne = r.u(), V = [], F = [], E = []; let a = 0, b = 0, c = 0; for (let j = 0; j < nv; j++) { a += r.s(); b += r.s(); c += r.s(); const p = [x + a * u.q, y + b * u.q, z + c * u.q]; V.push(p); for (let q = 0; q < 3; q++) { A[q] = Math.min(A[q], p[q]); A[q + 3] = Math.max(A[q + 3], p[q]); } }
        const F0 = []; let k = 0; for (let j = 0; j < nf; j++) { k += r.s(); F0.push(k); } const F1 = F0.map(v => v + r.s()); F0.forEach((v, j) => F.push([v, F1[j], v + r.s()])); k = 0; const E0 = []; for (let j = 0; j < ne; j++) { k += r.s(); E0.push(k); } E0.forEach(v => E.push([v, v + r.u()])); parts[kind] = { V, F, E }; }
      const c = [(A[0] + A[3]) / 2, (A[2] + A[5]) / 2], g = ground(...c); for (const [kind, q] of Object.entries(parts)) if (kind !== 'CeilingSurface') q.E.forEach(([i, j]) => { const p = q.V[i], s = q.V[j]; if (Math.hypot(p[0] - s[0], p[1] - s[1], p[2] - s[2]) > 2.5) L.add(p, s, dim(kind === 'FloorSurface' ? 0.5 : 0.8), { k: 4, w: 1.1, seed: hash(i + kind), g }); });
      return { name: u.name, code: u.code, box: A, c, parts }; });
  }, 9); under.visible = false;

  const LOD = { px: 1.5, cut: 1 };
  /* 見かけの大きさが px 画素に満たない建物は描かない。大きい順に並べてあるので、数を減らすだけで済む */
  const lod = (cam, h) => { const f = h / (2 * Math.tan(cam.fov * Math.PI / 360)), c = cam.position; for (const q of b.chunks) { const dx = Math.max(0, Math.abs(c.x - q.x) - 500), dz = Math.max(0, Math.abs(c.z - q.z) - 500), d = Math.hypot(dx, dz, Math.max(0, c.y - 60)), need = LOD.px * U.uPx.value * d / f * LOD.cut; let k = 0; while (k < SIZE.length && SIZE[k] < need) k++; q.walls.geometry.instanceCount = k ? q.cutW[k - 1] ?? 0 : q.nw; const n = k ? q.cutR[k - 1] ?? 0 : q.nr; q.roofs.geometry.setDrawRange(0, n); q.walls.visible = q.walls.geometry.instanceCount > 0; q.roofs.visible = n > 0; } };
  /* 遅い端末では、線を減らした形に差し替える。使うときに初めて作る */
  const swap = [[road, 130, 1], [shore, 130, 1], [border, 130, 1], [rail, 130, 1], [t.edges, 24, 0]].map(([me, min, join]) => { const full = me.geometry; let few = null; return on => { if (on) few ||= fewer(full, min, join); for (const m of [me, ...me.children]) m.geometry = on ? few : full; }; }), thin = on => swap.forEach(f => f(on));
  scene.userData = { land, road, shore, border, rail, people, under, towers: t, chunks: b.chunks, count: b.count + t.list.length, lod, LOD, thin, people1: N, upper: [land, road, shore, border, rail, people, t.faces, t.edges] }; return scene;
}
