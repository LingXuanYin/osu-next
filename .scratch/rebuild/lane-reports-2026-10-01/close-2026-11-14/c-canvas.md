# c-canvas（217）报告

> 实现方按其规则不写报告类 .md，本文由 leader 依实现方返回结果整理；证据在 `c-canvas/217/`（`verify-notes.txt` 为代码事实核对，第二轮文件前缀 `r2-`）。

- 分支 `impl/c-canvas`，代码末次 `<pruned>`，含集成分支 `739c39a0`；并入 `4d613e6e`。check 9813/9813、tools 9/9、svelte-check 0/0。

## 做法

- 新增 `tests/helpers/gameplayCanvas.ts`：游玩中按 `playfield-stage` 范围数 canvas；结算或退出后按身份判（记住的游玩画布必须已从文档摘除）。游玩分支无出场动画直接移除（`src/App.svelte:1791-1856`），之后范围计数恒为 0，所以需要身份判。
- 141、gameplay-osu-pooling、20b-mania-pooling、gameplay-osu-slider-spinner-pooling、213 改用它；19e `readbackPoints`（`:299`）去掉全页 `querySelector('canvas')` 回退，改用 `GAMEPLAY_CANVAS`。
- `tests/shell-toolbar-jukebox.spec.ts:402/:406` 按 leader 裁定保留全页计数并加注释：这两页没有结算页准确率圈，全页计数才能抓到工具栏多加的 canvas。

## 先红与缺陷注入

- 改前（集成分支 `44df2617` / `3fbbdf72`，tests/src 相同）远端：`20b-mania-pooling.spec.ts:72` 与 `gameplay-osu-slider-spinner-pooling.spec.ts:91` 红（`Expected 0, Received 1`）；141、osu-pooling、213、jukebox 绿。
- 注入：(a) 舞台里多挂一张 canvas → 计数 5/5 红；(b2) 卸载后把画布挪到 `body` → 仅范围计数 5/5 绿（盲区），(b3) 加身份判 5/5 红；(b) 画布留在舞台 → 随舞台移除，身份判正确通过，141 的纹理判据抓到。

## 读数

- 远端 ×5（`41ee6e44`，6 个 spec）28/30：canvas 相关 25/25 绿；2 红是 141「归还后纹理源」，同负载基线 `44df2617` 141 ×5 红 3，早于本票 → 220。
- 第二轮：19e ×3 18/18；jukebox ×3 83/84，唯一红 `:796`（gap1）单独跑 ×5 在基线与改后都 5/5 红，属文件内用例顺序依赖 → 222。

## 范围外（leader 已开票）

- `tests/helpers/catch19f-page.ts:197`、`tests/helpers/visibility22h4.ts:301` 同样有 `?? document.querySelector('canvas')` 回退（分别被 38、18 个文件引用）→ 221。
- `tests/shell-toolbar-jukebox.spec.ts:796` 单独跑必红（依赖前面用例留下的状态）→ 222。
