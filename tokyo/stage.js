// データとフォントを読み込み、東京・検知データ・地下街・端末・人の輪郭を組み立てる。
import * as THREE from 'three';
import { loadData, buildCity } from './city.js';
import { U, createRenderer, WardState } from './scene.js';
import { arrange, buildIntel, maskIp } from './intel.js';
import { buildHall, buildDesks, buildFigure } from './sets.js';
import { Film, F, jst } from './film.js';
import { facts, fill } from './words.js';

const FACES = [[F.mono, 500, 'mono-500'], [F.mono, 700, 'mono-700'], [F.code, 500, 'code-500'], [F.code, 700, 'code-700'], [F.gothic, 400, 'gothic-400'], [F.gothic, 700, 'gothic-700'], [F.mincho, 800, 'mincho-800']];
/* 画質の段。あとほど粗い：[3Dの細かさ, これより小さく見える建物は描かない（画素）, 線の明るさ, 線を減らすか]。遅い端末では、操作できる速さを優先する。粗い絵では線が太く見えるので、その分だけ暗くする */
export const LEVELS = [[1, 1.5, 1], [0.8, 2.2, 1], [0.62, 3.2, 0.9], [0.48, 5, 0.72, 1], [0.36, 8, 0.56, 1], [0.27, 12, 0.42, 1]];
export async function createStage(canvas, note = () => {}, { base = '', mask = false } = {}) {
  const get = async p => { const r = await fetch(base + p); if (!r.ok) throw new Error(p + ' を読み込めません（' + r.status + '）'); return r.json(); };
  const hits = fetch(base + 'data/detections.json').then(r => r.ok ? r.json() : Promise.reject()).catch(() => get('data/sample.json'));
  const [city, raw, script] = await Promise.all([loadData(base + 'data/', note), hits, get('script.json'), ...FACES.map(async ([n, w, f]) => { const ff = new FontFace(n, `url(${base}fonts/${f}.woff2)`, { weight: String(w) }); document.fonts.add(await ff.load()); })]);
  const hud = document.createElement('canvas'), R = createRenderer(canvas, hud), state = new WardState(), cam = new THREE.PerspectiveCamera(45, 16 / 9, 4, 9e4);
  const intel = arrange(raw, city), cs = await buildCity(city, R.r, note), over = buildIntel(intel, city, cs); note('地下街を組み立てています', 1); await new Promise(r => setTimeout(r));
  const h = intel.hero, ip = mask ? maskIp(h.ip) : h.ip, fc = `${F.code}, ${F.gothic}, sans-serif`, fg = `${F.gothic}, sans-serif`, v = facts(intel);
  const when = h.note.seen ? [jst(h.note.seen) + ' に観測', 'DataPlane.org の記録。日本時間'] : h.note.first ? [h.note.first + ' から', h.note.last ? '最後の確認 ' + h.note.last : '最初に報告された日'] : h.lists.some(s => s.id === 'blocklist') ? ['過去48時間以内に報告', 'リストの取得 ' + jst(raw.asOf)] : ['いまもリストに載っている', 'リストの取得 ' + jst(raw.asOf)];
  const what = h.kinds.filter((_, j) => raw.kinds[h.kind[j]][0] !== 'scan' || h.kinds.length === 1), hall = [{ head: 'いつ', big: when[0], small: when[1] }, { head: '何を', big: what.slice(0, 2).join('、') || h.kinds[0], small: h.lists.length + 'つの記録に載っている' }, { head: 'どの回線', big: h.operator, small: (h.asn ? 'AS' + h.asn + '　' : '') + '回線の事業者。攻撃した人とは限らない' }];
  const L = h.lists.slice(0, 2), more = h.lists.slice(2).map(s => s.name).join('、'), desks = L.map((s, j) => ({ name: s.name, date: '取得 ' + jst(s.at || raw.asOf), who: ip, how: h.per[j] + (j && more ? '。' + more + 'にも載っている' : ''), tag: '載っている' + (j && more ? '（' + more + 'も）' : '') })); while (desks.length < 2) desks.push({ name: raw.sources.find(s => !h.src.includes(raw.sources.indexOf(s)) && s.at)?.name || '別の記録', date: '取得 ' + jst(raw.asOf), who: '記載なし', how: 'この記録には出てこない', tag: '載っていない', blank: true });
  desks.push({ name: 'あなたのログ', date: '未照合', who: 'まだ読んでいません', how: 'ログを読み込むと、このIPと比べます', tag: '未照合', blank: true });
  const scenes = { city: cs, hall: buildHall(city.malls[0], hall, fc, fg), desks: buildDesks(desks, fc, fg) }; note('輪郭を起こしています', 1); await new Promise(r => setTimeout(r)); scenes.figure = buildFigure();
  for (const k of ['lines', 'report', 'log']) script[k] = script[k].map(l => ({ ...l, text: fill(l.text, v) }));
  const film = new Film({ city, intel, over, script, scenes, R, state, hud, cam, mask });
  return { THREE, city, intel, over, script, scenes, film, hud, R, state, cam, U, resize(w, h, hw = w, hh = h) { R.resize(w, h); U.uPx.value = Math.max(0.6, Math.min(w / 1920, h / 1080) || 1); film.size(hw, hh); }, level(k) { const [, px, pale, few] = LEVELS[k]; film.fine = px; film.flat = k > 1; U.uPale.value = pale; cs.userData.thin(!!few); } };
}
