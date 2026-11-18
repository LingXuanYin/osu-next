# c-win（214）报告

> 实现方按其规则不写报告类 .md，本文由 leader 依实现方返回结果整理；证据在 `c-win/214/`。

- 分支 `impl/c-win`，改动提交 `2a7ba88a`，并入 `b83e9163` 后的合并提交 `64fea930`；并入后 check 9803/9803、tools 9/9。
- 只改 `tests/205-accuracy-ring-repaint.spec.ts`：计数窗口开始前 `await toolbarSlideDone(page)`（`tests/helpers/jukeboxFlow.ts`，未改），阈值与窗口不动。

## 核对

机制成立：进结算页时工具栏滑入 500 ms（`src/shell/Toolbar.svelte:137`），舞台每帧改 `.screen-fit`（`src/App.svelte:932`、`:968`）。修前探针远端 ×3：`results` 可见时舞台仍在动（scale 1.009–1.016），但开窗时（可见后 395–490 ms）滑入已走完，Paint 3 / 4 / 4、光栅 23 / 28 / 27，没有压上。c-reveal 那次压上（Paint 24）没复现，修前 flake 的频率没量出来；leader 裁定不再花远端时间量：修法在工具栏已全显时立即返回，没有副作用。

## 先红与读数

- 缺陷版 `tmp/c-win-defect`（`118b78d3`，恢复旧 SVG 画法）远端 ×1：Paint 121 > 25（62 帧，光栅 60），红。
- 改后远端 ×20（`2a7ba88a`）：20/20 绿，每次 Paint 2、光栅 0。本机 `--gpu` 3/3 绿。并入后 `64fea930` 远端全文件 3/3 绿。
