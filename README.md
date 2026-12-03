# ScienseFictionWalker — 星間連絡船の島

石垣島を実寸で再現し、離島ターミナルに停泊する巨大な星間連絡船のまわりを一人称で歩く、Nuxt 4 + Three.js のウォークスルーデモです。
モデル・テクスチャ・環境音はすべてコードで生成しています。島の海岸線と標高だけは実データを縮約して `app/engine/island-data.ts` に埋め込んでいます。

```bash
npm install
npm run dev       # http://localhost:8110
npm run build && npm run preview
```

## 操作

| キー | 動作 |
| --- | --- |
| W A S D / 矢印 | 歩く（Shift で走る、Shift + Alt で高速移動） |
| マウス / ドラッグ | 見回す（クリックでポインタ固定、ホイールで望遠） |
| Space | ジャンプ |
| F | 飛行の開始 / 着地。船の真上なら甲板に降りて歩ける（WASD で視線方向へ、Space で上昇、Q で下降、Shift で 400 m/s、Shift + Alt で 2000 m/s） |
| R | T-03 モノリスを宇宙へ出航させる。脚を畳んで離水し、主機で上昇して地球を 1 周（3 分）したあと、同じ停泊地に戻る（1 往復で約 10 分）。甲板に乗ったままでも、甲板から飛び立って並んで飛んでもよい |
| 1 – 9, 0 | 視点を移動（`?view=4` のように URL でも指定可。11 = 730 交差点、12 = バスターミナル、13 = 公設市場、14 = 旧市役所は URL のみ） |
| T | 時間帯（ブルーアワー / 薄暮 / 海霧 / 黄金時 / 真昼 / 落日） |
| E | 高架トラムの乗り降り |
| G | 船の書き出しパネル（`.glb` で保存） |
| C / M / H | シネマ枠 / 消音 / 表示切替 |

## glTF 書き出し

G キーのパネルから、6 隻と小型シャトルを 1 隻ずつ `.glb` で保存できます（メートル単位、原点基準）。

- 含まれるもの: 全形状、切り欠き（ポリゴンで切り抜き）、塗装帯、船体番号、発光部、基本の色・粗さ・金属感
- 含まれないもの: シェーダーで描いている外板の継ぎ目・汚れ・窓明かり・切り欠きの縁の光、光柱、光のにじみ

## 島のデータ

- 海岸線・建物の輪郭・道路: © OpenStreetMap contributors（[ODbL](https://www.openstreetmap.org/copyright)）
- 標高: [国土地理院 標高タイル](https://maps.gsi.go.jp/development/ichiran.html)を加工して作成
- 座標は 1 単位 = 1 m、東 = -X、西 = +X、北 = +Z。離島ターミナルの街側の端が z = 0 付近
- 実際と変えている点: 市街の南岸は港の切り欠きを均し、海岸通りの帯だけ平らに造成。ターミナル沖の埋立地（南ぬ浜町）は宇宙港の水面として省略
- 建物: 島じゅうの建物を実際の輪郭で配置（`app/engine/buildings-data.ts`）。高さ・屋根・外壁・看板はほぼ推定か創作。ベランダ・庇・屋上設備・電柱・自動販売機も見立てで、実際の有無や位置とは対応しない
- 道路: 実際の道路網（`app/engine/roads-data.ts`）。幅員は種別ごとの見立て。トンネルと階段は省略
- 離島ターミナルとバスターミナル: 輪郭は実データ、外観は Wikimedia Commons の写真を参考にした再現（写真は同梱していない）。寸法・裏側・内部は見立て
- 730 交差点: 位置・横断歩道・ホテルの敷地は実データ、外観は Wikimedia Commons の写真を参考にした再現。寸法と信号の周期は見立て。店名・ホテル名は入れていない
- 公設市場とアーケード: 市場の輪郭は実データ。通りの位置は実データを建物のすき間に合わせて 1〜2 m ずらした。外観は Wikimedia Commons の写真を参考にした再現で、寸法・側面・裏・内部・屋根を架けた範囲は見立て。アーケード名と店名は架空
- 旧市役所: 2021 年に移転する前の庁舎の姿。輪郭と駐車場は実データ、正面は Wikimedia Commons の写真を参考にした再現。翼棟の階数、側面・裏、西隣の棟の外観は見立て
- 海岸通り・遊歩道・高架トラムの帯は創作。ここに掛かる建物と道路は省いている
- 作り直すときは `python3 scripts/build-island.py <osm.json> <dem フォルダ> <buildings.json> <roads.json>`（numpy と Pillow が必要。取得元はスクリプト冒頭に記載）

## 構成

- `app/engine/Engine.ts` — 描画ループ、操作、視点、ポストプロセス、解像度の自動調整
- `app/engine/atmosphere.ts` — 空、高度フォグ、時間帯プリセット、全マテリアル共通のシェーダー注入
- `app/engine/world.ts` — 海岸線・地形・当たり判定・地名の定義
- `app/engine/terrain.ts` — 島の地形、草、海と礁池、平面反射（海と濡れた路面で共用）
- `app/engine/city.ts` — 看板、街灯、海岸通りの設備、桟橋、林の配置
- `app/engine/plants.ts` — 樹木 3 種、松、低木、椰子（葉の絵柄もコードで生成）
- `app/engine/people.ts` — 人物（装い 4 型、歩行の動き、距離による描き分け）
- `app/engine/roads.ts` — 道路網（地面シェーダー用の格子、街灯の配置、車と歩行者の経路）
- `app/engine/buildings.ts` — 実際の輪郭による建物
- `app/engine/town.ts` — 汎用の建物の外壁と主要施設の窓（窓枠・汚れ・店構え・室内）と立体の付属物（手すり壁、庇、ベランダ、室外機、貯水槽、電柱と電線、自動販売機）
- `app/engine/cars.ts` — 架空の車 7 種と路線バス（外板の生成と、それに貼る図）
- `app/engine/landmarks.ts` — 離島ターミナル（浮桟橋・高速船を含む）、バスターミナル
- `app/engine/market.ts` — 公設市場（2 階へ上がれる大階段、通り抜け）とアーケード 2 本
- `app/engine/cityhall.ts` — 旧市役所（正面の棟と塔、翼棟、参道、駐車場）
- `app/engine/crossing.ts` — 730 交差点（記念碑、信号と停止、横断歩道、角の建物とホテル）
- `app/engine/lod.ts` — 人・車・街灯などを個体単位で間引く処理
- `app/engine/life.ts` — 歩行者、車、高架トラム
- `app/engine/ships/kit.ts` — 造船キット（ロフト外殻、切り欠き、パネル、推進器、脚、自己影）
- `app/engine/ships/collide.ts` — 飛行時の船体との当たり判定（three-mesh-bvh）
- `app/engine/ships/export.ts` — 船の glTF 書き出し
- `app/engine/ships/flight.ts` — 出航から帰港までの航路、海面の乱れと水煙
- `app/engine/ships/rig.ts` — 脚の格納（2 関節の逆運動学）
- `app/engine/ships/fleet.ts` — 各船の設計
