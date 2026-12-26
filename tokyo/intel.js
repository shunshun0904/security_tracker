// 検知データ（攻撃に使われたと報告されたIP）を読み、街の上に置く形にする。
// 輪1つ＝IP1つ。区まで推定できたものは区の中心の上に、できないものは事業者ごとに海の上に積む。建物の上には置かない。
import * as THREE from 'three';
import { U, COMMON, BLEND, BONE, ICE, dim, raw, Lines, lineMat } from './scene.js';
import { Reader, rng, hash } from './city.js';

export const LEVEL = ['保留', '注意', '要確認'];
export const maskIp = ip => ip.includes(':') ? ip.split(':').slice(0, 2).join(':') + ':…' : ip.replace(/\.\d+$/, '.xxx');
const SEA = [[2300, 10100], [4300, 11000], [6300, 10300], [3300, 12700], [5400, 13000], [7500, 12400], [8300, 10300], [4500, 14900], [6700, 14900], [2400, 15200]], SKY = { y: 3100, size: 27000, x: -1000, z: 0 };
/* 区の印を置く場所。千代田区は、中心がそのまま皇居になるので、神田寄りに置く */
const ANCHOR = { 13101: [-420, -1560] };

/* 種類・事業者・区の名前を引けるようにする */
export const describe = d => d.ips.map((r, i) => { const p = d.points[r.pt], o = d.operators[r.op], ward = p.rough ? -1 : r.ward; return { ...r, i, rough: p.rough, addresses: p.addresses, ward, place: ward >= 0 ? d.wards[ward] : '', asn: o[0], operator: o[1], kinds: r.kind.map(k => d.kinds[k][1]), lists: r.src.map(k => d.sources[k]), per: r.by.map(L => L.map(k => d.kinds[k][1]).join('、')), note: r.note || {} }; });
/* 輪が詰まった柱は、光が重なって白くつぶれるので、明るさを落とす割合。n: 光っている輪の数　dy: 輪の間隔（m） */
export const thin = (n, dy) => Math.min(1, Math.max(0, (n - 3) / 16)) * (1 - Math.min(1, Math.max(0.34, dy / 17))) / 0.86;
/* 映像で追う1件：最も多くの組織の記録が重なり、できれば区まで絞れていて、種類がはっきりしているもの */
function lead(d, ips) {
  const clear = r => r.kind.filter(k => !['scan', 'strong'].includes(d.kinds[k][0])).length, check = ips.filter(r => r.lv === 2);
  return (check.length ? check : ips).slice().sort((a, b) => b.lists.length - a.lists.length || (b.ward >= 0) - (a.ward >= 0) || (clear(b) > 0) - (clear(a) > 0) || clear(b) - clear(a) || a.i - b.i)[0];
}
/* 置き場所（柱）を決める */
export function arrange(d, city) {
  const ips = describe(d), hero = lead(d, ips);
  const land = new Map(), ops = new Map(); for (const r of ips) { const m = r.ward >= 0 ? land : ops, k = r.ward >= 0 ? r.ward : r.op; m.has(k) || m.set(k, []); m.get(k).push(r); }
  const sites = [...land].map(([w, L]) => { const [x, z] = ANCHOR[city.wards[w].code] || city.wards[w].c; return { type: 'ward', key: w, name: city.wards[w].name, x, z, y: city.ground(x, z) + 330, r: 330, L }; });
  const O = [...ops.values()].sort((a, b) => b.length - a.length || a[0].op - b[0].op), n = O.length > SEA.length ? SEA.length - 1 : O.length;
  const own = hero && hero.ward < 0 ? O.findIndex(L => L[0].op === hero.op) : -1; if (own > 2) O.splice(2, 0, ...O.splice(own, 1)); // 追う1件の事業者は、街を背にして見える場所へ置く
  O.slice(0, n).forEach((L, j) => sites.push({ type: 'sea', key: L[0].op, name: L[0].operator, asn: L[0].asn, x: SEA[j][0], z: SEA[j][1], y: 90, r: 360, L }));
  const rest = O.slice(n).flat(); if (rest.length) sites.push({ type: 'sea', key: -1, name: 'その他の' + (O.length - n) + '事業者', x: SEA[n][0], z: SEA[n][1], y: 90, r: 360, L: rest });
  const most = Math.max(1, ...sites.map(s => s.L.length)), dy = Math.min(62, 1900 / most);
  for (const s of sites) { s.L.sort((a, b) => a.lv - b.lv || a.i - b.i); s.L.forEach((r, j) => { r.site = s; r.x = s.x; r.z = s.z; r.y = s.y + j * dy; r.r = s.r; }); s.top = s.y + (s.L.length - 1) * dy; }
  sites.sort((a, b) => b.L.length - a.L.length);
  const by = f => { const m = new Map(); for (const r of ips) for (const k of f(r)) m.set(k, (m.get(k) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
  return { ...d, ips, hero, sites, dy, check: ips.filter(r => r.lv === 2), known: ips.filter(r => r.ward >= 0).length, byKind: by(r => r.kind), byOp: by(r => [r.op]), byWard: by(r => [r.ward]) };
}

/* IPごとの状態（注目・消灯・明るさ・現れた割合）を渡す表 */
export class IpState {
  constructor(n) { this.n = n; this.d = new Float32Array(256 * Math.max(1, Math.ceil(n / 256)) * 4); this.t = new THREE.DataTexture(this.d, 256, this.d.length / 1024, THREE.RGBAFormat, THREE.FloatType); this.fill(); }
  fill(hot = 0, off = 0, glow = 0, vis = 1) { for (let j = 0; j < this.d.length; j += 4) { this.d[j] = hot; this.d[j + 1] = off; this.d[j + 2] = glow; this.d[j + 3] = vis; } }
  set(i, o) { const k = i * 4, d = this.d; if (o.hot != null) d[k] = o.hot; if (o.dim != null) d[k + 1] = o.dim; if (o.glow != null) d[k + 2] = o.glow; if (o.vis != null) d[k + 3] = o.vis; }
  commit() { this.t.needsUpdate = true; }
}

const RING_VS = COMMON + /* glsl */`
uniform mat4 viewMatrix, projectionMatrix; uniform sampler2D uIp; in vec3 position; in vec4 c, q; // c: 中心と半径　q: 番号・種・段階・柱の中の位置
out vec2 vL; out float vDist; flat out vec4 vS; flat out vec3 vQ; flat out float vR;
void main(){ int k = int(q.x + .5); vS = texelFetch(uIp, ivec2(k % 256, k / 256), 0); vQ = q.yzw; vR = c.w * (.35 + .65 * vS.a);
  if (vS.a < .002) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec3 p = c.xyz + vec3(position.x, 0., position.z) * vR * 1.16; vL = position.xz * vR * 1.16; vec4 v = viewMatrix * vec4(p, 1.); vDist = length(v.xyz); gl_Position = projectionMatrix * v; }`;
const RING_FS = COMMON + /* glsl */`
in vec2 vL; in float vDist; flat in vec4 vS; flat in vec3 vQ; flat in float vR; out vec4 o;
void main(){
  float r = length(vL), fw = max(fwidth(r), 1e-4), a = atan(vL.y, vL.x) / 6.2831853, hot = vS.r, w = (1.5 + .9 * hot + .5 * vS.b) * uPx;
  float ln = clamp(w * .5 + .5 - abs(r - vR) / fw, 0., 1.), inn = hot * .55 * clamp(uPx * .5 + .5 - abs(r - vR * .90) / fw, 0., 1.);
  float run = fract(a * (vQ.x > .5 ? 1. : -1.) - uT * (.05 + .07 * vQ.x) + vQ.x * 7.), arc = smoothstep(.30, 0., run); // 輪の上を回る光
  float gap = step(.06, fract(a * 6. + vQ.x * 5.)); vec3 base = vQ.y > 2.5 ? ICE * mix(.75, 1.25, hot) : mix(BONE * .82, EMBER * 1.2, hot);
  vec3 c = base * (.62 + .75 * arc) * (1. + 1.6 * vS.b) * (1. - .86 * vS.g); float al = max(ln * mix(gap, 1., hot), inn) * vS.a;
  float disk = step(r, vR) * (hot * .035 + vS.b * .018) * (1. - vS.g); // 中のうすい膜
  c = c * al + base * disk; float far = mix(1., .25, smoothstep(uFog.x, uFog.y * 1.4, vDist)); o = vec4(c * far * uLine, clamp(al * .85 + disk, 0., 1.) * far);
}`;
/* 空に並ぶ点。並びはアドレス順（ヒルベルト曲線） */
const SKY_VS = COMMON + /* glsl */`
uniform mat4 viewMatrix, projectionMatrix; uniform vec4 uSky; uniform float uSkyR; in vec3 position; in vec2 k; out vec4 vC;
void main(){ vec4 v = viewMatrix * vec4(position, 1.); float z = -v.z, d = uSkyR - length(position.xz - uO), al = k.x < .5 ? uSky.x : k.x < 1.5 ? uSky.y : uSky.z;
  if (z < 1. || d < 0. || al < .004) { gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 1.; vC = vec4(0.); return; }
  gl_Position = projectionMatrix * v; float px = 24. * projectionMatrix[1][1] * uRes.y * .5 / z * (1. + .9 * k.x), s = clamp(px, 1.5 * uPx, 8. * uPx); gl_PointSize = s + 1.;
  float tw = .72 + .28 * sin(uT * (1.5 + 3. * k.y) + k.y * 60.), near = exp(-d / 900.) * step(uSkyR, 4.e4); vec3 c = k.x < 1.5 ? BONE * (.80 + .4 * k.x) : EMBER * 1.4; al *= tw * mix(1., .30, smoothstep(9000., 24000., z)); vC = vec4(c * (1. + 1.4 * near) * al, al); }`;
const DOT_FS = `precision highp float; in vec4 vC; out vec4 o; void main(){ float r = length(gl_PointCoord - .5) * 2.; o = vC * smoothstep(1., .45, r); }`;
/* 空から柱へ落ちる光 */
const DROP_VS = COMMON + /* glsl */`
uniform mat4 viewMatrix, projectionMatrix; uniform float uDrop; in vec3 position; in vec4 a, b; out float vD, vH, vE; flat out float vHot;
float ez(float x){ x = clamp(x, 0., 1.); return x * x * (1.6 - .6 * x); }
void main(){ float p = (uDrop - a.w * .75) / .25; if (p <= 0. || p >= 1.12) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec4 va = viewMatrix * vec4(mix(a.xyz, b.xyz, ez(p - .13)), 1.), vb = viewMatrix * vec4(mix(a.xyz, b.xyz, ez(p)), 1.); if (va.z > -2. || vb.z > -2.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec4 A = projectionMatrix * va, B = projectionMatrix * vb; vec2 d = (B.xy / B.w - A.xy / A.w) * uRes; float L = length(d); d = L > 1e-3 ? d / L : vec2(1., 0.); vHot = b.w; vH = (.7 + .5 * b.w) * uPx; float pad = vH + 1.;
  vec4 P = position.x < .5 ? A : B; P.xy += (vec2(-d.y, d.x) * position.y * pad + d * (position.x * 2. - 1.) * .5) / (uRes * .5) * P.w; vD = position.y * pad; vE = position.x; gl_Position = P; }`;
const DROP_FS = COMMON + /* glsl */`in float vD, vH, vE; flat in float vHot; out vec4 o; void main(){ float al = clamp(vH + .5 - abs(vD), 0., 1.) * vE * vE; o = vec4(mix(BONE, EMBER * 1.25, .35 + .65 * vHot) * al, al * .8); }`;

const hil = d => { let x = 0, y = 0, t = d; for (let s = 1; s < 256; s *= 2) { const rx = 1 & (t >> 1), ry = 1 & (t ^ rx); if (!ry) { if (rx) { x = s - 1 - x; y = s - 1 - y; } [x, y] = [y, x]; } x += s * rx; y += s * ry; t >>= 2; } return [x, y]; };

/* 輪をまとめて描く。段階が3のものは青（あなたのログ） */
function ringMesh(ips, st) {
  const c = [], q = []; for (const r of ips) { c.push(r.x, r.y, r.z, r.r); q.push(r.i, hash(r.ip), r.tone ?? r.lv, 0); }
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.setAttribute('c', new THREE.InstancedBufferAttribute(new Float32Array(c), 4)); g.setAttribute('q', new THREE.InstancedBufferAttribute(new Float32Array(q), 4)); g.instanceCount = ips.length;
  return new THREE.Mesh(g, raw(RING_VS, RING_FS, { uIp: { value: st.t } }, { ...BLEND, side: THREE.DoubleSide }));
}

/* 部署のログで見つかった都内のIPを、青い輪にして、公開リストの柱の上に重ねる */
export function buildLog(list, intel, city, scene) {
  const top = new Map(), sites = new Map(), at = r => { let s = intel.sites.find(s => r.place.ward >= 0 ? s.type === 'ward' && s.key === r.place.ward : s.type === 'sea' && s.name === r.place.operator); if (s) return s; if (r.place.ward >= 0) { const w = city.wards[r.place.ward], [x, z] = ANCHOR[w.code] || w.c; return { type: 'ward', key: r.place.ward, name: w.name, x, z, y: city.ground(x, z) + 330, r: 330, top: city.ground(x, z) + 210 }; }
    s = intel.sites.find(s => s.type === 'sea' && s.key === -1); if (s) return s; const free = SEA.find(([x, z]) => !intel.sites.some(s => s.x === x && s.z === z)) || SEA[SEA.length - 1]; return { type: 'sea', key: 'log', name: 'その他の事業者', x: free[0], z: free[1], y: 90, r: 360, top: 30 }; };
  const items = list.map((r, i) => { const s = at(r), k = s.type + s.key, y = (top.get(k) ?? s.top) + 90; top.set(k, y); const o = { ...r, i, tone: 3, x: s.x, y, z: s.z, r: s.r * 1.12 }; if (!sites.has(k)) sites.set(k, { type: s.type, name: s.name, x: s.x, z: s.z, y, r: s.r, L: [] }); const q = sites.get(k); q.L.push(o); q.top = y; o.site = q; return o; });
  const st = new IpState(items.length), rings = ringMesh(items, st); rings.frustumCulled = false; rings.renderOrder = 9; scene.add(rings);
  return { items, sites: [...sites.values()], st, rings, dispose() { scene.remove(rings); rings.geometry.dispose(); rings.material.dispose(); st.t.dispose(); } };
}

export function buildIntel(intel, city, scene) {
  const { ips, sites } = intel, st = new IpState(ips.length), rings = ringMesh(ips, st);
  /* 柱の芯。海の柱だけ、水面に足元の印を付ける（陸では、1点を指さないよう地面まで下ろさない） */
  const L = new Lines(); for (const s of sites) { const sea = s.type === 'sea', y0 = sea ? 0 : s.y; L.add([s.x, y0, s.z], [s.x, s.top + 60, s.z], dim(0.5), { k: 1, w: 1.2, g: y0 }); if (!sea) continue; const P = Array.from({ length: 49 }, (_, j) => [s.x + Math.cos(j * Math.PI / 24) * 60, y0 + 2, s.z + Math.sin(j * Math.PI / 24) * 60]); L.path(P, dim(0.6), { k: 1, w: 1.1, g: y0 }); }
  const stems = L.mesh(lineMat(), 7);
  /* 柱を包む、うすい光の筒 */
  const vp = [], vn = [], vi = []; for (const s of sites) for (let j = 0; j < 40; j++) { const k = vp.length / 3, p = a => [Math.cos(a) * s.r, Math.sin(a) * s.r]; for (const [a, y] of [[j, s.y], [j + 1, s.y], [j + 1, s.top], [j, s.top]]) { const [x, z] = p(a * Math.PI / 20); vp.push(s.x + x, y, s.z + z); vn.push(x / s.r, (y - s.y) / Math.max(1, s.top - s.y), z / s.r); } vi.push(k, k + 1, k + 2, k, k + 2, k + 3); }
  const vg = new THREE.BufferGeometry(); vg.setAttribute('position', new THREE.Float32BufferAttribute(vp, 3)); vg.setAttribute('n', new THREE.Float32BufferAttribute(vn, 3)); vg.setIndex(vi);
  const own4 = { uVeil: { value: 1 } }, veil = new THREE.Mesh(vg, raw(COMMON + /* glsl */`uniform mat4 viewMatrix, projectionMatrix; in vec3 position, n; out vec3 vN, vV; void main(){ vec4 v = viewMatrix * vec4(position, 1.); vN = mat3(viewMatrix) * vec3(n.x, 0., n.z); vV = -v.xyz; gl_Position = projectionMatrix * v; }`,
    COMMON + /* glsl */`uniform float uVeil; in vec3 vN, vV; out vec4 o; void main(){ float f = 1. - abs(dot(normalize(vN), normalize(vV))), a = (.012 + .075 * pow(f, 3.)) * uVeil; o = vec4(BONE * a, a * .5); }`, own4, { ...BLEND, side: THREE.DoubleSide }));
  /* 空の升目。1升がアドレスの先頭1桁（/8）の範囲 */
  const G = new Lines(); for (let j = 0; j <= 16; j++) { const q = (j - 8) * SKY.size / 16, h = SKY.size / 2; for (let i = 0; i < 16; i++) { const a = (i - 8) * SKY.size / 16, b = a + SKY.size / 16; G.add([SKY.x + q, SKY.y, SKY.z + a], [SKY.x + q, SKY.y, SKY.z + b], dim(0.20), { k: 3, w: 1 }); G.add([SKY.x + a, SKY.y, SKY.z + q], [SKY.x + b, SKY.y, SKY.z + q], dim(0.20), { k: 3, w: 1 }); } }
  const grid = G.mesh(lineMat(), 7);
  /* 空の点 */
  const r = new Reader(intel.sky), rnd = rng('sky'), sp = [], sk = [], own2 = { uSky: { value: new THREE.Vector4(0, 0, 0, 0) }, uSkyR: { value: 9e4 } }, tk = []; let k = 0; const cell = SKY.size / 256;
  while (r.p < r.a.length) { k += r.u(); const n = r.u(), j = r.u(), t = r.u(), [hx, hy] = hil(k); for (let i = 0; i < n; i++) { const p = [SKY.x + (hx - 128 + rnd()) * cell, SKY.y + (rnd() - 0.5) * 260, SKY.z + (hy - 128 + rnd()) * cell], kd = i < t ? 2 : i < j ? 1 : 0; sp.push(...p); sk.push(kd, rnd()); if (kd === 2) tk.push(p); } }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); sg.setAttribute('k', new THREE.Float32BufferAttribute(sk, 2)); const sky = new THREE.Points(sg, raw(SKY_VS, DOT_FS, own2, { ...BLEND, depthTest: true }));
  /* 落ちる光。空の点の順に、IPの順で割り当てる */
  const ord = ips.slice().sort((a, b) => ipNum(a.ip) - ipNum(b.ip)), da = [], db = []; ord.forEach((o, j) => { const s = tk[Math.min(j, tk.length - 1)] || [SKY.x, SKY.y, SKY.z]; o.delay = o.site.type === 'ward' ? 0.32 * hash(o.ip + 'd') : 0.58 + 0.42 * hash(o.ip + 'd'); da.push(...s, o.delay); db.push(o.x, o.y, o.z, o.lv === 2 ? 1 : 0); });
  const dg = new THREE.InstancedBufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3)); dg.setIndex([0, 1, 2, 0, 2, 3]); dg.setAttribute('a', new THREE.InstancedBufferAttribute(new Float32Array(da), 4)); dg.setAttribute('b', new THREE.InstancedBufferAttribute(new Float32Array(db), 4)); dg.instanceCount = ord.length;
  const own3 = { uDrop: { value: 0 } }, drops = new THREE.Mesh(dg, raw(DROP_VS, DROP_FS, own3, { ...BLEND, side: THREE.DoubleSide }));
  [[stems, 7], [grid, 7], [veil, 8], [rings, 9], [sky, 10], [drops, 11]].forEach(([m, o]) => { m.frustumCulled = false; m.renderOrder = o; scene.add(m); });
  return { st, rings, stems, veil, grid, sky, drops, uVeil: own4.uVeil, uSky: own2.uSky.value, uSkyR: own2.uSkyR, uDrop: own3.uDrop, dots: sp.length / 3 };
}
export const ipNum = s => s.includes(':') ? 5e9 + hash(s) : s.split('.').reduce((a, v) => a * 256 + +v, 0);
