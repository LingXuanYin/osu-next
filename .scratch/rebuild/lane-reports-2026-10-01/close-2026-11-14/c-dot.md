# c-dot：174 补「接盘中心白点确实画出来」的像素正期望

分支 `impl/c-dot`。只改测试：`tests/19f-hit-state.spec.ts`。

## 核对

- 官方：`osu.Game.Rulesets.Catch/Skinning/Argon/ArgonFruitPiece.cs:33-39`，白点是 `new Circle { Size = new Vector2(20) }`，无 Colour、无 Blending 覆盖，即纯白、普通混合。其上三层 blob 都是 `Blending = Additive`（`:46-70`），只会再变亮。
- 本仓：`src/modes/catch/argonPieces.ts:71` `CENTRE_DISC`（width 20、alpha 1、tint white、blend normal），与官方一致。
- 所以果实中心像素 = 背景 + α·(255 − 背景)，α 是容器 α（漏接淡出 1 − dt/250）；blob 只能把它抬高。这是个下界，不用对着 blob 数值建模。
- 票面说 19f:214 量的是相对判定前一帧的比例：核对属实（漏接用例 `ratio` 以判定前一帧圆心为参照），前后都没有白点时比例是 0/0 一类，看不出。

## 改动

`tests/19f-hit-state.spec.ts` 的漏接用例（原 19f:223 起）：

- 新常量 `CENTRE_DOT_TOL = 8` 与函数 `centreDotMargin`（实测 − 下界）。8 个色阶盖住 3×3 取样、8 位量化、圆心位置 ≤ 1 px 偏差；白点半径约 8.5 css px，取样落在平台内。
- 判定前 α = 1 的两帧（t = 5950、5984）与判定后 J+0 / 20 / 40 / 60 共 6 个取样：圆心各通道 ≥ 背景 + α·(255 − 背景) − 8。
- 读像素仍走 `shoot()`（内含 `syncCanvasFrames`），没有新增读法。

## 先红（人为让中心白点永不画）

临时提交 `61c53db0`（`argonPieces.ts:71` alpha 1 → 0，不并入）。远端 `19f-hit-state.spec.ts:223` ×1：红，6 条新断言全红，实测圆心等于背景。例：`J+0：... 圆心实测 [7,7,8] 背景 [7,7,8]`；`校准 t=5950` 同。明细 `c-dot/174-mutation-errors.txt`、`174-mutation-remote.txt`。第一次投递（`c-dot-174-mut`）远端 ssh 连接超时没跑成，重投 `c-dot-174-mut2` 得到上面的结果。

## 改后

- 远端 ×10（`87ef6445`，`19f-hit-state.spec.ts:223`）：10 / 10 绿，`c-dot/174-green-x10-remote.txt`。
- 并入集成分支 `2b2160ce` 后（合并提交 `197fb928`）`npm run check` 退出 0，9729 / 9729（`c-dot/check-tail.txt`）。并入的内容不涉及 19f 与测试辅助，没有重投 ×10。
- 本机没有跑浏览器：改动是测试，远端读数是验收依据；没有界面改动，不适用 impeccable 与截图三轮。

## 旁支

无。
