# ScienseFictionWalker — 星間連絡船の湾

巨大な星間連絡船が停泊する湾岸都市を一人称で歩く、Nuxt 4 + Three.js のウォークスルーデモです。
モデル・テクスチャ・環境音はすべてコードで生成しており、外部アセットは使っていません。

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
| 1 – 7 | 視点を移動（`?view=4` のように URL でも指定可） |
| T | 時間帯（ブルーアワー / 薄暮 / 海霧 / 黄金時 / 落日） |
| E | 高架トラムの乗り降り |
| G | 船の書き出しパネル（`.glb` で保存） |
| C / M / H | シネマ枠 / 消音 / 表示切替 |

## glTF 書き出し

G キーのパネルから、6 隻と小型シャトルを 1 隻ずつ `.glb` で保存できます（メートル単位、原点基準）。

- 含まれるもの: 全形状、切り欠き（ポリゴンで切り抜き）、塗装帯、船体番号、発光部、基本の色・粗さ・金属感
- 含まれないもの: シェーダーで描いている外板の継ぎ目・汚れ・窓明かり・切り欠きの縁の光、光柱、光のにじみ

## 構成

- `app/engine/Engine.ts` — 描画ループ、操作、視点、ポストプロセス、解像度の自動調整
- `app/engine/atmosphere.ts` — 空、高度フォグ、時間帯プリセット、全マテリアル共通のシェーダー注入
- `app/engine/world.ts` — 海岸線・地形・当たり判定の定義
- `app/engine/terrain.ts` — 地形、草、海、平面反射（海と濡れた路面で共用）
- `app/engine/city.ts` — 街区、ファサード（インテリアマッピング）、看板、街灯、桟橋
- `app/engine/lod.ts` — 人・車・街灯などを個体単位で間引く処理
- `app/engine/life.ts` — 歩行者、車、高架トラム
- `app/engine/ships/kit.ts` — 造船キット（ロフト外殻、切り欠き、パネル、推進器、脚、自己影）
- `app/engine/ships/collide.ts` — 飛行時の船体との当たり判定（three-mesh-bvh）
- `app/engine/ships/export.ts` — 船の glTF 書き出し
- `app/engine/ships/fleet.ts` — 各船の設計
