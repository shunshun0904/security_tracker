// 台詞の {…} に入れる言葉と数字。画面と、声を作る道具（tools/make_voice.py）の両方で使う。
const num = n => Math.round(n).toLocaleString('ja-JP');
const round = n => { if (n < 1e4) return num(n); const k = Math.round(n / 1000); return '約' + num(Math.floor(k / 10)) + '万' + (k % 10 ? k % 10 + '千' : ''); }; // 声で読める長さにする
/* 種類の、声で読むときの短い呼び名と、文の中で使う呼び名 */
const KIND = {
  ssh: ['SSH', 'SSHへの攻撃'], mail: ['メール', 'メール送信への攻撃'], imap: ['メールの受信', 'メール受信への攻撃'], web: ['Web', 'Webサーバーへの攻撃'],
  login: ['ログイン画面', 'ログイン画面の総当たり'], ftp: ['FTP', 'FTPへの攻撃'], sip: ['IP電話', 'IP電話への攻撃'], bot: ['ボット', '不正な自動投稿'],
  c2: ['指令サーバー', 'マルウェアの指令サーバー'], remote: ['Telnet、VNC', 'TelnetやVNCへの、侵入の試み'], scan: ['不審な通信', '種類の分からない、不審な通信'], strong: ['長期の攻撃', '長期間の、大量の攻撃'],
};
export function facts(d) {
  const n = new Map(); let known = 0, check = 0;
  for (const r of d.ips) { if (r.lv === 2) check++; if (r.ward >= 0 && !d.points[r.pt].rough) known++; for (const k of r.kind) n.set(k, (n.get(k) || 0) + 1); }
  const by = [...n].sort((a, b) => b[1] - a[1]).map(([k]) => d.kinds[k][0]), plain = by.filter(k => k !== 'scan' && k !== 'strong'), k = plain.map(k => KIND[k][0]);
  return { to: d.to || '担当の方', world: round(d.world), jp: num(d.jp), tokyo: num(d.tokyo), known: num(known), check: num(check), kind1: k[0] || '', kind2: k[1] || '', kind3: k[2] || '', top: plain.length ? KIND[plain[0]][1] : '' };
}
export const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '').replace(/^。+|。(?=。)/g, '');
