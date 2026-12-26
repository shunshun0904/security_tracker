// 画面の進行：読み込み → 映像 → 監視画面。
// 読み込んだログは、このページの中だけで計算する。送らない。保存もしない。
import { createStage, LEVELS } from './stage.js';
import { describe, LEVEL } from './intel.js';
import { jst, num } from './film.js';
import { Reader, RULES, COLS, LIMIT, SERVICE, catalog, decode, demo, inner, table } from './logs.js';

const $ = id => document.getElementById(id), calm = matchMedia('(prefers-reduced-motion: reduce)').matches, pause = (ms = 0) => new Promise(r => setTimeout(r, ms));
const el = (tag, props = {}, ...kids) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(props)) { if (v == null || v === false) continue; if (k === 'c') n.style.setProperty('--c', v); else if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k in n) n[k] = v; else n.setAttribute(k, v); } n.append(...kids.flat().filter(x => x != null && x !== false && x !== '')); return n; };
const get = async p => { const r = await fetch(p); if (!r.ok) throw new Error(p + '（' + r.status + '）'); return r.json(); };
const COLOR = ['#aba699', '#e6e1d5', '#ff8a1f'], RULE = ['1つの組織のリストに、1種類だけ載っているもの。', '2つの組織のリストに載っているが、24時間以内の観測は見当たらないもの。1つの組織のリストで、2種類以上の攻撃か、長期間の大量攻撃が記録されているもの。', '3つ以上の組織のリストに載っているもの。2つの組織のリストに載っていて、リストを取得する前の24時間以内に観測されたもの。マルウェアの指令サーバー。'];

let S = null, mon = null, D = null, IPS = [], mode = 'load', raf = 0, last = 0, at = 0, playing = false, sound = true, tune = null, voice = null, spoken = 0;

/* ---------- 大きさと速さ ---------- */
let fine = 0, top = 0, times = [], drew = false; // fine: いまの画質の段（0がいちばん細かい）　top: これより細かくすると遅いと分かった段
const size = q => { const c = $('view'), d = Math.min(devicePixelRatio || 1, 2), w = c.clientWidth * d, h = c.clientHeight * d; if (w && h) S.resize(Math.round(w * q), Math.round(h * q), Math.round(w), Math.round(h)); return w && h; };
function fit() {
  if (!S || !size(LEVELS[fine][0])) return;
  frame(); if (mode === 'poster') poster(); else if (mode === 'film' && !playing) still();
}
/* 一覧と詳細に隠れていない部分の真ん中に、見ているものが来るようにする */
function frame() { if (!mon) return; const w = $('view').clientWidth, wide = innerWidth >= 900, of = id => wide && !$(id).hidden ? $(id).getBoundingClientRect().width / w : 0; mon.inset = mode === 'poster' ? (wide ? 0.30 : 0) : of('panel') - of('detail') * 1.15; $('stage').style.setProperty('--side', wide && !$('panel').hidden ? $('panel').offsetWidth + 'px' : '0px'); hidden(); mon.touch(); }
const hidden = () => { const c = $('view').getBoundingClientRect(), box = e => { if (!e || e.hidden || !e.offsetParent && getComputedStyle(e).position !== 'fixed') return null; const b = e.getBoundingClientRect(); return [b.left - c.left, b.top - c.top, b.right - c.left, b.bottom - c.top]; }; mon.boxes = [$('panel'), $('detail'), $('turns'), $('places'), $('caption').textContent ? $('caption') : null].map(box).filter(Boolean); };
function shift(k) { const n = Math.max(0, Math.min(LEVELS.length - 1, fine + k)); if (n === fine) return; fine = n; times = []; S.level(n); mon.slow(n > 2); fit(); }
const steps = ms => ms > 400 ? 3 : ms > 150 ? 2 : 1;
/* 描いたコマの間隔を見て、遅ければ粗くする。遅い端末ほど早く決める。街を余裕で描けていれば、1段ずつ細かく戻す */
function gauge(dt) { times.push(dt); const n = times.length; if (n < 4 || n < 24 && times.reduce((a, b) => a + b) < 1500) return; const m = times.sort((a, b) => a - b)[n >> 1]; times = []; if (m > 42) { shift(steps(m)); top = fine; } else if (m < 20 && n > 23 && fine > top && S.film.cur === 'city') shift(-1); }
/* はじめに1コマの時間を測り、合う画質から始める。1枚目は準備の時間を含むので数えない。たまたま遅いこともあるので、2回の速いほうを採る */
async function measure() {
  const gl = S.R.r.getContext(), px = new Uint8Array(4), once = () => { const t = performance.now(); poster(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return performance.now() - t; }, best = () => Math.min(once(), once());
  if (!size(0.27)) return; once(); await pause(); if (best() > 120) shift(4); else fit(); for (let c; fine < LEVELS.length - 1 && (c = best()) > 60; await pause()) shift(steps(c));
}

/* ---------- 進行 ---------- */
function setMode(m) { mode = m; document.body.dataset.mode = m; $('poster').hidden = m !== 'poster' && m !== 'load'; $('film-bar').hidden = m !== 'film'; $('panel').hidden = m !== 'monitor'; if (m !== 'monitor') $('detail').hidden = true; fit(); }
const poster = () => { mon.bare = true; mon.enter(innerWidth < 900 ? 'tall' : 'front'); mon.frame(performance.now(), 16); mon.leave(); mon.bare = false; };
const still = () => { S.film.seek(at); S.film.render(); clockText(); caption(); };
const clockText = () => { const s = Math.floor(at); $('time').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); if (document.activeElement !== $('seek') || playing) $('seek').value = at; };
function loop(now) {
  raf = requestAnimationFrame(loop); const dt = Math.min(1000, now - last); last = now; if (drew) gauge(dt); drew = false;
  if (mode === 'film' && playing) { if (tune && !tune.paused) { const t = tune.currentTime; at = t > at && t - at < 0.25 ? Math.max(at + dt / 1000 * 0.5, t) : Math.abs(t - at) < 0.12 ? at + dt / 1000 * 0.5 : t; } else at += dt / 1000; if (at >= S.film.dur || tune?.ended) return finish(); S.film.seek(at); S.film.render(); clockText(); caption(); drew = true; }
  else if (mode === 'monitor') drew = mon.frame(now, dt);
}
const run = on => { cancelAnimationFrame(raf); if (on) { last = performance.now(); raf = requestAnimationFrame(loop); } };
let said = ''; const caption = () => { const b = at / S.film.B, L = S.script.lines, k = L.findIndex((l, j) => b >= l.beat && b < (L[j + 1]?.beat ?? 999)), s = k < 0 ? '' : L[k].text; if (s !== said) $('caption').textContent = said = s; }; // 映像の字幕は画面の中に描く。ここは読み上げ用
async function play(withSound) { hush(); sound = withSound; mon?.leave(); setMode('film'); $('pause').textContent = '止める'; $('sound').setAttribute('aria-pressed', sound); $('sound').textContent = sound ? '音あり' : '音なし'; if (tune) { tune.muted = !sound; tune.currentTime = at; try { await tune.play(); } catch { tune = null; } } playing = true; run(true); wake(); $('pause').focus({ preventScroll: true }); }
function hold(on) { playing = !on; $('pause').textContent = on ? '再生' : '止める'; if (tune) on ? tune.pause() : tune.play().catch(() => {}); on ? still() : 0; last = performance.now(); }
function finish() { playing = false; tune?.pause(); at = 0; said = ''; $('caption').textContent = ''; enter(true); }
function enter(after) { if (!S) return setMode('monitor'); setMode('monitor'); mon.enter(after ? 'core' : 'all'); fit(); if (!after) mon.go('core'); run(true); say(after ? ['r5'] : ['r2'], false); }
let sleeper = 0; const wake = () => { $('film-bar').classList.remove('idle'); clearTimeout(sleeper); sleeper = setTimeout(() => { if (mode === 'film' && playing) $('film-bar').classList.add('idle'); }, 2600); };

/* ---------- 声 ---------- */
const hush = () => { spoken++; voice?.a.pause(); };
async function say(ids, aloud = sound) { // 字幕を出し、音があれば読む
  hush(); const me = spoken; if (!S) return; for (const id of ids) { const l = [...S.script.report, ...S.script.log].find(l => l.id === id); if (!l) continue; $('caption').textContent = l.text; hidden(); mon.touch(); const cut = aloud && voice?.at[id];
    if (cut) { voice.a.currentTime = cut[0]; try { await voice.a.play(); while (me === spoken && voice.a.currentTime < cut[1] && !voice.a.ended) await pause(40); if (me === spoken) voice.a.pause(); } catch { await pause(2500); } await pause(350); } else await pause(1400 + l.text.length * 120); if (me !== spoken) return; }
  await pause(5000); if (me === spoken) { $('caption').textContent = ''; hidden(); mon.touch(); }
}

/* ---------- 公開リストの一覧 ---------- */
const view = { lv: null, pick: '', q: '', kind: '', ward: '', op: '', n: 60, sel: null }, PICK = new Map();
const where = r => r.ward >= 0 ? r.place + '（推定）' : '区は不明';
const match = r => (view.lv == null || r.lv === view.lv) && (!view.pick || PICK.get(view.pick).f(r)) && (view.kind === '' || r.kind.includes(+view.kind)) && (view.ward === '' || r.ward === +view.ward) && (view.op === '' || r.op === +view.op) && (!view.q || [r.ip, r.operator, r.place, 'AS' + r.asn, ...r.kinds].some(s => String(s).toLowerCase().includes(view.q)));
const row = r => el('li', {}, el('button', { c: r.lv === 2 ? COLOR[2] : r.lv === 1 ? COLOR[1] : null, 'aria-current': view.sel === r, onclick: () => show(r) }, el('b', { textContent: r.ip }), el('i', { textContent: LEVEL[r.lv] }), el('i', { class: 'why', textContent: r.kinds.slice(0, 3).join('、') + (r.kinds.length > 3 ? ' ほか' : '') }), el('i', { class: 'all', textContent: where(r) + '　' + r.operator })));
function list() {
  const L = IPS.filter(match); $('ips').replaceChildren(...L.slice(0, view.n).map(row)); $('more').hidden = L.length <= view.n; $('clear').hidden = L.length === IPS.length; $('count').textContent = L.length === IPS.length ? `都内の${num(L.length)}件。確認したほうがよい順です。` : L.length ? `${num(L.length)}件が当てはまります。` : '当てはまるIPはありません。条件を減らしてください。';
  for (const b of $('levels').children) b.setAttribute('aria-pressed', view.lv === +b.dataset.lv); for (const b of $('points').lastElementChild.children) b.setAttribute('aria-pressed', view.pick === b.dataset.id); $('rule').hidden = view.lv == null; $('rule').textContent = view.lv == null ? '' : LEVEL[view.lv] + '：' + RULE[view.lv]; mon?.setPass(match);
}
const set = o => { Object.assign(view, { lv: null, pick: '', q: '', kind: '', ward: '', op: '', n: 60 }, o); $('q').value = view.q; for (const k of ['kind', 'ward', 'op']) $('f-' + k).value = view[k]; if (view.kind !== '' || view.ward !== '' || view.op !== '') $('finder').open = true; list(); };
/* 要確認の中から、まず見るものを選ぶ。該当がない行は出さない */
function points() {
  const C = IPS.filter(r => r.lv === 2), c2 = r => r.kind.some(k => D.kinds[k][0] === 'c2'), n = new Map(); for (const r of C) n.set(r.op, (n.get(r.op) || 0) + 1); const [op, most] = [...n].sort((a, b) => b[1] - a[1])[0] || [];
  const L = [['c2', 'マルウェアの指令サーバー', () => '通信した機器がないか、最優先で調べる', c2], ['many', '3つ以上の組織が、そろって報告', L => [...new Set(L.flatMap(r => r.lists.map(s => s.name)))].join('、'), r => r.lists.length > 2], ['ward', '区まで推定できた', L => [...new Set(L.map(r => r.place))].join('、'), r => r.ward >= 0], ...(most > 2 ? [['op', '1つの事業者の回線に集中', () => D.operators[op][1], r => r.op === op]] : [])];
  PICK.clear(); $('points').lastElementChild.replaceChildren(...L.map(([id, t, why, ok]) => { const f = r => r.lv === 2 && ok(r), M = C.filter(f); if (!M.length) return null; PICK.set(id, { f }); return el('button', { 'data-id': id, 'aria-pressed': false, onclick: () => { const on = view.pick !== id; set({ pick: on ? id : '' }); if (!on || !mon) return; const s = M[0].site; close(); if (M.every(r => r.site === s)) mon.look(M[M.length >> 1]); else mon.go(M.some(r => r.site.type === 'sea') ? 'sea' : 'core'); } }, el('b', { textContent: num(M.length) }), el('span', {}, t, el('small', { textContent: why(M) }))); }).filter(Boolean)); $('points').hidden = !PICK.size;
}
function build() {
  const tally = f => { const m = new Map(); for (const r of IPS) for (const k of f(r)) m.set(k, (m.get(k) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); }, fill = (id, first, L, name) => $(id).replaceChildren(el('option', { value: '', textContent: first }), ...L.map(([k, n]) => el('option', { value: k, textContent: name(k) + '　' + n })));
  $('levels').replaceChildren(...[2, 1, 0].map(k => el('button', { 'data-lv': k, onclick: () => { view.lv = view.lv === k ? null : k; view.pick = ''; view.n = 60; list(); } }, el('b', { textContent: num(IPS.filter(r => r.lv === k).length) }), LEVEL[k]))); points();
  fill('f-kind', 'すべて', tally(r => r.kind), k => D.kinds[k][1]); fill('f-ward', 'すべて', tally(r => [r.ward]), k => k < 0 ? '区は不明' : D.wards[k]); fill('f-op', 'すべて', tally(r => [r.op]), k => D.operators[k][1]);
  for (const [id, k] of [['f-kind', 'kind'], ['f-ward', 'ward'], ['f-op', 'op']]) $(id).onchange = e => { view[k] = e.target.value; view.n = 60; list(); }; $('q').oninput = e => { view.q = e.target.value.trim().toLowerCase(); view.n = 60; list(); }; $('more').onclick = () => { view.n += 100; list(); }; $('clear').onclick = () => set({}); $('mock').hidden = !D.sample; list(); about();
}

/* ---------- 選んだIP ---------- */
const reason = r => r.lists.length > 1 ? r.lists.map(s => s.name).join(r.lists.length > 2 ? '、' : 'と') + `の、${r.lists.length}つの組織のリストに載って${r.lists.length > 2 ? 'いる。' : r.lv === 2 ? 'いて、24時間以内に観測された。' : 'いる。24時間以内の観測は、見当たらない。'}` : r.kind.some(k => D.kinds[k][0] === 'c2') ? 'マルウェアの指令サーバーとして、載っている。' : r.kind.some(k => D.kinds[k][0] === 'strong') ? '長期間の大量攻撃として、載っている。' : r.kinds.length > 1 ? `1つの組織のリストに、${r.kinds.length}種類の攻撃で載っている。` : '1つの組織のリストに、1種類だけ載っている。';
const todo = r => { const k = r.kind.map(k => D.kinds[k][0]), o = []; if (k.includes('c2')) o.push('このIPと通信した機器がないか、ログを最優先で調べる。あれば、ネットワークから切り離す。'); o.push('ログで、このIPからの接続と、成功したログインがないかを調べる。', '接続元として遮断するときは、同じIPを多くの利用者が共有していることがあるので、影響を先に確かめる。', '契約者を知るには、回線の事業者への正式な照会が必要。時刻（秒まで）とポート番号を添えると、特定しやすい。'); return o; };
const paper = r => [`IP：${r.ip}`, `段階：${LEVEL[r.lv]}（${reason(r).replace(/。$/, '')}）`, `所在地：${r.ward >= 0 ? r.place + '（回線の割り当てからの推定。建物は不明）' : '都内。区は不明'}`, `回線の事業者：${r.operator}${r.asn ? '（AS' + r.asn + '）' : ''}${r.note.asn ? '。DataPlane.org の新しい記録では AS' + r.note.asn : ''}`, `報告された攻撃：${r.kinds.join('、')}`, `載っているリスト：${r.lists.map((s, j) => s.name + '（' + r.per[j] + '）').join('、')}`, ...(r.note.seen ? [`最後の観測：${jst(r.note.seen, 19)}（日本時間、DataPlane.org）`] : []), `リストの取得：${jst(D.asOf)}`, '注意：攻撃した人とは限らない。乗っ取られて使われた可能性がある。'].join('\n');
const copy = (label, text) => { const b = el('button', { textContent: label, onclick: async () => { try { await navigator.clipboard.writeText(text()); b.textContent = 'コピーしました'; } catch { b.textContent = 'コピーできません'; } setTimeout(() => { b.textContent = label; }, 1800); } }); return b; };
const pair = (t, ...d) => [el('dt', { textContent: t }), el('dd', {}, ...d)], note = s => el('small', { textContent: s });
function panel(color, ...kids) { const p = $('detail'); p.style.setProperty('--c', color); p.replaceChildren(el('button', { class: 'x', textContent: '閉じる', onclick: close }), ...kids.flat()); p.hidden = false; p.scrollTop = 0; frame(); }
function close() { $('detail').hidden = true; view.sel = null; mark(); mon?.select(null); frame(); }
const mark = () => { for (const b of document.querySelectorAll('#ips button,#log-rows button')) b.setAttribute('aria-current', !!view.sel && b.firstChild.textContent === view.sel.ip); };
function show(r, look = true) {
  if (r.log) return showLog(r.log, look); view.sel = r; mark(); mon?.select(r, look); const n = r.note || {};
  panel(COLOR[r.lv], el('h3', { textContent: r.ip }), el('p', { class: 'lv', textContent: LEVEL[r.lv] }), note(reason(r)), el('dl', {},
    pair('所在地', r.ward >= 0 ? r.place + '（推定）' : '都内。区は不明', note(r.ward >= 0 ? `回線の割り当てからの推定。建物は分からない。` : `事業者の代表地点に登録されている。同じ座標に、都内のIPが${num(r.addresses)}件ある。`)),
    pair('回線の事業者', r.operator, note((r.asn ? 'AS' + r.asn + '。' : '') + (n.asn ? `DataPlane.org の新しい記録では、AS${n.asn}。` : '') + '攻撃した人とは限らない。')), pair('攻撃の種類', r.kinds.join('、')),
    pair('リスト', ...r.lists.map((s, j) => el('div', {}, el('a', { href: s.site, target: '_blank', rel: 'noopener', textContent: s.name }), note(r.per[j] + '。' + jst(s.at || D.asOf) + ' 取得')))),
    n.seen ? pair('最後の観測', jst(n.seen, 19), note('DataPlane.org の記録。日本時間。')) : [],
    n.first ? pair('最初の報告', n.first) : [], n.last ? pair('最後の確認', n.last) : [], n.malware ? pair('マルウェア', String(n.malware)) : [], n.port ? pair('ポート', String(n.port)) : []),
    el('b', { textContent: '次にすること' }), el('ul', {}, ...todo(r).map(s => el('li', { textContent: s }))), el('div', { class: 'row' }, copy('IPをコピー', () => r.ip), copy('内容をコピー', () => paper(r))));
}

/* ---------- あなたのログ ---------- */
const log = { reader: null, texts: [], res: null, tab: 'ips', n: 60, rules: { ...RULES }, tables: null, mock: false };
const step = s => { $('log-step').textContent = s; };
const tables = () => log.tables ||= (async () => { const place = table(await get('data/ranges.json')); let cat; if (!D.sample) cat = await get('data/listed.json').then(catalog).catch(() => null); if (!cat) { const m = new Map(IPS.map(r => [r.ip, r])); cat = ip => m.get(ip) || null; }
  const isC2 = D.kinds.findIndex(k => k[0] === 'c2'); return { place, listed: ip => { const r = cat(ip); return r && { lists: r.src.length, c2: r.kind.includes(isC2), text: r.src.map(k => D.sources[k].name).join('、') + '：' + r.kind.map(k => D.kinds[k][1]).join('、') }; } }; })();
async function read(items, cols) { // items: [{name, text}]
  hush(); step('読んでいます'); await pause(20); try { const R = new Reader(); log.texts = items; for (const [i, f] of items.entries()) { const c = cols?.[i]; await R.read(f.name, f.text, { cols: c, step: async n => { step(`${f.name}　${num(n)}行まで読みました`); await pause(); } }); if (R.cut) break; } log.reader = R; if (!R.used) { step('IPの入った行が見つかりません。IPの列があるCSVか、1行1件のログを選んでください。'); return; } await judge(true); step(''); } catch (e) { step('読み込めませんでした：' + e.message); }
}
async function judge(fresh) {
  const t = await tables(); const r = log.res = log.reader.finish({ ...t, rules: log.rules }); log.n = 60; $('log-in').hidden = true; $('log-out').hidden = false; mon?.setLog(r.ips.filter(o => o.lv && o.place).map(o => ({ ip: o.ip, lv: o.lv, place: o.place, log: o }))); summary(); rows(); if (fresh) { settings(); const has = id => r.ips.some(o => o.rules.some(h => h.id === id)), L = has('breach') ? ['l1'] : has('c2') ? ['l2'] : r.check + r.watch ? [...(has('list') ? ['l3'] : []), 'l4'] : ['l5']; say(L); const top = r.ips[0]; if (top?.lv) showLog(top, !!top.place); }
}
const when = t => t == null ? '時刻は不明' : new Date(t + 9 * 36e5).toISOString().slice(0, 19).replace('T', ' ');
function summary() {
  const r = log.res, warn = []; if (r.cut) warn.push(`${num(LIMIT.rows)}件で読むのを止めました。期間を分けて読み込んでください。`); if (r.skipped) warn.push(`IPのない${num(r.skipped)}行は、数えていません。`); if (r.noTime) warn.push(`${num(r.noTime)}件は、時刻を読めませんでした。`);
  $('log-sum').replaceChildren(...[log.mock && el('p', { class: 'keep', textContent: '見本のログです。IPも機器も実在しません。' }), el('h3', { textContent: r.check || r.watch ? `要確認 ${num(r.check)}件、注意 ${num(r.watch)}件` : '目立った異常は見つかりません' }), el('p', { class: 'small', textContent: `${num(r.lines)}行、${num(r.ips.length)}個のIP。${r.from ? when(r.from) + ' から ' + when(r.to) + ' まで。' : ''}` }), ...warn.map(s => el('p', { class: 'small', textContent: s }))].filter(Boolean));
  $('log-tabs').replaceChildren(...[['ips', '怪しいIP', r.check + r.watch], ['dev', '狙われた機器', r.devices.filter(d => d.hot.length).length], ['acc', '狙われた|アカウント', r.wide.length]].map(([k, s, n]) => el('button', { 'aria-pressed': log.tab === k, onclick: () => { log.tab = k; log.n = 60; summary(); rows(); } }, el('b', { textContent: num(n) }), el('span', {}, ...s.split('|').flatMap((t, i) => i ? [el('wbr'), t] : [t])))));
}
const spot = o => o.inner ? '内部のIP' : o.place ? (o.place.ward >= 0 ? D.wards[o.place.ward] + '（推定）' : '都内。区は不明') : '都内の割り当て表にない';
function rows() {
  const r = log.res, line = (o) => el('li', {}, el('button', { c: o.lv === 2 ? COLOR[2] : COLOR[1], 'aria-current': view.sel?.ip === o.ip, onclick: () => showLog(o) }, el('b', { textContent: o.ip }), el('i', { textContent: LEVEL[o.lv] }), ...o.rules.slice(0, 2).map(h => el('i', { class: 'why', textContent: h.name + '。' + h.why })), el('i', { class: 'all', textContent: spot(o) + (o.place ? '　' + o.place.operator : '') })));
  const L = log.tab === 'ips' ? r.ips.filter(o => o.lv).map(o => () => line(o)) : log.tab === 'dev' ? r.devices.filter(d => d.hot.length).map(d => () => el('li', {}, el('button', { c: d.score >= 60 ? COLOR[2] : COLOR[1], onclick: () => showLog(d.hot[0]) }, el('b', { class: 'name', textContent: d.name || '機器の名前なし' }), el('i', { textContent: num(d.n) + '件' }), el('i', { class: 'why', textContent: `怪しいIP ${num(d.hot.length)}個から。${d.hot[0].rules[0].name}（${d.hot[0].ip}）` })))) : r.wide.map(w => () => el('li', {}, el('button', { c: COLOR[1], disabled: true }, el('b', { class: 'name', textContent: w.user }), el('i', { textContent: num(w.n) + '回の失敗' }), el('i', { class: 'why', textContent: `1時間のうちに、${num(w.ips)}個のIPから狙われた。使い回しのパスワードを変える。` }))));
  $('log-rows').replaceChildren(...(L.length ? L.slice(0, log.n).map(f => f()) : [el('li', {}, el('p', { class: 'small', style: 'padding:14px 0', textContent: { ips: '条件に当てはまるIPはありません。', dev: '怪しいIPから狙われた機器はありません。', acc: '多くのIPから狙われたアカウントはありません。' }[log.tab] }))])); $('log-more').hidden = L.length <= log.n;
}
function showLog(o, look = true) {
  const m = mon?.log?.items.find(i => i.ip === o.ip); view.sel = { ip: o.ip }; mark(); mon?.select(m || null, look); const top = (M, n = 4) => [...M].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => k + '（' + num(v) + '件）').join('、') + (M.size > n ? ` ほか${num(M.size - n)}` : ''), ids = o.rules.map(h => h.id), say = [];
  if (ids.includes('breach')) say.push('ログインした本人に、心当たりを確かめる。打ち間違いの可能性もある。', '心当たりがなければ、アカウントを止め、ログインのあとの操作を調べる。'); if (ids.includes('c2')) say.push('通信した機器をネットワークから切り離し、中のファイルと通信の記録を残す。'); if (ids.includes('brute') || ids.includes('spray')) say.push('同じIPからの成功したログインが、ほかの機器にないかを調べる。', '二段階の認証と、失敗が続いたときの停止を確かめる。'); if (ids.includes('scan')) say.push('外から届く必要のない入口が、開いていないかを確かめる。'); if (ids.includes('probe')) say.push('要求が成功していないか、応答の番号と、そのあとの動きを確かめる。'); if (ids.includes('list')) say.push('このIPとのほかの通信を、期間を広げて調べる。');
  const text = () => [`IP：${o.ip}`, `段階：${LEVEL[o.lv]}`, ...o.rules.map(h => `理由：${h.name}（${h.why}）`), `所在地：${spot(o)}`, ...(o.place ? [`回線の事業者：${o.place.operator}（AS${o.place.asn}）`] : []), `期間：${when(o.first)} 〜 ${when(o.last)}`, `件数：${o.n}件（失敗 ${o.fail}、成功 ${o.ok}、遮断 ${o.deny}）`, `機器：${top(o.devs, 20)}`, `アカウント：${top(o.users, 20)}`].join('\n');
  panel(COLOR[o.lv], el('h3', { textContent: o.ip }), el('p', { class: 'lv', textContent: LEVEL[o.lv] + '（あなたのログ）' }), el('dl', {}, ...o.rules.flatMap(h => pair(h.id === 'list' || h.id === 'c2' ? '照合' : '理由', h.name, note(h.why + (h.t ? '（' + when(h.t) + '）' : '')))), pair('所在地', spot(o), o.place ? note(o.place.operator + '（AS' + o.place.asn + '）') : null), pair('期間', when(o.first), note('から ' + when(o.last))), pair('件数', `${num(o.n)}件`, note(`失敗 ${num(o.fail)}、成功 ${num(o.ok)}、遮断 ${num(o.deny)}`)), o.svc.length ? pair('入口', o.svc.map(s => SERVICE[s]).join('、')) : [], o.devs.size ? pair(o.out ? '通信した機器' : '狙われた機器', top(o.devs)) : [], o.users.size ? pair('アカウント', top(o.users)) : []),
    say.length ? [el('b', { textContent: '次にすること' }), el('ul', {}, ...say.map(s => el('li', { textContent: s })))] : [], el('div', { class: 'row' }, copy('IPをコピー', () => o.ip), copy('内容をコピー', text)));
}
function settings() {
  const f = log.reader.files.find(f => f.head), k = log.reader.files.indexOf(f), field = (key, label, max) => el('label', {}, label, el('input', { type: 'number', min: 1, max, value: log.rules[key], onchange: e => { const v = Math.round(+e.target.value); if (v >= 1 && v <= max) { log.rules[key] = v; judge(false); } else e.target.value = log.rules[key]; } }));
  $('rules').replaceChildren(field('fails', '総当たりとみなす失敗の回数', 1000), field('minutes', '数える時間（分）', 1440), field('breach', '侵入を疑う、成功の前の失敗', 100), field('accounts', '1つのIPが試したアカウントの数', 1000), field('targets', '1つのIPが触れた入口の数', 1000), field('spread', '1つのアカウントを狙ったIPの数', 1000));
  $('cols').replaceChildren(...(f ? [el('p', { textContent: `「${f.name}」の列` }), ...Object.entries(COLS).map(([c, s]) => el('label', {}, s, el('select', { onchange: e => { const m = { ...f.cols }; if (e.target.value === '') delete m[c]; else m[c] = +e.target.value; if (c === 'time') delete m.clock; const all = log.reader.files.map(x => x.cols); all[k] = m; read(log.texts, all); } }, el('option', { value: '', textContent: 'なし' }), ...f.head.map((h, i) => el('option', { value: i, textContent: h || (i + 1) + '列目', selected: f.cols[c] === i })))))] : []));
}
async function take(files) { log.mock = false; const L = [...files], size = L.reduce((n, f) => n + f.size, 0); if (!L.length) return; if (size > LIMIT.bytes) return step(`合わせて${num(LIMIT.bytes / 1e6)}MBまでです。期間を分けて読み込んでください。`); step('開いています'); const out = []; for (const f of L) out.push({ name: f.name, text: decode(await f.arrayBuffer()).text }); read(out); }
const report = () => { const r = log.res; return [`ログの照合結果（${num(r.lines)}行、${when(r.from)} 〜 ${when(r.to)}）`, `要確認 ${r.check}件、注意 ${r.watch}件`, '', ...r.ips.filter(o => o.lv).map(o => [LEVEL[o.lv], o.ip, o.rules.map(h => h.name + '（' + h.why + '）').join(' / '), spot(o), o.place?.operator || ''].join('\t'))].join('\n'); };

/* ---------- 説明 ---------- */
function about() {
  const link = (h, s) => el('a', { href: h, target: '_blank', rel: 'noopener', textContent: s }), p = (...s) => el('p', {}, ...s), h = s => el('h3', { textContent: s });
  $('about-body').replaceChildren(h('分かること、分からないこと'), p('ここに出るのは、攻撃に使われたと、世界で報告されたIPです。攻撃した人とは限りません。機器が乗っ取られて、使われていることもあります。'), p(`所在地は、回線の割り当てからの推定です。都内に割り当てられたIPの約9割は、事業者の代表地点に登録されていて、区まで絞れません。この一覧では、${num(IPS.length)}件のうち${num(IPS.filter(r => r.ward < 0).length)}件がそうです。その分は、事業者ごとに海の上へ並べています。持ち主や建物は、分かりません。`), p(`日本のIPv4アドレスの約${Math.round(D.total / D.japan * 10)}割は、この所在地の表では東京に登録されています。東京の件数が多いのは主にそのためで、東京がとくに危険という意味ではありません。`), p('このページが、一覧にあるIPへ接続することはありません。公開されたリストを読んだだけです。'),
    h('段階の決め方'), el('ul', {}, ...[2, 1, 0].map(k => el('li', { textContent: LEVEL[k] + '：' + RULE[k] }))),
    h('公開リスト'), el('ul', {}, ...D.sources.map(s => el('li', {}, link(s.site, s.name), `　${s.about}。`, note((s.at ? `${jst(s.at)} 取得。世界で${num(s.n)}件、都内で${num(s.tokyo)}件。` + (s.n ? '' : s.empty ? s.empty + '。' : '') : '今回は取得できませんでした。') + (s.terms ? s.terms + '。' : ''))))),
    h('所在地と事業者'), p(link(D.geo.url, 'IP Geolocation by DB-IP'), `（${D.geo.name}、${D.geo.date}版、${D.geo.licence}）。事業者の名前は、`, link('https://www.routeviews.org/', 'RouteViews'), '、', link('https://www.nro.net/', 'NRO'), `、DB-IP の表（${D.asn.date}版、${D.asn.licence}）。`),
    h('街の形'), el('ul', {}, el('li', {}, '建物と地下街：', link('https://www.mlit.go.jp/plateau/', '3D都市モデル PLATEAU'), '（国土交通省）を加工して作成。'), el('li', {}, '鉄道、駅の乗り降り、区の境：', link('https://nlftp.mlit.go.jp/ksj/', '国土数値情報（鉄道、駅別乗降客数、行政区域のデータ）'), '（国土交通省）を加工して作成。'), el('li', {}, '道路、水面、地面の高さ：', link('https://maps.gsi.go.jp/development/ichiran.html', '地理院タイル（ベクトルタイル、標高タイル（基盤地図情報数値標高モデル））'), '（国土地理院）を加工して作成。'), el('li', { textContent: '地下鉄の深さは、模式的な表示です。地下街の照明、看板、扉は、映像のための演出です。' })),
    h('声と音'), p('声は、AIで合成しています（Qwen3-TTS）。実在の人の声ではありません。音楽と効果音は、プログラムで作りました。'), h('あなたのログ'), p('読み込んだログは、このページの中だけで計算し、どこにも送らず、保存もしません。ページを閉じるか、読み直すと消えます。'));
}

/* ---------- 操作 ---------- */
function wire() {
  $('play').onclick = () => { at = 0; play(true); }; $('mute-play').onclick = () => { at = 0; play(false); }; $('skip').onclick = () => { sound = true; enter(false); }; $('again').onclick = () => { at = 0; play(sound); }; $('hear').onclick = () => { sound = true; say(['r1', 'r2', 'r3', 'r4', 'r5'], true); }; $('to-list').onclick = finish; $('pause').onclick = () => hold(playing);
  $('seek').max = S ? S.film.dur : 1; $('seek').oninput = e => { at = +e.target.value; if (tune) tune.currentTime = at; if (!playing) still(); }; $('sound').onclick = () => { sound = !sound; if (tune) tune.muted = !sound; $('sound').setAttribute('aria-pressed', sound); $('sound').textContent = sound ? '音あり' : '音なし'; };
  if (!document.fullscreenEnabled) $('full').hidden = true; $('full').onclick = () => { (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => { $('full').hidden = true; }); };
  for (const k of ['pointermove', 'keydown', 'pointerdown']) addEventListener(k, () => mode === 'film' && wake()); addEventListener('keydown', e => { if (e.target.closest?.('input,select,dialog')) return; if (mode === 'film') { if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); hold(playing); } if (e.key === 'Escape') finish(); } else if (mode === 'monitor' && e.key === 'Escape' && !$('detail').hidden) close(); });
  $('info').onclick = () => $('about').showModal(); $('about').onclick = e => { if (e.target === $('about')) $('about').close(); }; document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'film' && playing) hold(true); });
  const tab = k => { for (const n of ['list', 'log']) { $('tab-' + n).setAttribute('aria-selected', n === k); $(n + '-view').hidden = n !== k; } }; $('tab-list').onclick = () => tab('list'); $('tab-log').onclick = () => tab('log'); $('tabs').onkeydown = e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const k = $('tab-list').getAttribute('aria-selected') === 'true' ? 'log' : 'list'; tab(k); $('tab-' + k).focus(); } };
  $('file').onchange = e => { take(e.target.files); e.target.value = ''; }; $('demo').onclick = () => { log.mock = true; read([{ name: '見本のログ.csv', text: demo() }]); }; $('log-new').onclick = () => { log.reader = log.res = null; log.texts = []; mon?.setLog(null); close(); $('log-in').hidden = false; $('log-out').hidden = true; step(''); }; $('log-more').onclick = () => { log.n += 100; rows(); }; $('log-copy').replaceWith(Object.assign(copy('結果をコピー', report), { id: 'log-copy' }));
  const d = $('log-view'); for (const k of ['dragenter', 'dragover']) d.addEventListener(k, e => { e.preventDefault(); $('drop').classList.add('on'); }); d.addEventListener('dragleave', () => $('drop').classList.remove('on')); d.addEventListener('drop', e => { e.preventDefault(); $('drop').classList.remove('on'); if (e.dataTransfer.files.length) take(e.dataTransfer.files); }); addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', e => e.preventDefault());
  if (!mon) return; const c = $('view'); let p0 = null; c.addEventListener('pointerdown', e => { p0 = [e.clientX, e.clientY, performance.now()]; }); c.addEventListener('pointerup', e => { if (mode !== 'monitor' || !p0 || Math.hypot(e.clientX - p0[0], e.clientY - p0[1]) > 6 || performance.now() - p0[2] > 500) return; const b = c.getBoundingClientRect(), r = mon.pick(e.clientX - b.left, e.clientY - b.top); if (r) show(r, false); }); c.addEventListener('keydown', e => { if (e.key === '+' || e.key === ';') mon.zoom(0.7); if (e.key === '-') mon.zoom(1.4); });
  $('t-left').onclick = () => mon.turn(-0.45); $('t-right').onclick = () => mon.turn(0.45); $('t-in').onclick = () => mon.zoom(0.62); $('t-out').onclick = () => mon.zoom(1.6);
}
const PLACE = m => { const B = Object.entries(m).map(([k, p]) => el('button', { textContent: p.name, onclick: () => mon.go(k) })), n = el('button', { textContent: '夜景', 'aria-pressed': false, onclick: () => { const v = n.getAttribute('aria-pressed') !== 'true'; n.setAttribute('aria-pressed', v); mon.setNight(v); } }); $('places').replaceChildren(...B, n); };

/* ---------- 起動 ---------- */
const sounds = async () => { const blob = async p => { const r = await fetch(p); if (!r.ok) throw 0; return new Audio(URL.createObjectURL(await r.blob())); }; try { tune = await blob('audio/film.mp3'); tune.preload = 'auto'; } catch { tune = null; } try { voice = { at: await get('audio/lines.json'), a: await blob('audio/lines.mp3') }; } catch { voice = null; } if (!tune) { $('mute-play').hidden = true; $('play').textContent = '映像を見る'; $('start').querySelector('p').textContent = '映像は約70秒。いまは字幕だけです。'; $('sound').hidden = true; } if (!voice) $('hear').textContent = '報告を読む'; };
const HERE = { load(s, k) { $('step').textContent = s; $('bar').value = k ?? 0; } };
try {
  if (!document.createElement('canvas').getContext('webgl2')) throw new Error('この端末では、3Dの表示（WebGL2）を使えません。');
  S = await createStage($('view'), HERE.load); D = S.intel; IPS = S.intel.ips; S.film.calm = calm; const { Monitor, PLACES } = await import('./monitor.js'); mon = new Monitor(S, $('view'), calm); PLACE(PLACES); S.hud.id = 'words'; S.hud.setAttribute('aria-hidden', 'true'); $('view').after(S.hud); await sounds(); HERE.load('画質を合わせています', 1); await pause(); await measure();
} catch (e) { // 3Dを出せなくても、一覧とログの照合は使えるようにする
  console.error(e); S = mon = null; $('stage').hidden = true; try { D = await get('data/detections.json').catch(() => get('data/sample.json')); IPS = describe(D); $('step').textContent = '3Dの街を表示できません。一覧とログの照合は使えます。（' + e.message + '）'; $('bar').hidden = true; $('play').hidden = $('mute-play').hidden = $('again').hidden = $('hear').hidden = true; $('start').querySelector('p').hidden = true; $('skip').className = 'main'; } catch (x) { $('step').textContent = 'データを読み込めませんでした。時間をおいて、開き直してください。（' + x.message + '）'; }
}
if (D) {
  build(); wire(); const n = IPS.length, k = IPS.filter(r => r.lv === 2).length; $('lead').replaceChildren(...(n ? [`攻撃に使われたと報告されたIPが、都内で${num(n)}件。`, `確認してほしいものは、${num(k)}件。`] : ['都内で、攻撃に使われたと報告されたIPは見つかりませんでした。']).map(s => el('span', { textContent: s }))); $('poster-note').textContent = (D.sample ? '見本データ。IPは説明用で、実在しません。　' : `${jst(D.asOf)} に取得した公開リストと、国の3D都市モデルで作成。　`) + '声はAIで合成しています。' + (fine > 2 ? '　この端末の速さに合わせて、3Dは粗く表示しています。' : ''); if (S) $('load').hidden = true; $('start').hidden = false; setMode('poster'); if (S) new ResizeObserver(fit).observe($('stage'));
  /* 新しい版に入れ替わったとき、見ていた一覧と条件を戻す。ログは残さない */
  const hot = self.claude?.hot; hot?.snapshot(() => ({ open: mode === 'monitor', lv: view.lv, pick: view.pick, q: view.q, kind: view.kind, ward: view.ward, op: view.op, sel: view.sel?.lists ? view.sel.ip : null })); hot?.ready?.(d => { if (!d?.open) return; enter(false); set({ lv: d.lv ?? null, pick: PICK.has(d.pick) ? d.pick : '', q: d.q || '', kind: d.kind || '', ward: d.ward || '', op: d.op || '' }); const r = d.sel && IPS.find(r => r.ip === d.sel); if (r) show(r); });
}
