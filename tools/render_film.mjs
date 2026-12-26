// 映像を1コマずつ描いて、MP4 にする。IPは末尾を伏せる（203.0.113.xxx）。
//   node tools/render_film.mjs --three node_modules/three --frames 作業フォルダ --wav film.wav --out film.mp4 [--w 1920 --h 1080 --fps 30 --jobs 4]
//   途中で止まっても、描き終えたコマは残る。もう一度動かすと続きから描く。
//   --only 10,200,1500 を付けると、そのコマだけを描いて終わる（確認用）。
// 必要なもの: playwright、three（0.180.0）、ffmpeg
import { createServer } from 'node:http'; import { spawnSync } from 'node:child_process'; import { createReadStream, existsSync, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path'; import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
const ROOT = resolve(fileURLToPath(new URL('../tokyo', import.meta.url))), THREE = resolve(arg('three', 'node_modules/three')), DIR = resolve(arg('frames', 'frames'));
const W = +arg('w', 1920), H = +arg('h', 1080), FPS = +arg('fps', 30), JOBS = +arg('jobs', 4), ONLY = arg('only');
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.woff2': 'font/woff2' };
const PAGE = `<!DOCTYPE html><meta charset="utf-8"><script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script><body style="margin:0;background:#000"><canvas id="c" width="${W}" height="${H}" style="display:block;width:${W}px;height:${H}px"></canvas>
<script type="module">import { createStage } from '/stage.js'; const c = document.getElementById('c'); try { const S = await createStage(c, () => {}, { mask: true }); S.resize(${W}, ${H});
window.frame = i => { S.film.seek(i / ${FPS}); S.film.render(); return new Promise(r => c.toBlob(b => b.arrayBuffer().then(a => { const u = new Uint8Array(a); let s = ''; for (let k = 0; k < u.length; k += 32768) s += String.fromCharCode(...u.subarray(k, k + 32768)); r(btoa(s)); }), 'image/png')); };
window.ready = S.film.dur; } catch (e) { window.ready = String(e.stack || e); }</script>`;

const server = createServer((q, r) => {
  const p = decodeURIComponent(q.url.split('?')[0]); if (p === '/render.html') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end(PAGE); }
  const [base, rel] = p.startsWith('/three/') ? [THREE, p.slice(7)] : [ROOT, p.slice(1)], f = resolve(base, rel); if (!f.startsWith(base) || !existsSync(f) || !statSync(f).isFile()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': TYPE[extname(f)] || 'application/octet-stream' }); createReadStream(f).pipe(r);
}).listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));

mkdirSync(DIR, { recursive: true }); const file = i => join(DIR, String(i).padStart(5, '0') + '.png'), t0 = Date.now(); let todo = null, done = 0, total = 0;
async function work() { // 描画は1つのブラウザーにつき1コアしか使えないので、並べる数だけブラウザーを開く
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }), page = await browser.newPage({ viewport: { width: W, height: H } }); page.on('pageerror', e => console.error('page', e.message)); await page.goto(`http://127.0.0.1:${server.address().port}/render.html`); await page.waitForFunction('window.ready', null, { timeout: 180000 }); const dur = await page.evaluate('window.ready'); if (typeof dur !== 'number') throw new Error(dur);
  if (!todo) { total = Math.round(dur * FPS); todo = (ONLY ? ONLY.split(',').map(Number) : [...Array(total).keys()]).filter(i => !existsSync(file(i))); console.log(`${total}コマ中、残り${todo.length}コマ`); }
  while (todo.length) { const i = todo.shift(), s = await page.evaluate(i => window.frame(i), i); writeFileSync(file(i) + '.tmp', Buffer.from(s, 'base64')); renameSync(file(i) + '.tmp', file(i)); if (++done % 50 === 0) { const v = (Date.now() - t0) / done / 1000; console.log(`${done}コマ　1コマ${v.toFixed(2)}秒　残り約${Math.round(todo.length * v / 60)}分`); } }
  await browser.close();
}
await Promise.all(Array.from({ length: ONLY ? 1 : JOBS }, (_, j) => new Promise(r => setTimeout(r, j * 5000)).then(work))); server.close(); console.log(`描画 ${done}コマ、${Math.round((Date.now() - t0) / 60000)}分`);

if (!ONLY) {
  const out = resolve(arg('out', 'film.mp4')), wav = resolve(arg('wav', 'film.wav')), r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-framerate', String(FPS), '-i', join(DIR, '%05d.png'), '-i', wav, '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', arg('crf', '18'), '-profile:v', 'high', '-g', String(FPS * 2), '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-movflags', '+faststart', '-t', String(total / FPS), out], { stdio: 'inherit' });
  if (r.status) process.exit(1); console.log(out, (statSync(out).size / 1e6).toFixed(1), 'MB');
}
