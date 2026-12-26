"""AIの声を作る。

声は人の録音ではなく、文章で指定して作った架空の声。
1. Qwen3-TTS VoiceDesign で「声の見本」を1本作る（design）
2. その見本と同じ声で、tokyo/script.json の各行を何通りか読ませる（read）
3. 音声認識で聞き取り直し、書いた文と最も合い、長さも収まる読みを選ぶ（pick）

使い方: python tools/make_voice.py {design|read|pick} --models DIR --out DIR [--to 呼びかけ]
必要なもの: node、qwen-tts, faster-whisper, librosa, soundfile（モデルは Apache-2.0 / MIT）
数字は tokyo/data/detections.json（なければ sample.json）から入る。
"""
import argparse, difflib, json, pathlib, re, subprocess, time

ROOT = pathlib.Path(__file__).resolve().parent.parent
STYLE = ('三十代前半の女性。低めで落ち着いた、息の混じった静かな声。感情を抑え、淡々と、少しだけ皮肉っぽく話す。'
         '監視システムに宿るAIのように冷静で、どこか寂しげ。ゆっくりした話し方で、録音は近く、乾いた音。')
SAMPLE = '事件でできた街よ。七十四件。全部、本当に起きたこと。……ここには、いないわね。'
READ = {'CTO': 'シーティーオー', 'SSH': 'エスエスエイチ', 'FTP': 'エフティーピー', 'IP': 'アイピー', 'AI': 'エーアイ', 'Web': 'ウェブ', 'Telnet': 'テルネット', 'VNC': 'ブイエヌシー'}
FILL = '''import { readFileSync as r, existsSync as e } from "node:fs"; import { facts, fill } from "./tokyo/words.js";
const j = p => JSON.parse(r(p)), s = j("tokyo/script.json"), d = j("tokyo/data/" + (e("tokyo/data/detections.json") ? "detections" : "sample") + ".json"), v = facts({ ...d, ...(process.argv[1] ? { to: process.argv[1] } : {}) });
const all = s.lines.concat(s.report, s.log).map((l, i, L) => ({ ...l, i, text: fill(l.text, v), say: fill(l.say || l.text, v), room: l.beat == null ? 99 : ((l.end ?? s.lines[i + 1]?.beat ?? s.beats - 6) - l.beat) * 60 / s.bpm }));
console.log(JSON.stringify(all));'''


def lines(a):
    out = subprocess.run(['node', '--input-type=module', '-e', FILL, a.to], cwd=ROOT, check=True, capture_output=True, text=True).stdout
    return [l for l in json.loads(out) if not a.only or l['id'] in a.only.split(',')]


def kanji(n):
    """41237 → 四万千二百三十七（桁の読み違いを防ぐ）"""
    if n == 0:
        return 'ゼロ'
    d, out = '〇一二三四五六七八九', ''
    for unit, name in ((10**8, '億'), (10**4, '万'), (1, '')):
        q, n = divmod(n, unit)
        if not q:
            continue
        for u, s in ((1000, '千'), (100, '百'), (10, '十'), (1, '')):
            k, q = divmod(q, u)
            if k:
                out += ('' if k == 1 and u > 1 else d[k]) + s
        out += name
    return out


def speak(s):
    for k, v in READ.items():
        s = s.replace(k, v)
    s = re.sub(r'(\d[\d,]*)万', lambda m: kanji(int(m[1].replace(',', ''))) + '万', s)
    return re.sub(r'\d[\d,]*', lambda m: kanji(int(m[0].replace(',', ''))), s)


def tts(path, threads):
    import torch
    from qwen_tts import Qwen3TTSModel
    torch.set_num_threads(threads)
    return torch, Qwen3TTSModel.from_pretrained(str(path), device_map='cpu', dtype=torch.float32)


def design(a):
    import soundfile as sf
    torch, m = tts(a.models / 'voicedesign', a.threads)
    torch.manual_seed(1)
    w, sr = m.generate_voice_design(text=SAMPLE, language='Japanese', instruct=STYLE)
    sf.write(a.out / 'sample.wav', w[0], sr)


def read(a):
    import soundfile as sf
    L = lines(a)
    torch, m = tts(a.models / 'base', a.threads)
    ref = m.create_voice_clone_prompt(ref_audio=str(a.out / 'sample.wav'), ref_text=SAMPLE)
    for seed in range(1, a.takes + 1):
        for l in L:
            p, s = a.out / f"{l['id']}_{seed}.wav", speak(l['say'])
            note = p.with_suffix('.txt')
            if p.exists() and note.exists() and note.read_text() == s:
                continue
            t = time.time()
            torch.manual_seed(seed * 1000 + l['i'])
            w, sr = m.generate_voice_clone(text=s, language='Japanese', voice_clone_prompt=ref)
            sf.write(p, w[0], sr)
            note.write_text(s)
            print(p.name, s, f'{len(w[0]) / sr:.2f}s', f'({time.time() - t:.0f}s)', flush=True)


def pick(a):
    import librosa, numpy as np
    from faster_whisper import WhisperModel
    asr = WhisperModel(str(a.models / 'whisper'), device='cpu', compute_type='int8', cpu_threads=a.threads)
    norm = lambda s: re.sub(r'[\s、。…・,.!?！？「」]', '', speak(s)).lower()
    pitch = lambda y: (lambda f: float(np.median(f)) if len(f) else 0)((lambda f: f[~np.isnan(f)])(librosa.pyin(y, fmin=80, fmax=500, sr=16000)[0]))
    base, out = pitch(librosa.load(a.out / 'sample.wav', sr=16000)[0]), {}
    for l in lines(a):
        rows = []
        for p in sorted(a.out.glob(f"{l['id']}_*.wav")):
            if p.with_suffix('.txt').read_text() != speak(l['say']):
                continue  # 数字が変わる前の古い読み
            y, _ = librosa.load(p, sr=16000)
            y, _ = librosa.effects.trim(y, top_db=34)
            talk = sum(b - a for a, b in librosa.effects.split(y, top_db=34, frame_length=512, hop_length=128)) / 16000
            heard = ''.join(s.text for s in asr.transcribe(y, language='ja', beam_size=5, condition_on_previous_text=False)[0])
            same = max(difflib.SequenceMatcher(None, norm(t), norm(heard)).ratio() for t in (l['text'], l['say']))
            f, least = pitch(y), talk + 0.14 * len(re.findall('[、。]+.', l['say']))   # 間は、あとで詰められる
            score = same - 0.8 * max(0, least / (l['room'] - 0.12) - 1) - 0.25 * abs(np.log2(max(f, 1) / base))
            rows.append(dict(file=p.name, score=round(float(score), 3), same=round(same, 3), pitch=round(f), least=round(least, 2), heard=heard))
        rows.sort(key=lambda r: -r['score'])
        out[l['id']] = dict(text=l['text'], room=round(l['room'], 2), takes=rows)
        print(f"{l['id']} {l['text']}　（{l['room']:.2f}秒まで）", flush=True)
        for r in rows:
            print('   ', *r.values(), flush=True)
    f = a.out / 'takes.json'
    f.write_text(json.dumps({**(json.loads(f.read_text()) if f.exists() else {}), **out}, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('step', choices=['design', 'read', 'pick'])
    ap.add_argument('--models', type=pathlib.Path, required=True)
    ap.add_argument('--out', type=pathlib.Path, required=True)
    ap.add_argument('--takes', type=int, default=4)
    ap.add_argument('--only', default='')
    ap.add_argument('--to', default='')
    ap.add_argument('--threads', type=int, default=4)
    a = ap.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)
    globals()[a.step](a)
