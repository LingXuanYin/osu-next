# c-teardown：213 游玩屏卸载（2026-11-18）

分支 `impl/c-teardown`。一张票：213。证据在 `c-teardown/213/`。

## 213 的核对

票面 Brief 说「游玩屏卸载（摘除 + 销毁 17.7–22.9 ms）落在选歌页露面后 60–200 ms 里」。对着当前代码核：

- 卸载入口：暂停「退出」→ `App.svelte` `handleBackToSelect` 把 `screen` 切到 select；`Gameplay.svelte` 的 `onMount` 清理函数在暂停菜单（`GameplayMenu`）的 Svelte 退场过渡走完后才跑，所以落在 Web Animation 的 `onfinish` 里，也就是一帧的开头、与那一帧的 rAF / 样式 / 布局 / 绘制同在一个任务。
- 逐项计时（`console.log` 临时探针，远端，`diag-remote-per-step.txt`）：同步段 7.1–15.0 ms，其中 `renderer.dispose` 3.4–6.2、`scene.dispose` 0.9–2.6、`pixiApp.dispose`（归还，含 `purgeTextures` + `gc.run`）0.4–2.2，音频节点断开（`clock` / `failLowpass`）0.1 以下。Svelte 自己摘 DOM、销毁各子组件另有 2–4.5 ms。所以 brief 说的 17.7–22.9 ms 在 trace 开着时是对得上的；音频断开不是大头，重活是 Pixi / 渲染器 / 场景。
- 发生的时刻：点「退出」后 320–500 ms，露面（选歌页摘掉 `is-exiting`）后 200–360 ms，在工具栏滑入的 500 ms 里。
- 官方依据 `Player.cs:1198` 的注释我没有改动其解读：子组件的销毁是异步的。

## 做法

- 新增 `src/engine/deferredDisposal.ts`：卸载里最重的一段（渲染器、喷泉、场景、入场层、Pixi 应用归还）改成按入队顺序、一项一个任务、在 `requestIdleCallback` 剩余时间 ≥ 4 ms 时才做；一直等不到空闲，1.5 s 后强制做一项。`flush()` 同步做完剩余。
- `PixiApp.ts`：`acquirePixiApp` / `resetPixiAppForTests` 先 `flush()`，所以对池来说「上一局已归还」仍然发生在这一局取用之前，141 的复用与归还语义没动（没碰 `createPixiAppPool`）。新增 `PixiAppHandle.detach()`：只把 canvas 移出 DOM，卸载时同步做。
- `Gameplay.svelte`：装配走完的一局（渲染器在）才延后；装配中途取消的一局仍当场销毁（`36c-gameplay-framebuffer` 用例 11b 守「卸载那一刻场景已销毁」）。音频（`clock`、失败滤波、打击音）、监听、钩子、`onTeardown` 都保持同步。
- 卸载同步段与每个切片打 `performance.mark`（`ow:teardown:*`），trace 里按名字归因。

## 先红 / 改后（远端 RTX 4090 D，DPR 2，3 遍，`tests/213-gameplay-teardown.spec.ts`）

| | 同步段（ms） | 同步段所在整次 JS 调用（ms） | 切片任务最大（ms） | 切片数 |
| --- | --- | --- | --- | --- |
| 改前（延后关掉的变体 `tmp/c-teardown-red` = `<pruned>`，远端 `c-teardown-red-2`） | 6.7 / 5.5 / 5.6 | 9.4 / 7.9 / 8.3 | — | 0 |
| 改前（更早一次，`c-teardown-red-1`） | 12.2 / 4.1 / 4.2 | 16.7 / 5.8 / 6.1 | — | 0 |
| 改后（`c-teardown-green-1`，`a1178117`） | 1.3 / 0.6 / 0.9 | 5.7 / 3.2 / 3.5 | 6.4 / 3.6 / 4.0 | 5 / 5 / 5 |

- 判据：同步段 ≤ 2.5 ms，每个切片任务 ≤ 16.7 ms（票面的「单个长任务」），切片数 ≥ 5 且最后一个在退出后 4 s 内结束。改前红（第 1 遍就挂在同步段上），改后绿。
- 为什么用同步段（卸载回调自己）而不是「含卸载的任务」：同步段跑在动画 `onfinish` 里，所在任务是渲染帧的任务，里面还有工具栏滑入的逐帧 rAF、布局、绘制（20–50 ms，归 212），整任务 > 16.7 ms 与卸载无关，也不会因为本票变短。
- 本机 `--gpu`（同一用例）1 passed。本机读数小：同步段 3.1–6.8 ms（含诊断探针的 console 开销），远端更大，两边方向一致。

## 过程中读到的三处，都已处理

1. **canvas 移出 DOM 不能延后**：第一版把整个 `pixiApp.dispose()` 延后，141 / `gameplay-osu-pooling` 的「结算页上游玩画布已移出 DOM」红。Svelte 退场过渡期间整支 DOM 还在，canvas 要等归还才摘。改成 `PixiAppHandle.detach()` 同步摘 canvas，归还照旧延后（`PixiApp.test.mts` 补了 detach 的单测）。
2. **清谱面皮肤层的顺序**：远端 `c-teardown-reg-5` 里 `36c-gameplay-framebuffer` 用例 12（mania 重开）红：`pageerror skinTextureBridge "mania-stage-hint" was not preloaded`（`red-36c-case12-pageerror.txt`）。原因：`setBeatmapSkinLayer(null)` 通知皮肤变了、纹理桥换一套没预载的新的；原来它排在渲染器销毁之后，延后之后渲染器销毁（mania `releaseBarLine` 同步取 `mania-stage-hint`）跑在它后面。修法：它也入队、排在最后，原有相对顺序不变（commit `096c57d9`）。改后同一用例 `c-teardown-reg-7` 绿。代价：谱面层在退出后多留一小段（最后一个切片之前，远端读数约 0.5–1 s），期间读 `currentSkin` 的界面（主菜单、设置页等，未逐个核对）看到的仍是带谱面层的那一套；下一局取 Pixi 应用之前整串先做完，新一局设自己的谱面层在那之后。
3. **141 与 `gameplay-osu-pooling` 在集成分支上本来就红，与本票无关**：`2d09d6fe` 上远端 141 红在「结算页上游玩画布已移出 DOM」（Expected 0 / Received 1，`baseline-141-canvas-red.txt`）。原因是 205 起结算页自带一张画准确率圈的 `<canvas data-testid="results-accuracy-ring">`，两条用例按页上全部 canvas 数。我把这两条的计数改成排除它（`tests/141-pixi-app-reuse.spec.ts`、`tests/gameplay-osu-pooling.spec.ts`），判据本身不变（游玩画布局间不在 DOM 里）。

## 141 的 flush 接线不被 141 守住，单独补了用例

拔掉 `acquirePixiApp` 里的 `flushDisposals()`，141 照样绿（远端 `c-teardown-noflush-3`）：两局之间空闲回调早已跑完。`213-gameplay-teardown.spec.ts` 的第二条用例把 `requestIdleCallback` 换成永不触发，上一局的重活只剩 flush 能清；退出后立刻再开，Pixi 应用整页只初始化一次、同一块 canvas。拔 flush：第 2 局 inits 2（本机 `--gpu`，`local-noflush-red.txt`）；带 flush：3 局全过。

## 回归

| 提交 | 清单 | 远端结果 |
| --- | --- | --- |
| `20f11692`（延后清层前） | 141、16d、121、129、204、213、21b-1、21b-2、36c | 73 passed、2 skipped、**1 failed（36c 用例 12，见上）** |
| `20f11692` | 39c-catch、gameplay-osu-pooling | 17 passed |
| `096c57d9`（终版代码） | 36c、213、141、16d、21b-1、21b-2、48u、39c-mania-skin、39b | 78 passed、1 skipped（21b-2 一条既有 skip） |
| `096c57d9` | 121、129、204、39c-catch、gameplay-osu-pooling、20b-mania-scroll-settings | 39 passed、1 skipped（204 暂停「退出」用例仍是 `test.fixme`，见下） |
| `3a36b75e` | 213、141、gameplay-osu-pooling | 5 passed |

- 本机 `node tools/local/e2e.mjs c-teardown 42801 --gpu tests/213-gameplay-teardown.spec.ts tests/141-pixi-app-reuse.spec.ts`：3 passed（并入 `013f9283` 之后）。141 的纹理源读数 `osu-2-during 27 → osu-3-during 27 → osu-4-restarted 27`，三局不涨（`local-141-readings.txt`）。
- `npm run check` 退出 0（9812 个单测；并入 `013f9283` 之后，svelte-check 已带 `--fail-on-warnings`），末 20 行在 `213/check-tail.txt`。
- `impeccable detect --json src/screens/Gameplay.svelte`：`[]`，零发现（`213/impeccable-Gameplay.json`）。本票没有用户看得见的界面改动，没有走截图三轮。
- 对照：`tmp/c-teardown-red`（= `<pruned>`，延后关掉的变体）与 `tmp/c-teardown-noflush`（拔 flush 的变体）是留着给 leader 复核的临时分支，可删。

## 没做的

- 204 里暂停「退出」那条 `test.fixme` 我没动：它写明依赖 212（工具栏滑入逐帧改舞台尺寸）与本票，212 还没做；本票做完后它剩的原因只有 212。

## 范围外发现

- 同样的 205 后遗症（`page.locator('canvas')` 把结算页的 `results-accuracy-ring` 算进去）还在 `tests/20b-mania-pooling.spec.ts:103`、`tests/gameplay-osu-slider-spinner-pooling.spec.ts:127`、`tests/shell-toolbar-jukebox.spec.ts:399/403`，本机 / 远端读到的基线应该同样是红（我只跑了 141 与 osu-pooling 的基线，这几条是按写法推断）。不在本票回归面里，没改。
- 渲染器销毁时同步读「在用的那一套」皮肤纹理（`ManiaPlayfieldRenderer.ts:2500` `releaseBarLine` 的 `getSkinTextureSync('mania-stage-hint')`）：销毁时没有必要还原默认纹理，却依赖皮肤状态没变。现在靠「清谱面层排在最后」保住；用户在退出后约 1 s 内换皮肤仍会让排着的渲染器销毁抛 `not preloaded`（概率很小，没复现）。根治是销毁路径不读皮肤。
