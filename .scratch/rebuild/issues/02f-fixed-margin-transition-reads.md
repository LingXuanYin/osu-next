# 02f：两处靠固定余量等过渡的读值（测试地基，追加票）

**Status:** done

**阻塞于**：38d。两张票都改 `tests/05b-main-menu-overlay-gating.spec.ts`，本票排在 38d 之后。另一处是 `tests/36b-storyboard-gameplay.spec.ts`。
**状态**：✅ 2026-10-13 关票（[关票报告](../lane-reports-2026-10-01/02f-report.md)）。
**性质**：测试地基。**起因**：DEBTS **D96**，来自 02e 的同类排查（2026-10-13，[`02e-report.md`](../lane-reports-2026-10-01/02e-report.md)「同类排查」）。

## 现状

两处在 2026-10-13 的本机全量门禁里都是绿的。但写法和 02c、02e 修过的属于同一类：读一个带过渡的属性之前，只等一段固定时间，没有等到终态。机器一慢，或者过渡的起点被推迟，读到的就是中间值。下面的行号是 2026-10-13 的，38d 改过之后会移动，以用例标题为准。

- **`tests/05b-main-menu-overlay-gating.spec.ts`**，用例「修复轮 6 item 1 压暗：点唱机浮层打开时主内容压暗，关闭后压暗层消失…」：
  - 当时在 `:477` 起，读值在 `:490-492`。
  - 打开浮层后先 `waitForTimeout(600)`，再读 `screen-dim` 的 `opacity`，断言 `> 0.9`。
  - 淡入是 `src/App.svelte:523` 的 `transition:fade`（500 ms，`quintOut`），余量只有 100 ms。
- **`tests/36b-storyboard-gameplay.spec.ts`**，用例「导入带故事板的谱面并开始游玩：故事板精灵真的出现在 DOM 里，且随谱面时钟真实推进」：
  - 当时在 `:407` 起，读值在 `:463`。
  - 音轨时间等到至少 1200 ms 之后，读 `.storyboard-view` 的 computed `filter`，再拿它做离屏像素采样。
  - `filter` 的过渡在 `src/storyboard/StoryboardView.svelte:246`（`--fade-duration`，默认 800 ms）。
  - dim 是什么时候设上的，02e 没有追。

同一次排查里还有 `05b-main-menu-overlay-gating:679-690`、`:773-782`：浮层入场动画期间读 `jukebox-shuffle` 的位置。leader 已判定**不是竞态**，取位置和派发事件在同一次同步 `evaluate` 里。不在本票范围，也不用再查。

## 要做

1. **05b 压暗**：去掉 `waitForTimeout(600)`，改成用 `expect.poll` 等 `opacity` 到终态，判据仍是 `> 0.9`。终态从产品的 CSS 推出来，在注释里写明出处。
2. **36b dim**：先查清两件事，把 `file:line` 写进注释：
   - `dimOpacity` 是什么时候设上的；
   - 过渡是什么时候开始的。

   查完分两种情况：
   - 余量本来就由更早的等待保证（比如 dim 在一个已经等过的状态里就设好了）：写明证据，可以只加注释、不改写法。
   - 否则：读值之前先 poll，等 `filter` 到终态。终态从 `dimOpacity` 推出来，写明推导。像素采样和它的断言不改。
3. 不放宽任何阈值，不删断言，不用 `waitForTimeout` 当修法。

## 验收

- 两条用例各 `--repeat-each 10`，在本机全绿（`node tools/local/e2e.mjs 02f <端口> --gpu …`）。
- **拔线**：在变异副本里让终态达不到，改过写法的用例必须红：
  - 05b：压暗层不淡入；
  - 36b：dim 不生效。

  只加了注释的那处，改为给出「余量由什么保证」的直接证据。
- 两份 spec 整份跑一遍，其余用例结果不变；`npm run check` 退出 0。

## 关票（2026-10-13，leader）

两处都改成先 `expect.poll` 到从产品代码推出来的终态，再执行原有断言（一字未动）。各 ×10 全绿；leader 自己做的两条变异（压暗层永不淡入、故事板 dim 永不生效）都精确红在新的等待上；两份 spec 整份全绿；`npm run check` 0。详见 [`02f-report.md`](../lane-reports-2026-10-01/02f-report.md)。
