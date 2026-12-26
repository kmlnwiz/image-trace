# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## プロジェクト概要

Motion Lab — ブラウザだけで動画（WebM）と静止画（PNG）素材を作る25種類のツール集。ビルドシステム・パッケージ管理・テスト・依存パッケージは一切なし。素の HTML / CSS / JavaScript（`"use strict"` + IIFE またはトップレベル定数）を Canvas 2D で描画している（Solid Kanji・Dice Type・Twist Cube の立体だけは WebGL で描いてから 2D canvas へ転写する）。

## 実行

`index.html` をブラウザで直接開く。ビルド・インストール手順は存在しない。ただし `kanji-data.js` などが CDN から漢字データを `fetch` するため、`file://` で CORS が問題になる場合は静的サーバー経由で開く：

```bash
python -m http.server 8000   # → http://localhost:8000/index.html
```

例外は保守用の `scripts/make-previews.js`（Node + Playwright）だけで、サイト本体は `previews/` の生成物しか使わない。ツールの見た目を変えたら撮り直すこと。

テスト・リンタ・フォーマッタは未導入。検証はブラウザでの目視確認と DevTools コンソールで行う。

## 全体構成

1ツール = `<name>.html` + `<name>.js`（+ 専用 CSS があるものも）の平置き。共有レイヤー：

| ファイル | 役割 |
| --- | --- |
| `motion-toolkit.js` | `window.MotionToolkit`。`clamp` / `lerp` / `ease` / `graphemes` / `seededRandom` / `containRect` / `outputDimensions` / `resizeOutputCanvas` / `paintBackground` / `takePng` / `roundedRectPath` / `formatTime` / `parseTime`、および**再生・書き出しエンジン `createPlayer`** |
| `motion-storage.js` | `MotionStorage.read/write/restoreControl`。localStorage の安全な読み書きと、min/max・option 検証つきのコントロール復元。`capture(save)` は書き込まずに保存内容だけを取り出す |
| `motion-history.js` | `MotionHistory.register({ save, restore, isBusy })`。元に戻す・やり直す。`tool-ui.js` がヘッダーへボタンを置く |
| `tool-nav.js` | `window.MotionTools`。全ツールのカタログと、ヘッダー右側の共通ツールスイッチャー（`mountToolNav`） |
| `motion-fonts.js` | `MotionFonts.createFontStore(assetKey)` / `registerFontFile`。ローカルフォントの IndexedDB 保存と `FontFace` 登録 |
| `motion-order.js` | `MotionOrder.createOrderPicker`。「指定」順モードのピッカーと順位付け。項目に `draw()` を渡すと番号の代わりに図を出す（パーツは図で選ばせる。Slice Motion だけは断片が60個を超えると番号に切り替える） |
| `motion-pattern.js` | `window.MotionPattern`。背景系5ツールと 立体系3ツールが使う。**ループ安全な位相 `loopPhase`**・波形 `wave01` / `frac`、色ヘルパー `hexToRgb` / `mixHex` / `rgbCss` / `paletteAt` / `paletteTable` / `readPalette` / `syncPaletteRows`、格子の空間座標 `gridField`、図形を立体的に見せる `paintEmboss`、粒状ノイズ `paintGrain`、立体のまわりの黒い光彩 `drawWithGlow` |
| `solid-mesh.js` | `window.SolidMesh`。Dice Type と Twist Cube が使う平らな面の立体。正多面体の生成、展開図の木と開閉、面のアトラス描画、WebGL2 の描画、面を選ぶ展開図 `renderNet` |
| `motion-finish.js` | `MotionFinish.createFinish`。「仕上げの動き」欄の部品（`#finish*`）と、動画の時刻 → 描画内容の時刻の変換。回転を止める `brakeTime` / `brakeDistance` / `brake` |
| `motion-controls.js` | スライダーの値表示を数値入力へ置き換え（`upgradeNumericFields`）、`.color-control` の hex 表示を自動同期（`syncColorOutputs`） |
| `motion-popout.js` | ヘッダーの「別ウィンドウ」ボタン。プレビュー canvas（`#previewCanvas` / `#kanjiCanvas` / `#dialCanvas` / `#reelCanvas`）を別ウィンドウへ contain 描画し、余白は `#backgroundColor`（無ければ canvas 左上の色）で埋める。操作は元ページの `#playButton` / `#restartButton` / `#timeline` をクリック・`input` 発火で動かすだけなので、ツール側の対応は不要。別ウィンドウが表示中は元ページの `requestAnimationFrame` を別ウィンドウ側で回す（全画面で元ページが隠れても再生が止まらないように） |
| `tool-ui.js` | 名前付きプリセットの保存・読込・削除、セクション単位の初期化、`tool-shell-compact` レイアウトの右パネル組み立て |
| `tool-ui.css` | 共通の画面部品（ヘッダー・ツールスイッチャー・セクション・トランスポート・シークバー・数値入力・順番ピッカー・出力欄） |

`kanji-strokes.js`（`window.KanjiStrokes`）は Stroke Assemble と Radical Highlight が共有する画の処理：形の比較 `rasterCells`、パーツ分け `partGroups(strokes, 個数)`、画を選ぶ一覧 `renderStrokeGrid`、字の中で一部の画だけ色をつけた図 `strokeDrawing`（この2つは Kanji Writer と Random Kanji も使う）。

`kanji-data.js` は漢字系ツール用の Hanzi Writer Japanese Data 取得・localStorage キャッシュ（最大24文字）。

読み込み順は固定：`motion-storage.js` → `motion-history.js` → `tool-nav.js` → `motion-toolkit.js` → `motion-finish.js`（動画ツールのみ）→（必要なら `motion-fonts.js` / `motion-order.js` / `motion-pattern.js` / `kanji-data.js` → `kanji-strokes.js`）→ `<tool>.js` → `motion-controls.js` → `motion-popout.js` → `tool-ui.js`。**`motion-controls.js` はツール本体の後、`tool-ui.js` は必ず最後。**

### createPlayer の契約

`MotionToolkit.createPlayer({ canvas, getDuration, isReady, render, onUpdate, onControlChange, getFileBase, finish, onLoop, onReplay })` は、**HTML 内の固定 ID を `document.querySelector` で直接拾う**。新規ツールの HTML は既存ツールの `.transport` / `.export-section` マークアップをそのまま流用すること。要求される ID：

`#playButton` `#restartButton` `#timeline` `#currentTime` `#totalTime` `#previewSpeed` `#imageTime` `#imageTimeValue` `#imageExportButton` `#exportButton` `#exportProgress` `#exportProgressBar` `#toast` `#outputSize`

`#playButton` の中身は空にする。絵は `tool-ui.css` が描き、再生中かどうかは `MotionToolkit.setPlayButton(button, playing)` が付ける `data-playing` 属性で切り替わる（別ウィンドウもこの属性を読む）。

`#currentTime` は `<output>` ではなく `<input class="time-input">` にする（`分:秒` か秒数を打つとその位置へシークする）。`#timeline` はドラッグ中 `state.isScrubbing` が立ち、再生位置による書き換えが止まる。再生中に掴んだ場合は離した時点で再生を再開する。

ツール側が実装するのは `render(playhead)` のみ（`playhead` は 0〜1 の正規化値）。書き出しは後述の `renderWebm` に委譲する。**描画は playhead から完全に決定的でなければならない**（フレーム間で乱数を引かない。ランダム性は `seededRandom(state.seed)` で固定する）。

### 途中と仕上げ（motion-finish.js）

動画ツールの時間設定は「途中の動き」と「仕上げの動き」の2セクションに分け、隣どうしに置く。仕上げは `#finishOn` でオン／オフする。守ることは3つ：

1. **途中は仕上げの設定に左右されない。** `finishOn` や仕上げ側の値で、途中の絵や長さを変えないこと（減速・整列・着地はすべて仕上げに入ってから）。
2. **全長は 途中 + `#finishLength` ちょうど。** 仕上げの動きが収まらなければ全ツールで自動的に速まる。
3. **オフなら途中だけ。** 状態が変わらない動き（回転など）は継ぎ目のないループになり、プレビューもくり返す。状態が変わるものは途中の終わりで止まる。

ツールの `render` は自分の内容の秒数だけで描き、`createFinish` が `contentAt(動画の秒数)` で変換する。内容の渡し方は3つ：

- `getPieces()` → `{ ranks, interval, moveTime }`：1つずつそろうもの。描画側の開始時刻は `interval * rank` ではなく **`finish.delay(rank)`** を使う（「残りを一度に」がここで効く）。`updateLabels` の先頭で `finish.update()` を呼んで順位を測り直す
- `getLoop()` → `{ length, landing?, period?, framed? }`：背景系などのループ。`render` の最後で `finish.paint(context, 内容の秒数)` を呼ぶと「色で消える」が効く。止まってよい場所が決まっているなら、途中の終わりからそこまでの秒数を `landing`、その周期を `period` で渡す。`MotionPattern.loopPhase` を使うツールは `framed: true`（1コマ分の補正を二重にかけないため）
- ループの回数は `#loopCount`（`#loopCountControl` の中、長さのスライダーの次）。`getLoop()` か `loops: true` のツールに置くと、`createFinish` が1周ぶんの内容を回数だけくり返す。ツール側の計算は要らない。ループでない設定のときは自動で隠れる
- `getPlan()` → `{ end, finishStart?, continues?, loops?, idle? }`：それ以外。`finishStart` を省くと `#finishAt` の割合で決まる。`loops: true` は途中がループになるもの、`idle: true` は仕上げでやることが無いもの

`#finishAt`（途中で進める割合、既定100）は途中のセクションに置く。100%なら仕上げは静止だけになり、`#finishRest`（そろい方・速さ）は隠れる。仕上げの中身は `#finishBody` で包む。

一定速度の回転から止める計算は `MotionFinish.brakeTime(周期)` → `brakeDistance(次に止まれる所まで, 周期, 時間)` → `brake(経過, 距離, 時間)` を使う（Dice Type / Text Reel / Flip Panels）。どれも「一定速度で何秒ぶん進むか」が単位で、元の速さのまま減速に入る。途中は必ず整数回まわすこと。

動画の全長は `finish.total()`。`createPlayer` には `finish` と `getDuration`（内容の長さ。ふつうは `finish.end`）を渡し、ループ再生するかは `finish.isLoop()` をプレイヤーが見る。このとき `state.position` が動画の位置、`state.playhead` は内容の位置（読み取り専用。動かすのは `player.seek(秒)`）。動画ツールはすべて `createPlayer` を使う（独自の再生・書き出しは作らない）。`onLoop` はループの継ぎ目、`onReplay` は最後まで再生した後の再生し直しで呼ばれる（Random Kanji の「くり返すたびにシャッフル」が使う）。

設定は `saveSettings` に `finish: finish.values()`、`restoreSettings` に `finish.restore(settings, 旧全体時間)` を足す。`finishOn` の無い古い設定は `restoreWithoutSwitch` が読み替える。意味を変えたコントロールには `data-retimed` を付けると、古いプリセットの値が読み替え後の値を上書きしない。

### 動画書き出し（renderWebm）

`MotionToolkit.renderWebm({ canvas, totalFrames, render, onProgress, videoBitsPerSecond, format })` が全ツール共通の書き出しエンジンで、`Promise<Blob>` を返す。`format` は `"webm"` / `"mp4"` / `"png"`（`MotionToolkit.exportFormat()` の既定は `"mp4"`）。ツールからは直接呼ばず、`createPlayer` が呼ぶ。`signal`（`AbortSignal`）で中止できる。ダウンロードは `MotionToolkit.downloadBlob(blob, fileName)`。

第一経路は **WebCodecs の `VideoEncoder` + 自前のマルチプレクサ**。WebM は VP9 → VP8 で `buildWebmBlob`（EBML を手書き）、MP4 は H.264（high → main → baseline、`avc: { format: "avc" }`）で `buildMp4Blob`（ISO BMFF を手書き、`moov` を `mdat` の前に置く）。エンコーダが返す `metadata.decoderConfig.description` がそのまま `avcC` になる。**MP4 を選んでも H.264 が使えない環境では WebM へ自動フォールバックし、返る Blob の `type` で実際の形式が分かる。**

出力形式は `#outputFormat`（`<select>`、値は `webm` / `mp4` / `png`、既定は `mp4`）で選ぶ。ツール固有の設定ではなく `motion-lab:export-format:v1` に全ツール共通で保存するので、各ツールの `saveSettings` へ足す必要はない。`MotionToolkit.exportFormat()` が選択値または保存値を返す。`png` は `renderPngSequence` が1コマずつPNGにし、無圧縮のZIP（`createZip`、手書き）へまとめる。各フレームのタイムスタンプは経過時間ではなく**フレーム番号**（`round(duration × 60)` 枚）から決まるので、1 枚の描画が 1/60 秒を超えても尺が伸びず、コマ落ちもしない — 遅い分だけ書き出し時間が延びるだけになる。キーフレームは 1 秒ごとで、クラスタもそこで切って Cues を張る。フレーム間の待ちは `setTimeout` ではなく `MessageChannel`（非表示タブでも 1 秒クランプを受けない）。

`VideoEncoder` が無い環境では `canvas.captureStream(0)` + `requestFrame()` + `MediaRecorder` の旧経路に自動フォールバックする（さらに `requestFrame` 非対応なら `captureStream(60)` の自動サンプリング）。旧経路は `MediaRecorder` が実時間でタイムスタンプを打つため、描画が重いとカクつく点に注意。

### 背景の塗りと透過PNG

キャンバスの背景は必ず `MotionToolkit.paintBackground(context, 色)` で塗る（自分で `fillRect` しない）。「PNGの背景を透明にする」（`#transparentPng`、全ツール共通で保存）がオンのPNG書き出し中だけ、塗らずに消す。書き出し中かどうかは `MotionToolkit.hidesBackground()` で分かる。背景を別のキャンバスへ焼き込むツール（Pencil Hatch）は、これが変わったら焼き直すこと。輪郭や画素の解析に使う内部のキャンバスは対象外。

### 元に戻す・やり直す（motion-history.js）

履歴の1件は `saveSettings` が書く内容そのもの（`MotionStorage.capture` で取り出す）。戻すときはその文字列を localStorage へ書いて `restore()` を呼ぶ。新規ツールは末尾で `MotionHistory.register({ save: saveSettings, restore })` を呼び、`restore` には「設定を読み、派生データを作り直し、描き直す」までを入れる。**絵を決める値（seed や並び）は必ず `saveSettings` に含めること。**含まれないものは戻らない。別のコントロールの値で上限が変わる入力は、上限を先に直してから復元する（Memory Flip の `syncDummyLimit`）。`restore` 後に `motion-lab:restored` が飛び、`motion-controls.js` が数値欄と hex 表示を直す。

### 背景系ツールとシームレスループ

Grid Pulse / Color Grid / Gradient Loop / Stripe Drift / Noise Plasma の5本は、素材を一切読み込まず `render(playhead)` だけで絵を作る。共通の約束は3つ：

1. **時間項は必ず playhead の周期関数にする。** 位相は `MotionPattern.loopPhase(playhead, duration)` を通す。書き出しは `playhead` を 0〜1 の**両端含みで**歩くため、素直に周期関数を書くと先頭フレームが末尾にもう一度出る。`loopPhase` は 1 フレーム分だけ位相を縮めて、末尾がループ点の 1 コマ手前で終わるようにしている。
2. **周回数は整数スライダーにする。** `phase * cycles` が1ループでちょうど整数回進むので継ぎ目が消える。非整数を許すと必ず飛ぶ。
3. **模様が動くツールは、色の並びが一巡する距離だけ動かす。** Stripe Drift の `colorSpan()` がその例で、交互配色なら色数ぶん、グラデ配色なら本数ぶんの縞を1ループで送る。1本ぶんだけ送ると位置は合っても色がずれる。

図形の立体感（エンボス）は `MotionPattern.paintEmboss(context, options, paint, insetPaint)` に任せる。`paint()` が図形そのもの、`insetPaint(depth)` が **depth ぶん内側に縮めた同じ図形**（線なら `lineWidth - depth * 2`）で、縮めた図形を同じ距離だけ光の方へずらすので、光と影は必ず輪郭の内側に収まる。`insetPaint` を渡さないと素通しで `paint()` だけになる。`options.base` には図形の実際の色を渡す（3回とも不透明に塗るので、半透明の重ねでにごらない）。

ランダム性は `state.seed` と `MotionToolkit.seededRandom` に固定し、ヘッダーのボタンで seed を振り直す。粒状ノイズ（`paintGrain`）はフレームごとに引き直さず、seed 由来の固定タイルを重ねる。

Noise Plasma だけは画素単位で計算するため、`canvas.width / 粗さ` の縮小バッファへ `ImageData` を書いてから拡大している。色は `paletteTable` の256段 LUT を引く（ループ内で hex を解析しない）。

### Solid Kanji の立体描画

`solid-glyph.js` が形状と WebGL、`solid-kanji.js` がカメラと UI を持つ。文字を大きく描画 → マーチングスクエアで輪郭を抽出 → 間引き → 輪郭に沿って側面の壁を立てる。表面は三角形分割せず、ステンシルバッファの偶奇塗り（扇形の三角形で反転）で穴を抜く。輪郭抽出は形が変わる操作（`refreshShape`）のときだけ走らせ、毎フレームは回転行列だけを変える。影はシャドウマップ方式で、光源から見た奥行きを先に描いてから側面を塗る（床は描かない）。カメラは `cameraAt(playhead)` が決め、回転量は最高点でちょうど 0 になるので、必ず読める向きで止まる。

### Dice Type / Twist Cube の立体

`solid-mesh.js` は頂点の一覧だけから面を見つける（3頂点を通り、残りがすべて片側に来る平面）。展開は `netTree` が決めた蝶番の木を根（正面の面）からたどり、親の位置に「共有する辺のまわりの回転」を重ねる。面の絵は2D canvasのアトラスに描き、内容が変わったときだけ `version` を上げてテクスチャを送り直す。面ごとの色・文字・正面は隠し入力 `#faceSettings` に JSON で持つので、プリセットと初期化がそのまま効く。選択中の面を映すだけの入力には `data-view-only` を付け、プリセットの対象から外す。

Dice Type の文字の向きは `textAngles` が `state.seed` から決める（正面だけは回さない）。Twist Cube のみぞはブロックの間だけに作る（`grooveShape`）。同じブロックの面どうしは立方体の角でつなげ、みぞの壁だけを斜めに立てる。となりのブロックと接する面は沈めない（沈めると向こう側が透ける）。

Twist Cube は完成状態から seed で崩した途中経過を `state.stages` に全部残し、動画はそれを後ろから再生する。解法は計算しない。

立体系ツールは `MotionPattern.drawWithGlow` で転写し、「黒い光彩」（`#glow`、既定30%）を付ける。

### Transition の覆う領域

`transition.js` の `regionPath(settings, width, height, progress)` が「0で空、1で全面」になる領域を `Path2D` で返す。覆う色も、抜けて現れる次の場面も、この同じ領域で切り抜いて描くので、覆い方を足すときは `KINDS` と `regionPath` に1つ書くだけでよい（一覧の絵も同じ関数が描く）。途中の値が1の直前でも画面を覆い切る大きさにすること。

### Stroke Assemble のまとまりと配置

動く単位は画ではなく `state.pieces`（`{ strokes, center }`）で、`placements`・順位・順番ピッカーの ID もすべて pieces の添字。`grouping`（1画ずつ / 画数ごと / パーツごと / 手動）が変わったら `rebuildPieces()`、配置だけなら `rebuildPlacement()` を呼ぶ。重なり判定は外接矩形ではなく、画の形を `CELL_SIZE` の粗いビットマップへ描いて行う。置けなければ全体を 0.9 倍ずつ縮め、最後は格子配置に落ちるので、開始時の配置は必ず重ならない。日本語版の画データに部首情報は無いので、`kanji-strokes.js` の `partGroups` は字形のすき間・接触・書き順から切れ目を探す。

### 設定欄の余白と見た目

設定欄の余白・文字サイズ・行の高さは `tool-ui.css` の「settings panel layout」だけで決める。各セクションは縦の flex で、部品の間隔は `--ui-gap` の1つ（説明文・スライダー・連続する色やボタンだけは負の margin で寄せる）。**ツール専用 CSS や `style` 属性でセクション直下の部品に外側の margin を付けないこと。** まとめて表示を切り替える `<div>` はクラスを付けず ID だけにすると `display: contents` になり、間隔が崩れない。表示の切り替えは `hidden` 属性を使う。寸法は `--ui-row-height` / `--ui-text` / `--ui-note` で、タッチ端末ではこの変数だけが大きくなる。

文字は太字が基本（`.tool-page` の `font-weight: 700` を継承させ、`400` を書かない）。強弱は色と大きさでつける。canvas の文字は `800`。

用語も統一する：時間の欄は「途中の動き」と「仕上げの動き」に分けて「全体時間」は置かない、イージングは「緩急」、緩急の選択肢は「一定」「なめらか」「ゆっくり開始」「ゆっくり停止」「少し弾む」、動く順は「順番」、開始の時間差は「動き出す間隔」、引き直しは「〜をシャッフル」、色と書体の欄は「見た目」、背景の色は「背景」。出力欄は「サイズ」「形式」「画像の時刻」、PNG、動画の順。

画面の文字は最小限にする。値の横は単位だけ（フレーム換算や残り個数を足さない）、セクション見出しの右は上限のある入力の「今 / 上限」やボタンだけ、プレビュー右上は進み具合だけ（設定の繰り返しは書かない）。説明文は、見ただけでは分からない操作・入力の上限・データの出典に限り、欄の下に置かず、ラベルの文字を囲む要素（`<span>` / `<h2>` など）の `data-help="..."` に短く1文で書く。`motion-controls.js` の `mountHelp` が「?」とツールチップを付ける。常に見せるのは `#finishSummary` のような状態表示と出典だけ。

### レスポンシブとタッチ

幅 901〜1250px（iPad横画面）では `tool-ui.css` が左右のサイドバーを右1列に重ね、`tool-ui.js` の `buildSidebarTabs` が作るタブで片方だけ表示する。プレビューと `.transport` は常に画面内に固定し、ページ全体はスクロールさせない。タッチ向けの寸法は `@media (pointer: coarse)` にまとめてあり、入力欄は iPadOS の自動ズームを避けるため 16px 以上を保つこと。

### 設定の永続化（2層）

1. **ツール自身**: 各 `<tool>.js` の先頭で `MOTION-LAB:<tool>-settings:vN` キーを定義し、`saveSettings()` / `restoreSettings()` を持つ。`restoreSettings` は `MotionStorage.restoreControl` を使う（不正値を弾くため直接 `.value =` しない）。値を変えるコントロールには `saveSettings` を繋ぐ（`createPlayer` の `onControlChange` 経由でもよい）。
2. **プリセット**: `tool-ui.js` が `<body data-tool-key="...">` を見て `settingsKeys` テーブルから設定キーを引き、`localStorage` の設定文字列と全コントロール値のスナップショットを**名前付きで何件でも**保存する（キーは `motion-lab:presets:<page>:v2`、旧 v1 の3枠は初回に移行）。読込と全体初期化は `location.reload()` して sessionStorage 経由で復元する。セクション単位の初期化はリロードせず、そのセクションのコントロールを HTML の `defaultValue` / `defaultChecked` / `defaultSelected` へ戻して `input` と `change` を投げる。

**新規ツールを追加したら `tool-ui.js` の `settingsKeys` にエントリを足すこと。** これを忘れるとプリセット UI がそのページで一切表示されない（`settingsKey` が undefined で早期 return する）。設定キーのスキーマを壊す変更をしたときは `:v1` → `:v2` のようにバージョンを上げる。

ローカルフォント対応ツール（Dial Type / Text Reel / Flip Panels / Word Conveyor / Panel Reveal / Polyomino Type / Slide Puzzle / Memory Flip / Solid Kanji）は、フォントバイナリだけ IndexedDB へ保存する。各ツールは `MotionFonts.createFontStore(FONT_ASSET_KEY)` で `{ read, write, remove }` を作り、`MotionFonts.registerFontFile(buffer, prefix)` で `FontFace` を登録する。外部送信はしない。

### 出力サイズ

`#outputSize` の `change` で `MotionToolkit.resizeOutputCanvas(canvas, value, dimensionsLabel)` を呼び、canvas の実ピクセルと `aspect-ratio` を張り替えてから `player.reset()` → `render()` する。値は `"1600x1000"` 形式か正方形の数値（漢字系の `400` / `800`）。**canvas サイズは固定定数ではなく `canvas.width/height` から読むこと。**

## ファイル名とツール名の対応（一致しないもの）

- `outline.html` → `app.js`（Outline Motion。輪郭抽出ロジックだけ `outline-trace.js` に分離）
- `reverse-kanji.html` / `reverse-kanji.js` → 「Kanji Writer」
- `text-dial.*` → 「Dial Type」、`polyomino-motion.*` → 「Polyomino Type」
- `slide-puzzle.*` → 「Slide Puzzle」、`memory-flip.*` → 「Memory Flip」（この2つはファイル名とツール名が一致する）
- 背景系5本（`grid-pulse.*` / `color-grid.*` / `gradient-loop.*` / `stripe-drift.*` / `noise-plasma.*`）もファイル名とツール名が一致する

CSS は `studio-tools.css`（Slice / Flip / Stroke Assemble / Radical / Slide Puzzle / Pencil Hatch / Solid Kanji / Dice Type / Twist Cube / Transition）、`typography-tools.css`（Word Conveyor / Panel Reveal / Memory Flip、`studio-tools.css` を `@import` している）、`background-tools.css`（背景系5ツール、同じく `studio-tools.css` を `@import`）を共有し、残りはツール専用。`text-reel.html` は `text-dial.css` も読む。ツールごとのアクセントは `body.<tool>` の `--tool-accent` / `--tool-accent-soft` で定義する。

## 新しいツールを足すときのチェックリスト

1. `<tool>.html` + `<tool>.js` を既存ツールのマークアップから起こす（`.transport` と `.export-section` はそのまま流用）。
2. `tool-ui.js` の `settingsKeys` にエントリを足す。**忘れるとそのページでプリセット UI が一切出ない。**
3. `tool-nav.js` の `TOOLS` に追加する。忘れると全ページの切替メニューに出てこない。
4. `index.html` の該当カテゴリへカードを足し（並びは HTML の順のまま。既存カードの `<picture>` を写してファイル名だけ変える）、`node scripts/make-previews.js <name>` で `previews/<name>.webp` と `-still.webp` を作る。スクリプトは既定設定のページを開いて `#timeline` を動かし canvas を写すだけなので、新規ツールも追加設定なしで撮れる。見せ場を調整したいときだけ `SCENES` に書く。手描きのプレビュー用 CSS は作らない。文字は環境によらず Noto Sans CJK JP Black で撮る（初回だけ自動取得。`PREVIEW_FONT` で別のフォントファイルも指定できる）。
5. スクリプトの読み込み順を守る（`motion-controls.js` はツール本体の後、`motion-popout.js` はその後、`tool-ui.js` は最後）。
6. 値表示の `<output>` は、対応するスライダーと同じ `<label for="...">` の中に置く。`motion-controls.js` は `#<id>Value` か `label[for=<id>] output` を探し、そこへ数値入力を差し込む。
7. 「途中の動き」と「仕上げの動き」のセクションを作り、`createFinish` をつなぐ（`finish-section` クラスが無いと右タブの名前が「調整・出力」になる）。尺のスライダーは `max="90"`、`#finishLength` の既定は `5`（つなぎ素材の Transition は `1`。背景系と Word Conveyor は `#finishOn` をオフにしておく）、背景色の既定は `#FFFFFF`（Memory Flip だけは意図して緑 `#005C4B`）、角丸の既定は `0`。
8. 背景は `MotionToolkit.paintBackground` で塗り、末尾で `MotionHistory.register` を呼ぶ。
9. `README.md` に節を足す。

## コードスタイル

- 既存コードに合わせる：`"use strict";`、`const`/`let`、オプショナルチェーン、`Object.hasOwn`、私的スコープは IIFE。トランスパイルなしでモダンブラウザに直接流すので、ES2022 相当までそのまま使ってよい。
- UI 文言・ラベル・トースト・エラーメッセージはすべて日本語。コード内のコメントは英語で簡潔に（既存の `// The tools remain usable when storage is unavailable.` に倣う）。
- storage / IndexedDB / fetch まわりは `try { } catch { }` で握りつぶし、ストレージが使えない環境でもツールが動き続けるようにする（既存の全箇所がこの方針）。
- 確定・強調色は `#E0041D` で統一（Dial Type / Flip Panels / Stroke Assemble）。
- 文字列を1文字ずつ扱うときは `MotionToolkit.graphemes()`（`Intl.Segmenter` ベース）を使う。`split("")` は使わない。
- HTML は1行に詰めた密なマークアップ（既存ファイル参照）。整形して差分を膨らませない。

## ドキュメント

`README.md` はツールごとの機能を箇条書きで列挙している。ツールの挙動・上限値・出力サイズを変更したら該当節を更新する。

## 外部データ

漢字系ツールは Hanzi Writer Japanese Data（AnimCJK / Arphic Public License・LGPL）を jsDelivr → GitHub raw の順にフォールバック取得する。オフラインではキャッシュ済み文字のみ動作する。
