// 映像のあとに街を見て回る画面。動かしたときだけ描き、止まっているあいだは休む。
import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { U } from './scene.js';
import { buildLog, thin } from './intel.js';

/* 見る場所：[カメラの位置], [見ている先] */
export const PLACES = {
  all: { name: '全体', c: [3200, 9800, 23500], l: [900, 0, 5200] },
  core: { name: '都心', c: [3900, 3000, 7400], l: [-1700, 250, -700] },
  sea: { name: '海の上', c: [11800, 1500, 18300], l: [4600, 500, 11200] },
  station: { name: '東京駅', c: [900, 760, 1650], l: [60, 0, 0] },
  under: { name: '地下', c: [560, 150, 640], l: [230, -6, 60], deep: 1 },
};
/* はじめの画面の背景 */
const VIEWS = { ...PLACES, front: { c: [4700, 2500, 8300], l: [-300, 420, 900] }, tall: { c: [2600, 5200, 10400], l: [100, 300, 3300] } };
const ease = t => t * t * (3 - 2 * t);

export class Monitor {
  constructor(S, canvas, calm) {
    Object.assign(this, { S, canvas, calm, sel: null, log: null, night: 0, nightTo: 0, deep: 0, deepTo: 0, pass: () => true, boxes: [], inset: 0, on: false, until: 0, seen: 0, drawn: 0, trip: null, flash: -1e9 });
    const c = this.ctl = new MapControls(S.cam, canvas); Object.assign(c, { enableDamping: !calm, dampingFactor: 0.09, zoomToCursor: true, minDistance: 160, maxDistance: 42000, maxPolarAngle: Math.PI * 0.485, enabled: false, keyPanSpeed: 30 }); c.listenToKeyEvents(canvas); c.addEventListener('change', () => this.touch(500)); c.addEventListener('start', () => { this.trip = null; });
  }
  /* 遅い端末では、輪の光と、動かしたあとの余韻をやめる。止まっているあいだは描かない */
  slow(on) { this.rest = on; this.ctl.enableDamping = !on && !this.calm; }
  touch(ms = 300) { const n = performance.now(); this.seen = n; this.until = Math.max(this.until, n + ms); }
  enter(place = 'core') { this.on = true; this.ctl.enabled = true; this.S.film.cur = 'city'; this.rings(); const p = VIEWS[place]; this.S.cam.up.set(0, 1, 0); this.S.cam.position.set(...p.c); this.ctl.target.set(...p.l); this.ctl.update(); this.touch(1500); }
  leave() { this.on = false; this.ctl.enabled = false; this.S.cam.clearViewOffset(); this.S.film.hudOn = true; this.S.over.rings.visible = true; if (this.log) this.log.rings.visible = false; }
  /* 目的地まで、少し高く弧を描いて飛ぶ */
  fly(c, l, ms = 1700, deep = 0) { const { cam } = this.S, a = cam.position.clone(), b = new THREE.Vector3(...c), p = this.ctl.target.clone(), q = new THREE.Vector3(...l); this.deepTo = deep; this.ctl.maxPolarAngle = deep ? Math.PI * 0.62 : Math.PI * 0.485; this.trip = { a, b, p, q, t: performance.now(), ms: this.calm ? 1 : ms, up: Math.min(2600, a.distanceTo(b) * 0.16) * (deep || a.y < 60 ? 0 : 1) }; this.touch(ms + 600); }
  go(k) { const p = PLACES[k]; this.fly(p.c, p.l, 1700, p.deep || 0); }
  turn(rad) { const { cam } = this.S, t = this.ctl.target, d = cam.position.clone().sub(t).applyAxisAngle(new THREE.Vector3(0, 1, 0), rad).add(t); this.fly([d.x, d.y, d.z], [t.x, t.y, t.z], 600, this.deepTo); }
  zoom(k) { const { cam } = this.S, t = this.ctl.target, d = cam.position.clone().sub(t).multiplyScalar(k), L = d.length(); if (L < 160 || L > 42000) return; d.add(t); this.fly([d.x, d.y, d.z], [t.x, t.y, t.z], 450, this.deepTo); if (this.trip) this.trip.up = 0; }
  setNight(v) { this.nightTo = v ? 1 : 0; this.touch(1600); }
  setPass(f) { this.pass = f; this.rings(); }
  setLog(list) { this.log?.dispose(); this.log = list?.length ? buildLog(list, this.S.intel, this.S.city, this.S.scenes.city) : null; this.rings(); }
  select(r, look = true) {
    this.sel = r; this.flash = performance.now(); this.rings(); if (!r || !look || r.x == null) return this.touch(900); this.look(r);
  }
  look(r) {
    const { cam } = this.S, d = cam.position.clone().sub(this.ctl.target); d.y = 0; if (d.lengthSq() < 1) d.set(0.4, 0, 1); d.normalize(); const R = r.site?.type === 'sea' ? 3000 : 2700; this.fly([r.x + d.x * R, r.y + 1050, r.z + d.z * R], [r.x, r.y - 90, r.z], 1500);
  }
  rings() {
    const { over, intel, state } = this.S, s = this.sel, full = new Map(intel.sites.map(q => [q, thin(q.L.filter(this.pass).length, intel.dy)])), paint = (L, st, ok) => { for (const r of L) { const me = s === r || (s && s.ip === r.ip), on = ok(r); st.set(r.i, { hot: r.lv === 2 ? 1 : 0, dim: me ? 0 : on ? Math.max(s ? 0.35 : 0, r.lv === 2 ? 0 : full.get(r.site) || 0) : 0.9, glow: me ? 1.3 : r.lv === 1 && on ? 0.25 : 0, vis: me || on ? 1 : 0.55 }); } st.commit(); };
    paint(intel.ips, over.st, this.pass); if (this.log) paint(this.log.items, this.log.st, () => true); state.clear(); const w = s && (s.place?.ward ?? s.ward); if (w != null && w >= 0) state.set(w, { hot: 0.85 }); state.commit(); this.touch(300);
  }
  /* 画面の位置（CSSのピクセル）にある輪を探す */
  pick(x, y) {
    const { film, cam, R, intel } = this.S, k = R.w / this.canvas.clientWidth, h = film.hud.width / this.canvas.clientWidth; film.W = film.hud.width; film.H = film.hud.height; x *= h; y *= h; let best = null; const f = film.H / 2 / Math.tan(cam.fov * Math.PI / 360);
    for (const s of [...(this.log ? this.log.sites : []), ...intel.sites]) { const a = film.proj(s.x, s.y, s.z), b = film.proj(s.x, s.top, s.z); if (!a || !b) continue; const d = Math.hypot(cam.position.x - s.x, cam.position.y - s.top, cam.position.z - s.z), rad = s.r / d * f + 6 * k, t = Math.max(0, Math.min(1, Math.abs(b[1] - a[1]) < 1 ? 0 : (y - a[1]) / (b[1] - a[1]))), cx = a[0] + (b[0] - a[0]) * t; if (Math.abs(x - cx) > rad || y < Math.min(a[1], b[1]) - rad * 0.55 || y > Math.max(a[1], b[1]) + rad * 0.55 || (best && best.d < d)) continue; best = { s, d }; }
    if (!best) return null; const L = best.s.L.filter(r => r.tone === 3 || this.pass(r)); let r = null, m = 1e9; for (const q of L.length ? L : best.s.L) { const p = film.proj(q.x, q.y, q.z); if (p && Math.abs(p[1] - y) < m) { m = Math.abs(p[1] - y); r = q; } } return r;
  }
  frame(now, dt) {
    if (!this.on) return false; const { S, ctl } = this, { cam, city, over, film, R, scenes } = S; if (this.trip) { const q = this.trip, t = Math.min(1, (now - q.t) / q.ms), e = ease(t); cam.position.lerpVectors(q.a, q.b, e); cam.position.y += Math.sin(Math.PI * e) * q.up; ctl.target.lerpVectors(q.p, q.q, e); if (t >= 1) this.trip = null; this.touch(300); }
    const go = (v, to) => Math.abs(to - v) < 0.004 ? to : v + (to - v) * Math.min(1, dt * 0.006); if (this.night !== this.nightTo) { this.night = this.calm ? this.nightTo : go(this.night, this.nightTo); this.touch(200); } if (this.deep !== this.deepTo) { this.deep = this.calm ? this.deepTo : go(this.deep, this.deepTo); this.touch(200); }
    ctl.update(); /* 動きがないときは、輪の光だけを毎秒12回。しばらく触れなければ止める */ if (now > this.until && (this.calm || this.rest || now - this.seen > 25000 || now - this.drawn < 80)) return false; this.drawn = now;
    if (!this.deepTo && !this.trip) { const g = city.ground(cam.position.x, cam.position.z) + 25; if (cam.position.y < g) cam.position.y = g; }
    const P = R.post, h = Math.max(0, cam.position.y), ud = scenes.city.userData; U.uT.value = this.calm ? 0 : (now / 1000) % 1000; U.uN.value = 1; U.uO.value.set(0, 0); U.uR.value.set(9e4, 9e4, 9e4, 9e4); U.uBand.value = 700; U.uW.value.set(0, 0, -1, 0); U.uX.value = this.deep; U.uDeep.value = 90 * this.deep; U.uReal.value = this.night * 0.95 * (1 - this.deep); U.uRail.value = 0.75; U.uLine.value = this.night > 0.5 ? 1 : 0.66; U.uFace.value = 1; U.uFog.value.set(this.deep > 0.5 ? 900 : 7000 + h * 1.3, this.deep > 0.5 ? 4200 : 30000 + h * 2.6);
    Object.assign(P.uFade, { value: 1 }); P.uStatic.value = 0; P.uAb.value = 1; P.uBloom.value = 1; P.uVig.value = 0.35; const fl = this.calm ? 1 : (now - this.flash) / 160; P.uGl.value = fl < 1 ? 0.3 * (1 - fl) : 0; if (fl < 1) this.touch(60); ud.under.visible = this.deep > 0.02; ud.people.visible = this.deep < 0.5; ud.LOD.px = film.fine || 1.5;
    const up = this.deep < 0.5; over.rings.visible = over.stems.visible = over.veil.visible = up; over.uVeil.value = 0.7; over.sky.visible = over.grid.visible = over.drops.visible = false; if (this.log) this.log.rings.visible = up;
    const W = R.w, H = R.h; cam.aspect = W / H; cam.fov = W / H < 1 ? 54 : 42; cam.near = Math.max(1, Math.min(40, h * 0.02)); cam.far = 9e4; cam.setViewOffset(W, H, -this.inset * W / 2, 0, W, H); cam.updateProjectionMatrix(); cam.updateMatrixWorld(); ud.lod(cam, H);
    const hw = film.hud.width, u = hw / this.canvas.clientWidth * 0.66, sel = up ? this.sel?.x != null ? this.sel : null : null; film.cur = 'city'; film.hudOn = !this.bare; if (!this.bare) film.overlay({ u, pad: [70, 110], boxes: this.boxes.map(b => b.map(v => v * hw / this.canvas.clientWidth)), sel, name: sel?.ip, log: up ? this.log : null, count: s => up ? s.L.reduce((n, r) => n + this.pass(r), 0) : 0 }); film.render(); return true;
  }
}
