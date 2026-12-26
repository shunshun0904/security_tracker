// 街の外の3つの場面：地下街の通路、3つの端末、輪郭だけの人。長さの単位はメートル。
// 通路の床・壁・天井・扉は、国の3D都市モデルにある実在の八重洲の地下街の形。灯り・看板・突き当たりの扉は演出。
import * as THREE from 'three';
import { INK, U, BONE, EMBER, ICE, dim, Lines, raw, lineMat, canvasTex } from './scene.js';
import { rng } from './city.js';

/* ===== 室内の面：タイルの目地、閉じた店のシャッター、灯り ===== */
const IN_VS = /* glsl */`
precision highp float; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; in vec3 position; in vec2 m;
out vec3 vP; out float vDist; flat out vec2 vK;
void main(){ vec4 w = modelMatrix * vec4(position, 1.), v = viewMatrix * w; vP = w.xyz; vK = m; vDist = length(v.xyz); gl_Position = projectionMatrix * v; }`;
const IN_FS = /* glsl */`
precision highp float; uniform vec4 uR; uniform vec2 uO, uFog; uniform float uBand, uN, uPx, uT, uFace, uStrip; uniform vec4 uLamp[3];
const vec3 BONE = vec3(.902, .882, .835), EMBER = vec3(1., .541, .122);
float h1(float p){ p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h3(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
in vec3 vP; in float vDist; flat in vec2 vK; out vec4 o; // vK.x: 0 小物 1 床 2 壁 3 天井 4 灯り 5 黒 6 店の入口
void main(){
  float s = length(vP.xz - uO), d = uR.z - s; if (d < 0.) discard;
  int k = int(vK.x + .5); vec3 N = normalize(cross(dFdx(vP), dFdy(vP))), c; if (dot(N, cameraPosition - vP) < 0.) N = -N;
  vec2 g = abs(N.y) > .7 ? vP.xz : vec2(abs(N.x) > abs(N.z) ? vP.z : vP.x, vP.y);
  if (k == 4) c = BONE * (vK.y > .5 ? .95 : .10 + .5 * step(.5, h3(vec3(uN, vK.y * 99., 1.))));
  else {
    c = k == 1 ? vec3(.024, .028, .039) : k == 2 ? vec3(.030, .034, .047) : k == 3 ? vec3(.014, .016, .023) : k == 5 ? vec3(.008, .009, .013) : k == 6 ? vec3(.021, .024, .034) : vec3(.020, .023, .032);
    vec2 t = k == 1 ? vec2(.60) : k == 3 ? vec2(1.2, .6) : k == 6 ? vec2(40., .085) : vec2(.60, .30), q = g / t, fw = max(fwidth(q), vec2(1e-5));
    vec2 l = (1. - smoothstep(vec2(0.), 1.2 * fw, abs(fract(q + .5) - .5))) * smoothstep(vec2(.42), vec2(.14), fw);
    if (k == 1 || k == 2 || k == 3) c += BONE * max(l.x, l.y) * (k == 1 ? .085 : k == 2 ? .10 : .05);
    if (k == 6) c += BONE * (l.y * .15 + .012 * smoothstep(.42, .14, fw.y) + .02 * step(.42, fw.y)); // シャッターの桟
    if (uStrip > 0. && k != 3) { // 天井の灯りの照り返し
      float a = abs(vP.x), pool = .5 + .5 * cos(vP.z * 6.2831853 / 3.2); c += BONE * (k == 1 ? .075 * exp(-(vP.x + .2) * (vP.x + .2) * 1.1) * (.35 + .65 * pool) : .020 * (.4 + .6 * pool)) * uStrip;
      if (k == 1) { vec2 f = fwidth(vP.xz / .075); float bx = vP.x + 1.25; if (abs(bx) < .15) { vec2 u = fract(vP.xz / .075) - .5; c += EMBER * (.05 + .42 * smoothstep(.34, .22, length(u)) * smoothstep(.6, .2, max(f.x, f.y)) + .10 * smoothstep(.2, .6, max(f.x, f.y))) * uStrip; } }
    }
    for (int j = 0; j < 3; j++) if (uLamp[j].w > 0.) { vec3 L = uLamp[j].xyz - vP; float r = length(L); c += vec3(.78, .84, .92) * uLamp[j].w * max(dot(N, L / r), 0.) / (1. + 5.5 * r * r); }
  }
  float f = clamp(1. - d / uBand, 0., 1.) * step(uR.z, 1900.);
  if (f > 0.) { // 走査が届いた直後
    float fw = max(max(fwidth(g.x), fwidth(g.y)), 1e-5), sp = .05 * exp2(ceil(log2(max(fw * 5.5 / .05, 1.))));
    vec2 id = floor(g / sp); float r = length((fract(g / sp) - .5) * sp / fw);
    c = mix(c, c * .4, f) + BONE * smoothstep(1.5, .6, r / uPx) * step(h3(vec3(id, uN)), .25 + .5 * f) * (.3 + .6 * f) + BONE * .8 * exp(-d * d * 60.);
  }
  o = vec4(mix(c, vec3(.0135, .0175, .027), smoothstep(uFog.x, uFog.y, vDist)) * uFace, 1.);
}`.replace('uniform vec4 uR;', 'uniform vec4 uR; uniform vec3 cameraPosition;');
const inMat = own => raw(IN_VS, IN_FS, { uStrip: { value: 0 }, uLamp: { value: [0, 1, 2].map(() => new THREE.Vector4(0, 0, 0, 0)) }, ...own }, { side: THREE.DoubleSide });

/* 種類つきの面を集める */
class Solid {
  constructor() { this.p = []; this.m = []; this.ix = []; }
  quad(P, kind, seed = 0) { const s = this.p.length / 3; for (const p of P) { this.p.push(...p); this.m.push(kind, seed); } this.ix.push(s, s + 1, s + 2, s, s + 2, s + 3); }
  tris(V, F, kind) { const s = this.p.length / 3; for (const p of V) { this.p.push(...p); this.m.push(kind, 0); } for (const f of F) this.ix.push(s + f[0], s + f[1], s + f[2]); }
  prism(q, y0, y1, kind = 0) { q.forEach((p, j) => { const n = q[(j + 1) % q.length]; this.quad([[p[0], y0, p[1]], [n[0], y0, n[1]], [n[0], y1, n[1]], [p[0], y1, p[1]]], kind); }); if (q.length === 4) this.quad(q.map(p => [p[0], y1, p[1]]), kind); }
  mesh(mat) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('m', new THREE.Float32BufferAttribute(this.m, 2)); g.setIndex(this.ix); const me = new THREE.Mesh(g, mat); me.frustumCulled = false; return me; }
}
function board(tex, w, h, x, y, z, ry = 0, rx = 0) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-w / 2, -h / 2, 0, w / 2, -h / 2, 0, w / 2, h / 2, 0, -w / 2, h / 2, 0], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2)); g.setIndex([0, 1, 2, 0, 2, 3]);
  const mat = raw(/* glsl */`precision highp float; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; in vec3 position; in vec2 uv; out vec2 vUv; out float vD; void main(){ vec4 v = viewMatrix * modelMatrix * vec4(position, 1.); vUv = uv; vD = length(v.xyz); v.xyz *= .998; gl_Position = projectionMatrix * v; }`,
    /* glsl */`precision highp float; uniform sampler2D tex; uniform float uGlow; uniform vec2 uFog; in vec2 vUv; in float vD; out vec4 o; void main(){ vec3 c = texture(tex, vUv).rgb; o = vec4(c * uGlow * mix(1., .05, smoothstep(uFog.x * 1.2, uFog.y * 1.2, vD)), 1.); }`,
    { tex: { value: tex }, uGlow: { value: 1 } }, { side: THREE.DoubleSide });
  const m = new THREE.Mesh(g, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, 0, 'YXZ'); m.renderOrder = 2; m.frustumCulled = false; return m;
}
/* 文字を幅に合わせて折り返す。英単語とカタカナ語の途中では切らない */
export function wrap(g, text, width) {
  const words = text.match(/[A-Za-z0-9$.,'’"“”&{}()\-–—:%]+ ?|[ァ-ヶー]{2,8}|[^\x00-\x7f]|./g) || [], out = []; let line = '';
  for (const w of words) { if (line && g.measureText(line + w).width > width && !/^[、。，．）」』ー・]/.test(w)) { out.push(line.trimEnd()); line = w.trimStart(); } else line += w; }
  if (line) out.push(line.trimEnd()); return out;
}
const paint = (w, h, f) => { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const g = cv.getContext('2d'); g.fillStyle = '#080A0F'; g.fillRect(0, 0, w, h); g.textBaseline = 'alphabetic'; f(g, w, h); return canvasTex(cv); };
const fit = (g, s, px, w, face, weight = 700) => { do g.font = `${weight} ${px}px ${face}`; while (g.measureText(s).width > w && (px -= 3) > 30); return px; };

/* ===== 地下街の通路。実測の形を、歩く向きが −z になるよう回して置く ===== */
export const HALL = { o: [215.4, 105.5], d: [0.89059, 0.45481], floor: -1.85, start: 52, signs: [74, 112, 150], end: 187.2 };
export function buildHall(mall, rows, F1, F2) {
  const sc = new THREE.Scene(), L = new Lines(), S = new Solid(), { o, d, floor } = HALL, to = p => { const x = p[0] - o[0], z = p[2] - o[1]; return [-x * d[1] + z * d[0], p[1], -(x * d[0] + z * d[1])]; }, at = { k: 6, w: 1.3 };
  const near = (a, b) => Math.min(Math.hypot(a[0], a[2] + HALL.start + 60), Math.hypot(b[0], b[2] + HALL.start + 60)) < 170, P = {};
  for (const [kind, k, b] of [['FloorSurface', 1, 0.5], ['InteriorWallSurface', 2, 0.72], ['CeilingSurface', 3, 0.36], ['Door', 5, 0.8], ['ClosureSurface', 6, 0.62]]) {
    const q = mall.parts[kind]; if (!q) continue; const V = P[kind] = q.V.map(to); S.tris(V, q.F, k);
    q.E.forEach(([i, j], n) => { if (near(V[i], V[j])) L.add(V[i], V[j], dim(b, kind === 'Door' ? EMBER : BONE), { ...at, seed: n * 0.013 % 1 }); });
  }
  /* 天井の高さ（その場所の真上にある天井の面から読む） */
  const roof = (x, z) => { let y = 1e9; const V = P.CeilingSurface; for (const [a, b, c] of mall.parts.CeilingSurface.F) { const A = V[a], B = V[b], C = V[c], w = (B[0] - A[0]) * (C[2] - A[2]) - (C[0] - A[0]) * (B[2] - A[2]); if (Math.abs(w) < 1e-6) continue; const u = ((x - A[0]) * (C[2] - A[2]) - (C[0] - A[0]) * (z - A[2])) / w, v = ((B[0] - A[0]) * (z - A[2]) - (x - A[0]) * (B[2] - A[2])) / w; if (u >= -1e-3 && v >= -1e-3 && u + v <= 1.001) y = Math.min(y, A[1] + u * (B[1] - A[1]) + v * (C[1] - A[1])); } return y < 1e8 ? y : 1.15; };
  const rnd = rng('hall'), mid = -0.2;
  for (let s = 4; s < HALL.end - 1; s += 3.2) { const z = -s, y = Math.min(roof(mid - 1.1, z - 0.8), roof(mid + 1.1, z - 0.8), roof(mid, z)) - 0.02, on = rnd() > 0.10 + s / 700 ? 1 : rnd() * 0.45; if (y < 0.6) continue;
    for (const x of [mid - 1.15, mid + 1.15]) { S.quad([[x - 0.1, y, z], [x + 0.1, y, z], [x + 0.1, y, z - 1.7], [x - 0.1, y, z - 1.7]], 4, on); L.loop([[x - 0.13, y, z + 0.04], [x + 0.13, y, z + 0.04], [x + 0.13, y, z - 1.74], [x - 0.13, y, z - 1.74]], dim(0.6), { ...at, w: 1 }); } }
  /* 吊り看板：記録から分かること */
  const glow = []; rows.forEach((r, j) => {
    const z = -HALL.signs[j], y = 0.31; const tex = paint(2048, 296, (g, W, H) => { // 天井の低いところ（床から2.5m）に収まる、横長の板
      g.strokeStyle = INK.bone; g.lineWidth = 6; g.strokeRect(8, 8, W - 16, H - 16); g.fillStyle = INK.ember; g.fillRect(28, 28, 380, H - 56); g.fillStyle = '#0A0704'; g.textAlign = 'center'; const q = fit(g, r.head, 118, 320, F1); g.fillText(r.head, 218, H / 2 + q * 0.36);
      g.textAlign = 'left'; g.fillStyle = INK.bone; const px = fit(g, r.big, 116, W - 500, F1), two = !!r.small; g.fillText(r.big, 452, two ? 150 : H / 2 + px * 0.36); if (two) { g.fillStyle = '#C9C4B8'; fit(g, r.small, 58, W - 500, F2, 500); g.fillText(r.small, 454, 236); } });
    const m = board(tex, 4.3, 0.62, mid, y, z); sc.add(m); glow.push(m); for (const x of [mid - 1.2, mid + 1.2]) L.add([x, y + 0.31, z], [x, Math.max(y + 0.32, roof(x, z)), z], dim(0.7), at);
  });
  /* 突き当たりの扉：持ち主 */
  { const y = floor, z = -HALL.end, h = 2.15; S.quad([[-3.4, y, z - 0.02], [3.2, y, z - 0.02], [3.2, 2.4, z - 0.02], [-3.4, 2.4, z - 0.02]], 2); S.quad([[mid - 0.62, y, z + 0.02], [mid + 0.62, y, z + 0.02], [mid + 0.62, y + h, z + 0.02], [mid - 0.62, y + h, z + 0.02]], 5);
    for (const k of [0, 0.1]) L.path([[mid - 0.62 - k, y, z + 0.03], [mid - 0.62 - k, y + h + k, z + 0.03], [mid + 0.62 + k, y + h + k, z + 0.03], [mid + 0.62 + k, y, z + 0.03]], dim(k ? 0.6 : 1.1, k ? BONE : EMBER), { ...at, w: k ? 1.2 : 2.2 }); L.add([mid + 0.44, y + 1.0, z + 0.05], [mid + 0.44, y + 1.2, z + 0.05], dim(1), { ...at, w: 2.5 });
    const t = board(paint(1024, 420, (g, W, H) => { g.fillStyle = INK.bone; g.fillRect(0, 0, W, H); g.fillStyle = '#0A0C11'; g.textAlign = 'center'; g.font = `700 168px ${F1}`; g.fillText('持ち主', W / 2, 214); g.font = `700 62px ${F2}`; g.fillText('この先は、正式な手続きが必要', W / 2, 336, W - 60); }), 1.0, 0.41, mid, y + 1.52, z + 0.04); sc.add(t); glow.push(t); }
  const fm = S.mesh(inMat({ uStrip: { value: 1 } })), lm = L.mesh(lineMat()); sc.add(fm, lm); sc.userData = { glow, lines: lm }; return sc;
}

/* ===== 3つの端末 ===== */
export const DESKS = [[-1.52, 0.02, 0.42], [0, -0.30, 0], [1.52, 0.02, -0.42]]; // x, z, 向き
export function buildDesks(rows, F1, F2) {
  const sc = new THREE.Scene(), L = new Lines(), S = new Solid(), o = { k: 6, w: 1.4 }, mat = inMat(), sm = [], tops = [];
  S.quad([[-14, 0, 9], [14, 0, 9], [14, 0, -11], [-14, 0, -11]], 1);
  DESKS.forEach(([dx, dz, a], j) => {
    const c = Math.cos(a), s = Math.sin(a), at = (x, z) => [dx + x * c + z * s, dz - x * s + z * c], box = (x0, y0, z0, x1, y1, z1, k, bt = 0.8) => { const q = [at(x0, z0), at(x1, z0), at(x1, z1), at(x0, z1)]; S.prism(q, y0, y1); L.prism(q, y0, y1, dim(k), o, bt); };
    box(-0.62, 0.70, -0.34, 0.62, 0.74, 0.34, 0.8); for (const x of [-0.58, 0.54]) for (const z of [-0.33, 0.29]) box(x, 0, z, x + 0.04, 0.70, z + 0.04, 0.4, 0); // 机
    box(-0.23, 0.74, -0.05, 0.23, 0.758, 0.27, 0.9); for (let r = 0; r < 5; r++) { const z = 0.005 + r * 0.032, p = at(-0.19, z), q = at(0.19, z); L.add([p[0], 0.76, p[1]], [q[0], 0.76, q[1]], dim(0.35), { ...o, w: 1 }); } // 本体
    { const t = [2.45, -0.62, -2.5][j], ct = Math.cos(t), st = Math.sin(t), [ox, oz] = [[-0.66, 0.70], [0.56, 0.72], [0.66, 0.70]][j], rot = (x, z) => at(ox + x * ct + z * st, oz - x * st + z * ct), cb = (x0, y0, z0, x1, y1, z1, k) => { const q = [rot(x0, z0), rot(x1, z0), rot(x1, z1), rot(x0, z1)]; S.prism(q, y0, y1); L.prism(q, y0, y1, dim(k), o, 0.8); }; // 椅子
      cb(-0.22, 0.42, -0.21, 0.22, 0.46, 0.21, 0.55); cb(-0.21, 0.58, 0.2, 0.21, 0.92, 0.235, 0.55); cb(-0.018, 0.1, -0.018, 0.018, 0.42, 0.018, 0.4); cb(-0.22, 0.05, -0.02, 0.22, 0.09, 0.02, 0.35); cb(-0.02, 0.05, -0.22, 0.02, 0.09, 0.22, 0.35); }
    box(0.40, 0.74, -0.08, 0.48, 0.83, 0.0, 0.5); // マグカップ
    const tilt = 0.24, sh = 0.32, Q = (x, t) => { const [px, pz] = at(x, -0.055 - Math.sin(tilt) * sh * t); return [px, 0.765 + Math.cos(tilt) * sh * t, pz]; }; L.loop([Q(-0.24, 0), Q(0.24, 0), Q(0.24, 1.02), Q(-0.24, 1.02)], dim(0.95), { ...o, w: 1.8 }); // 開いた画面
    const r = rows[j], tex = paint(1200, 800, (g, W, H) => {
      g.fillStyle = '#0B0E15'; g.fillRect(0, 0, W, H); g.fillStyle = r.blank ? '#8E8A80' : INK.ember; g.fillRect(56, 60, 16, 92); fit(g, r.name, 92, W - 170, F1); g.fillText(r.name, 104, 138); g.fillStyle = INK.bone; g.font = `500 54px ${F1}`; g.fillText(r.date, 56, 246);
      let y = 372; const px = fit(g, r.who, 96, W - 112, F1); g.fillStyle = r.blank ? '#8E8A80' : INK.bone; g.fillText(r.who, 56, y); y += px * 0.5 + 60; g.fillStyle = '#A9A498'; g.font = `400 56px ${F2}`; for (const t of wrap(g, r.how, W - 112)) { g.fillText(t, 56, y); y += 80; } });
    const mid = Q(0, 0.51), m = board(tex, 0.46, 0.306, mid[0], mid[1], mid[2], a, -tilt); m.material.uniforms.uGlow.value = 1.15; sc.add(m); sm.push(m); tops.push(Q(0, 1.02)); mat.uniforms.uLamp.value[j].set(mid[0] + s * 0.16, mid[1] + 0.02, mid[2] + c * 0.16, 0.9);
  });
  sc.add(S.mesh(mat), L.mesh(lineMat())); sc.userData = { lamp: mat.uniforms.uLamp.value, screens: sm, tops, rows }; return sc;
}

/* ===== 水平に切った輪郭線だけで描く人の頭。特定の誰かの顔ではない ===== */
const el = (x, y, z, cx, cy, cz, rx, ry, rz) => { const a = (x - cx) / rx, b = (y - cy) / ry, c = (z - cz) / rz, k0 = Math.hypot(a, b, c), k1 = Math.hypot(a / rx, b / ry, c / rz); return k1 < 1e-6 ? -Math.min(rx, ry, rz) : k0 * (k0 - 1) / k1; };
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
function body(x, y, z) {
  const ax = Math.abs(x); let d = el(x, y, z, 0, 0.30, -0.10, 0.73, 0.74, 0.90);
  d = smin(d, el(x, y, z, 0, -0.16, 0.20, 0.57, 0.72, 0.56), 0.26); d = smin(d, el(x, y, z, 0, -0.64, 0.27, 0.39, 0.33, 0.42), 0.2);
  d = smin(d, el(x, y, z, 0, -0.90, 0.50, 0.17, 0.11, 0.17), 0.17); d = smin(d, el(ax, y, z, 0.36, -0.20, 0.48, 0.19, 0.16, 0.21), 0.18);
  d = smin(d, el(x, y, z, 0, 0.13, 0.63, 0.45, 0.09, 0.15), 0.14); d = smin(d, el(x, y, z, 0, -0.13, 0.76, 0.075, 0.25, 0.14), 0.09);
  d = smin(d, el(x, y, z, 0, -0.31, 0.85, 0.10, 0.08, 0.13), 0.08); d = -smin(-d, el(ax, y, z, 0.265, -0.02, 0.84, 0.165, 0.10, 0.17), 0.10);
  d = smin(d, el(x, y, z, 0, -0.60, 0.67, 0.18, 0.05, 0.10), 0.09); d = smin(d, el(ax, y, z, 0.70, -0.10, -0.08, 0.055, 0.17, 0.11), 0.07);
  d = smin(d, Math.max(Math.hypot(x / 0.98, (z + 0.18 - (y + 1) * 0.12)) - 0.36, y + 0.7, -2.3 - y), 0.24);
  return smin(d, el(x, y, z, 0, -2.26, -0.24, 1.62, 0.62, 0.60), 0.5);
}
export function buildFigure() {
  const sc = new THREE.Scene(), Y0 = -2.5, Y1 = 1.045, NS = 118, NT = 150, R = [], pos = [], ix = [], seg = [];
  for (let s = 0; s <= NS; s++) { const y = Y0 + (Y1 - Y0) * (1 - Math.pow(1 - s / NS, 1.12)), row = [];
    for (let t = 0; t < NT; t++) { const a = (t / NT) * Math.PI * 2, c = Math.sin(a), k = Math.cos(a), zc = y > -0.75 ? 0.05 : -0.16; let lo = 0, hi = 2.1; for (let r = 2.1; r > 0; r -= 0.07) if (body(c * r, y, zc + k * r) < 0) { lo = r; hi = r + 0.07; break; } for (let j = 0; j < 9; j++) { const m = (lo + hi) / 2; if (body(c * m, y, zc + k * m) < 0) lo = m; else hi = m; } row.push([c * lo, y, zc + k * lo]); } R.push(row); }
  const nrm = p => { const e = 0.012, d = body(...p), n = [body(p[0] + e, p[1], p[2]) - d, body(p[0], p[1] + e, p[2]) - d, body(p[0], p[1], p[2] + e) - d], l = Math.hypot(...n) || 1; return n.map(v => v / l); }, N = R.map(r => r.map(nrm));
  R.forEach((r, s) => r.forEach((p, t) => { pos.push(...p); if (s < NS) { const a = s * NT + t, b = s * NT + (t + 1) % NT; ix.push(a, b, b + NT, a, b + NT, a + NT); } }));
  for (let s = 0; s <= NS; s++) for (let t = 0; t < NT; t++) { const u = (t + 1) % NT; seg.push(...R[s][t], ...R[s][u], ...N[s][t], ...N[s][u], s / NS, t / NT); }
  const own = { uHot: 1, uJit: 0, uDrop: 0, uRise: 1, uId: 0, uTone: 0 }, sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); sg.setIndex(ix);
  const g = new THREE.InstancedBufferGeometry(), buf = new THREE.InstancedInterleavedBuffer(new Float32Array(seg), 14); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  [['a', 3, 0], ['b', 3, 3], ['na', 3, 6], ['nb', 3, 9], ['e', 2, 12]].forEach(([n, s, k]) => g.setAttribute(n, new THREE.InterleavedBufferAttribute(buf, s, k))); g.instanceCount = seg.length / 14;
  const J = /* glsl */`float h2(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float jit(float y){ float s = floor(y * 34.), w = floor(y * 7.); return ((h2(vec2(s, uN + uId * 7.)) - .5) * .5 + (h2(vec2(w, uN * 3. + uId)) - .5) * 1.6 * step(.6, h2(vec2(w, uN + 40.)))) * uJit; }`;
  const solid = u => raw(/* glsl */`precision highp float; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform float uN, uJit, uId; in vec3 position; ${J} out float vY; void main(){ vec3 p = position; vY = p.y; p.x += jit(p.y); p *= .992; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(p, 1.); }`,
    /* glsl */`precision highp float; uniform float uRise, uDrop; in float vY; out vec4 o; void main(){ if ((vY + 2.5) / 3.55 > uRise || uDrop > .6) discard; o = vec4(.0125, .0155, .024, 1.); }`, u);
  const line = u => raw(/* glsl */`precision highp float; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform vec2 uRes; uniform float uN, uPx, uJit, uId; in vec3 position, a, b, na, nb; in vec2 e; out vec3 vN, vV; out float vD, vH, vS, vT; ${J}
void main(){ vec3 p = a, q = b; p.x += jit(p.y); q.x += jit(q.y); vec4 va = viewMatrix * modelMatrix * vec4(p, 1.), vb = viewMatrix * modelMatrix * vec4(q, 1.); vec4 A = projectionMatrix * va, B = projectionMatrix * vb;
  vec2 d = (B.xy / B.w - A.xy / A.w) * uRes; float L = length(d); d = L > 1e-4 ? d / L : vec2(1., 0.); float hw = .62 * uPx, pad = hw + 1.; vec4 P = position.x < .5 ? A : B; P.xy += (vec2(-d.y, d.x) * position.y * pad + d * (position.x * 2. - 1.) * .4) / (uRes * .5) * P.w;
  vN = mat3(modelMatrix) * (position.x < .5 ? na : nb); vV = -(position.x < .5 ? va : vb).xyz; vD = position.y * pad; vH = hw; vS = e.x; vT = e.y; gl_Position = P; }`,
    /* glsl */`precision highp float; uniform mat4 viewMatrix; uniform float uN, uHot, uDrop, uRise, uId, uTone; in vec3 vN, vV; in float vD, vH, vS, vT; out vec4 o; float h2(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main(){ if (vS > uRise || h2(vec2(floor(vS * 119.), uN + uId * 13.)) < uDrop || h2(vec2(floor(vT * 60.) + floor(vS * 119.) * 61., uN)) < uDrop * .8) discard; vec3 n = normalize(mat3(viewMatrix) * vN), v = normalize(vV); float f = dot(n, v), rim = pow(1. - clamp(f, 0., 1.), 2.6);
  float l = max(dot(n, normalize(vec3(-.55, .62, .62))), 0.); vec3 c = vec3(.902, .882, .835) * (.07 + .78 * l * sqrt(l)) + mix(vec3(1., .541, .122), vec3(.561, .78, .91), uTone) * rim * 1.25; c *= uHot; // uTone: 縁の色（0 橙、1 青）
  float al = clamp(vH + .5 - abs(vD), 0., 1.) * smoothstep(0., .11, vS); o = vec4(c * al, al * .9); }`, u, { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
  /* 1つの輪郭が、2つに分かれる：使った者と、使われた者 */
  const heads = [0, 1].map(j => { const u = Object.fromEntries(Object.entries(own).map(([k, v]) => [k, { value: v }])); u.uId.value = j; const h = new THREE.Group(), s = new THREE.Mesh(sg, solid(u)), l = new THREE.Mesh(g, line(u)); s.frustumCulled = l.frustumCulled = false; l.renderOrder = 5; h.add(s, l); h.userData = { u }; sc.add(h); return h; });
  sc.userData = { heads }; return sc;
}
