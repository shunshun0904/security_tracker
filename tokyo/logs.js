// 部署のログを読み、確認したほうがよいIPと、狙われた機器を探す。
// すべてこのページの中で計算する。通信はしない。ログの中身は、保存もしない。
// 読める形：見出し付きの CSV・TSV、1行1件の JSON、sshd のログ、Web サーバーのアクセスログ、IPを含むその他の行。

export const LIMIT = { rows: 1_000_000, bytes: 200e6 };
export const RULES = { fails: 10, minutes: 10, breach: 5, accounts: 5, spread: 5, targets: 15 };
export const HOUR = 36e5, JST = 9 * HOUR;

/* ---------- IP ---------- */
const V4 = /(?<![\d.])(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?!\.?\d)/; // 攻撃者が書き込める文字列も読むので、長さに比例する時間で終わる形にしてある
export const num4 = s => s.split('.').reduce((a, v) => a * 256 + +v, 0);
const BLOCKS = [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]].map(([a, n]) => [num4(a), num4(a) + 2 ** (32 - n)]);
export const inner = ip => { if (ip.includes(':')) return /^(::1?$|f[cde]|::ffff:(10|127|192\.168)\.)/i.test(ip); const v = num4(ip); return BLOCKS.some(([a, b]) => v >= a && v < b); };
/* 文字列から IP を1つ取り出す。IPv6 は、値がそれだけのときに読む */
export function pickIp(s) {
  if (!s) return null; s = String(s).trim(); const m = V4.exec(s); if (m) return m[0].split('.').map(Number).join('.');
  const q = s.replace(/^\[|\](:\d+)?$/g, '').split('%')[0]; return /^[0-9a-f:]{3,39}$/i.test(q) && (q.match(/:/g) || []).length >= 2 && (q.includes('::') || q.split(':').length === 8) ? q.toLowerCase() : null;
}

/* ---------- 文字コード ---------- */
export function decode(buf) {
  const u = new Uint8Array(buf); const by = (e, o) => new TextDecoder(e, o).decode(u);
  if (u[0] === 0xff && u[1] === 0xfe) return { text: by('utf-16le'), enc: 'UTF-16' }; if (u[0] === 0xfe && u[1] === 0xff) return { text: by('utf-16be'), enc: 'UTF-16' };
  try { return { text: by('utf-8', { fatal: true }), enc: 'UTF-8' }; } catch { return { text: by('shift_jis'), enc: 'Shift_JIS' }; }
}

/* ---------- 時刻。時差の記載がないものは日本時間とみなす ---------- */
const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const zone = z => { if (!z) return JST; if (/^z|utc|gmt$/i.test(z)) return 0; if (/^jst$/i.test(z)) return JST; const m = /([+-])(\d\d):?(\d\d)/.exec(z); return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) * 6e4 : JST; };
const utc = (y, mo, d, h, mi, s, f, z) => { const t = Date.UTC(y, mo, d, h, mi, s, f ? Math.round(+('0.' + f) * 1000) : 0) - zone(z); return Number.isFinite(t) && mo < 12 && d < 32 && h < 25 ? t : null; };
export function parseTime(s, now = Date.now()) {
  if (s == null) return null; s = String(s).trim(); let m;
  if ((m = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[T ,]+(\d{1,2})[:時](\d{1,2})(?:[:分](\d{1,2}))?(?:[.,](\d+))?)?\s*(Z|UTC|GMT|JST|[+-]\d\d:?\d\d)?/i.exec(s))) return utc(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0), m[7], m[8]);
  if ((m = /(\d{1,2})\/([A-Za-z]{3})\/(\d{4}):(\d\d):(\d\d):(\d\d)\s*([+-]\d{4})?/.exec(s)) && m[2].toLowerCase() in MON) return utc(+m[3], MON[m[2].toLowerCase()], +m[1], +m[4], +m[5], +m[6], 0, m[7]);
  if ((m = /\b([A-Za-z]{3})\s+(\d{1,2})\s+(?:(\d{4})\s+)?(\d\d):(\d\d):(\d\d)/.exec(s)) && m[1].toLowerCase() in MON) { // syslog には年がないので、いまに一番近い過去の年とみなす
    const y = m[3] ? +m[3] : new Date(now + JST).getUTCFullYear(), at = k => utc(k, MON[m[1].toLowerCase()], +m[2], +m[4], +m[5], +m[6]); return m[3] || at(y) < now + 864e5 ? at(y) : at(y - 1); }
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})[ ,]+(\d{1,2}):(\d\d)(?::(\d\d))?\s*(AM|PM)?/i.exec(s))) { let h = +m[4]; if (m[7]) h = h % 12 + (/pm/i.test(m[7]) ? 12 : 0); return utc(+m[3], m[1] - 1, +m[2], h, +m[5], +(m[6] || 0)); }
  if (/^\d{10}(\.\d+)?$/.test(s)) return Math.round(+s * 1000); if (/^\d{13}$/.test(s)) return +s; return null;
}

/* ---------- 表の列を見分ける ---------- */
const flat = s => String(s).toLowerCase().replace(/[\s_\-.:@()（）/]/g, '');
const NAMES = {
  time: ['timestamp', 'datetime', 'eventtime', 'timegenerated', 'timecreated', 'createddatetime', '日時', '発生日時', '受信日時', '検知日時', '発生時刻', 'time', 'date', '時刻', '日付', 'starttime', 'start', 'ts'],
  clock: ['時刻', 'time'],
  src: ['srcip', 'sourceip', 'sourceipaddress', 'sourceaddress', 'srcaddr', 'src', 'clientip', 'cip', 'remoteip', 'remoteaddr', 'remoteaddress', 'rhost', 'attackerip', '送信元ip', '送信元ipアドレス', '送信元アドレス', '接続元ip', '接続元ipアドレス', '送信元', '接続元', '発信元', '攻撃元', 'アクセス元', 'ipaddress', 'ipアドレス', 'ip', 'source', 'client'],
  dst: ['dstip', 'destinationip', 'destinationaddress', 'destip', 'dstaddr', 'dst', 'dest', 'serverip', 'sip', 'targetip', '宛先ip', '宛先ipアドレス', '宛先アドレス', '送信先ip', '接続先ip', '宛先', '送信先', '接続先', '攻撃先', 'destination'],
  host: ['hostname', 'devicename', 'computername', 'computer', 'devname', 'machinename', 'host', 'device', 'server', 'sensor', 'target', '機器名', '機器', '端末名', '端末', 'ホスト名', 'ホスト', 'サーバー名', 'サーバー', 'サーバ', '対象'],
  port: ['dstport', 'destinationport', 'destport', 'dport', 'serverport', '宛先ポート', '宛先ポート番号', '接続先ポート', 'port', 'ポート', 'ポート番号'],
  user: ['username', 'targetusername', 'accountname', 'useridentity', 'userprincipalname', 'user', 'account', 'login', 'userid', 'ユーザー名', 'ユーザ名', 'ユーザーid', 'ユーザー', 'ユーザ', 'アカウント名', 'アカウント', '利用者id', '利用者名', '利用者', '職員番号'],
  result: ['result', 'outcome', 'authresult', 'eventid', 'action', 'disposition', 'status', 'statuscode', 'success', '認証結果', '結果', '判定', '処理', 'アクション', '動作', 'ステータス'],
  kind: ['service', 'application', 'app', 'eventname', 'eventtype', 'signature', 'rulename', 'attack', 'category', 'event', 'protocol', 'proto', 'サービス', '検知名', '攻撃名', 'シグネチャ', 'イベント', '種別', '種類', 'ルール名', 'プロトコル', 'message', 'msg', 'メッセージ', '内容', '詳細', 'description'],
  path: ['url', 'uri', 'requesturi', 'csuristem', 'request', 'path', 'リクエスト', 'アクセス先'],
};
export const COLS = { time: '日時', src: '送信元のIP', dst: '宛先のIP', host: '機器の名前', port: '宛先のポート', user: 'アカウント', result: '結果', kind: '種類・内容', path: 'URL' };
export function columns(head, body = []) {
  const f = head.map(flat), map = {}, used = new Set();
  for (const k of Object.keys(COLS)) { let j = -1; for (const n of NAMES[k]) { j = f.findIndex((h, i) => h === n && !used.has(i)); if (j >= 0) break; } if (j < 0) for (const n of NAMES[k]) { if (n.length < 4 && !/[^\x00-\x7f]{2}/.test(n)) continue; j = f.findIndex((h, i) => !used.has(i) && h.endsWith(n)); if (j >= 0) break; } if (j >= 0) { map[k] = j; used.add(j); } }
  const d = f.findIndex(h => h === 'date' || h === '日付'), k = f.findIndex(h => NAMES.clock.includes(h)); if (d >= 0 && k >= 0 && (map.time === d || map.time === k)) { map.time = d; map.clock = k; } // 日付と時刻が別の列
  /* 名前で見つからないときは、中身にIPが一番多い列を送信元とみなす */
  const share = head.map((_, i) => body.filter(r => pickIp(r[i]) && String(r[i]).trim().length < 48).length / Math.max(1, body.length));
  if (map.src == null || (body.length && share[map.src] < 0.05)) { let j = -1; share.forEach((v, i) => { if (v > 0.3 && i !== map.dst && (j < 0 || v > share[j])) j = i; }); if (j >= 0) map.src = j; }
  return map;
}

/* ---------- 1行を1件に ---------- */
export const FAIL = 1, OK = 2, DENY = 3, PASS = 4, TRY = 5;
const BAD = /fail|失敗|invalid|unauthori[sz]ed|incorrect|\b(ng|4625|4771|401)\b|0xc000006|不正|誤り|認証エラー/i, GOOD = /succe|成功|accepted|logged ?in|\b(ok|4624)\b|認証済|正常/i, SHUT = /den(y|ied)|reject|drop|block|refus|拒否|遮断|破棄|不許可|ブロック|\b403\b/i, OPEN = /allow|permit|\bpass(ed)?\b|\baccept\b|許可|通過|\bbuilt\b/i;
const LOGIN = /log[- ]?[io]n|sign[- ]?in|auth|ssh|rdp|vpn|ログイン|ログオン|認証|サインイン/i;
export function verdict(result, kind, user) { // ログインの成否か、通信の許可・遮断か
  const r = String(result ?? ''), k = String(kind ?? ''), auth = !!user || LOGIN.test(k); if (/^(false|0)$/i.test(r) && auth) return FAIL; if (/^(true|1)$/i.test(r) && auth) return OK;
  for (const s of [r, k]) { if (!s) continue; if (BAD.test(s)) return auth ? FAIL : DENY; if (SHUT.test(s)) return auth && s === r && !!user ? FAIL : DENY; if (GOOD.test(s)) return auth ? OK : PASS; if (OPEN.test(s)) return auth && !!user ? OK : PASS; } return 0;
}
const KIND = [['ssh', /ssh/i], ['imap', /imap|pop3|dovecot/i], ['mail', /smtp|postfix|sendmail|\bmail|メール/i], ['ftp', /ftp/i], ['sip', /\bsip\b|asterisk/i], ['rdp', /rdp|remote desktop|リモートデスクトップ|\b4625\b|\b4624\b/i], ['vpn', /vpn|ipsec|sslvpn/i], ['web', /https?|web|apache|nginx|\biis\b/i]];
const PORT = { 21: 'ftp', 22: 'ssh', 25: 'mail', 465: 'mail', 587: 'mail', 110: 'imap', 143: 'imap', 993: 'imap', 995: 'imap', 80: 'web', 443: 'web', 8080: 'web', 3389: 'rdp', 5060: 'sip', 1194: 'vpn', 500: 'vpn', 4500: 'vpn' };
export const SERVICE = { ssh: 'SSH', mail: 'メール', imap: 'メール受信', web: 'Web', ftp: 'FTP', sip: 'IP電話', rdp: 'リモートデスクトップ', vpn: 'VPN' };
const service = (s, port) => PORT[port] || KIND.find(([, r]) => r.test(s))?.[0] || '';
/* 攻撃の道具がよく送る要求。正規の利用ではほとんど現れない */
export const PROBES = [['Log4j の弱点をねらう要求', /\$\{(jndi|::-j|lower:)|%24%7bjndi/i], ['上の階層のファイルを読む要求', /(\.\.|%2e%2e)(\/|%2f|\\|%5c)(\.\.|%2e%2e)|\/etc\/passwd|win\.ini/i], ['データベースへの不正な命令', /union(\s|\+|%20)+(all(\s|\+|%20)+)?select|(\bor\b|%20or%20)(\s|\+|%20)*'?1'?\s*=\s*'?1|sleep\(\d+\)|information_schema/i], ['設定ファイルを探す要求', /\/\.(env|git\/|aws\/|ssh\/)|\/wp-config\.php\.|\/phpinfo\.php/i], ['命令を実行させる要求', /cgi-bin\/.*(%2e|\.\.|;)|(;|\||%7c|%3b)(\s|%20|\+)*(wget|curl|nc|bash)(\s|%20|\+)|\/shell\?|eval-stdin\.php/i]];
const probe = s => { s = s.slice(0, 8000); for (let i = 0; i < PROBES.length; i++) if (PROBES[i][1].test(s)) return i + 1; return 0; };
const ENTRY = /\/(wp-login\.php|xmlrpc\.php|login|signin|sign_in|logon|auth|session|user\/login|admin\/?$)/i;

export function parseLine(l, now) { // 見出しのないログの1行
  let m; l = l.slice(0, 8000);
  if (/sshd/.test(l)) {
    const t = parseTime(l, now), host = /^(?:<\d+>)?(?:\d+ )?(?:\w{3}\s+\d+ [\d:]+|\S*\d{4}-\d\d-\d\dT\S+)\s+(\S+)\s+(?:sshd|\S*sshd)/.exec(l)?.[1] || '', times = +(/message repeated (\d+) times/.exec(l)?.[1] || 1);
    if ((m = /(Failed|Accepted) (\S+) for (invalid user )?(.*?) from (\S+) port \d+/.exec(l))) return { t, src: pickIp(m[5]), host, user: m[4], v: m[1] === 'Failed' ? FAIL : OK, svc: 'ssh', times };
    if ((m = /(?:Invalid user|authentication failure;.*rhost=|Disconnected from authenticating user|Connection (?:closed|reset) by (?:authenticating|invalid) user)\s*(.*)/.exec(l))) { const ip = pickIp(l.slice(m.index)); return ip ? { t, src: ip, host, user: '', v: TRY, svc: 'ssh', times: 0 } : null; }
    const ip = pickIp(l); return ip ? { t, src: ip, host, user: '', v: 0, svc: 'ssh', times: 0 } : null;
  }
  if ((m = /^(\S+) (?:(\S+) )?\S+ (\S+) \[([^\]]+)\] "([^"]*)" (\d{3})/.exec(l)) || (m = /^(\S+)() (\S+) \[([^\]]+)\] "([^"]*)" (\d{3})/.exec(l))) {
    const src = pickIp(m[1]); if (!src) return null; const st = +m[6], req = m[5], post = /^POST /i.test(req), door = ENTRY.test(req.split(' ')[1]?.split('?')[0] || '');
    return { t: parseTime(m[4], now), src, host: '', user: m[3] === '-' ? '' : m[3], v: st === 401 ? FAIL : door && post ? TRY : st === 403 ? DENY : 0, svc: 'web', path: req, times: 1 };
  }
  const src = pickIp(l); if (!src) return null; const rest = l.slice(l.indexOf(src) + src.length), dst = pickIp(rest); return { t: parseTime(l, now), src, dst, user: '', v: verdict(l, '', ''), svc: service(l), path: l, times: 1 };
}
export function parseRow(r, c, now) {
  const g = k => c[k] != null ? String(r[c[k]] ?? '').trim() : '', src = pickIp(g('src')), dst = pickIp(g('dst')); if (!src && !dst) return null;
  const kind = g('kind'), user = g('user').replace(/^(-|n\/a|null|\(null\)|なし)$/i, ''), port = +(/\d+/.exec(g('port'))?.[0] || 0); let v = verdict(g('result'), kind, user); const path = g('path'); if (!v && /^POST/i.test(path) && ENTRY.test(path)) v = TRY;
  return { t: parseTime(c.clock != null ? g('time') + ' ' + r[c.clock] : g('time'), now), src: src || dst, dst: src ? dst : null, host: g('host') || (c.dst != null && !dst ? g('dst') : ''), user, port, v, svc: service(kind + ' ' + path.slice(0, 200), port), path: path || kind, times: 1 };
}

/* ---------- ファイルの形を見分け、1件ずつ渡す ---------- */
export function* csv(text, sep) { // 引用符の中の区切りと改行に対応
  let row = [], s = '', q = false, i = 0; const n = text.length;
  for (; i < n; i++) { const c = text[i]; if (q) { if (c === '"') { if (text[i + 1] === '"') { s += '"'; i++; } else q = false; } else s += c; } else if (c === '"' && !s) q = true; else if (c === sep) { row.push(s); s = ''; } else if (c === '\n') { row.push(s.endsWith('\r') ? s.slice(0, -1) : s); yield row; row = []; s = ''; } else s += c; }
  if (s || row.length) { row.push(s); yield row; }
}
export function sniff(text) {
  const L = text.slice(0, 60000).split(/\r?\n/).filter(l => l.trim()).slice(0, 60); if (!L.length) return { form: 'empty' };
  if (/^\s*[[{]/.test(L[0])) { try { JSON.parse(L[0].replace(/,\s*$/, '')); return { form: 'json' }; } catch { if (/^\s*\[/.test(L[0])) return { form: 'json', whole: true }; } }
  if (L.filter(l => /sshd(\[|:|-)/.test(l)).length > L.length * 0.2) return { form: 'ssh' }; if (L.filter(l => /\[\d{1,2}\/\w{3}\/\d{4}:[\d:]+ [+-]\d{4}\] "/.test(l)).length > L.length * 0.5) return { form: 'web' };
  const k = L.findIndex(l => !/^#(?!Fields)/i.test(l)), h = L[k] || L[0]; if (/^#Fields:/i.test(h)) return { form: 'table', sep: ' ', skip: k, w3c: true };
  let best = null; for (const sep of ['\t', ',', ';', '|']) { const n = [...csv(L.slice(k, k + 12).join('\n'), sep)].map(r => r.length), w = n[0]; if (w > 1 && n.filter(x => x === w).length >= n.length * 0.7 && (!best || w > best.w)) best = { sep, w }; }
  if (best) { const head = [...csv(h, best.sep)][0]; if (!head.some(x => pickIp(x) || parseTime(x))) return { form: 'table', sep: best.sep, skip: k }; return { form: 'table', sep: best.sep, skip: k, bare: true }; } return { form: 'text' };
}
const deep = (o, p = '', out = {}) => { for (const [k, v] of Object.entries(o)) { if (v && typeof v === 'object' && !Array.isArray(v)) deep(v, p + k + '.', out); else out[p + k] = Array.isArray(v) ? v.join(' ') : v; } return out; };

export class Reader {
  constructor(opt = {}) { this.now = opt.now ?? Date.now(); this.max = opt.max ?? LIMIT.rows; this.files = []; this.lines = 0; this.used = 0; this.skipped = 0; this.cut = false; this.noTime = 0; this.ids = [new Map(), new Map()]; this.names = [[], []]; this.by = new Map(); }
  id(k, s) { if (!s) return -1; const M = this.ids[k]; let i = M.get(s); if (i == null) { i = this.names[k].length; M.set(s, i); this.names[k].push(s); } return i; }
  add(e) { // 相手側のIPごとに、時刻・成否・アカウント・機器・ポート・要求の番号だけを持つ
    this.lines++; if (!e) { this.skipped++; return true; } if (this.used >= this.max) { this.cut = true; return false; }
    let ip = e.src, dev = e.host || e.dst || '', out = 0; if (e.dst && inner(e.src) && !inner(e.dst)) { ip = e.dst; dev = e.host || e.src; out = 1; } else if (e.dst && e.host && e.host !== e.dst) dev = e.host;
    let r = this.by.get(ip); if (!r) this.by.set(ip, r = { ip, E: [], svc: new Set(), probes: new Set() }); this.used++; if (e.t == null) this.noTime++; if (e.svc) r.svc.add(e.svc); const p = e.path ? probe(e.path) : 0; if (p) r.probes.add(p); const d = this.id(1, dev), u = this.id(0, e.user);
    for (let k = 0; k < Math.min(500, Math.max(1, e.times)); k++) r.E.push([e.t ?? NaN, e.times ? e.v : 0, u, d, e.port || 0, out, p]); return true;
  }
  /* 1つのファイルを読む。cols を渡すと、列の割り当てを指定どおりにする。step は途中経過と休憩 */
  async read(name, text, { cols, step } = {}) {
    const f = sniff(text), info = { name, form: f.form, before: this.used }; this.files.push(info); let n = 0; const rest = async () => { if (++n % 20000 === 0 && step) await step(n); };
    if (f.form === 'empty') return info;
    if (f.form === 'json') {
      let get; if (f.whole) { const a = JSON.parse(text); get = (Array.isArray(a) ? a : [a]).map(o => deep(o)); } else get = (function* () { for (const l of text.split(/\r?\n/)) { if (!l.trim()) continue; try { const o = JSON.parse(l.replace(/,\s*$/, '')); if (Array.isArray(o)) for (const q of o) yield deep(q); else yield deep(o); } catch { yield null; } } })();
      const head = [], buf = []; const it = get[Symbol.iterator](); let x; while (buf.length < 200 && !(x = it.next()).done) { buf.push(x.value); if (x.value) for (const k of Object.keys(x.value)) if (!head.includes(k)) head.push(k); }
      const row = o => o && head.map(k => o[k]); info.head = head; info.cols = cols || columns(head, buf.filter(Boolean).map(row)); for (const o of buf) if (!this.add(o && parseRow(row(o), info.cols, this.now))) return info; while (!(x = it.next()).done) { if (!this.add(x.value && parseRow(row(x.value), info.cols, this.now))) break; await rest(); } return info;
    }
    if (f.form === 'table') {
      let body = text; for (let k = 0; k < f.skip; k++) body = body.slice(body.indexOf('\n') + 1); if (f.w3c) body = body.replace(/^#Fields:\s*/i, ''); const it = csv(body, f.sep), first = it.next().value, buf = []; let x; while (buf.length < 200 && !(x = it.next()).done) buf.push(x.value);
      const head = f.bare ? first.map((_, i) => i + 1 + '列目') : first; if (f.bare) buf.unshift(first); info.head = head.map(h => h.replace(/^\ufeff/, '')); info.example = buf[0]; info.cols = cols || columns(info.head, buf);
      if (f.bare && !cols) { const c = info.cols, col = t => head.findIndex((_, i) => buf.filter(r => t(r[i])).length > buf.length * 0.6); const t = col(v => parseTime(v, this.now)); if (t >= 0) c.time = t; const d = head.findIndex((_, i) => i !== c.src && buf.filter(r => pickIp(r[i])).length > buf.length * 0.6); if (d >= 0) { c.dst = Math.max(c.src, d); c.src = Math.min(c.src, d); } const q = col(v => verdict(v, '', 'x')); if (q >= 0) c.result = q; }
      const blank = r => r.length === 1 && !r[0].trim() || r[0]?.startsWith('#'); for (const r of buf) if (!blank(r) && !this.add(parseRow(r, info.cols, this.now))) return info; while (!(x = it.next()).done) { if (blank(x.value)) continue; if (!this.add(parseRow(x.value, info.cols, this.now))) break; await rest(); } return info;
    }
    let a = 0; while (a < text.length) { let b = text.indexOf('\n', a); if (b < 0) b = text.length; const l = text.slice(a, b).trimEnd(); a = b + 1; if (!l) continue; if (!this.add(parseLine(l, this.now))) break; await rest(); } return info;
  }
  /* 規則に当てはめて、確認したほうがよい順に並べる */
  finish({ listed = () => null, place = () => null, rules = RULES } = {}) {
    const R = { ...RULES, ...rules }, win = R.minutes * 6e4, [U, D] = this.names, out = [], dev = new Map(), acc = new Map();
    for (const r of this.by.values()) {
      const E = r.E.sort((a, b) => (a[0] || 0) - (b[0] || 0)), hits = [], T = E.map(e => e[0]).filter(t => t === t), o = { ip: r.ip, inner: inner(r.ip), n: E.length, fail: 0, ok: 0, deny: 0, first: T.length ? T[0] : null, last: T.length ? T[T.length - 1] : null, svc: [...r.svc], users: new Map(), devs: new Map(), out: 0, rules: hits };
      for (const e of E) { if (e[1] === FAIL || e[1] === TRY) o.fail++; if (e[1] === OK) o.ok++; if (e[1] === DENY) o.deny++; if (e[2] >= 0) o.users.set(U[e[2]], (o.users.get(U[e[2]]) || 0) + 1); if (e[3] >= 0) o.devs.set(D[e[3]], (o.devs.get(D[e[3]]) || 0) + 1); o.out += e[5]; }
      const L = listed(r.ip); if (L) { o.listed = L; const c2 = L.c2 && o.out > 0; hits.push({ id: c2 ? 'c2' : 'list', w: c2 ? 100 : L.lists > 1 || L.c2 ? 60 : 40, name: c2 ? '機器が、マルウェアの指令サーバーと通信した疑い' : '公開リストと一致', why: L.text }); }
      const F = E.filter(e => e[1] === FAIL || e[1] === TRY); let a = 0, most = 0, at = 0; F.forEach((e, b) => { while (F[b][0] - F[a][0] > win) a++; if (b - a + 1 > most) { most = b - a + 1; at = a; } }); const timed = F.length && F[0][0] === F[0][0];
      if (most >= R.fails) hits.push({ id: 'brute', w: 45, name: '総当たりの疑い', why: timed ? `${R.minutes}分間に、ログインの失敗や試行が${most}回`: `ログインの失敗や試行が${most}回（時刻は読めず）`, t: timed ? F[at][0] : null });
      { let S = []; for (const e of E) { if (e[1] === FAIL) S.push(e[0]); else if (e[1] === OK) { const k = S.filter(s => !(e[0] - s > HOUR)).length; if (k >= R.breach) { hits.push({ id: 'breach', w: 95, name: '侵入の疑い', why: `${k}回${timed ? '（1時間以内）' : ''}失敗したあとに、${e[2] >= 0 ? '「' + U[e[2]] + '」で' : ''}ログインに成功`, t: e[0] === e[0] ? e[0] : null, user: e[2] >= 0 ? U[e[2]] : '', dev: e[3] >= 0 ? D[e[3]] : '' }); break; } S = []; } } }
      const many = (id, val, need, span, S) => { const c = new Map(); let i = 0, top = 0; S.forEach((e, b) => { c.set(val(e), (c.get(val(e)) || 0) + 1); while (S[b][0] - S[i][0] > span) { const v = val(S[i]); c.set(v, c.get(v) - 1); if (!c.get(v)) c.delete(v); i++; } top = Math.max(top, c.size); }); return top >= need ? top : 0; };
      let q = many('spray', e => e[2], R.accounts, HOUR, F.filter(e => e[2] >= 0)); if (q) hits.push({ id: 'spray', w: 50, name: '多数のアカウントを試している', why: `1時間のうちに、${q}個のアカウントで失敗` });
      q = many('scan', e => e[3] + ':' + e[4], R.targets, win, E.filter(e => !e[5] && (e[4] || e[3] >= 0) && e[1] !== OK)); if (q) hits.push({ id: 'scan', w: 35, name: '入口を探している', why: `${R.minutes}分間に、${q}か所の機器やポートへ接続` });
      if (r.probes.size) hits.push({ id: 'probe', w: 42, name: '既知の攻撃に使われる要求', why: [...r.probes].map(p => PROBES[p - 1][0]).join('、') });
      for (const e of F) if (e[2] >= 0) { let m = acc.get(e[2]); if (!m) acc.set(e[2], m = []); m.push([e[0], r.ip]); }
      out.push(o);
    }
    /* 1つのアカウントが、たくさんのIPから狙われていないか */
    const wide = []; for (const [u, E] of acc) { E.sort((a, b) => (a[0] || 0) - (b[0] || 0)); const c = new Map(); let i = 0, top = 0; E.forEach((e, b) => { c.set(e[1], (c.get(e[1]) || 0) + 1); while (E[b][0] - E[i][0] > HOUR) { c.set(E[i][1], c.get(E[i][1]) - 1); if (!c.get(E[i][1])) c.delete(E[i][1]); i++; } top = Math.max(top, c.size); }); if (top >= R.spread) wide.push({ user: U[u], ips: top, n: E.length }); }
    for (const o of out) { o.place = o.inner ? null : place(o.ip); const w = o.rules.map(h => h.w).sort((a, b) => b - a); const both = o.listed && o.rules.some(h => h.id !== 'list' && h.id !== 'c2'); /* 公開リストと、自分のログの両方で怪しいものは上げる */ o.score = w.length ? w[0] + Math.min(20, w.slice(1).reduce((a, b) => a + b, 0) / 6) + (both ? 25 : 0) : 0; o.lv = o.score >= 60 ? 2 : o.score > 0 ? 1 : 0; o.rules.sort((a, b) => b.w - a.w);
      for (const [d, n] of o.devs) { let x = dev.get(d); if (!x) dev.set(d, x = { name: d, n: 0, ips: 0, hot: [], score: 0 }); x.n += n; x.ips++; if (o.lv) { x.hot.push(o); x.score = Math.max(x.score, o.score); } } }
    out.sort((a, b) => b.score - a.score || b.n - a.n); for (const x of dev.values()) x.hot.sort((a, b) => b.score - a.score);
    const T = out.filter(o => o.first != null); return { ips: out, devices: [...dev.values()].sort((a, b) => b.score - a.score || b.hot.length - a.hot.length || b.n - a.n), wide: wide.sort((a, b) => b.ips - a.ips), files: this.files, lines: this.lines, used: this.used, skipped: this.skipped, cut: this.cut, noTime: this.noTime, from: T.length ? T.reduce((m, o) => Math.min(m, o.first), Infinity) : null, to: T.length ? T.reduce((m, o) => Math.max(m, o.last), -Infinity) : null, check: out.filter(o => o.lv === 2).length, watch: out.filter(o => o.lv === 1).length };
  }
}

/* ---------- 都内の割り当て表 ---------- */
export function table(d) { // ranges.json → IP から区と事業者を引く関数
  const s = atob(d.b64), n = d.n, S = new Float64Array(n), E = new Float64Array(n), W = new Int16Array(n), O = new Uint16Array(n); let i = 0, last = 0; const v = () => { let x = 0, k = 1, c; do { c = s.charCodeAt(i++); x += (c & 127) * k; k *= 128; } while (c > 127); return x; };
  for (let j = 0; j < n; j++) { S[j] = last + v(); E[j] = last = S[j] + v(); W[j] = v() - 1; O[j] = v(); }
  return ip => { if (ip.includes(':')) return null; const x = num4(ip); let a = 0, b = n - 1; while (a <= b) { const m = (a + b) >> 1; if (x < S[m]) b = m - 1; else if (x >= E[m]) a = m + 1; else return { ward: W[m], asn: d.operators[O[m]][0], operator: d.operators[O[m]][1] }; } return null; };
}

/* ---------- 公開リスト（世界全体）との照合表 ---------- */
export function catalog(d) { // listed.json → IP から、載っている組織と種類を引く関数
  const s = atob(d.b64), n = d.n, A = new Float64Array(n), S = new Uint8Array(n), K = new Uint16Array(n), six = new Map(d.v6.map(r => [r[0], r])); let i = 0, last = 0; const v = () => { let x = 0, k = 1, c; do { c = s.charCodeAt(i++); x += (c & 127) * k; k *= 128; } while (c > 127); return x; };
  for (let j = 0; j < n; j++) { A[j] = last += v(); S[j] = v(); K[j] = v(); } const bits = m => { const o = []; for (let b = 0; m >> b; b++) if (m >> b & 1) o.push(b); return o; };
  return ip => { if (ip.includes(':')) { const r = six.get(ip); return r ? { src: bits(r[1]), kind: bits(r[2]) } : null; } const x = num4(ip); let a = 0, b = n - 1; while (a <= b) { const m = (a + b) >> 1; if (A[m] < x) a = m + 1; else if (A[m] > x) b = m - 1; else return { src: bits(S[m]), kind: bits(K[m]) }; } return null; };
}

/* ---------- 使い方を試すための、作りもののログ（説明用のIPだけ） ---------- */
export function demo(now = Date.now()) {
  const day = Math.floor((now + JST) / 864e5) * 864e5 - JST - 864e5, rows = [], at = (h, m, s = 0) => day + h * HOUR + m * 6e4 + s * 1000, iso = t => new Date(t + JST).toISOString().slice(0, 19).replace('T', ' '), add = (t, src, host, port, svc, user, res) => rows.push([t, src, host, port, svc, user, res]); let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 260; i++) add(at(8 + Math.floor(rnd() * 11), Math.floor(rnd() * 60), Math.floor(rnd() * 60)), '10.20.3.' + (10 + Math.floor(rnd() * 40)), ['web-01', 'vpn-01', 'mail-01'][Math.floor(rnd() * 3)], 443, 'Web', 'user' + (100 + Math.floor(rnd() * 60)), rnd() < 0.06 ? '失敗' : '成功');
  for (let i = 0; i < 48; i++) add(at(2, 11, i * 9), '203.0.113.45', 'vpn-01', 443, 'VPN', 'yamada', i === 47 ? '成功' : '失敗');
  for (let i = 0; i < 36; i++) add(at(3, 2 + i, i % 50), '203.0.113.88', 'mail-01', 993, 'IMAP', ['info', 'admin', 'soumu', 'sales', 'support', 'test', 'backup', 'jinji', 'keiri'][i % 9], '失敗');
  for (let i = 0; i < 90; i++) add(at(4, 20, i * 4), '192.0.2.77', ['web-01', 'mail-01', 'vpn-01', 'file-01', 'db-01'][i % 5], [21, 22, 23, 25, 80, 110, 443, 445, 1433, 3306, 3389, 5900, 8080][i % 13], '接続', '', '遮断');
  for (let i = 0; i < 14; i++) add(at(1, 5 + i * 3), '192.0.2.' + (10 + i), 'web-01', 22, 'SSH', 'root', '失敗');
  rows.sort((a, b) => a[0] - b[0]); return '日時,送信元IP,機器名,宛先ポート,サービス,アカウント,結果\n' + rows.map(r => [iso(r[0]), ...r.slice(1)].join(',')).join('\n') + '\n';
}
