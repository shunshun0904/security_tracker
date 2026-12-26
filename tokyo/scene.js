// 東京を描くための部品：共有する値、線・建物・地面の描き方、仕上げの画面処理。
// 線が素材で、面は闇（黒い面が奥の線を隠す）。長さはメートル、x=東、z=南、東京駅が原点。
// 動きはすべて「渡された状態」だけで決まる。乱数も時刻から決めるので、同じ時刻なら必ず同じ絵になる。
import * as THREE from 'three';

export const INK = { void: '#05070B', slab: '#0B0D13', bone: '#E6E1D5', ash: '#6F6B66', ember: '#FF8A1F', ice: '#8FC7E8' };
export const col = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
export const BONE = col(INK.bone), EMBER = col(INK.ember), ICE = col(INK.ice), dim = (k, c = BONE) => c.map(v => v * k);
export const FAR = 9e4; // 「走査が終わっている」ことを表す距離

/* ===== 画面全体で共有する値 ===== */
export const U = {
  uT: { value: 0 }, uN: { value: 0 }, uRes: { value: new THREE.Vector2(1920, 1080) }, uPx: { value: 1 },
  uWard: { value: null },                                      // 区ごとの状態（注目・除外・明るさ・補助色）
  uO: { value: new THREE.Vector2() },                          // 走査の中心
  uR: { value: new THREE.Vector4(FAR, FAR, FAR, FAR) },        // 走査が届いた距離：線路・道路と地面・建物・人
  uBand: { value: 700 },                                       // 届いた直後、点の列で見える幅
  uW: { value: new THREE.Vector4(0, 0, -1, 0) },               // 広がる波：中心 x,z・半径・強さ
  uX: { value: 0 },                                            // 地上の透け具合（0=不透明、1=地下が見える）
  uFog: { value: new THREE.Vector2(5000, 26000) },
  uReal: { value: 0 },                                         // 1で「夜景」の見え方
  uDeep: { value: 0 },                                         // 地下の走査が届いた深さ
  uRail: { value: 1 }, uLine: { value: 1 }, uFace: { value: 1 }, uPale: { value: 1 }, // uPale: 粗い画質のとき、街の線を暗くする割合
};

export const COMMON = /* glsl */`
precision highp float; precision highp int; precision highp sampler2D;
uniform float uT, uN, uPx, uBand, uX, uReal, uDeep, uRail, uLine, uFace, uPale;
uniform vec2 uRes, uO, uFog; uniform vec4 uR, uW; uniform sampler2D uWard;
const vec3 BONE = vec3(${BONE.map(v => v.toFixed(4))}), EMBER = vec3(${EMBER.map(v => v.toFixed(4))}), ICE = vec3(${ICE.map(v => v.toFixed(4))}), VOID = vec3(.0135, .0175, .027);
float h1(float p){ p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h2(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float h3(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
/* 走査は地面を広がり、壁をのぼる：水平距離＋高さの2.5倍 */
float scanS(vec2 p, float up){ return length(p - uO) + 2.5 * max(up, 0.); }
float waveAt(vec2 p){ float d = uW.z - length(p - uW.xy); return uW.w * (exp(-d * d / 9.e4) + step(0., d) * .4 * exp(-d / 900.)); }
vec4 state(float i){ return i < -.5 || i > 48.5 ? vec4(0.) : texelFetch(uWard, ivec2(int(i + .5), 0), 0); }
`;

const DOTS = /* glsl */`
float dots(vec2 g, float sp, float px, out vec2 id){ // 画面上で詰まりすぎない点の格子
  vec2 fw = max(fwidth(g), vec2(1e-5)); float f = max(fw.x, fw.y);
  float s = sp * exp2(ceil(log2(max(f * 5.5 / sp, 1.))));
  id = floor(g / s); vec2 q = (fract(g / s) - .5) * s / fw;
  return smoothstep(px + .5, px - .5, length(q));
}
`;

/* ===== 線：画面上の太さが一定の細い板を、線の数だけ並べる ===== */
const LINE_VS = COMMON + /* glsl */`
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
in vec3 position; in vec3 a, b, c; in vec4 m; in vec3 e; // m: 区・太さ・種・種類　e: 始点と終点の道のり、足元からの高さの基準
out vec3 vP, vC; out float vA, vD, vHW, vSeed, vDist, vUp; flat out int vK; flat out vec4 vS;
void main(){
  vec4 wa = modelMatrix * vec4(a, 1.), wb = modelMatrix * vec4(b, 1.);
  vec4 va = viewMatrix * wa, vb = viewMatrix * wb;
  float ta = 0., tb = 1., n = .3;
  if (-va.z < n && -vb.z < n) { gl_Position = vec4(2., 2., 2., 1.); return; }
  if (-va.z < n) ta = (n + va.z) / (va.z - vb.z); else if (-vb.z < n) tb = (n + va.z) / (va.z - vb.z);
  vec3 qa = mix(va.xyz, vb.xyz, ta), qb = mix(va.xyz, vb.xyz, tb);
  vec4 A = projectionMatrix * vec4(qa * .9988, 1.), B = projectionMatrix * vec4(qb * .9988, 1.);
  vec2 sa = A.xy / A.w * uRes * .5, sb = B.xy / B.w * uRes * .5, d = sb - sa; float L = length(d);
  d = L > 1e-3 ? d / L : vec2(1., 0.);
  float hw = m.y * uPx * .5, pad = hw + 1.;
  vec4 P = position.x < .5 ? A : B;
  vec2 off = vec2(-d.y, d.x) * position.y * pad + d * (position.x * 2. - 1.) * .5;
  P.xy += off / (uRes * .5) * P.w;
  float t = mix(ta, tb, position.x);
  vP = mix(wa.xyz, wb.xyz, t); vUp = vP.y - e.z; vC = c; vA = mix(e.x, e.y, t); vD = position.y * pad; vHW = hw; vSeed = m.z;
  vDist = length(mix(qa, qb, position.x)); vK = int(m.w + .5); vS = state(m.x);
  gl_Position = P;
}`;
/* 種類 = 層(0線路 1道路と境 2建物 4地下 6室内) + 10×模様(0実線 1列車 2破線) */
const LINE_FS = COMMON + /* glsl */`
uniform float uDim; in vec3 vP, vC; in float vA, vD, vHW, vSeed, vDist, vUp; flat in int vK; flat in vec4 vS; out vec4 o;
void main(){
  int layer = vK % 10, mode = vK / 10;
  float al = clamp(vHW + .5 - abs(vD), 0., 1.);
  float s = layer == 4 ? -vUp : scanS(vP.xz, vUp), R = layer == 0 ? uR.x : layer == 1 ? uR.y : layer == 4 ? uDeep : uR.z;
  float d = R - s; if (d < 0.) discard;
  vec3 c = vC; float lum = max(max(c.r, c.g), c.b);
  c *= 1. + vS.b * 1.3;
  c = mix(c, EMBER * max(lum * 1.5, .5), vS.r);
  c = mix(c, ICE * max(lum * 1.3, .45), vS.a);
  c *= 1. - .9 * vS.g;
  float w = layer < 4 ? waveAt(vP.xz) : 0.;
  c = mix(c, EMBER * 1.25, clamp(w, 0., 1.) * .85);
  float fw = max(fwidth(vA), 1e-5);
  if (mode == 1) { // 列車：線路の上を流れる光
    float q = fract((vA - uT * 240.) / 3100. + vSeed), tr = smoothstep(0., .004, q) * smoothstep(.085, .07, q);
    float on = layer == 4 ? 1. : uRail; c = c * on + BONE * tr * 1.1 * on;
  } else if (mode == 2) al *= step(.42, fract(vA / 260.));
  float band = layer == 4 ? 9. : uBand, f = clamp(1. - d / band, 0., 1.);
  if (f > 0. && R < FAR9) { // 届いた直後は、ところどころ欠けた点の列
    float unit = layer == 6 ? .05 : 4., cell = unit * exp2(ceil(log2(max(fw * 5. / unit, 1.)))), k = floor(vA / cell);
    al *= step(.42, fract(vA / cell)) * step(f * .62, h3(vec3(k, vSeed * 911., uN)));
    c = mix(c, BONE, f * .75) + BONE * f * f * f * .9;
  }
  float far = mix(1., .10, smoothstep(uFog.x, uFog.y, vDist));
  if (layer < 4) { al *= 1. - .78 * uX * (1. - max(vS.r, vS.b)); if (layer == 1 && vS.r < .01) c = mix(c, vec3(1., .66, .34) * (lum * 1.7 + .05) * (.55 + .45 * h1(floor(vA / 34.) + vSeed * 91.)), uReal); else al *= 1. - .72 * uReal; } // 夜景では道路が灯りの筋になる
  c *= far * uLine * uPale; if (uDim < 1.) al *= uDim * smoothstep(1200., 5200., vDist);
  o = vec4(c * al, al * .9);
}`.replaceAll('FAR9', '8.e4');

/* ===== 建物：壁は1枚ずつ、屋根は三角形で描き、輪郭の線は面の中に引く ===== */
const B_OUT = /* glsl */`
out vec3 vP; out vec2 vG; out float vDist, vUp; flat out vec4 vF; flat out vec4 vS; flat out vec3 vN;`;
const WALL_VS = COMMON + /* glsl */`
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
in vec3 position; in vec4 p; in vec4 q; in vec4 m; // p: 端点2つ　q: 地面・高さ・道のり・長さ　m: 区・種・旗
${B_OUT}
void main(){
  vec2 a = p.xy * .25, b = p.zw * .25, d = b - a; float L = q.w * .05, h = q.y * .25, base = q.x * .25 - 20., up = position.y > .5 ? h : -5.;
  vec4 w = modelMatrix * vec4(mix(a.x, b.x, position.x), base + up, mix(a.y, b.y, position.x), 1.), v = viewMatrix * w;
  vP = w.xyz; vUp = up; vG = vec2(position.x * L + q.z * .05, up); vF = vec4(q.z * .05, L, h, m.y / 255. + m.z * 2.); vN = vec3(d.y, 0., -d.x) / max(L, .01); vDist = length(v.xyz); vS = state(m.x);
  gl_Position = projectionMatrix * v;
}`;
const ROOF_VS = COMMON + /* glsl */`
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
in vec4 position; in vec4 m; // x, z, 屋上の標高, 高さ　m: 区・種・外周の辺
${B_OUT} out vec3 vB; flat out vec3 vM;
void main(){
  vec4 w = modelMatrix * vec4(position.x * .25, position.z * .25 - 20., position.y * .25, 1.), v = viewMatrix * w; int k = gl_VertexID % 3, f = int(m.z + .5);
  vP = w.xyz; vUp = position.w * .25; vG = w.xz; vF = vec4(0., 0., vUp, m.y / 255.); vN = vec3(0., 1., 0.); vDist = length(v.xyz); vS = state(m.x);
  vB = vec3(k == 0, k == 1, k == 2); vM = vec3(f & 1, (f >> 1) & 1, (f >> 2) & 1);
  gl_Position = projectionMatrix * v;
}`;
/* 詳しい立体（LOD2）。向きは面の傾きから求める */
const MESH_VS = COMMON + /* glsl */`
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
in vec3 position; in vec4 m; // m: 区・種・地面の標高・高さ
${B_OUT}
void main(){ vec4 w = modelMatrix * vec4(position, 1.), v = viewMatrix * w; vP = w.xyz; vUp = w.y - m.z; vG = vec2(0., vUp); vF = vec4(0., 0., m.w, m.y); vN = vec3(0.); vDist = length(v.xyz); vS = state(m.x); gl_Position = projectionMatrix * v; }`;
const BLD_FS = kind => COMMON + DOTS + /* glsl */`
in vec3 vP; in vec2 vG; in float vDist, vUp; flat in vec4 vF; flat in vec4 vS; flat in vec3 vN; ${kind === 'roof' ? 'in vec3 vB; flat in vec3 vM;' : ''} out vec4 o;
float edge(float d, float fw, float w){ return clamp(w * uPx * .5 + .5 - d / fw, 0., 1.); }
void main(){
  float s = scanS(vP.xz, vUp), R = uR.z; if (s > R) discard;
  if (uX > 0. && vS.r < .5) { float k = h2(floor(gl_FragCoord.xy / (2. * uPx)) + 3.7); if (k < uX * 1.02) discard; } // 地下を見せるとき、地上は網戸のように抜ける
  vec3 n = vN; vec2 g = vG; float seed = fract(vF.w), h = vF.z, ln = 0., size = 1.;
  ${kind === 'mesh' ? 'n = normalize(cross(dFdx(vP), dFdy(vP))); bool roof = abs(n.y) > .5; if (!roof) { vec2 t = normalize(vec2(-n.z, n.x) + 1e-6); g = vec2(dot(vP.xz, t), vUp); } else g = vP.xz;' : `const bool roof = ${kind === 'roof'};`}
  ${kind === 'wall' ? /* glsl */`
  float fu = max(fwidth(vG.x), 1e-4), fv = max(fwidth(vG.y), 1e-4), u = vG.x - vF.x; int fl0 = int(vF.w * .5);
  size = smoothstep(1.5, 7., min(vF.y / fu, h / fv) / uPx);
  ln = max(edge(h - vG.y, fv, 1.5), .9 * max((fl0 & 1) > 0 ? edge(u, fu, 1.3) : 0., (fl0 & 2) > 0 ? edge(vF.y - u, fu, 1.3) : 0.));` : ''}
  ${kind === 'roof' ? /* glsl */`
  vec3 fb = max(fwidth(vB), vec3(1e-5)), e = vec3(edge(vB.x, fb.x, 1.5), edge(vB.y, fb.y, 1.5), edge(vB.z, fb.z, 1.5)) * vM;
  size = smoothstep(2., 9., 1. / max(max(fb.x, fb.y), fb.z) / uPx); ln = max(max(e.x, e.y), e.z);` : ''}
  float tall = smoothstep(18., 70., h), lum = mix(.50 + .32 * seed, 1.1, tall), dimv = 1. - .85 * vS.g;
  vec3 c = roof ? vec3(.030, .035, .049) + vec3(.022, .024, .028) * tall : vec3(.017, .020, .030) + vec3(.017, .019, .025) * (.5 + .5 * n.x) + .010 * abs(n.x);
  c += BONE * (ln * lum * size + (1. - size) * (roof ? .19 : .105) * (.55 + .9 * tall + .5 * seed)) * dimv * uLine * uPale;
  if (!roof) { // 階の線と、ところどころの灯り。建物ごとに外壁の割り方が違う
    float fl = h > 45. ? 3.9 : 3.1, y = g.y / fl, fy = max(fwidth(y), 1e-5), pw = h > 45. ? 3.2 : 2.4, x = g.x / pw, fx = max(fwidth(x), 1e-5), sty = h1(seed * 97.3);
    float hl = (1. - smoothstep(0., 1.25 * fy, abs(fract(y + .5) - .5))) * smoothstep(.36, .15, fy), vl = (1. - smoothstep(0., 1.25 * fx, abs(fract(x + .5) - .5))) * smoothstep(.36, .15, fx);
    c += BONE * (sty < .45 ? hl : sty < .7 ? vl : max(hl, vl) * .8) * (.045 + .06 * tall) * dimv * (1. + 1.2 * vS.r) * uLine * uPale;
    vec2 id = floor(vec2(x * 1.6, y)), q = fract(vec2(x * 1.6, y)); float kk = smoothstep(.6, .25, max(fx * 1.6, fy)), box = step(.22, q.x) * step(q.x, .78) * step(.30, q.y) * step(q.y, .76), rnd = h3(vec3(id, seed * 770.));
    c += mix(BONE, vec3(1., .74, .46), .6) * box * step(h > 30. ? .88 : .94, rnd) * kk * (.05 + .10 * h3(vec3(id.yx, 3.))) * dimv;
    if (uReal > 0.) { float on = step(.45, rnd), br = .35 + .65 * h3(vec3(id.yx, seed * 310.)); vec3 warm = mix(vec3(1., .72, .42), vec3(.78, .88, 1.), step(.7, h1(seed * 517.))); c = mix(c, vec3(.024, .030, .050) * (1. + .5 * n.x) + warm * mix(.20 + .16 * tall, box * on * br * 1.25, kk) + warm * .22 * exp(-vUp / 11.) + BONE * ln * size * .10, uReal); }
  } else if (uReal > 0.) c = mix(c, vec3(.026, .032, .052) + BONE * ln * size * .10 + vec3(1., .16, .10) * tall * .9 * step(.93, seed) * step(.5, fract(uT * .45 + seed * 9.)), uReal); // 屋上の航空障害灯
  c += (EMBER * vS.r * (roof ? .085 : .045 + .05 * exp(-vUp / 30.)) + BONE * vS.b * (roof ? .05 : .03) + ICE * vS.a * (roof ? .05 : .03)) * dimv;
  float d = R - s, f = clamp(1. - d / uBand, 0., 1.) * step(R, 8.e4);
  if (f > 0.) { vec2 id; float k = dots(g, 2., .95 * uPx, id) * step(h3(vec3(id, uN + floor(seed * 64.))), .22 + f * .5); c += BONE * (k * .55 * (.25 + .75 * f) + .85 * exp(-d * d / 160.)); }
  float w = waveAt(vP.xz); if (w > .003) { vec2 id; float k = dots(g, 3., .9 * uPx, id) * step(h3(vec3(id, uN)), .6); c += EMBER * w * (k * .7 + .07); }
  c = mix(c, VOID, .96 * smoothstep(uFog.x, uFog.y, vDist));
  o = vec4(c * uFace, 1.);
}`;

/* ===== 地面。区の番号と水面は、上から見た1枚の絵にしておく ===== */
const GROUND_VS = COMMON + /* glsl */`
uniform mat4 viewMatrix, projectionMatrix; in vec3 position; out vec3 vP; out float vDist;
void main(){ vP = position; vec4 v = viewMatrix * vec4(position, 1.); vDist = length(v.xyz); gl_Position = projectionMatrix * v; }`;
const GROUND_FS = COMMON + DOTS + /* glsl */`
uniform sampler2D tWard, tWater; uniform vec4 uBox; in vec3 vP; in float vDist; out vec4 o;
void main(){
  vec2 uv = (vP.xz - uBox.xy) / uBox.zw; if (uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1.) discard;
  if (uX > 0.) { float k = h2(floor(gl_FragCoord.xy / (2. * uPx)) + 7.1); if (k < uX * 1.02) discard; }
  float id = floor(texture(tWard, uv).r * 255. + .5) - 1., wet = smoothstep(.35, .65, texture(tWater, uv).r), in23 = step(-.5, id) * step(id, 22.5); vec4 st = state(id);
  vec3 c = mix(mix(vec3(.0110, .0140, .0215), vec3(.0165, .0205, .031), in23), vec3(.0075, .0125, .0225), wet);
  float s = scanS(vP.xz, 0.), d = uR.y - s, f = clamp(1. - d / uBand, 0., 1.) * step(0., d) * step(uR.y, 8.e4);
  c += (EMBER * st.r * .060 + BONE * st.b * .022 + ICE * st.a * .035) * (1. - .8 * wet) * step(0., d); c *= 1. - .55 * st.g;
  if (wet > .5) { vec2 k; float q = dots(vP.xz, 90., .8 * uPx, k); c += ICE * q * .10 * step(.35, h2(k)) * step(0., d); } // 水面はまばらな点
  if (uReal > 0.) c = mix(c, mix(vec3(.060, .046, .032) + vec3(.62, .40, .19) * pow(h2(floor(vP.xz / 24.)), 9.), vec3(.008, .013, .026), wet), uReal * max(in23, wet));
  if (f > 0.) { vec2 k; float q = dots(vP.xz, 8., .95 * uPx, k) * step(h3(vec3(k, uN)), .25 + f * .5); c += BONE * (q * .26 * (.25 + .75 * f) + .42 * exp(-d * d / 900.)); }
  float w = waveAt(vP.xz); if (w > .003) { vec2 k; float q = dots(vP.xz, 12., .9 * uPx, k) * step(h3(vec3(k, uN)), .6); c += EMBER * w * (q * .7 + .05); }
  c = mix(c, VOID, smoothstep(uFog.x, uFog.y, vDist)); o = vec4(c * uFace, 1.);
}`;

/* ===== 人：駅のまわりを行き来する点。1点＝1日1,000人の乗降 ===== */
const DOT_VS = COMMON + /* glsl */`
uniform mat4 viewMatrix, projectionMatrix; in vec4 a; in vec4 m; out vec4 vC; // a: 駅の位置 x,y,z と広がり　m: 向き・ずれ・速さ・道の曲がり
void main(){
  float k = fract(m.y + uT * m.z), r = a.w * (.06 + .94 * k), t = m.x + m.w * k; vec3 p = a.xyz + vec3(cos(t) * r, 1.5, sin(t) * r);
  float d = uR.w - length(p.xz - uO); vec4 v = viewMatrix * vec4(p, 1.); float z = -v.z;
  if (d < 0. || z < 1.) { gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 1.; vC = vec4(0.); return; }
  v.xyz *= .9985; gl_Position = projectionMatrix * v;
  float px = 7. * projectionMatrix[1][1] * uRes.y * .5 / z, size = clamp(px, 1.1 * uPx, 5. * uPx);
  float al = smoothstep(0., .12, k) * smoothstep(1., .75, k) * clamp(px / (1.6 * uPx), .22, 1.) * mix(1., .2, smoothstep(uFog.x, uFog.y, z)), f = clamp(1. - d / uBand, 0., 1.) * step(uR.w, 8.e4);
  vec3 c = mix(BONE * .75, BONE * 1.4, f); al *= (1. - .85 * uX) * uRail * uPale * uPale; gl_PointSize = size + 1.; vC = vec4(c * al, al);
}`;
const DOT_FS = `precision highp float; in vec4 vC; out vec4 o; void main(){ float r = length(gl_PointCoord - .5) * 2.; o = vC * smoothstep(1., .55, r); }`;

/* 線をためて、最後に1つの形にまとめる */
export class Lines {
  constructor() { this.d = []; this.n = 0; }
  add(a, b, c = BONE, { i = -1, w = 1.2, seed = 0, k = 2, e0 = 0, e1 = null, g = 0 } = {}) {
    if (e1 == null) e1 = e0 + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    this.d.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], i, w, seed, k, e0, e1, g); this.n++; return e1;
  }
  path(P, c, o = {}) { let e = o.e0 || 0; for (let j = 0; j < P.length - 1; j++) e = this.add(P[j], P[j + 1], c, { ...o, e0: e }); return e; }
  loop(P, c, o) { return this.path([...P, P[0]], c, o); }
  prism(q, y0, y1, c, o = {}, bottom = 0.5) {
    const at = (p, y) => [p[0], y, p[1]];
    for (let j = 0; j < q.length; j++) {
      const p = q[j], n = q[(j + 1) % q.length], s = (o.seed || 0) + j * 0.13;
      this.add(at(p, y0), at(p, y1), c, { ...o, seed: s }); this.add(at(p, y1), at(n, y1), c, { ...o, seed: s + 0.3 });
      if (bottom) this.add(at(p, y0), at(n, y0), c.map(v => v * bottom), { ...o, seed: s + 0.6 });
    }
  }
  box(x0, y0, z0, x1, y1, z1, c, o) { this.prism([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], y0, y1, c, o, 1); }
  mesh(mat, order = 5) { const me = new THREE.Mesh(lineGeo(this.d instanceof Float32Array ? this.d : new Float32Array(this.d)), mat); me.frustumCulled = false; me.renderOrder = order; this.d = []; return me; }
}
function lineGeo(d) {
  const g = new THREE.InstancedBufferGeometry(), buf = new THREE.InstancedInterleavedBuffer(d, 16);
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  [['a', 3, 0], ['b', 3, 3], ['c', 3, 6], ['m', 4, 9], ['e', 3, 13]].forEach(([n, s, o]) => g.setAttribute(n, new THREE.InterleavedBufferAttribute(buf, s, o)));
  g.instanceCount = d.length / 16; return g;
}
/* 粗い画質で使う、線を減らした形。join のときは、つながった線を min より長くなるまで1本にまとめる。ほかは、min より短い線を省く */
export function fewer(g, min, join) {
  const d = g.attributes.a.data.array, out = [], far = q => Math.hypot(q[3] - q[0], q[4] - q[1], q[5] - q[2]); let p = null; const put = q => { if (q && far(q) > (join ? 1 : min)) for (const v of q) out.push(v); };
  for (let i = 0; i < d.length; i += 16) { const q = d.slice(i, i + 16); if (!join) put(q); else if (p && p[3] === q[0] && p[4] === q[1] && p[5] === q[2] && p[9] === q[9] && p[11] === q[11] && far(p) < min) { p.set(q.subarray(3, 6), 3); p[14] = q[14]; } else { put(p); p = q; } }
  put(p); return lineGeo(new Float32Array(out));
}

export const raw = (vertexShader, fragmentShader, own = {}, o = {}) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms: { ...U, ...own }, ...o });
export const BLEND = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation };
export const lineMat = (own, o) => raw(LINE_VS, LINE_FS, { uDim: { value: 1 }, ...own }, { ...BLEND, side: THREE.DoubleSide, ...o });
export const wallMat = () => raw(WALL_VS, BLD_FS('wall'), {}, { side: THREE.BackSide });
export const roofMat = () => raw(ROOF_VS, BLD_FS('roof'), {}, { side: THREE.DoubleSide });
export const meshMat = () => raw(MESH_VS, BLD_FS('mesh'), {}, { side: THREE.DoubleSide });
export const groundMat = own => raw(GROUND_VS, GROUND_FS, own, { side: THREE.DoubleSide });
export const dotMat = () => raw(DOT_VS, DOT_FS, {}, BLEND);

export function canvasTex(cv, mip = true) {
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.NoColorSpace; t.anisotropy = 8;
  t.generateMipmaps = mip; t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; return t;
}

/* ===== 仕上げ：にじみ・色ずれ・走査線・周辺減光・画面表示の合成 ===== */
const QUAD_VS = `precision highp float; in vec3 position; out vec2 vUv; void main(){ vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }`;
const BRIGHT_FS = `precision highp float; uniform sampler2D t; uniform vec2 px; in vec2 vUv; out vec4 o;
void main(){ vec3 c = vec3(0.); for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) c += min(texture(t, vUv + (vec2(x, y) - .5) * 2. * px).rgb, vec3(2.)); c *= .25;
  float l = max(max(c.r, c.g), c.b); o = vec4(c * smoothstep(.16, .85, l), 1.); }`;
const BLUR_FS = `precision highp float; uniform sampler2D t; uniform vec2 px; in vec2 vUv; out vec4 o;
void main(){ vec3 c = texture(t, vUv).rgb * .2270; c += (texture(t, vUv + px * 1.3846).rgb + texture(t, vUv - px * 1.3846).rgb) * .3162; c += (texture(t, vUv + px * 3.2308).rgb + texture(t, vUv - px * 3.2308).rgb) * .0703; o = vec4(c, 1.); }`;
const FINAL_FS = COMMON + /* glsl */`
uniform sampler2D tS, tA, tB, tH; uniform float uAb, uScl, uVig, uGrain, uGl, uFade, uStatic, uHud, uBloom;
in vec2 vUv; out vec4 o;
void main(){
  vec2 uv = vUv; float Y = floor((1. - uv.y) * uRes.y / uPx);
  if (uGl > 0.) { // 受信の乱れ：横の帯がずれる
    float band = floor(Y / 26.), g = h2(vec2(band, uN)), on = step(1. - uGl * .5, h2(vec2(floor(band / 3.), uN + 9.)));
    uv.x += (g - .5) * .085 * uGl * on + (h2(vec2(Y, uN)) - .5) * .004 * uGl;
  }
  vec2 c = uv - .5; float r2 = dot(c, c); vec2 of = c * (uAb * (.5 + 5.5 * r2) + uGl * 3.) * uPx / uRes.x * 2.2;
  vec3 s = vec3(texture(tS, uv + of).r, texture(tS, uv).g, texture(tS, uv - of).b);
  s += (texture(tA, uv).rgb * .42 + texture(tB, uv).rgb * .55) * uBloom;
  if (uStatic > 0.) { // 砂嵐：点の格子のまま揺れる
    vec2 q = floor(vec2(uv.x * uRes.x, (1. - uv.y) * uRes.y) / (3. * uPx)); float n = h3(vec3(q, uN)), w = .5 + .5 * sin(q.y * .021 + uN * 1.7);
    s = mix(s, BONE * step(.52, n) * (.18 + .62 * h3(vec3(q.yx, uN + 5.))) * (.55 + .45 * w), clamp(uStatic, 0., 1.));
  }
  s *= 1. - uVig * smoothstep(.16, 1.02, length(c * vec2(1.12, 1.18)) * 1.32);
  s *= uFade;
  vec4 hr = texture(tH, uv + of * .55), hg = texture(tH, uv), hb = texture(tH, uv - of * .55);
  vec3 h = vec3(hr.r, hg.g, hb.b); float ha = max(hg.a, max(hr.a, hb.a) * .5);
  s = mix(s, s * (1. - ha) + h, uHud);
  s *= 1. - uScl * (.5 + .5 * cos(Y * 2.0943951));
  s += (h3(vec3(gl_FragCoord.xy, uN)) - .5) * uGrain;
  o = vec4(clamp(s, 0., 1.), 1.);
}`;

export function createRenderer(canvas, hud) {
  const r = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
  r.outputColorSpace = THREE.LinearSRGBColorSpace; r.toneMapping = THREE.NoToneMapping; r.autoClear = true; r.setClearColor(new THREE.Color().setRGB(0.0135, 0.0175, 0.027, THREE.LinearSRGBColorSpace), 1);
  const rt = depth => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: depth, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
  const S = rt(true), A = rt(false), A2 = rt(false), B = rt(false), B2 = rt(false); S.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
  const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const qs = new THREE.Scene(), qc = new THREE.Camera(), qm = new THREE.Mesh(tri); qm.frustumCulled = false; qs.add(qm);
  const pass = (mat, dst) => { qm.material = mat; r.setRenderTarget(dst); r.render(qs, qc); };
  const small = fs => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: QUAD_VS, fragmentShader: fs, uniforms: { t: { value: null }, px: { value: new THREE.Vector2() } }, depthTest: false, depthWrite: false });
  const bright = small(BRIGHT_FS), blur = small(BLUR_FS);
  const hudTex = new THREE.CanvasTexture(hud); hudTex.colorSpace = THREE.NoColorSpace; hudTex.premultiplyAlpha = true; hudTex.generateMipmaps = false; hudTex.minFilter = THREE.LinearFilter;
  const P = { uAb: 1, uScl: 0.10, uVig: 0.5, uGrain: 0.022, uGl: 0, uFade: 1, uStatic: 0, uHud: 1, uBloom: 1 };
  const fin = raw(QUAD_VS, FINAL_FS, { tS: { value: S.texture }, tA: { value: A.texture }, tB: { value: B.texture }, tH: { value: hudTex }, ...Object.fromEntries(Object.entries(P).map(([k, v]) => [k, { value: v }])) }, { depthTest: false, depthWrite: false });
  const api = {
    r, post: fin.uniforms, hudTex, w: 0, h: 0,
    resize(w, h) {
      w = Math.max(2, Math.round(w)); h = Math.max(2, Math.round(h)); if (w === api.w && h === api.h) return; api.w = w; api.h = h;
      r.setPixelRatio(1); r.setSize(w, h, false); S.setSize(w, h); const q = (t, k) => t.setSize(Math.max(2, Math.round(w / k)), Math.max(2, Math.round(h / k)));
      q(A, 4); q(A2, 4); q(B, 12); q(B2, 12); U.uRes.value.set(w, h);
    },
    blurPass(src, t1, t2, k) {
      const x = 1 / t1.width, y = 1 / t1.height;
      for (let j = 0; j < k; j++) { blur.uniforms.t.value = j ? t1.texture : src; blur.uniforms.px.value.set(x, 0); pass(blur, t2); blur.uniforms.t.value = t2.texture; blur.uniforms.px.value.set(0, y); pass(blur, t1); }
    },
    render(scene, cam) {
      r.setRenderTarget(S); r.clear(); r.render(scene, cam);
      if (fin.uniforms.uBloom.value > 0) {
        bright.uniforms.t.value = S.texture; bright.uniforms.px.value.set(1 / api.w, 1 / api.h); pass(bright, A);
        api.blurPass(A.texture, A, A2, 1); api.blurPass(A.texture, B, B2, 2);
      }
      pass(fin, null);
    },
  };
  return api;
}

/* 区ごとの状態を、絵を描く側へ渡す表 */
export class WardState {
  constructor(n = 49) { this.n = n; this.d = new Float32Array(n * 4); this.t = new THREE.DataTexture(this.d, n, 1, THREE.RGBAFormat, THREE.FloatType); this.t.needsUpdate = true; U.uWard.value = this.t; }
  clear() { this.d.fill(0); }
  set(i, o) { if (i < 0 || i >= this.n) return; const k = i * 4; if (o.hot != null) this.d[k] = o.hot; if (o.dim != null) this.d[k + 1] = o.dim; if (o.glow != null) this.d[k + 2] = o.glow; if (o.ice != null) this.d[k + 3] = o.ice; }
  commit() { this.t.needsUpdate = true; }
}
