// 映像の進行。時刻 t（秒）を渡すと、カメラ・街の状態・画面表示がすべて決まる。
// 画面に出す数字と文は、読み込んだデータか、走査とカメラの実際の値だけを使う。
import * as THREE from 'three';
import { U } from './scene.js';
import { hash } from './city.js';
import { HALL, wrap } from './sets.js';
import { maskIp, thin } from './intel.js';

export const F = { mono: 'TSMono', code: 'TSCode', gothic: 'TSGothic', mincho: 'TSMincho' };
export const fam = (a, b = F.gothic) => `${a}, ${b}, "Hiragino Sans", "Noto Sans JP", sans-serif`;
const BONE = '230,225,213', ASH = '158,154,145', EMBER = '255,138,31', ICE = '143,199,232', rgba = (c, a) => `rgba(${c},${a})`;
const sat = (x, a = 0, b = 1) => Math.min(1, Math.max(0, (x - a) / (b - a)));
const ss = (x, a, b) => { const t = sat(x, a, b); return t * t * (3 - 2 * t); };
const out = (x, a, b, k = 3) => 1 - Math.pow(1 - sat(x, a, b), k);
const mix = (a, b, t) => a + (b - a) * t;
const hit = (b, at, len) => (b < at ? 0 : Math.exp(-(b - at) / len * 3));
export const num = n => Math.round(n).toLocaleString('ja-JP');
export const jst = (s, end = 16) => { const d = new Date(new Date(s).getTime() + 9 * 36e5).toISOString(); return d.slice(0, 10) + ' ' + d.slice(11, end); }; // end を19にすると、秒まで

/* 拍ごとの位置をなめらかにつなぐ（不等間隔の Catmull–Rom） */
function path(b, keys) {
  const n = keys.length; if (b <= keys[0][0]) return keys[0].slice(1); if (b >= keys[n - 1][0]) return keys[n - 1].slice(1);
  let j = 0; while (b > keys[j + 1][0]) j++;
  const k0 = keys[Math.max(0, j - 1)], k1 = keys[j], k2 = keys[j + 1], k3 = keys[Math.min(n - 1, j + 2)], h = k2[0] - k1[0], t = (b - k1[0]) / h, t2 = t * t, t3 = t2 * t;
  return k1.slice(1).map((v1, q) => { const v0 = k0[q + 1], v2 = k2[q + 1], v3 = k3[q + 1];
    const m1 = k2 === k0 || k0 === k1 ? (v2 - v1) / h : (v2 - v0) / (k2[0] - k0[0]), m2 = k3 === k2 ? (v2 - v1) / h : (v3 - v1) / (k3[0] - k1[0]);
    return (2 * t3 - 3 * t2 + 1) * v1 + (t3 - 2 * t2 + t) * h * m1 + (3 * t2 - 2 * t3) * v2 + (t3 - t2) * h * m2; });
}

/* 句読点のあとで折り返す。1つの句が幅に入らないときだけ、文字で折り返す */
const phrases = (g, text, width) => { const out = ['']; for (const p of text.match(/[^、。]+[、。]*/g) || [text]) { if (g.measureText(p).width > width) return wrap(g, text, width); if (g.measureText(out[out.length - 1] + p).width > width) out.push(p); else out[out.length - 1] += p; } return out.filter(Boolean); };
const over = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
export const CUTS = [16, 32, 40, 48, 51, 54, 57, 60, 72, 76, 88, 104, 116, 128];
const PLACES = [['東京駅', 0, 0, 60], ['新宿駅', -6090, -870, 60], ['渋谷駅', -5960, 2520, 60], ['池袋駅', -5080, -5450, 60], ['上野駅', 900, -3570, 60], ['品川駅', -2560, 5840, 60]];

export class Film {
  constructor({ city, intel, over, script, scenes, R, state, hud, cam, mask }) {
    Object.assign(this, { city, intel, over, script, scenes, R, state, hud, cam, mask, g: hud.getContext('2d'), calm: false, hudOn: true, flat: false });
    this.B = 60 / script.bpm; this.dur = script.beats * this.B; this.lines = script.lines; this.v = new THREE.Vector3(); this.boxes = []; this.lim = [150, 170];
    this.hero = intel.hero; const s = this.hero.site, plain = intel.byKind.filter(([k]) => !['scan', 'strong'].includes(intel.kinds[k][0])); this.kinds = (plain.length ? plain : intel.byKind).slice(0, 4); // 「種類の記載なし」は一覧の表にだけ出す
    this.spots = PLACES.map(([n, x, z, up]) => [n, x, city.ground(x, z) + up, z]).concat(city.t.rows.filter(r => r[6] === '東京スカイツリー').map(r => [r[6], r[1] + 34, r[4] + r[5], r[3] + 34]));
    /* 一致したIPの柱を、街を背にして見る位置 */
    const h = this.hero.y, a = s.type === 'sea' ? Math.atan2(s.x + 900, s.z - 600) : Math.atan2(s.x + 1800, s.z - 1500) * 0.35 + 0.5, q = (d, y) => [s.x + Math.sin(a) * d, h + y, s.z + Math.cos(a) * d];
    this.heroCam = s.type === 'sea' ? [...q(4700, 860), ...q(0, 210), 27, 23] : [...q(2500, 760), ...q(-500, -260), 46, 40]; // 海の上のものは、望遠で街を引き寄せる
  }
  ip(r) { return this.mask ? maskIp(r.ip) : r.ip; }
  built(R) { const q = this.city.reach, k = Math.min(q.n.length - 1.001, Math.max(0, R / q.step)), j = k | 0; return mix(q.n[j], q.n[j + 1], k - j); }

  /* ---- 街の状態 ---- */
  seek(t) {
    this.prepare();
    const { city, intel, over, state, R, cam } = this, b = t / this.B, P = R.post, st = over.st, ips = intel.ips; this.t = t; this.b = b; state.clear();
    U.uT.value = t; U.uN.value = this.calm ? 1 : Math.floor(t * 15 + 0.001);
    U.uO.value.set(0, 0); U.uR.value.set(9e4, 9e4, 9e4, 9e4); U.uBand.value = 700; U.uW.value.set(0, 0, -1, 0); U.uX.value = 0; U.uFog.value.set(7000, 30000); U.uReal.value = 0; U.uDeep.value = 0; U.uRail.value = 1; U.uLine.value = 1; U.uFace.value = 1;
    P.uFade.value = 1; P.uStatic.value = 0; P.uGl.value = 0; P.uAb.value = 1; P.uBloom.value = 1; P.uVig.value = 0.5;
    const ud = this.scenes.city.userData; ud.under.visible = false; over.rings.visible = over.stems.visible = over.veil.visible = b >= 32; over.sky.visible = over.grid.visible = b >= 16 && b < 32; over.uVeil.value = 1; over.drops.visible = b > 29.4 && b < 46; over.uSkyR.value = 9e4; over.uSky.set(0, 0, 0, 0); over.uDrop.value = 0; ud.people.visible = true; ud.LOD.px = this.fine || 1.5; this.lim = [150, 170];
    let scene = 'city', c, roll = 0, near = 4, far = 9e4, shake = 1.2;

    if (b < 16) { // 1. 線路 → 道路 → 建物 → 人の順に、東京駅から走査が広がる
      const q = (a, z, p) => Math.pow(sat(b, a, z), p); U.uR.value.set(40 + 26000 * q(0.4, 9.5, 2.2), 24000 * q(1.8, 12, 2.3), b < 15.6 ? 25000 * q(3, 15.6, 2.35) : 9e4, 22000 * q(8.5, 15.8, 2)); U.uBand.value = mix(90, 1100, ss(b, 3, 12)); U.uFog.value.set(6000, 26000);
      c = path(b, [[0, 330, 118, 520, 20, 40, -60, 50], [3.5, 520, 330, 1050, -20, 20, -120, 48], [8, 700, 1500, 3500, -300, 0, -100, 45], [12, 100, 3000, 6700, -700, 0, -300, 43], [16.2, -500, 3900, 8300, -900, 0, -500, 42]]); P.uFade.value = ss(b, 0, 0.8); shake = 1;
      U.uReal.value = !this.calm && b > 11.94 && b < 12.16 ? 1 : 0;
    } else if (b < 32) { // 2. 空に並ぶ、世界中のIP。日本だけ、東京だけを残す
      c = path(b, [[16, -1180, 46, 560, 600, 800, -260, 62], [24, -1100, 74, 500, 640, 900, -330, 62], [28.6, -1040, 150, 440, 660, 940, -420, 60], [32.2, -980, 330, 380, 700, 760, -520, 58]]); U.uFog.value.set(4000, 24000);
      over.uSkyR.value = 27000 * Math.pow(sat(b, 16.2, 22), 1.7); const j = ss(b, 25, 25.8), k = ss(b, 28.4, 29.1); over.uSky.set(mix(0.95, 0.07, j) * (1 - 0.8 * k), mix(0.95, 1.0, j) * mix(1, 0.10, k), mix(0.95, 1.05, j), 1); if (b > 30) over.uSky.z = 1.05 * (1 - 0.8 * ss(b, 30, 32)); shake = 0.6; U.uLine.value = 0.8;
    } else if (b < 48) { // 3. 区まで絞れたものは陸に、残りは海の上に
      c = b < 40 ? path(b, [[32, 3600, 2900, 6900, -2300, 250, -900, 44], [36, 2300, 2450, 6000, -2600, 300, -1100, 44], [40.2, 900, 2050, 5100, -3000, 330, -1300, 44]]) : path(b, [[40, 12300, 1050, 18200, 3600, 650, 8800, 40], [44, 11500, 1250, 17300, 3600, 700, 9000, 41], [48.2, 10300, 1500, 16300, 3500, 700, 9400, 42]]);
      for (const s of intel.sites) if (s.type === 'ward') state.set(s.key, { glow: 0.5 * ss(b, 33, 36) }); U.uFog.value.set(8000, 32000); U.uLine.value = b < 40 ? mix(0.85, 0.55, ss(b, 32, 35)) : 0.8;
    } else if (b < 60) { // 4. 種類ごとに
      const k = Math.floor((b - 48) / 3), w = b - 48 - k * 3; c = [[[7300, 210, 15100, 3500, 760, 8200, 56], [-200, 26, -520, 0, 30, 0, 0]], [[7000, 3300, 15900, 4500, 200, 11300, 44], [-160, 60, -120, 0, 0, 0, 0]], [[-3350, 560, 650, 2500, 300, 10500, 42], [70, 14, 60, 0, 0, 0, 0]], [[12300, 820, 7300, 3300, 640, 11700, 46], [-190, 24, 90, 0, 0, 0, 0]]][k]; U.uLine.value = 0.6; c = c[0].map((v, j) => v + c[1][j] * w); shake = 0.9;
    } else if (b < 72) { // 5. ふるい分け。真上に近いところから
      c = path(b, [[60, 12600, 4700, 21000, 1500, 0, 6400, 40], [66, 11800, 4500, 19900, 1500, 0, 6600, 40], [72, 10700, 4200, 18500, 1500, 0, 6900, 40]]); U.uFog.value.set(13000, 40000); U.uLine.value = mix(0.62, 0.34, ss(b, 60, 70)); over.uVeil.value = 1 - 0.8 * ss(b, 61, 69); shake = 2;
    } else if (b < 76) { // 6. 一致
      const k = out(b, 72, 76, 2), h = this.heroCam; over.uVeil.value = 0; c = [mix(h[0] * 1.06, h[0], k), h[1] + 160 * (1 - k), mix(h[2] + 500, h[2], k), h[3], h[4], h[5], mix(h[6], h[7], k)]; const sea = this.hero.ward < 0; if (sea) U.uFog.value.set(15000, 46000); if (!sea) state.set(this.hero.ward, { hot: out(b, 72, 72.3) });
      for (const w of city.wards) if (w.i !== this.hero.ward) state.set(w.i, { dim: sea ? 0 : 0.45 }); shake = 0.9;
    } else if (b < 88) { // 7. 地面が透けて、地下街へ降りる
      c = path(b, [[76, 1650, 900, 1500, 120, 0, -40, 44], [79, 1120, 520, 1020, 170, 0, 20, 46], [81.5, 640, 150, 620, 200, 0, 60, 50], [83.6, 330, -34, 330, 210, 4, 70, 56], [85.6, 120, -30, 190, 230, 0, 100, 58], [88.2, 176, -3, 92, 290, -1, 144, 60]]);
      U.uX.value = ss(b, 76.4, 80); U.uDeep.value = mix(-4, 90, ss(b, 77.5, 83)); ud.under.visible = true; U.uFog.value.set(mix(6000, 420, ss(b, 78, 84)), mix(26000, 2600, ss(b, 78, 84))); U.uRail.value = 1 - 0.75 * U.uX.value; over.rings.visible = over.stems.visible = b < 77.5; over.veil.visible = false; near = b > 80 ? 0.6 : 3; shake = b > 82 ? 0.15 : 0.8; ud.people.visible = b < 80;
    } else if (b < 104) { // 8. 地下街の通路：いつ、何を、どの回線
      scene = 'hall'; const s = path(b, [[88, 53], [89.7, 67.2], [91.9, 71.0], [93.5, 103.6], [95.7, 109.0], [97.3, 141.4], [99.4, 147.0], [101.2, 171], [104.2, 183]])[0], z = -s, y = HALL.floor; c = [mix(-0.5, -0.2, ss(b, 88, 100)), y + 1.55 + Math.sin(z * 1.7) * 0.025, z, -0.2, y + 1.78, z - 8, mix(60, 52, ss(b, 101, 104))]; near = 0.05; far = 260; roll = Math.sin(z * 0.9) * 0.005; shake = 0.010;
      U.uO.value.set(-0.2, -HALL.start + 4); U.uR.value.set(9e4, 9e4, Math.min(1800, s - HALL.start + 12 + 110 * Math.pow(sat(b, 88, 104), 1.6) + 12 * sat(b, 88, 90)), 0); U.uBand.value = 9; U.uFog.value.set(16, 74); P.uVig.value = 0.6;
      this.scenes.hall.userData.glow.forEach((m, j) => { m.material.uniforms.uGlow.value = j < 3 && s < HALL.signs[j] - 30 ? 0.3 : 1.05; });
    } else if (b < 116) { // 9. 3つの端末
      scene = 'desks'; near = 0.03; far = 60; U.uFog.value.set(5, 15); U.uBand.value = 1.4; U.uR.value.set(9e4, 9e4, 9e4, 0); const q = ss(b, 111, 116);
      c = path(b, [[104, 0.30, 1.60, 2.95, 0, 0.80, -0.1, 45], [108, 0.05, 1.52, 2.75, 0, 0.82, -0.1, 45], [110.6, 0.10, 1.44, 2.45, 0.2, 0.84, -0.10, 45], [113.6, 1.06, 1.14, 1.10, 1.50, 0.90, 0.02, 45], [116.2, 1.22, 1.02, 0.66, 1.53, 0.92, -0.01, 45]]);
      const on = [104.5, 105.9, 108.6].map(a => (b < a ? 0 : 1 - 0.5 * hit(b, a, 0.35) * (Math.floor(t * 30) % 2))), D = this.scenes.desks.userData; D.lamp.forEach((l, j) => { l.w = Math.max(0.001, 0.95 * on[j] * (j === 2 ? 1 : 1 - 0.7 * q)); }); D.screens.forEach((m, j) => { m.material.uniforms.uGlow.value = 0.03 + 1.12 * on[j] * (j === 2 && !this.calm && b < 111 ? 0.75 + 0.25 * (Math.floor(b * 2) % 2) : 1); });
      P.uStatic.value = this.calm ? 0 : Math.pow(sat(b, 114.6, 116), 2) * 0.9; shake = 0.008;
    } else if (b < 128) { // 10. 輪郭だけの人。使った者か、使われた者か
      scene = 'figure'; near = 0.1; far = 60; const k = ss(b, 121.2, 123.4); c = path(b, [[116, 0.10, -0.02, 3.9, 0, 0.0, 0, 33], [118, 0.05, -0.05, 4.1, 0, -0.05, 0, 33], [121, -0.06, -0.10, 4.5, 0, -0.10, 0, 34], [124, 0, -0.14, 6.3, 0, -0.22, 0, 35], [128, 0.10, -0.16, 6.9, 0, -0.26, 0, 36]]); this.split = k;
      P.uStatic.value = this.calm ? ss(118 - b, 0, 1) * 0.5 : b < 118 ? mix(1, 0.30, sat(b, 116, 117.8)) : 0.4 * hit(b, 118, 0.5) + 0.35 * sat(b, 127.4, 128);
      this.scenes.figure.userData.heads.forEach((h, j) => { const u = h.userData.u, d = j ? 1 : -1; u.uJit.value = this.calm ? 0 : b < 118 ? mix(1.5, 0.4, sat(b, 116, 118)) : 0.9 * Math.sin(Math.PI * sat(b, 121, 123.6)) + 0.25 * hit(b, 118, 0.6); u.uDrop.value = b < 118 ? mix(0.75, 0.15, sat(b, 116, 118)) : j ? 1 - ss(b, 121.1, 122.4) : 0.12 * Math.sin(Math.PI * k); u.uHot.value = j ? 1.05 : 1; u.uTone.value = j; h.visible = j === 0 || b > 121; h.position.set(d * 1.42 * k, 0, 0); h.rotation.y = mix(mix(-0.16, 0.1, ss(b, 116, 122)), d * 0.38, k) + Math.sin(b * 0.21 + j * 1.3) * 0.05; }); P.uAb.value = 1.5; shake = 0.012;
    } else { // 11. 夜の東京。一覧を渡す
      over.veil.visible = false;
      U.uReal.value = ss(b, 128, 129.2) * 0.96; for (const s of intel.sites) if (s.type === 'ward' && s.L.some(r => r.lv === 2)) state.set(s.key, { hot: 0.75 * ss(b, 129.5, 131) });
      c = path(b, [[128, 2300, 900, 5200, -900, 120, -300, 44], [134, 3600, 1500, 7200, -700, 160, 200, 43], [142, 5600, 2500, 10800, -300, 200, 1200, 42], [148, 6000, 2700, 11400, -300, 200, 1200, 42]]); U.uFog.value.set(6500, 28000); P.uFade.value = 1 - ss(b, 140.2, 142); shake = 1.2;
    }

    /* 輪の状態 */
    if (b >= 29 && b < 88 || b >= 128) {
      const d = this.over.uDrop.value = b < 48 ? sat(b, 29.6, 45.6) : 1, k = b >= 48 && b < 60 ? this.kinds[Math.min(this.kinds.length - 1, Math.floor((b - 48) / 3))]?.[0] : -1, w = b - 48 - Math.floor((b - 48) / 3) * 3;
      const full = new Map(intel.sites.map(s => [s, thin(k >= 0 ? s.L.filter(r => r.kind.includes(k)).length : s.L.length, intel.dy)]));
      for (const r of ips) { let hot = 0, dim = full.get(r.site) * (b < 48 ? 0.62 : 1), glow = 0, vis = b < 48 ? sat(d, r.delay * 0.75 + 0.235, r.delay * 0.75 + 0.262) : 1; if (b < 48) glow = vis > 0 && vis < 1 ? 1.2 : 0.5 * hit(d, r.delay * 0.75 + 0.262, 0.05);
        if (k >= 0) { const on = r.kind.includes(k); glow = on ? 0.9 + 0.8 * hit(w, 0, 0.8) : 0; dim = on ? dim : 0.75; hot = on ? 0.55 : 0; }
        if (b >= 60) { const at = 60.8 + 3.6 * hash(r.ip + 's') + (r.lv === 1 ? 3.6 : 0), off = r.lv < 2 ? ss(b, at, at + 0.7) : 0; dim = r.lv === 2 ? dim * (1 - ss(b, 66.5, 68.5)) : Math.max(dim, off); vis = 1 - 0.55 * off; hot = r.lv === 2 ? ss(b, 66.5, 68.5) : 0; glow = r.lv === 2 ? 1.1 * ss(b, 66.5, 67.5) : 0; if (b >= 72 && b < 88) { const me = r === this.hero; dim = me ? 0 : 1; vis = me ? 1 : 0.25; hot = me ? 1 : 0; glow = me ? 0.8 + hit(b, 72, 1.2) : 0; } if (b >= 128) { hot = r.lv === 2 ? 1 : 0; dim = r.lv === 2 ? 0 : 1; vis = r.lv === 2 ? 1 : 0; } }
        st.set(r.i, { hot, dim, glow, vis }); }
      st.commit();
    }

    /* カメラ。縦長の画面では横の見える範囲を保つよう画角を広げる */
    const sh = this.calm ? 0 : shake, k = this.calm ? 0 : this.kick(b), z = c;
    cam.position.set(z[0] + Math.sin(t * 1.31) * sh * 2, z[1] + Math.sin(t * 1.73 + 1) * sh * 1.6, z[2] + Math.sin(t * 1.13 + 2) * sh * 2);
    cam.up.set(Math.sin(roll + k * 0.012 * Math.sin(b * 40)), Math.cos(roll + k * 0.012 * Math.sin(b * 40)), 0); this.v.set(z[3] + Math.sin(t * 0.97) * sh * 2, z[4] + Math.sin(t * 1.19 + 3) * sh * 2 + k * sh * 6 * Math.sin(b * 31), z[5]); cam.lookAt(this.v);
    const as = R.w / R.h, hf = Math.tan((z[6] * Math.PI) / 360) * (16 / 9), want = as >= 16 / 9 ? hf / (16 / 9) : hf * mix(1, 0.62, sat(16 / 9 - as, 0, 1.2)) / as;
    cam.aspect = as; cam.fov = Math.min(100, (Math.atan(want) * 360) / Math.PI); cam.near = near; cam.far = far; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    if (!this.calm) { let g = 0; for (const cut of CUTS) g = Math.max(g, hit(b, cut, 0.42) * 0.75, b < cut ? 0.35 * sat(b, cut - 0.16, cut) : 0); P.uGl.value = Math.max(g, 0.5 * hit(b, 72, 0.8), 0.4 * hit(b, 118, 0.5)); if (P.uGl.value < 0.02) P.uGl.value = 0; }
    state.commit(); if (scene === 'city') ud.lod(cam, R.h); this.cur = scene; if (this.hudOn) this.draw();
  }
  kick(b) { let k = 0; for (const [at, a] of [[16, 0.6], [48, 0.6], [51, 0.4], [54, 0.4], [57, 0.4], [72, 1.4], [118, 1]]) k = Math.max(k, a * hit(b, at, 0.8)); return k; }
  /* flat：文字の層を3Dの絵に焼き込まず、その上に重ねる。3Dが粗い端末でも、文字は読めるようにする */
  render() { const { R, hud, flat } = this; hud.hidden = !(flat && this.hudOn); if (!flat) R.hudTex.needsUpdate = true; R.post.uHud.value = this.hudOn && !flat ? 1 : 0; R.render(this.scenes[this.cur], this.cam); }

  /* ---- 画面表示 ---- */
  proj(x, y, z) { const v = this.v.set(x, y, z).project(this.cam); return v.z > 1 || v.z < -1 ? null : [(v.x * 0.5 + 0.5) * this.W, (0.5 - v.y * 0.5) * this.H]; }
  size(w, h) { if (this.hud.width === w && this.hud.height === h) return; this.hud.width = w; this.hud.height = h; this.R.hudTex.dispose(); } // 大きさが変わったら、画像の入れ物も作り直す
  font(px, o = {}) { this.g.font = `${o.w || 500} ${px * this.u}px ${fam(o.f || F.code)}`; }
  wide(s, px, o) { this.font(px, o); return this.g.measureText(s).width; }
  trim(s, w, px) { const L = s.split('、'); while (L.length > 1 && this.wide(L.join('、') + ' ほか', px) > w) L.pop(); return L.join('、') === s ? s : L.join('、') + ' ほか'; }
  text(s, x, y, px, o = {}) {
    const g = this.g, u = this.u; this.font(px, o); g.textAlign = o.al || 'left'; g.fillStyle = rgba(o.c || BONE, o.a ?? 1);
    if (o.box) { const w = g.measureText(s).width, p = (o.pad ?? 0.22) * px * u, x0 = o.al === 'right' ? x - w : o.al === 'center' ? x - w / 2 : x; g.fillStyle = rgba(o.box, (o.a ?? 1) * (o.ba ?? 1)); g.fillRect(x0 - p, y - px * u * 0.93, w + p * 2, px * u * 1.2); g.fillStyle = rgba(o.c || '8,10,15', o.a ?? 1); }
    g.fillText(s, x, y); return g.measureText(s).width;
  }
  type(s, x, y, px, b0, o = {}) { const L = [...s], n = this.calm ? (this.b >= b0 ? L.length : 0) : Math.floor((this.b - b0) * (o.sp || 16)); if (n <= 0) return 0; return this.text(L.slice(0, n).join('') + (n < L.length && !o.nc ? '▏' : ''), x, y, px, o); }
  draw() {
    const { hud, g, b } = this, W = this.W = hud.width, H = this.H = hud.height, nar = this.nar = W / H < 1, u = this.u = nar ? Math.min(W / 800, H / 1300) : Math.max(Math.min(W / 1920, H / 1080), 0.0001) * (this.big || 1), m = this.m = nar ? 44 * u : 78 * u;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H); g.textBaseline = 'alphabetic'; g.lineJoin = 'miter'; if ('letterSpacing' in g) g.letterSpacing = '0px'; this.boxes = [];
    if (b >= 142.2) return this.credits(); const R = !nar && this.cur === 'city' && b < 128 && this.scale(); if (R) this.boxes.push([R.x - 8 * u, R.y0, R.x + 24 * u, R.y1], [R.x - 96 * u, R.y0 - 36 * u, R.x + 24 * u, R.y0], [R.x - 112 * u, R.y - 18 * u, R.x + 24 * u, R.y + 16 * u]);
    if (b >= 48 && b < 72) { const y = this.tallyY(); this.boxes.push(b < 60 ? [m - 12 * u, y - 100 * u, m + 544 * u, y + 176 * u] : [m - 12 * u, y - 80 * u, m + 316 * u, y + 112 * u]); } else if (b >= 32 && b < 48) this.boxes.push([m, H * (nar ? 0.66 : 0.80) - 92 * u, m + 330 * u, H * (nar ? 0.66 : 0.80) + 8 * u]);
    const al = ss(b, 0.6, 2) * (1 - ss(b, 140.4, 141.8)); g.globalAlpha = al; this.shade(); this.labels(); this.frame(m); this.topLeft(m); this.clock(W - m, m); if (R) this.ruler(R); this.tally(); this.center(); g.globalAlpha = 1; this.caption();
  }
  shade() { // 文字の下だけ少し暗くする
    const { g, W, H, u } = this, G = (y0, y1, a0, a1) => { const q = g.createLinearGradient(0, y0, 0, y1); q.addColorStop(0, `rgba(4,6,10,${a0})`); q.addColorStop(1, `rgba(4,6,10,${a1})`); g.fillStyle = q; g.fillRect(0, Math.min(y0, y1), W, Math.abs(y1 - y0)); };
    G(0, 260 * u, 0.72, 0); G(H - 330 * u, H, 0, 0.78);
  }
  frame(m) {
    const { g, u, W, H } = this, k = 26 * u, e = m * 0.62; g.strokeStyle = rgba(BONE, 0.55); g.lineWidth = 2 * u; g.beginPath();
    for (const [x, y, a, c] of [[e, e, 1, 1], [W - e, e, -1, 1], [W - e, H - e, -1, -1], [e, H - e, 1, -1]]) { g.moveTo(x + a * k, y); g.lineTo(x, y); g.lineTo(x, y + c * k); } g.stroke();
    if (!this.nar) this.text((this.intel.sample ? '見本データ（IPは説明用で、実在しない）' : '公開された攻撃報告のリストと、国の3D都市モデルで作成') + '　声はAI合成', W * 0.5, e + 8 * u, 17, { al: 'center', c: this.intel.sample ? EMBER : ASH, a: 0.95 });
  }
  /* 左上：いま調べているもの */
  head(s, big, b0, sub = []) {
    const x = this.m, y = this.m + 34 * this.u, u = this.u; this.text(s, x, y, 21, { c: ASH }); this.type(big, x, y + 56 * u, this.nar ? Math.min(50, 50 * (this.W - 2 * x - 318 * u) / this.wide(big, 50, { w: 700 })) : 50, b0, { w: 700, sp: 26, nc: 1 });
    sub.forEach(([v, k, at], j) => { if (this.b < at) return; const w = this.type(v, x, y + (100 + j * 34) * u, 23, at, { c: ASH, sp: 40, nc: 1, box: '4,6,10', ba: 0.62 }); if (k && this.b > at + 0.6) this.text(k, x + w + 14 * u, y + (100 + j * 34) * u, 23, { w: 700 }); });
  }
  topLeft() {
    const { b, intel: d } = this, n = d.ips.length;
    if (b < 16) return this.head('走査', '建物 ' + num(b < 15.6 ? this.built(U.uR.value.z) : this.city.total) + '棟', 0.8, [['東京23区　国の3D都市モデル', '', 8.4], ['人の点　1つで1日1,000人の乗り降り', '', 10.4]]);
    if (b < 32) return this.head('抽出', b < 25 ? '世界' : b < 28.4 ? '日本' : '東京', 16.2, [['1つの点が、1つのIP', '', 17.4], ['並びはアドレス順', '', 18.4]]);
    if (b < 40) return this.head('所在地の推定', '区まで絞れたもの', 32.2, [['輪1つが、IP1つ', '', 33.2], ['区ごとに1か所へまとめた。建物は分からない', '', 34.6]]);
    if (b < 48) return this.head('所在地の推定', '区が分からないもの', 40.2, [['登録が事業者の代表地点になっている', '', 41.2], ['回線の事業者ごとに、海の上へ', '', 42.4]]);
    if (b < 60) { const j = Math.min(this.kinds.length - 1, Math.floor((b - 48) / 3)), q = this.kinds[j]; return this.head('攻撃の種類', d.kinds[q[0]][1], 48 + j * 3 - 2, [['報告されたIP', num(q[1]) + '件', 48 + j * 3 - 2]]); }
    if (b < 72) return this.head('照合', '出どころの違う記録と比べる', 60.2, [['2つの組織で一致し、24時間以内に観測されたもの', '', 61.4], ['3つの組織で一致したもの', '', 62.4]]);
    if (b < 76) return this.head('一致', this.ip(this.hero), 72.2, [[this.hero.ward >= 0 ? this.city.wards[this.hero.ward].name + 'と推定' : '区は不明', '', 73], [this.hero.operator, '', 73.6]]);
    if (b < 88) return this.head('潜行', '八重洲の地下街', 77, [['形は実物。IPの場所ではない', '', 78.4]]);
    if (b < 104) return this.head('記録', this.ip(this.hero), 87, [['公開リストから分かること', '', 88.4]]);
    if (b < 116) return this.head('照合', '3つの手がかり', 104, [[this.ip(this.hero), '', 105]]);
    if (b < 128) return b < 118 ? this.head('持ち主', '…', 116) : this.head('持ち主', '不明', 118, [['人物像はイメージ', '', 119]]);
    this.head('報告', '要確認 ' + num(d.check.length) + '件', 128.4, [['東京のIP', num(n) + '件のうち', 129.4]]);
  }
  clock(x, m) { const y = m + 34 * this.u; this.text('リストの取得', x, y, 21, { al: 'right', c: ASH }); const [d, t] = jst(this.intel.asOf).split(' '); this.text(d, x, y + 50 * this.u, 38, { al: 'right', f: F.mono, w: 700 }); this.text(t, x, y + 88 * this.u, 27, { al: 'right', f: F.mono, c: ASH }); }
  /* 右端：カメラの高さ。地下では海抜 */
  scale() { const { u, W, H, b } = this, h = this.cam.position.y, top = b > 80 ? 40 : h > 6000 ? 20000 : h > 700 ? 5000 : 800, bot = b > 80 ? -40 : 0, y0 = H * 0.36, y1 = H * 0.76; return { h, x: W - 104 * u, y0, y1, y: mix(y1, y0, sat(h, bot, top)) }; }
  ruler({ h, x, y0, y1, y }) {
    const { g, u } = this;
    g.strokeStyle = rgba(BONE, 0.4); g.lineWidth = 1.5 * u; g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y1); for (let k = 0; k <= 30; k++) { const y = mix(y0, y1, k / 30); g.moveTo(x, y); g.lineTo(x + (k % 5 ? 7 : 15) * u, y); } g.stroke();
    g.fillStyle = rgba(EMBER, 1); g.fillRect(x - 16 * u, y - 1.5 * u, 32 * u, 3 * u); this.text(num(h) + 'm', x - 26 * u, y + 7 * u, 19, { al: 'right', f: F.mono, w: 500, c: EMBER }); this.text('カメラの標高', x + 16 * u, y0 - 14 * u, 18, { al: 'right', c: ASH });
  }
  /* 左下：確かめた結果 */
  tallyY() { return this.H - (this.nar ? 610 : this.b < 60 ? 372 : 236) * this.u; }
  tally() {
    const { u, m, b, g, intel: d } = this; if (b < 48 || b >= 72) return; const x = m, y = this.tallyY(), w = 420 * u;
    if (b < 60) { const top = d.byKind.slice(0, 6), mx = top[0]?.[1] || 1, cur = top.findIndex(q => q[0] === this.kinds[Math.min(this.kinds.length - 1, Math.floor((b - 48) / 3))][0]); g.fillStyle = 'rgba(6,8,12,.8)'; g.fillRect(x - 12 * u, y - 104 * u, 556 * u, (top.length * 34 + 88) * u); this.text('種類ごとの件数（重複あり）', x, y - 74 * u, 20, { c: ASH }); top.forEach(([k, n], j) => { const yy = y + (-34 + j * 34) * u, on = j === cur; this.text(d.kinds[k][1], x, yy, 21, { w: on ? 700 : 500, c: on ? EMBER : BONE, a: on ? 1 : 0.75 }); g.fillStyle = rgba(on ? EMBER : BONE, on ? 1 : 0.5); g.fillRect(x + 300 * u, yy - 11 * u, Math.max(2 * u, 150 * u * n / mx), 8 * u); this.text(num(n), x + 530 * u, yy, 20, { al: 'right', f: F.mono, w: 700, c: on ? EMBER : BONE, a: on ? 1 : 0.75 }); }); return; }
    const off = k => d.ips.filter(r => r.lv === k && b > 60.8 + 3.6 * hash(r.ip + 's') + (k ? 3.6 : 0)).length, n0 = off(0), n1 = off(1), n2 = b > 67 ? d.check.length : 0, rows = [['照合前', d.ips.length - n0 - n1 - n2, BONE], ['保留', n0, ASH], ['注意', n1, BONE], ['要確認', n2, EMBER]];
    g.fillStyle = 'rgba(6,8,12,.72)'; g.fillRect(x - 12 * u, y - 80 * u, 328 * u, 192 * u); rows.forEach(([s, n, c], j) => { const yy = y + (j - 1) * 46 * u; this.text(s, x, yy, 25, { c, w: j === 3 ? 700 : 500 }); this.text(num(n), x + w * 0.72, yy + 3 * u, 36, { al: 'right', f: F.mono, w: 700, c }); });
  }
  /* 立体の場所に付く文字。重なるものは段や左右をずらし、置けなければ出さない */
  tag(p, s, o = {}) {
    if (!p || p[0] < 0 || p[0] > this.W) return; const { g, u, W, H } = this, px = o.px || 22, w0 = this.wide(s, px, { w: 700 }), w1 = o.n != null ? this.wide(o.n, px, { f: F.mono, w: 700 }) + 14 * u : 0, dx = (o.dx ?? 22) * u, c = o.c || BONE;
    const at = n => { const side = n < 4 ? 1 : -1, y = p[1] - (o.dy ?? 34) * [1, 1.9, 2.8, 3.7][n % 4] * u, x = side > 0 ? p[0] + dx + 24 * u : p[0] - dx - 24 * u - w0 - w1, B = [x - 6 * u, y - px * u * 0.75, x + w0 + w1 + 6 * u, y + px * u * 0.6]; return B[0] < this.m * 0.5 || B[2] > W - this.m * 0.5 || B[1] < this.lim[0] * u || B[3] > H - this.lim[1] * u ? null : { side, x, y, B }; }, all = () => [0, 1, 2, 3, 4, 5, 6, 7].map(at);
    if (this.planning) return void this.planning.push([s, all().map(q => q?.B)]);
    const S = this.seg == null ? undefined : this.plan.get(this.seg + '|' + s), q = S === null ? null : S ? at(S.n) : all().find(q => q && !this.boxes.some(r => over(q.B, r))); if (!q) return; const { side, x, y, B } = q; if (S) o.a = (o.a ?? 1) * ss(this.b, S.a, S.a + 0.4) * (1 - ss(this.b, S.z - 0.4, S.z)); if (o.a <= 0.01) return; this.boxes.push(B);
    g.fillStyle = `rgba(6,8,12,${0.58 * (o.a ?? 1)})`; g.fillRect(B[0], B[1], B[2] - B[0], B[3] - B[1]); g.strokeStyle = rgba(c, 0.7 * (o.a ?? 1)); g.lineWidth = 1.5 * u; g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(p[0] + side * dx, y); g.lineTo(p[0] + side * (dx + 16 * u), y); g.stroke();
    this.text(s, x, y + 7 * u, px, { w: 700, c, a: o.a }); if (o.n != null) this.text(o.n, x + w0 + 14 * u, y + 7 * u, px, { f: F.mono, w: 700, c, a: o.a });
  }
  /* 名札の置き場所を、場面ごとに先に決める。途中で飛び移らないよう、半拍ごとに確かめて、重ならずに置ける時間がいちばん長い場所を選ぶ */
  prepare() {
    const key = [this.hud.width, this.hud.height, this.big].join(); if (this.planning || this.planKey === key) return; const show = this.hudOn; this.planKey = key; this.plan = new Map(); this.hudOn = true;
    for (const [a, z] of [[3.6, 12.4], [34.1, 39.9], [42.1, 47.9], [48.1, 50.9], [51.1, 53.9], [54.1, 56.9], [57.1, 59.9], [67.5, 71.9], [80.7, 87.5]]) {
      const T = [], N = Math.round((z - a) * 2), at = j => a + (z - a) * j / N; for (let j = 0; j <= N; j++) { this.planning = []; this.seek(at(j) * this.B); T.push({ L: new Map(this.planning), full: this.boxes }); }
      for (const s of new Set(T.flatMap(q => [...q.L.keys()]))) {
        let best = null; for (let n = 0; n < 8; n++) for (let i = 0, k; i <= N; i = k + 1) { for (k = i; k <= N; k++) { const B = T[k].L.get(s)?.[n]; if (!B || T[k].full.some(r => over(B, r))) break; } if (k - i > (best ? best.k - best.i : N * 0.4)) best = { n, i, k }; } // 短い間しか置けないものは出さない
        this.plan.set(this.seg + '|' + s, best && { n: best.n, a: best.i ? at(best.i) : -9, z: best.k <= N ? at(best.k - 1) : 999 }); if (best) for (let j = best.i; j < best.k; j++) T[j].full.push(T[j].L.get(s)[best.n]);
      }
    }
    this.planning = null; this.hudOn = show;
  }
  sites(type, a, f = s => s.L.length, low = 0) { const L = this.intel.sites.filter(s => s.type === type).map(s => [s, this.proj(s.x, low ? s.y : s.top + 60, s.z), f(s)]).filter(q => q[1] && q[2]).sort((p, q) => q[2] - p[2]); for (const [s, p, n] of L) this.tag(p, this.short(s.name), { n: num(n), a: typeof a === 'function' ? a(s) : a, px: this.nar ? 23 : 22, dy: 28, dx: low ? 74 : 22 }); }
  short(n) { return n.length > 26 ? n.slice(0, 25) + '…' : n; }
  labels() {
    const { b, city, g, u, nar } = this; this.seg = CUTS.filter(c => b >= c).length;
    if (b < 16) { const R = U.uR.value.x; for (const [n, x, y, z] of this.spots) { const d = Math.hypot(x, z), a = sat(R, d, d + 1200) * (1 - ss(b, 12, 12.6)); if (a > 0.02 && b > 3.4) this.tag(this.proj(x, y, z), n, { a, px: 23, dy: 40 }); } }
    else if (b >= 34 && b < 40) this.sites('ward', ss(b, 34, 35.4));
    else if (b >= 42 && b < 48) this.sites('sea', ss(b, 42, 43.6));
    else if (b >= 48 && b < 60) { const j = Math.min(this.kinds.length - 1, Math.floor((b - 48) / 3)), k = this.kinds[j][0], f = s => s.L.filter(r => r.kind.includes(k)).length; this.sites('sea', 1, f, j === 1); this.sites('ward', 1, f); } // 2つめは見下ろすので、柱の根もとに付ける
    else if (b >= 67.4 && b < 72) { const f = s => s.L.filter(r => r.lv === 2).length; this.sites('sea', ss(b, 67.4, 68.4), f); this.sites('ward', ss(b, 67.4, 68.4), f); }
    else if (b >= 72 && b < 76) { const r = this.hero, a = ss(b, 72, 72.3), P = Array.from({ length: 16 }, (_, j) => this.proj(r.x + Math.cos(j * 0.3927) * r.r, r.y, r.z + Math.sin(j * 0.3927) * r.r)).filter(Boolean); if (P.length > 8) { const xs = P.map(p => p[0]), ys = P.map(p => p[1]), e = 22 * u * (1 + 2 * hit(b, 72, 0.5)), x0 = Math.min(...xs) - e, x1 = Math.max(...xs) + e, y0 = Math.min(...ys) - e, y1 = Math.max(...ys) + e, k = 30 * u; g.strokeStyle = rgba(EMBER, a); g.lineWidth = 3 * u; g.beginPath(); for (const [x, y, sx, sy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x1, y1, -1, -1], [x0, y1, 1, -1]]) { g.moveTo(x + sx * k, y); g.lineTo(x, y); g.lineTo(x, y + sy * k); } g.stroke(); this.heroBox = [x0, y0, x1, y1]; } }
    else if (b >= 80 && b < 88) { const M = city.malls[0], a = ss(b, 80.6, 81.6) * (1 - ss(b, 86.6, 87.6)); this.tag(this.proj(HALL.o[0] + HALL.d[0] * 120, 4, HALL.o[1] + HALL.d[1] * 120), M.name + 'の地下街', { a, px: 25, dy: 60 }); this.tag(this.proj(-60, -20, 120), '地下鉄（深さは模式的）', { a: a * 0.8, px: 21, dy: 44 }); }
    else if (b >= 104 && b < 112) { const D = this.scenes.desks.userData, a = 1 - ss(b, 110.6, 112); D.rows.forEach((r, j) => { const at = [104.5, 105.9, 108.6][j], p = this.proj(...D.tops[j]); if (b < at || !p) return; const e = this.m + Math.max(this.wide(r.name, nar ? 26 : 29, { w: 700 }), this.wide(r.tag, nar ? 21 : 23)) / 2, x = Math.max(e, Math.min(this.W - e, p[0] + (j - 1) * 24 * u)), y = p[1] - 58 * u, q = a * ss(b, at, at + 0.2), c = r.blank ? BONE : EMBER; g.strokeStyle = rgba(BONE, 0.5 * q); g.lineWidth = 1.5 * u; g.beginPath(); g.moveTo(p[0], p[1] - 6 * u); g.lineTo(x, y + 14 * u); g.stroke(); this.text(r.name, x, y - 34 * u, nar ? 26 : 29, { al: 'center', w: 700, c, a: q }); this.text(r.tag, x, y + 2 * u, nar ? 21 : 23, { al: 'center', a: q }); }); }
    else if (b >= 123 && b < 127.6) { const a = ss(b, 123.2, 124) * (1 - ss(b, 126.8, 127.6)); [['使った者', -1.42, EMBER], ['使われた者', 1.42, ICE]].forEach(([s, x, c]) => { const p = this.proj(x, 1.28, 0); if (p) this.text(s, p[0], p[1], nar ? 30 : 34, { al: 'center', w: 700, c, a }); }); }
  }
  /* 中央：題字と大きな数字 */
  center() {
    const { b, W, H, u, nar, g, intel: d } = this;
    if (b > 12.4 && b < 16) { const s = nar ? 96 : 150, t = '東京走査', a = ss(b, 13.2, 13.7); g.font = `800 ${s * u}px ${fam(F.mincho)}`; const w = g.measureText(t).width, x = W / 2, y = H * 0.5, k = this.calm ? 1 : out(b, 12.4, 13.2, 4), p = 34 * u;
      g.fillStyle = rgba(BONE, 1); g.fillRect(x - w / 2 - p, y - s * u * 0.98, (w + p * 2) * k, s * u * 1.3); g.save(); g.beginPath(); g.rect(x - w / 2 - p, y - s * u, (w + p * 2) * k, s * u * 1.4); g.clip(); this.text(t, x, y, s, { al: 'center', f: F.mincho, w: 800, c: '8,10,15' }); g.restore();
      this.text('攻撃に使われたと報告されたIPを、都内で探す', x, y + (nar ? 84 : 104) * u, nar ? 24 : 30, { al: 'center', w: 700, a, box: '6,8,12', c: BONE, pad: 0.5 }); }
    if (b >= 17 && b < 32) { const S = [[17.2, 25, d.world, '世界で報告されたIP'], [25, 28.4, d.jp, '日本に割り当てられたIP'], [28.4, 32, d.tokyo, '東京に割り当てられたIP']], [a0, a1, n, s] = S.find(q => b < q[1]), x = this.m, y = H * (nar ? 0.60 : 0.66), a = ss(b, a0, a0 + 0.3), v = a0 < 20 ? n * out(b, a0, a0 + 5.5, 2.2) : n, k = 1 + 0.12 * hit(b, a0, 0.4), hot = a0 > 28; const w = this.text(num(v), x, y, (nar ? 118 : 156) * k, { f: F.mono, w: 700, a, c: hot ? EMBER : BONE }); this.text('件', x + w + 18 * u, y, 46, { w: 700, a, c: hot ? EMBER : BONE }); this.text(s, x, y + 68 * u, 28, { w: 700, a }); }
    if (b >= 32.6 && b < 40) { const y = H * (nar ? 0.66 : 0.80), w = this.text(num(d.known), this.m, y, 116, { f: F.mono, w: 700, a: ss(b, 32.6, 33) }); this.text('件', this.m + w + 16 * u, y, 40, { w: 700, a: ss(b, 32.6, 33) }); }
    if (b >= 40.4 && b < 48) { const y = H * (nar ? 0.66 : 0.80), a = ss(b, 40.4, 40.8), w = this.text(num(d.ips.length - d.known), this.m, y, 116, { f: F.mono, w: 700, a }); this.text('件', this.m + w + 16 * u, y, 40, { w: 700, a }); }
    if (b >= 72 && b < 76) { const k = 1 + 0.6 * hit(b, 72, 0.35), a = 1 - ss(b, 75.5, 76), B = this.heroBox; this.text('一致', W / 2, H * (nar ? 0.24 : 0.22), 92 * k, { al: 'center', f: F.mincho, w: 800, box: EMBER, c: '12,7,2', a });
      if (b > 73 && B) { const r = this.hero, x = nar ? this.m : Math.min(B[2] + 34 * u, W - 640 * u), y = nar ? B[3] + 64 * u : B[1] + 24 * u, room = W - x - this.m; r.lists.forEach((s, j) => { const q = ss(b, 73.2 + j * 0.5, 73.5 + j * 0.5) * a; this.text(s.name, x, y + j * 78 * u, 32, { w: 700, a: q, box: '6,8,12', c: BONE, ba: 0.7 }); this.text(this.trim(r.per[j], room, 23), x, y + (j * 78 + 34) * u, 23, { a: q, box: '6,8,12', c: ASH, ba: 0.7 }); }); } }
    if (b >= 129.6 && b < 142) this.report();
  }
  report() {
    const { b, W, H, u, nar, g, intel: d } = this, L = d.check.slice(0, nar ? 4 : 6), x = this.m, y = H * (nar ? 0.30 : 0.34), w = Math.min(W - this.m * 2, 900 * u);
    L.forEach((r, j) => { const a = ss(b, 129.6 + j * 0.32, 130 + j * 0.32), h = (nar ? 88 : 72) * u, yy = y + j * h, y0 = Math.round(yy - 39 * u), y1 = Math.round(yy - 39 * u + h); if (a <= 0) return; g.fillStyle = `rgba(6,8,12,${0.88 * a})`; g.fillRect(x - 12 * u, y0, w, y1 - y0); g.fillStyle = rgba(EMBER, a); g.fillRect(x - 12 * u, y0, 5 * u, y1 - y0); if (j) { g.fillStyle = rgba(BONE, 0.16 * a); g.fillRect(x - 7 * u, y0, w - 5 * u, Math.max(1, 1.5 * u)); }
      this.text(this.ip(r), x + 12 * u, yy - 4 * u, 27, { f: F.mono, w: 700, a }); this.text(r.kinds.slice(0, 2).join('、'), x + 12 * u, yy + 20 * u, 19, { c: ASH, a }); this.text(r.ward >= 0 ? this.city.wards[r.ward].name + '（推定）' : '区は不明', x + w - (r.ward >= 0 ? 20 : 30) * u, yy - 5 * u, 22, { al: 'right', w: 700, a }); this.text(this.short(r.operator), x + w - 30 * u, yy + 20 * u, 19, { al: 'right', c: ASH, a }); });
    if (d.check.length > L.length) this.text('ほか ' + (d.check.length - L.length) + '件', x, y + L.length * (nar ? 88 : 72) * u + 4 * u, 23, { c: ASH, a: ss(b, 132, 132.5) });
  }
  /* 監視画面：柱の名前と件数、選んだIPの枠だけを描く。boxes は、一覧などで隠れている範囲 */
  overlay({ u, boxes, sel, log, count, name, pad }) {
    const { hud, g } = this, W = this.W = hud.width, H = this.H = hud.height; this.u = u; this.m = 12 * u; this.nar = false; this.seg = null; this.lim = pad; this.boxes = boxes.slice(); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H); g.textBaseline = 'alphabetic';
    if (sel) { const P = Array.from({ length: 16 }, (_, j) => this.proj(sel.x + Math.cos(j * 0.3927) * sel.r, sel.y, sel.z + Math.sin(j * 0.3927) * sel.r)).filter(Boolean); if (P.length > 8) { const xs = P.map(p => p[0]), ys = P.map(p => p[1]), e = 16 * u, B = [Math.min(...xs) - e, Math.min(...ys) - e, Math.max(...xs) + e, Math.max(...ys) + e], k = 22 * u, c = sel.tone === 3 ? ICE : EMBER; g.strokeStyle = rgba(c, 1); g.lineWidth = 2.5 * u; g.beginPath(); for (const [x, y, a, b] of [[B[0], B[1], 1, 1], [B[2], B[1], -1, 1], [B[2], B[3], -1, -1], [B[0], B[3], 1, -1]]) { g.moveTo(x + a * k, y); g.lineTo(x, y); g.lineTo(x, y + b * k); } g.stroke();
      const w = this.wide(name, 25, { f: F.mono, w: 700 }), at = [[B[2] + 14 * u, B[1] + 18 * u], [B[0] - w - 14 * u, B[1] + 18 * u], [(B[0] + B[2] - w) / 2, B[1] - 14 * u], [(B[0] + B[2] - w) / 2, B[3] + 34 * u]].map(([x, y]) => [x, y, [x - 8 * u, y - 26 * u, x + w + 8 * u, y + 10 * u]]), free = ([, , q]) => q[0] > 0 && q[2] < W && q[1] > 0 && q[3] < H && !boxes.some(b => q[0] < b[2] && q[2] > b[0] && q[1] < b[3] && q[3] > b[1]), [x, y, q] = at.find(free) || at[2]; this.text(name, x, y, 25, { f: F.mono, w: 700, c, box: '6,8,12', ba: 0.85 }); this.boxes.push(q); } }
    const put = (L, c, f) => L.map(s => [s, this.proj(s.x, s.top + 60, s.z), f(s)]).filter(q => q[1] && q[2]).sort((a, b) => b[2] - a[2]).forEach(([s, p, n]) => this.tag(p, this.short(s.name), { n: num(n), c, dy: 28, px: 22 }));
    if (log) put(log.sites, ICE, s => s.L.length); put(this.intel.sites.filter(s => s !== sel?.site), BONE, count);
  }
  caption() {
    const { b, W, H, u, g, nar } = this, L = this.lines, k = L.findIndex((l, j) => b >= l.beat && b < Math.min(L[j + 1]?.beat ?? 999, l.end ?? l.beat + 8.6)); if (k < 0) return; const l = L[k], px = nar ? 38 : 42, a = ss(b, l.beat, l.beat + 0.25);
    this.font(px, { w: 700 }); const rows = phrases(g, l.text, W - this.m * 2 - 90 * u), w = Math.max(...rows.map(r => g.measureText(r).width)), x = W / 2 - w / 2 + 28 * u, y = H - (nar ? 340 : 104) * u - (rows.length - 1) * px * 1.35 * u;
    g.shadowColor = 'rgba(4,6,10,.95)'; g.shadowBlur = 14 * u; for (let r = 0; r < 2; r++) rows.forEach((s, j) => this.text(s, x, y + j * px * 1.35 * u, px, { w: 700, a })); g.shadowBlur = 0; this.text('AI', x - 58 * u, y - 5 * u, 24, { f: F.mono, w: 700, c: EMBER, a });
  }
  credits() {
    const { b, W, H, u, nar, intel: d } = this, a = ss(b, 142.2, 142.8) * (1 - ss(b, 147.4, 148)), x = W / 2; this.text('東京走査', x, H * 0.34, nar ? 76 : 96, { al: 'center', f: F.mincho, w: 800, box: BONE, c: '8,10,15', a });
    const used = d.sources.filter(s => s.at && s.n).map(s => s.name).join('、'), ym = s => s.replace('-', '年').replace('年0', '年') + '月版', rows = [['街', '国の3D都市モデル PLATEAU、国土数値情報、地理院タイルを加工'], ['攻撃の報告', used], ['所在地と事業者', 'DB-IP（' + ym(d.geo.date) + '）、RouteViews、NRO'], ['声', 'Qwen3-TTSで作ったAI音声'], ['音と音楽', 'プログラムで合成']], px = nar ? 22 : 26, xl = nar ? this.m + 172 * u : W * 0.35, wide = W - xl - this.m; let y = H * 0.34 + (nar ? 96 : 116) * u;
    for (const [r, s] of rows) { this.text(r, xl - 14 * u, y, px, { al: 'right', c: ASH, a }); this.font(px, {}); for (const t of wrap(this.g, s, wide)) { this.text(t, xl + 14 * u, y, px, { a: a * 0.95 }); y += px * 1.4 * u; } y += px * 0.5 * u; }
  }
}
