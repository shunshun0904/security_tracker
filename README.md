# インシデント相関マップ

セキュリティ事件のニュース記事を貼り付けると、Claude が事件の種類と攻撃の段階を読み取り、国内外の過去の主要事件と比べた位置づけを図で示すページです。セキュリティの専門家でなくても、「どういう系統の事件か」「過去のどの事件と似ているか」がわかることを目指しています。

claude.ai のアーティファクトとして公開しています（公開直後は作成者だけが開けます）。
https://claude.ai/artifact/P2KQxW6tam1XH35VMbdGhD

## できること

- **記事の解析**：記事の本文（またはスクリーンショット）を貼り付けると、Claude が種類・侵入経路・攻撃者・攻撃の段階・被害の規模を整理し、用語の解説や教訓も添えます。結果はページに保存され、収録事例と同じ図に加わります。
- **攻撃の段階**：MITRE ATT&CK の戦術を8段階にまとめた流れ図。その事件で報じられた段階と、同じ種類の事例で各段階が報告された割合を並べます。
- **系統マップ**：9つの系統と16の種類に分けた地図の中で、事件の位置を示します。IPA「情報セキュリティ10大脅威 2026（組織）」の順位も添えています。
- **共通点でつながる事例**：攻撃者・種類・侵入経路・業種・製品が共通する事例を線で結び、似ている順に並べます。
- **時系列と規模**：発生時期を系統別に並べた図と、影響人数・停止日数・被害額（円換算）の対数目盛りでの比較。
- **事件一覧**：キーワード・系統・出どころで絞り込み、並べ替えできる表。

## ファイル

| ファイル | 内容 |
|---|---|
| `index.html` | ページ本体（構成・CSS・固定の解説文） |
| `app.js` | 分類体系、類似度の計算、図の描画、Claude による解析、保存 |
| `incidents.json` | 収録事例（1行に1件の JSON 配列） |
| `tools/check_incidents.py` | 収録事例が分類体系に合っているかを検査するスクリプト |

## 収録事例の方針

- 2017〜2026年の国内33件・海外41件（計74件）。公式発表や報道で事実を確かめられた事件だけを収録し、各事件に出典URLを付けています。
- 確かめられなかった人数・金額・攻撃者名などは空欄（`null`）にしています。各事件の `verification_note` に、確認できた範囲と確認できなかった点を記録しています。ページでは「出典で確認した内容」として読めます。
- 2026年の17件（2026年12月6日発生分まで）は、集めた後に別の検索で事件ごとに裏付けを取り直し、確かめられなかった細部は削っています。報道が食い違う点や、会社が公表していない点（例：LGエナジーソリューションの攻撃の種類）は `verification_note` に書いています。
- 収録にない新しい事件は、記事を解析するとページに加わります。
- 収録事例は主要な事件を選んだもので、発生件数の統計ではありません。

## 分類の枠組み

- 攻撃の段階：MITRE ATT&CK Enterprise の戦術（v19、2026年4月。Defense Evasion が Stealth と Defense Impairment に分かれた後の15戦術）を8段階にまとめています。「恐喝・悪用」は ATT&CK の範囲外です。
- 種類と系統：IPA「情報セキュリティ10大脅威 2026（組織）」の項目と対応づけています。

## 制約

- ページは外部サイトを読み込めないため、URL だけでは解析できません。本文をコピーするか、スクリーンショットを使います。
- 解析には閲覧者自身の Claude の利用枠が使われます。解析結果は誤りを含むことがあります。
- 解析結果（記事の本文は含みません）はページの保存領域に保存され、ページを開ける人にも表示されます。

## 事例を追加・修正するとき

1. `incidents.json` に1行1件で追加・修正します（項目は既存の事例と同じ形）。
2. `python3 tools/check_incidents.py incidents.json` で検査します。
3. アーティファクトを公開し直します。

# 東京走査

実在の東京23区を3Dで走査し、「攻撃に使われた」と報告されたIPのうち、都内に割り当てられたものを知らせるページです（`tokyo/`）。約70秒の映像でAIが報告し、そのあとは街を自由に動かしながら、IPを1件ずつ調べられます。

## できること

- **公開リストの一覧**：公開されている攻撃報告のリストから都内のIPを取り出し、確認したほうがよい順に並べます。最初に調べるものを「まず見るもの」にまとめ、種類・場所・事業者でも絞り込めます。
- **あなたのログの照合**：手元の検知ログ（CSV・TSV・JSON・sshd・Webサーバーのアクセスログ）を選ぶと、公開リストとの一致、総当たり、失敗が続いたあとのログイン成功などを探します。計算はブラウザの中だけで行い、ログはどこにも送らず、保存もしません。
- **AIの声**：報告と、ログを照合した結果を読み上げます。
- **画質の自動調整**：3Dの細かさは、開いた端末の速さに合わせて決まります。GPUのない仮想デスクトップでは3Dを粗くし、文字の読みやすさと操作の速さを優先します。

## 決めていること

- 一覧にあるIPには接続しません。名前引きや、開いている入口の調査もしません。公開されたリストを読むだけです。
- 載っているIPは「攻撃に使われたと報告されたもの」で、攻撃した人とは限りません。
- 所在地は、回線の割り当てからの推定です。都内に割り当てられたIPの約9割は事業者の代表地点に登録されていて、区まで絞れません。その分は区を「不明」とし、街の上ではなく海の上に、事業者ごとに並べます。持ち主や建物は分かりません。
- 実在のIPの一覧（`detections.json`、`listed.json`）は、このリポジトリに入れません。ない場合、ページは説明用のIPだけで作った見本（`sample.json`）を表示します。

| 段階 | 条件 |
|---|---|
| 要確認 | 3つ以上の組織のリストに載っている。2つの組織のリストに載っていて、リストの取得前24時間以内に観測された。または、マルウェアの指令サーバーとして載っている |
| 注意 | 2つの組織のリストに載っているが、24時間以内の観測は見当たらない。または、1つの組織のリストで、2種類以上の攻撃か、長期間の大量攻撃が記録されている |
| 保留 | 1つの組織のリストに、1種類だけ載っている |

## 動かし方

```bash
python3 -m http.server 8000 --directory tokyo
```

`http://localhost:8000/` を開きます（three.js を jsDelivr から読み込みます）。

都内のIPを取り直すときは、npm の `@ip-location-db/dbip-city-mmdb` と `@ip-location-db/asn-mmdb` の中身を `GEO` に置いて実行します。結果は `tokyo/data/` に書き出されます。

```bash
python tools/collect_detections.py find --lists LISTS --geo GEO --fetch
```

## ファイル

| ファイル | 内容 |
|---|---|
| `tokyo/index.html` `style.css` `main.js` | ページの構成と進行 |
| `tokyo/film.js` `script.json` `words.js` | 映像（126 BPM・148拍に合わせた場面、台詞、台詞に入れる数字） |
| `tokyo/monitor.js` | 映像のあとの、街を見て回る画面 |
| `tokyo/logs.js` | ログの読み取りと判定 |
| `tokyo/stage.js` `scene.js` `city.js` `sets.js` `intel.js` | 3Dの街、地下街、IPの輪の描画（three.js） |
| `tokyo/data/` | 建物・地下街・鉄道・道路・標高を詰め直したデータと、見本のIP |
| `tools/tokyo_buildings.py` `tokyo_map.py` `pack_tokyo.py` | 街のデータを作る |
| `tools/collect_detections.py` | 公開リストを読み、都内のIPを取り出す |
| `tools/make_voice.py` `make_sound.py` | AIの声、音楽と効果音を作る（音の出力 `tokyo/audio/` はリポジトリに入れない） |
| `tools/render_film.mjs` | 映像をMP4に書き出す（IPの末尾は伏せる） |
| `tools/build_fonts.py` | 使う文字だけのフォントを作る |
| `tools/test_logs.mjs` `test_collect_detections.py` | テスト |

```bash
node --test tools/test_logs.mjs
```

```bash
pip install maxminddb pyproj
```

```bash
python -m unittest tools/test_collect_detections.py
```

## 出典

- 建物・地下街：3D都市モデル [PLATEAU](https://www.mlit.go.jp/plateau/)（国土交通省）を加工して作成
- 鉄道・駅別乗降客数・行政区域：[国土数値情報](https://nlftp.mlit.go.jp/ksj/)（国土交通省）を加工して作成
- 道路・水面・標高：[地理院タイル](https://maps.gsi.go.jp/development/ichiran.html)（ベクトルタイル、標高タイル（基盤地図情報数値標高モデル））を加工して作成
- IPの所在地と回線の事業者：[IP Geolocation by DB-IP](https://db-ip.com)、[RouteViews](https://www.routeviews.org/)、[NRO](https://www.nro.net/)（いずれも CC BY 4.0）
- 攻撃の報告：[blocklist.de](https://www.blocklist.de/)、[DataPlane.org](https://dataplane.org/)（非商用の利用に限られ、許可のない再配布はできない）、[CINS Army](https://cinsscore.com/)、[Feodo Tracker](https://feodotracker.abuse.ch/)（CC0）
- フォント：M PLUS 1 Code、Zen Kaku Gothic New、Shippori Mincho B1、Martian Mono（SIL Open Font License 1.1、`tokyo/fonts/OFL.txt`）
- 声：Qwen3-TTS で合成した架空の声。実在の人の声ではありません
