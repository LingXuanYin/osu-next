# c-finishcur（238）：通关 / 失败回放进结算时，游玩屏的光标提供者是否还在登记

分支 `impl/c-finishcur`，基于集成分支 `80f134dd`。读数全部来自远端（RTX 4090 D，Linux，DPR 1，1280x720）。证据在 `c-finishcur/238/`。

**结论：核实无此问题，没有改产品代码。** 测量用例作为守卫并入（`tests/238-cursor-hit-test-on-finish.spec.ts`）。

## 核对（票面说法对当前代码）

- `finishRun`（`src/screens/Gameplay.svelte:1064` 起）：`stopFrameLoop()` 再 `onFinish`，成立；提供者的登记在 `$effect`（`Gameplay.svelte` 约 2419 起，只依赖 `stageEl` 与 237 加的 `exiting`），`finishRun` 不置 `exiting`，成立。
- 但票面推测的「结算页淡入期间游玩屏还挂着」不成立：`finishRun` 调 `onFinish` → `App.handleFinish` 把 `screen` 换成 `results`，游玩屏所在的 `{#if screen.name === 'play'}` 块与结算页挂上在同一次 Svelte 刷新里；`$effect` 清理随卸载注销提供者。
- 「失败后进结算」这条路的实际形态：21b-1 之后实况失败只停在失败层，不进结算（`gameplayPlayState.ts` 62-64 行）；到 F 结算页只有「失败层保存 → 观看保存的失败成绩 → 回放走到失败时刻 → 点前往结算」（`tests/helpers/saveFailed21b.ts`）。测的是这一条。

## 读数

先按票面想法用「游玩屏根节点 `data-play-state` 变 `finished` 到根节点摘掉」当窗口：窗口始终没开（`probe-by-finished-state.txt`：超时时 `gameplay: []`、`results: 1`、`started: false`），即 `finished` 与摘掉在同一次刷新里，DOM 上看不到 `finished`，也就没有「还挂着」的窗口。改成「结算页根节点挂上起 1.5 s」：

| 路径 | 窗口帧数 | `elementFromPoint`（窗口内） | 游玩屏根节点在文档里的帧 | 菜单光标不透明度 |
| --- | --- | --- | --- | --- |
| 通关（46e 滑条，`hold`） | 53–56 | 0 / 0 / 0 | 0（挂上那一刻也已摘掉） | 起步 0 → 约 6 帧淡入到 1，不回落 |
| 失败回放前往结算 | 66–70 | 0 / 0 / 0 | 0 | 同上；有一轮全程为 1（鼠标恰好已在可见状态） |

（`readings-first-window.txt` 两轮、`guard-x3-green.txt` 三轮；窗口外整局 `elementFromPoint` 共 300–525 次是游玩中本来就有的命中检测。）菜单光标起步为 0 是游玩中被舞台提供者收起，进结算页后淡入，符合官方菜单光标进屏的淡入，不是被抢走。

## 守卫是否抓得到真问题

人为缺陷（临时分支 `150b395c`，已删，不并入）：游玩屏 `$effect` 清理里不 `unregister()`。远端同一用例：两条路都红，窗口内 `elementFromPoint` 52 次（通关，命中 `results-score`）与 69 次（失败，命中 `results-card` / `results-score`）（`defect-red.txt`）。无缺陷版本远端 ×3：6/6 通过（`guard-x3-green.txt`）。

用例判据：窗口内 `elementFromPoint` 次数为 0；菜单光标不透明度淡入途中不回落、窗口末尾为 1；窗口帧数 ≥ 3（自检窗口开过）。游玩屏是否仍在文档里只记读数不断言，以后若给游玩屏加退场过渡，判据仍是命中检测次数。

## 回归与检查

- 没有改 `src/`，不需要重跑存量 spec；受影响面为空。验收清单里「若修」的那几项不适用。
- `npm run check` 退出 0（含 tests 的 tsc；末尾 20 行见 `c-finishcur/238/check-tail.txt`）。
- 没有 `.svelte` / CSS 改动，不跑 impeccable、不需要截图三轮。
- 本机浏览器没有跑（本票只读数；远端读数已足够，本机与远端的差别未量）。

## 范围外观察

- `src/App.svelte:1451-1453` 的注释说「`Gameplay` 卸载是异步的，`GameplayMenu` 淡出 200 ms 里它还挂着」，对通关 / 失败回放这条 `handleFinish` 路径，实测结算页挂上时游玩屏根节点已不在文档里。注释说的「安全靠帧循环已停」仍对，但「还挂着 200 ms」这半句在这条路径上读不到。没有改，只记。
