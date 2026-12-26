"""映像の音を作る。録音素材は使わず、すべて計算で合成する。

拍は tokyo/script.json の 126 BPM・148拍（約70秒）。映像の場面（tokyo/film.js）と同じ拍に、音の出来事を置く。
音の考え方: 物寂しく、少し怖い。低い持続音、弱い脈拍、ハードディスクの回る音。
「一致」で音を止める。地下では音楽がこもる。人の輪郭が現れる場面では、ほとんど何も鳴らさない。

使い方:
  python tools/make_sound.py --voice 声のフォルダ --out tokyo/audio --wav film.wav [--to 呼びかけ]
  python tools/make_sound.py --bed --wav bed.wav          声なしで、音楽と効果音だけ
出力: film.mp3（−14 LUFS）、lines.mp3 と lines.json（監視画面で読む短い声）
必要なもの: numpy, scipy, soundfile, ffmpeg
"""
import argparse, json, pathlib, subprocess, sys, tempfile
import numpy as np
from scipy.ndimage import maximum_filter1d, minimum_filter1d, uniform_filter1d
from scipy.signal import butter, fftconvolve, resample_poly, sosfilt

ROOT = pathlib.Path(__file__).resolve().parent.parent
SCRIPT = json.loads((ROOT / 'tokyo/script.json').read_text())
SR, B = 48000, 60 / SCRIPT['bpm']
N = round(SCRIPT['beats'] * B * SR)
BEAT = np.arange(N) / SR / B                       # 各サンプルの拍
rng = np.random.default_rng(7)
db = lambda x: 10 ** (x / 20)
hz = lambda note: 440 * 2 ** ((note - 69) / 12)    # MIDI番号 → Hz
curve = lambda pts, x=None: np.interp(BEAT if x is None else x, *zip(*pts))


# ---------- 部品 ----------
def filt(x, fc, kind='lowpass', order=2):
    return sosfilt(butter(order, fc, kind, fs=SR, output='sos'), x)


def sweep(x, fc, kind='lowpass', order=2, k=16):
    """時間とともに動くフィルター。固定のフィルターを並べて、あいだを補間する"""
    f = np.geomspace(fc.min(), fc.max() * 1.0001, k)
    pos = np.interp(np.log(fc), np.log(f), np.arange(k))
    i, out = np.minimum(pos.astype(int), k - 2), np.zeros_like(x)
    w = pos - i
    for j in range(k):
        g = np.where(i == j, 1 - w, 0) + np.where(i + 1 == j, w, 0)
        if g.any():
            out += filt(x, (f[j] * 0.72, min(f[j] * 1.4, SR * 0.49)) if kind == 'bandpass' else f[j], kind, order) * g
    return out


def saw(f, n, ph=0.0):
    dt = np.broadcast_to(np.asarray(f, float) / SR, (n,))
    p = (ph + np.cumsum(dt)) % 1
    y = 2 * p - 1
    m = p < dt; q = p[m] / dt[m]; y[m] -= 2 * q - q * q - 1
    m = p > 1 - dt; q = (p[m] - 1) / dt[m]; y[m] -= q * q + 2 * q + 1
    return y


def sine(f, n, ph=0.0):
    return np.sin(2 * np.pi * (ph + np.cumsum(np.broadcast_to(np.asarray(f, float) / SR, (n,)))))


noise = lambda n: rng.standard_normal(n)
sec = lambda s: int(s * SR)
decay = lambda n, tau: np.exp(-np.arange(n) / SR / tau)


def fade(x, a=0.004, r=0.02):
    """両端の途切れる音を消す"""
    x = np.array(x, float)
    half = max(1, x.shape[-1] // 2)
    a, r = min(half, max(1, sec(a))), min(half, max(1, sec(r)))
    x[..., :a] *= np.linspace(0, 1, a)
    x[..., -r:] *= np.linspace(1, 0, r)
    return x


class Bus:
    """左右の音をためる場所"""
    def __init__(self):
        self.x = np.zeros((2, N))

    def add(self, y, beat, gain=0.0, pan=0.0):
        y = np.atleast_2d(y) * db(gain)
        if y.shape[0] == 1:
            y = np.vstack([y[0] * np.cos((pan + 1) * np.pi / 4), y[0] * np.sin((pan + 1) * np.pi / 4)]) * 1.2
        i = round(beat * B * SR)
        a, b = max(i, 0), min(i + y.shape[1], N)
        if b > a:
            self.x[:, a:b] += y[:, a - i:b - i]


def room(seconds, dark, pre=0.012, early=()):
    """響き。雑音を減衰させて作る。dark は高い音の減り方"""
    n = sec(seconds)
    ir = np.stack([filt(noise(n), dark) * decay(n, seconds / 6.9) for _ in range(2)])
    ir = np.concatenate([np.zeros((2, sec(pre))), ir], 1)
    ir /= np.sqrt((ir ** 2).sum(1, keepdims=True))
    for t, g, c in early:
        ir[c, sec(t)] += g
    return ir


wet = lambda x, ir: np.stack([fftconvolve(x[c], ir[c])[:N] for c in range(2)])


# ---------- 音色 ----------
def pad(notes, beats, cut, a=2.0, r=2.0, detune=0.05):
    n = round((beats + r) * B * SR)
    out = np.zeros((2, n))
    for m in notes:
        for c in range(2):
            for d in (-detune, 0.01, detune):
                drift = d + 0.02 * np.sin(2 * np.pi * (rng.uniform(0.05, 0.12) * np.arange(n) / SR + rng.random()))
                out[c] += saw(hz(m + drift), n, rng.random())
    x = np.arange(n) / SR / B
    out *= np.interp(x, [0, a, beats, beats + r], [0, 1, 1, 0]) ** 1.5 / (3 * len(notes))
    return np.stack([filt(ch, cut, order=3) for ch in out])


def bell(m, length=3.2, bright=1.0):
    """遠くで鳴る、硬めの鍵盤の音"""
    n, f = sec(length), hz(m)
    e = decay(n, length / 5)
    y = np.sin(2 * np.pi * f * np.arange(n) / SR + 1.3 * bright * decay(n, 0.25) * sine(f * 2.003, n)) * e
    return fade(y + 0.18 * bright * sine(f * 5.41, n) * decay(n, 0.09), 0.003, 0.2)


def thud(f0=46, drop=95, tau=0.30, click=0.4, drive=1.6):
    n = sec(tau * 6)
    y = sine(f0 + drop * decay(n, 0.034), n) * decay(n, tau) + click * filt(noise(n), 1800) * decay(n, 0.006)
    return fade(np.tanh(y * drive) / np.tanh(drive), 0.001, 0.05)


def boom(length=3.2, low=33):
    """場面の切れ目の、大きな衝撃"""
    n = sec(length)
    body = sine(low + 80 * decay(n, 0.06), n) * decay(n, length / 4.5)
    dust = np.stack([sweep(noise(n), 180 + 5200 * decay(n, 0.16)) * decay(n, length / 7) for _ in range(2)])
    metal = sum(sine(f * (1 + 0.002 * k), n, rng.random()) * decay(n, 0.7) for k, f in enumerate((187, 263, 391, 557, 823))) * 0.05
    return fade(np.tanh(1.5 * body + 0.55 * dust + metal), 0.001, 0.3)


def tick(f=2600, tau=0.004, n=0.05):
    k = sec(n)
    return fade((sine(f, k) * 0.7 + filt(noise(k), (f * 0.6, min(f * 2.2, 20000)), 'bandpass') * 0.9) * decay(k, tau), 0.0004, 0.01)


def blip(f, length=0.09, slide=0.0):
    n = sec(length)
    y = np.sign(sine(f * (1 + slide * np.linspace(0, 1, n)), n)) * 0.35 + sine(f, n) * 0.5
    return fade(filt(y, 6500), 0.002, 0.03)


def seek(count, gap=0.022, spread=0.35):
    """ハードディスクの針が動く、カリカリという音"""
    y = np.zeros(sec(count * gap * (1 + spread) + 0.06))
    p = 0.0
    for _ in range(count):
        n = sec(0.03)
        g = sum(sine(f * rng.uniform(0.96, 1.04), n, rng.random()) * decay(n, d) * a for f, d, a in ((870, 0.006, 0.7), (1730, 0.004, 0.6), (3400, 0.0022, 0.5)))
        i = sec(p); y[i:i + n] += fade(g, 0.0004, 0.004) * rng.uniform(0.45, 1)
        p += gap * rng.uniform(1 - spread, 1 + spread)
    return y


def whoosh(length, f0, f1, tau=None, peak=0.5):
    n = sec(length)
    x = np.linspace(0, 1, n)
    e = np.interp(x, [0, peak, 1], [0, 1, 0]) ** 1.8
    fc = f0 * (f1 / f0) ** x
    return np.stack([sweep(noise(n), fc, 'bandpass', 2, 12) * e for _ in range(2)])


def train(length):
    """遠くを通る地下鉄"""
    n = sec(length)
    x = np.linspace(0, 1, n)
    y = filt(noise(n), (45, 260), 'bandpass') * (0.7 + 0.3 * sine(7.3, n)) + 0.25 * filt(noise(n), (400, 900), 'bandpass')
    p = 0.2
    while p < length - 0.5:
        for q in (0, 0.13):
            k = thud(70, 40, 0.05, 0.2)
            i = sec(p + q); m = min(len(k), n - i); y[i:i + m] += k[:m] * 1.6
        p += 0.74
    return y * np.sin(np.pi * x) ** 1.4


# ---------- 組み立て ----------
def compose():
    music, fx, far = Bus(), Bus(), Bus()   # far: 響きだけに送る

    # 低い持続音と、場面ごとの和音
    for b0, L, notes, cut, g in [
        (0, 16, (38, 45, 50, 53), 520, -15), (15.5, 10, (34, 41, 57, 62, 65), 1500, -16), (25, 3.4, (34, 41, 57, 62), 900, -16), (28.4, 4, (31, 38, 58, 62), 620, -14),
        (32, 8, (31, 38, 53, 57, 58), 980, -15), (40, 8, (33, 40, 55, 60), 760, -15), (48, 12, (38, 45, 53, 57), 820, -15), (60, 8, (38, 45, 51, 57), 700, -15), (68, 4, (38, 45, 51, 58, 63), 1700, -14),
        (77, 11, (38, 45, 53), 900, -15), (88, 16, (38, 45, 50, 57), 900, -15), (104, 10, (34, 41, 50, 57), 640, -17), (118, 10, (38, 45), 260, -15),
        (128, 7, (31, 38, 58, 62, 65, 69), 1900, -13), (135, 7, (38, 45, 57, 62, 64), 1500, -13), (142, 3.6, (38, 45, 62), 700, -15)]:
        music.add(pad(notes, L, cut, a=0.6 if b0 in (28.4, 48, 128) else 1.6, r=1.6), b0, g)
    low = sum(sine(f, N, p) for f, p in ((36.71, 0), (36.86, 0.4))) * 0.5
    music.x += low * db(-20.5) * curve([(0, 0), (2, 1), (71.9, 1), (72, 0), (77, 0), (82, 1.3), (103, 1.3), (104, 0.7), (115.5, 0.7), (116, 0), (128, 0), (130, 1), (141, 0.9), (146, 0)])

    # 弱い脈拍。8分音符で、2拍ごとに少し強い
    for b0, b1, g, cut in [(3, 16, -20, 420), (32, 48, -19, 520), (48, 72, -16.5, 760), (78, 103, -17, 600), (128, 140, -20, 420)]:
        for k in np.arange(b0, b1, 0.5):
            n = sec(0.21)
            m = 38 if b0 != 32 else (31 if k < 40 else 33)
            y = filt(saw(hz(m), n) + 0.6 * saw(hz(m + 12), n), cut * (1.5 if k % 1 == 0 else 1)) * decay(n, 0.055)
            music.add(fade(y, 0.003, 0.02), k, g + (0 if k % 2 == 0 else -3 if k % 1 == 0 else -6) + min(0, (k - b0) * 1.2 - 5), pan=0.25 * (-1) ** int(k * 2))
    for k in np.arange(48, 72, 1):
        music.add(thud(48, 70, 0.13, 0.25), k, -17 if k % 3 else -13)
    for k in np.arange(60, 71.9, 0.25):
        fx.add(tick(5200 if k % 1 else 3900, 0.0025), k, -31 + 6 * (k - 60) / 12, pan=0.5 * (-1) ** int(k * 4))

    # 寂しい旋律。遠くで、少しだけ
    for b, m, g in [(8, 74, -23), (10.5, 69, -25), (17.6, 77, -21), (19.8, 74, -22), (22, 69, -22), (24, 72, -24), (33.4, 70, -21), (35.4, 69, -22), (37.6, 65, -21), (41, 64, -21), (43.5, 72, -22), (45.6, 69, -22),
                     (80.4, 62, -25), (84, 57, -26), (90.6, 65, -24), (94.6, 64, -25), (98.4, 57, -26), (119.6, 65, -20), (124.4, 64, -20), (126.4, 57, -21),
                     (128.6, 74, -20), (131.4, 72, -21), (133, 69, -21), (136, 65, -20), (138.4, 67, -21), (140.8, 62, -19), (144.4, 57, -22)]:
        y = bell(m, 3.6, 0.8)
        pan = rng.uniform(-0.4, 0.4)
        (music if 76 < b < 104 else fx).add(y, b, g, pan); far.add(y, b, g - 1, pan)

    # ハードディスク。回る音と、針の音
    spin = curve([(0, 0.3), (2.4, 1), (71.95, 1), (72.02, 0.14), (76, 0.2), (79, 0.45), (103.9, 0.45), (104.1, 0.9), (115.9, 0.9), (116, 0.12), (127.9, 0.12), (128.4, 0.9), (142, 0.8), (145, 0.7), (148, 0.05)])
    speed = curve([(0, 0.55), (3, 1), (144.8, 1), (148, 0.4)])
    hum = sum(a * sine(120 * k * speed, N, rng.random()) for k, a in ((1, 0.5), (2, 0.35), (3, 0.16), (6, 0.10), (11, 0.035)))
    air = np.stack([filt(noise(N), (420, 3600), 'bandpass') for _ in range(2)])
    fx.x += (hum[None] * db(-41) + air * db(-49)) * spin
    for b0, b1, per, big in [(0.6, 3, 1.2, 9), (3, 15.6, 0.62, 14), (16.4, 24.8, 0.5, 18), (32.4, 47, 1.7, 7), (60.4, 67.8, 0.7, 12), (104.5, 114, 1.5, 10), (128.4, 141, 2.1, 7)]:
        b = b0
        while b < b1:
            fx.add(seek(int(rng.integers(3, big)), rng.uniform(0.013, 0.034)), b, rng.uniform(-31, -25), rng.uniform(-0.7, 0.7)); b += per * rng.uniform(0.4, 1.7)

    # 1. 走査。線路、道路、建物、人の順に広がる
    fx.add(thud(52, 60, 0.12, 0.9), 0.3, -13); fx.add(tick(1500, 0.012, 0.1), 0.3, -14)
    for b, L, f0, f1, g in [(0.4, 3.4, 90, 700, -24), (1.8, 4.0, 160, 1400, -25), (3, 5.6, 240, 3400, -23), (8.5, 3.6, 900, 5200, -30)]:
        fx.add(whoosh(L, f0, f1, peak=0.35), b, g)
    for k in range(90):                                      # 建物が立ち上がる、細かな音
        b = 3.2 + 11.6 * rng.random() ** 0.8
        fx.add(tick(rng.uniform(1400, 5200), 0.002), b, rng.uniform(-41, -33), rng.uniform(-0.9, 0.9))
    fx.add(whoosh(3.8 * B, 300, 6500, peak=0.96), 12.2, -20)
    stamp = lambda b, g: (fx.add(thud(64, 90, 0.07, 1.0), b, g), fx.add(whoosh(0.32, 5200, 900, peak=0.08), b, g - 5), far.add(thud(64, 90, 0.07, 1.0), b, g - 4))
    stamp(12.4, -14)

    # 2. 空に並ぶIP。数が増え、日本だけ、東京だけが残る
    big = boom(3.4, 34); fx.add(big, 16, -10); far.add(big, 16, -15)
    for k in range(260):
        b = 17.2 + 5.4 * rng.random() ** 1.5
        y = tick(rng.uniform(2200, 7800), 0.0016); p = rng.uniform(-1, 1); fx.add(y, b, rng.uniform(-44, -34), p); far.add(y, b, rng.uniform(-46, -38), p)
    n = N; shimmer = np.stack([sum(sine(hz(m) * (1 + 0.0009 * c), n, rng.random()) * (0.5 + 0.5 * sine(rng.uniform(0.11, 0.33), n, rng.random())) for m in (86, 89, 93, 98)) for c in (-1, 1)]) / 4
    fx.x += shimmer * db(-33) * curve([(16, 0), (19, 1), (24.95, 1), (25.3, 0.4), (28.35, 0.4), (28.7, 0.12), (32, 0)])
    for b, g in ((25, -14), (28.4, -11.5)):
        y = thud(40, 60, 0.34, 0.3); fx.add(y, b, g); far.add(y, b, g - 4); fx.add(whoosh(0.9, 4200, 160, peak=0.06), b, -21)
    for k in range(70):                                      # 東京の光が落ちる
        b0 = 29.6 + 2.1 * rng.random(); L = rng.uniform(0.5, 0.95); m = sec(L)
        y = fade(sine(np.geomspace(rng.uniform(2600, 5200), rng.uniform(500, 1100), m), m) * np.linspace(0.2, 1, m) ** 2, 0.01, 0.05); p = rng.uniform(-0.9, 0.9)
        fx.add(y, b0, -45, p); far.add(y, b0, -45, p)

    # 3. 区の上へ。海の上へ
    for b, g in ((32, -13), (40, -14)):
        y = thud(44, 80, 0.26, 0.5); fx.add(y, b, g); far.add(y, b, g - 5)
    for b0, k in ((32.6, 26), (40.4, 34)):
        for j in range(k):
            y = blip(hz(62 + [0, 3, 7, 10, 12, 15, 19][j % 7]), 0.05); p = rng.uniform(-0.7, 0.7); fx.add(y, b0 + 2.6 * j / k, -39, p); far.add(y, b0 + 2.6 * j / k, -41, p)
    fx.add(whoosh(2.4 * B, 200, 5200, peak=0.97), 45.6, -22)

    # 4. 種類ごとに3拍ずつ
    for j, b in enumerate((48, 51, 54, 57)):
        y = boom(1.7, 36 - j); fx.add(y, b, -11 - (j == 3) * 1.0); far.add(y, b, -17)
        for m in ((62, 69), (58, 65), (55, 62), (57, 64))[j]:
            fx.add(bell(m + 12, 1.6, 2.2), b, -27, 0.4 * (-1) ** m); far.add(bell(m + 12, 1.6, 2.2), b, -28)

    # 5. 照合。1つずつ消え、残ったものだけが光る
    y = thud(42, 70, 0.3, 0.5); fx.add(y, 60, -12); far.add(y, 60, -17)
    for k in range(70):
        b = 60.8 + (3.6 * rng.random() if k < 52 else 3.6 + 3.6 * rng.random())
        y = blip(rng.uniform(1500, 1900), 0.028, -0.5); p = rng.uniform(-0.8, 0.8); fx.add(y, b, -37, p); far.add(y, b, -42, p)
    for b, m in ((66.6, 69), (67.0, 74)):
        fx.add(bell(m, 2.4, 1.6), b, -21); far.add(bell(m, 2.4, 1.6), b, -23)
    fx.add(whoosh(4 * B, 180, 7800, peak=0.985), 68, -15)
    m = round(4 * B * SR); y = saw(np.geomspace(73.4, 146.8, m), m) + saw(np.geomspace(74.1, 148.6, m), m); fx.add(fade(filt(y, 1400) * np.linspace(0, 1, m) ** 2.2, 0.01, 0.004), 68, -21)

    # 6. 一致。大きく鳴って、止まる
    y = boom(1.3, 33); fx.add(y, 72, -5); far.add(y, 72, -17)
    n4 = round(4 * B * SR); fx.add(fade(sine(2349.3, n4) * np.linspace(1, 0.35, n4), 0.2, 0.3), 72.3, -45)
    for b in (73.2, 73.7):
        fx.add(blip(1244.5, 0.06), b, -28, 0.2); fx.add(blip(1661.2, 0.09), b + 0.16, -28, 0.2)

    # 7. 地下へ
    y = thud(38, 50, 0.45, 0.2); fx.add(y, 76, -12); far.add(y, 76, -14)
    fx.add(whoosh(5.6, 2600, 70, peak=0.22), 76.2, -15)
    m = sec(5.4); fx.add(fade(sine(np.geomspace(118, 31, m), m) * np.hanning(m) ** 0.6, 0.05, 0.4), 76.6, -17)
    for k, b in enumerate(76.8 + 9 * np.linspace(0, 1, 13) ** 1.5):
        fx.add(tick(1150 - 40 * k, 0.010, 0.09), b, -29, 0.3 * (-1) ** k); far.add(tick(1150 - 40 * k, 0.010, 0.09), b, -30)
    fx.add(train(5.2), 80.5, -20, -0.4); far.add(train(5.2), 80.5, -20, -0.4)

    # 8. 地下街。看板が点き、奥の扉は閉まっている
    n8 = round(16 * B * SR); x8 = np.arange(n8) / SR / B
    buzz = filt(sum(sine(100 * k, n8, rng.random()) / k for k in (1, 2, 3, 4, 6, 8)), (90, 1500), 'bandpass') * (0.8 + 0.2 * (noise(n8 // 2400 + 1).repeat(2400)[:n8] > 0.4))
    fx.add(fade(buzz * np.interp(x8, [0, 1, 15, 16], [0, 1, 1, 0]), 0.05, 0.1), 88, -40, 0.15)
    for b, L, p in ((88, 1.6, -0.2), (91.9, 1.6, 0.2), (95.7, 1.7, -0.2), (99.4, 1.9, 0.1)):
        fx.add(whoosh(L * B, 160, 520, peak=0.45), b, -22, p)
    for b in (88.6, 92.4, 96.2):                             # 看板の灯り
        for d, L in ((0, 0.03), (0.09, 0.02), (0.17, 0.12)):
            m = sec(L); y = fade(filt(np.sign(sine(100, m)) + 0.6 * noise(m), (300, 5000), 'bandpass'), 0.002, 0.01); fx.add(y, b - 0.28 + d / B, -28, 0.1); far.add(y, b - 0.28 + d / B, -27)
    for b, f in ((90.6, 1050), (94.9, 880), (98.1, 1210), (101.0, 960)):   # しずく
        m = sec(0.12); y = fade(sine(np.linspace(f, f * 1.5, m), m) * decay(m, 0.022), 0.001, 0.02); far.add(y, b, -20, rng.uniform(-0.6, 0.6)); fx.add(y, b, -32)
    far.add(train(4.6), 94.6, -23, 0.5); fx.add(train(4.6), 94.6, -26, 0.5)
    for b, g in ((102.6, -12), (102.95, -17)):               # 開かない扉
        y = thud(74, 40, 0.10, 0.8, 2.4); k = sec(0.7); met = sum(sine(f, k, rng.random()) * decay(k, t) for f, t in ((148, 0.16), (311, 0.12), (487, 0.09), (742, 0.06), (1130, 0.04))) * 0.4
        fx.add(y, b, g); fx.add(fade(met, 0.001, 0.1), b, g - 2); far.add(y, b, g - 1); far.add(fade(met, 0.001, 0.1), b, g - 2)

    # 9. 3つの端末。最後の1つは、まだ何も出ない
    y = thud(46, 60, 0.18, 0.6); fx.add(y, 104, -13); far.add(y, 104, -20)
    for b, p in ((104.5, -0.45), (105.9, 0), (108.6, 0.45)):
        m = sec(0.5); y = fade(sine(np.geomspace(5200, 7400, m), m) * decay(m, 0.13) * 0.4 + filt(noise(m), (200, 5200), 'bandpass') * decay(m, 0.03), 0.001, 0.1); fx.add(y, b, -25, p); fx.add(thud(88, 30, 0.05, 0.5), b, -19, p)
        for j in range(3 if b < 108 else 1):
            fx.add(blip(987.8 if b < 108 else 392, 0.05 if b < 108 else 0.32), b + 0.5 + j * 0.25, -30, p)
    m = round(1.42 * B * SR); g = np.linspace(0.05, 1, m) ** 1.7
    fx.add(fade(np.stack([filt(noise(m) * (noise(m // 480 + 1).repeat(480)[:m] > -0.6), 9000) for _ in range(2)]) * g, 0.01, 0.002), 114.58, -17)

    # 10. 人の輪郭。声だけに近い静けさ
    hush = round(12 * B * SR); fx.add(fade(np.stack([filt(noise(hush), (300, 2600), 'bandpass') * (1 + (noise(hush) > 3.6) * 6) for _ in range(2)]), 0.3, 0.3), 116, -53)
    for b in np.arange(116.6, 127, 2):
        fx.add(thud(44, 30, 0.10, 0.05), b, -17); fx.add(thud(41, 26, 0.12, 0.05), b + 0.55, -20)
    y = boom(2.8, 34); fx.add(y, 118, -14); far.add(y, 118, -17)
    m = round(6.4 * B * SR); s = np.interp(np.arange(m) / SR / B, [0, 0.8, 3, 6.4], [0, 0, 1, 1]); e = np.interp(np.arange(m) / SR / B, [0, 0.9, 4.6, 6.4], [0, 1, 0.8, 0])
    fx.add(np.stack([filt(saw(hz(50 - 1.0 * s), m), 900) * e, filt(saw(hz(50 + 2.0 * s), m), 900) * e]), 120.6, -30)

    # 11. 夜の東京と、確認してほしい一覧
    y = boom(3.0, 36); fx.add(y, 128, -13); far.add(y, 128, -15)
    city = np.stack([filt(noise(N), (70, 480), 'bandpass') * (0.7 + 0.3 * sine(0.13, N, rng.random())) for _ in range(2)])
    fx.x += city * db(-36) * curve([(127.9, 0), (129, 1), (139, 1), (142, 0)])
    for j in range(6):
        fx.add(tick(3100, 0.004), 129.6 + j * 0.32, -26, -0.3); fx.add(blip(783.99, 0.035), 129.6 + j * 0.32, -35, -0.3)

    # 12. 終わり
    stamp(142.2, -16)
    y = thud(46, 30, 0.2, 0.5); fx.add(tick(1500, 0.012, 0.1), 146.6, -21); fx.add(y, 146.6, -24)
    return music, fx, far


def bed():
    music, fx, far = compose()
    m = music.x
    m *= curve([(0, 0), (0.5, 1), (71.98, 1), (72.03, 0), (76.4, 0), (78, 1), (115.7, 1), (116, 0.35), (127.8, 0.35), (128, 1), (143, 1), (147.6, 0)])
    cut = np.exp(curve([(0, np.log(3000)), (8, np.log(9000)), (16, np.log(16000)), (76.4, np.log(16000)), (80.5, np.log(430)), (103.6, np.log(430)), (104.2, np.log(5200)), (116, np.log(5200)), (118, np.log(1200)), (128, np.log(16000)), (148, np.log(9000))]))
    m = np.stack([sweep(ch, cut) for ch in m])                # 地下では、音楽が壁の向こうになる
    pump = np.ones(N)                                         # 大きな音のとき、和音を少し下げる
    for b in (16, 25, 28.4, 32, 40, 48, 51, 54, 57, 60, 128):
        i = round(b * B * SR); k = min(N - i, sec(0.45)); pump[i:i + k] = np.minimum(pump[i:i + k], 1 - 0.45 * decay(k, 0.13))
    under = curve([(76, 0), (80, 1), (103.8, 1), (104.2, 0)])
    hall, tunnel = room(3.4, 4200, 0.018), room(2.1, 1900, 0.006, ((0.019, 0.5, 0), (0.027, 0.45, 1), (0.043, 0.3, 1), (0.057, 0.3, 0)))
    send = far.x + m * 0.25
    tail = wet(send * (1 - under), hall) + wet(send * under, tunnel) * 1.2
    tail *= curve([(0, 1), (71.98, 1), (72.02, 0.5), (73.2, 0.14), (75.9, 0.10), (76, 0.8), (148, 0.8)])   # 「一致」では、響きも止める
    return m * pump, fx.x, tail


# ---------- 声 ----------
def load(p):
    import soundfile as sf
    x, sr = sf.read(p, dtype='float64')
    x = x if x.ndim == 1 else x.mean(1)
    return resample_poly(x, SR // np.gcd(SR, sr), sr // np.gcd(SR, sr))


def smooth(x, up, down):
    """上がるときと下がるときで、速さの違うなめらかさ（256サンプルごと）"""
    y, s = np.empty(len(x) // 256 + 1), 0.0
    a, r = np.exp(-256 / SR / up), np.exp(-256 / SR / down)
    for i, v in enumerate(maximum_filter1d(x, 256)[::256][:len(y)]):
        s = v + (s - v) * (a if v > s else r); y[i] = s
    return np.interp(np.arange(len(x)), np.arange(len(y)) * 256, y)


def tighten(x, room, least=0.14, most=0.5):
    """前後の無音を切り、途中の間を縮めて room 秒に収める。声そのものの速さは変えない"""
    e = uniform_filter1d(np.abs(x), sec(0.02)) > 0.02 * uniform_filter1d(np.abs(x), sec(0.02)).max()
    on = np.flatnonzero(e)
    x, e = x[max(0, on[0] - sec(0.03)):on[-1] + sec(0.12)], e[max(0, on[0] - sec(0.03)):on[-1] + sec(0.12)]
    edge = np.flatnonzero(np.diff(np.concatenate([[1], e.astype(int), [1]])))
    gaps = [(a, b) for a, b in edge.reshape(-1, 2) if a > sec(0.05) and b < len(x) - sec(0.13) and b - a > sec(least)]
    slack = [b - a - sec(least) for a, b in gaps]
    rest = sec(room) - (len(x) - sum(slack))                  # 間に使える長さ。もとの間の長さに比例して分ける
    keep = min(1, max(0, rest) / sum(slack)) if gaps else 1
    want = [min(sec(least) + v * keep, sec(most if v < sec(0.7) else most * 1.5)) for v in slack]
    out, p, f = [], 0, sec(0.02)
    for (a, b), w in zip(gaps, want):
        h = int(w) // 2                                       # 間の真ん中を抜き、切り口を重ねてつなぐ
        if b - a - 2 * h < 2 * f:
            continue
        head, rest = x[p:a + h].copy(), x[b - h - f:b - h] * np.linspace(0, 1, f)
        head[-f:] = head[-f:] * np.linspace(1, 0, f) + rest
        out.append(head); p = b - h
    return np.concatenate(out + [x[p:]])


def clean(x, room=99):
    """間を整え、低い雑音を取り、大きさをそろえる"""
    x = fade(tighten(x, room), 0.01, 0.08)
    x = filt(x, 85, 'highpass')
    x = x - 0.22 * filt(x, (220, 420), 'bandpass') + 0.30 * filt(x, (3200, 7000), 'bandpass')
    x /= np.sqrt(np.mean(x[uniform_filter1d(np.abs(x), sec(0.03)) > 0.02 * np.abs(x).max()] ** 2)) + 1e-9
    level = smooth(np.abs(x), 0.004, 0.09)                    # 軽く圧縮する。1.0 が平均の大きさ
    x *= np.where(level > 1.3, (np.maximum(level, 1e-6) / 1.3) ** -0.6, 1)
    return x * db(-19)


def chosen(folder):
    T, own = json.loads((folder / 'takes.json').read_text()), folder / 'choice.json'
    pick = json.loads(own.read_text()) if own.exists() else {}
    return lambda i: folder / pick.get(i, T[i]['takes'][0]['file'])


def voices(folder):
    take, dry, wide = chosen(folder), Bus(), Bus()
    for j, l in enumerate(SCRIPT['lines']):
        end = l.get('end') or (SCRIPT['lines'][j + 1]['beat'] if j + 1 < len(SCRIPT['lines']) else 142)
        x = clean(load(take(l['id'])), (end - l['beat']) * B - 0.12)
        print(f"  {l['id']} {l['beat']:6.1f}拍 {len(x) / SR:5.2f}秒 / {(end - l['beat']) * B:5.2f}秒", '★長い' if len(x) / SR > (end - l['beat']) * B + 0.05 else '')
        dry.add(np.stack([x, x]) * 0.85, l['beat'])
        wide.add(np.stack([x, x]), l['beat'])
    return dry.x, wide.x


# ---------- 仕上げ ----------
def loudness(x):
    """平均の大きさ（ITU-R BS.1770 の LUFS、48 kHz）"""
    k = np.array([[1.53512485958697, -2.69169618940638, 1.19839281085285, 1, -1.69065929318241, 0.73248077421585], [1, -2, 1, 1, -1.99004745483398, 0.99007225036621]])
    y = np.stack([sosfilt(k, c) for c in np.atleast_2d(x)]) ** 2
    s = np.cumsum(np.pad(y, ((0, 0), (1, 0))), 1)
    a = np.arange(0, y.shape[1] - 19200 + 1, 4800)
    p = ((s[:, a + 19200] - s[:, a]) / 19200).sum(0)
    L = lambda q: -0.691 + 10 * np.log10(np.maximum(q, 1e-12))
    g = p[L(p) > -70]
    return L(g[L(g) > L(g.mean()) - 10].mean()), L(p)


def limit(x, ceil=-1.7, width=0.02):
    over = np.abs(resample_poly(x, 4, 1, axis=1)).max(0)
    peak = maximum_filter1d(over, 5)[::4][:x.shape[1]]
    w = sec(width) | 1
    g = uniform_filter1d(minimum_filter1d(np.minimum(1, db(ceil) / np.maximum(peak, 1e-9)), w), w)
    return x * g, 20 * np.log10(g.min())


def master(x, target=-14.0):
    x = np.stack([filt(c, 28, 'highpass') for c in x])
    for _ in range(4):
        x *= db(target - loudness(x)[0]); x, cut = limit(x)
    print(f'  {loudness(x)[0]:.1f} LUFS、最大の抑え込み {cut:.1f} dB')
    return x


def save(x, path, *opt):
    import soundfile as sf
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as d:
        w = pathlib.Path(d) / 'x.wav'; sf.write(w, x.T, SR, subtype='PCM_24')
        subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', w, *opt, path], check=True)


def main(a):
    music, fx, tail = bed()
    if a.bed:
        x = master(music + fx + tail, -18)
        return save(x, a.wav, '-c:a', 'pcm_s16le')
    dry, wide = voices(a.voice)
    talk = smooth(np.abs(dry).max(0), 0.03, 0.35); on = np.clip(talk / db(-30), 0, 1)
    on = uniform_filter1d(maximum_filter1d(on, sec(0.12)), sec(0.10))   # 話し始める少し前から下げる
    hall, tunnel, near = room(2.6, 3600, 0.03), room(1.9, 2300, 0.012, ((0.021, 0.5, 0), (0.031, 0.45, 1), (0.052, 0.3, 0))), room(0.35, 6000, 0.004)
    under, head = curve([(76, 0), (79, 1), (103.5, 1), (104.3, 0)]), curve([(115.5, 0), (116, 1), (127.5, 1), (128, 0)])
    echo = wet(wide * (1 - under) * (1 - head), hall) * db(-19) + wet(wide * under, tunnel) * db(-11.5) + wet(wide * (1 - under), near) * db(-20)
    x = music * db(a.music) * db(-7 * on) + (fx * db(-3.5 * on) + tail * db(-6 * on)) * db(a.fx) + (dry + echo) * db(a.say)
    x = master(x)
    save(x, a.wav, '-c:a', 'pcm_s24le')
    save(x, a.out / 'film.mp3', '-c:a', 'libmp3lame', '-b:a', '192k')
    # 監視画面で読む短い声を、1本につなぐ
    take, y, at = chosen(a.voice), [np.zeros((2, sec(0.2)))], {}
    for l in SCRIPT['report'] + SCRIPT['log']:
        v = clean(load(take(l['id']))); n = len(v) + sec(0.5); d = np.zeros((2, n)); d[:, :len(v)] += v
        d += np.stack([fftconvolve(d[c], hall[c])[:n] for c in range(2)]) * db(-20) + np.stack([fftconvolve(d[c], near[c])[:n] for c in range(2)]) * db(-20)
        p = sum(q.shape[1] for q in y) / SR; at[l['id']] = [round(p, 3), round(p + len(v) / SR + 0.3, 3)]; y += [fade(d, 0.005, 0.15), np.zeros((2, sec(1.2)))]   # 端末が重くて止めるのが遅れても、次の声が漏れない長さをあける
    save(master(np.concatenate(y, 1), -16), a.out / 'lines.mp3', '-c:a', 'libmp3lame', '-b:a', '128k')
    (a.out / 'lines.json').write_text(json.dumps(at))


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--voice', type=pathlib.Path)
    ap.add_argument('--out', type=pathlib.Path, default=ROOT / 'tokyo/audio')
    ap.add_argument('--wav', type=pathlib.Path, required=True)
    ap.add_argument('--bed', action='store_true')
    ap.add_argument('--music', type=float, default=0.0, help='音楽の大きさ（dB）')
    ap.add_argument('--fx', type=float, default=0.0, help='効果音の大きさ（dB）')
    ap.add_argument('--say', type=float, default=4.0, help='声の大きさ（dB）')
    a = ap.parse_args()
    if not a.bed and not a.voice:
        sys.exit('--voice か --bed を指定してください')
    main(a)
