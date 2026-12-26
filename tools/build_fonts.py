"""tokyo/ で使う文字だけを抜き出した小さなフォントを作る。

使い方: python tools/build_fonts.py FONT_DIR
FONT_DIR には @expo-google-fonts の m-plus-1-code / shippori-mincho-b1 /
zen-kaku-gothic-new / martian-mono を npm で入れておく（いずれも SIL OFL 1.1。tokyo/fonts/OFL.txt を参照）。
ログの中身のように、ここにない文字は、端末に入っているフォントで表示される。
必要なもの: fonttools, brotli
"""
import json, pathlib, sys
from fontTools import subset

ROOT = pathlib.Path(__file__).resolve().parent.parent
B = ROOT / 'tokyo'
SRC = pathlib.Path(sys.argv[1])
ASCII = {chr(c) for c in range(0x20, 0x7f)}
KANA = {chr(c) for c in range(0x3040, 0x3100)}
MARKS = set('　、。・「」『』（）〔〕［］【】〜～ー—–―…‥：；！？％＋－＝／＼＆＃＊＠→←↑↓↔×÷±°′″№®©™•·●○◎■□▲△▼▽◆◇★☆※§¶▶⏸‘’“”€£¥²³½éüöäçñ')


def chars(names):
    out = set()
    for n in names:
        t = (B / n).read_text(encoding='utf-8')
        out |= set(json.dumps(json.loads(t), ensure_ascii=False) if n.endswith('.json') else t)
    return out


ui = chars([p.name for p in B.iterdir() if p.suffix in ('.js', '.html', '.json')] + [f'data/{n}.json' for n in ('map', 'sample', 'ranges', 'detections') if (B / f'data/{n}.json').exists()]) | ASCII | KANA | MARKS
JOBS = [
    # 「…」は下に寄らないゴシックの字形を使うので、ここでは外す
    ('code-500', 'm-plus-1-code/500Medium/MPLUS1Code_500Medium.ttf', ui - {'…'}),
    ('code-700', 'm-plus-1-code/700Bold/MPLUS1Code_700Bold.ttf', ui - {'…'}),
    ('gothic-400', 'zen-kaku-gothic-new/400Regular/ZenKakuGothicNew_400Regular.ttf', ui),
    ('gothic-700', 'zen-kaku-gothic-new/700Bold/ZenKakuGothicNew_700Bold.ttf', ui),
    ('mincho-800', 'shippori-mincho-b1/800ExtraBold/ShipporiMinchoB1_800ExtraBold.ttf', set('東京走査一致要確認保留地下街持ち主不明報告年月日0123456789–—、。…') | KANA),
    ('mono-500', 'martian-mono/500Medium/MartianMono_500Medium.ttf', ASCII | set('–—…·×±°')),
    ('mono-700', 'martian-mono/700Bold/MartianMono_700Bold.ttf', ASCII | set('–—…·×±°')),
]
(B / 'fonts').mkdir(exist_ok=True)
for name, src, cs in JOBS:
    o = subset.Options(flavor='woff2', layout_features=['*'], hinting=False, desubroutinize=True, name_IDs=['*'], notdef_outline=True, drop_tables=['DSIG'])
    f = subset.load_font(str(SRC / src), o)
    s = subset.Subsetter(o)
    s.populate(unicodes=[ord(c) for c in cs if ord(c) >= 0x20])
    s.subset(f)
    out = B / 'fonts' / f'{name}.woff2'
    subset.save_font(f, str(out), o)
    cmap = f.getBestCmap()
    miss = sorted(c for c in cs if ord(c) >= 0x21 and ord(c) not in cmap)
    print(f'{out.name}: {out.stat().st_size // 1024} KB, {len(cmap)} 文字', '／足りない文字: ' + ''.join(miss) if miss else '')
