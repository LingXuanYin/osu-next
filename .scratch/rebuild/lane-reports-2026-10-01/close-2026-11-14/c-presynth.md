# c-presynth：232（界面音效样本空闲期预合成）

分支 `impl/c-presynth`，基于集成分支 `6d43f2c7`。提交：`2b283229`（缓存可注入 + 预合成模块，单测先红后绿）、`200729e2`（App 接线 + 端到端）、`e60a5c91`（完成标记、超时上限、端到端改判据）、`28182a37`（只改两处注释）、`b3a2a0f7`（并入集成分支 `b913366a`，无冲突；集成分支上的新增是 224 的 `GameplayMenu.svelte` 与其测试，与本票文件无重叠）。末次提交是 `6821c767`（报告与证据）。

## 核对

票面说法成立：
- `src/audio/ui/uiSamples.ts` 原 `uiSampleSamples`（`:179-188`）是惰性缓存，第一次用到才合成；票面写的 `:181-188` 与当前代码一致。
- 230 只预合成了 `settingsPopIn`、`overlayPopOut` 两个，接线在 `src/App.svelte` 原 `:479-483`。其余 96 个样本首次播放仍付合成成本。
- 成本读数：
  - Node（本机，直接 import，证据 `c-presynth/measure-node-synth.txt`）：`settingsPopIn` 冷首次 2.99 ms；98 个样本稳态合计 63 ms，最重 `pauseLoop` 5.4 ms。
  - 浏览器（远端，证据 `c-presynth/cadence-remote-json-df73219c.txt`）：`settingsPopIn` 首片 11.50 ms，`pauseLoop` 首片 22.90 ms，98 片合计 311 ms。
- 230 报告写的「约 8 ms」与远端浏览器读数同量级；230 报告只有文字，没有留原始读数。

官方参照：osu-framework 的 `SampleStore.Get` 同样是首次请求才加载（`pinned-framework-2026.629.0:osu.Framework/Audio/Sample/SampleStore.cs:39-51`）。本票是网页侧的做法，不是照官方做的，不涉及计分、判定或时序的 parity。

## 设计

- `uiSamples.ts`：`createUiSampleCache(synthesize)` 接缝（注入计数的假合成器做单测）；`sharedUiSampleCache` 是进程内唯一一份，`uiSampleSamples` 委托给它。合成参数不变。
- `uiSamplePrewarm.ts`：`startUiSamplePrewarm(overrides?, cache?)`，一个样本一个空闲回调，`PREWARM_FIRST`（230 的两个）排最前，已在缓存里的跳过。
  - 剩余时间不足 `SLICE_BUDGET_MS = 4` 就等下一个空闲时段；超时（`didTimeout`）强制做一个。超时上限 `FORCE_AFTER_MS = 200`，最坏约 98 × 200 ms ≈ 20 s。
  - 每个切片打一对 `ow:uisamples:slice:begin/end`（detail 为样本 id），队列走完打一次 `ow:uisamples:prewarm:done`。规矩照 213 的 `deferredDisposal.ts`。
  - 合成抛错：报出去，切片照常收尾，队列接着走。
  - 返回取消函数（effect 卸载时作废已排的回调）。
- `App.svelte`：删掉 230 在 `warmDrawerLayout` 里的两个单独预合成，改由一个 `$effect` 在片头过了之后起一次统一预合成（`pastIntro = screen.name !== 'intro'`，`screen` 只在初始化时取 `intro`，所以只翻一次）。

## 先红

单测（逐条读数见 `c-presynth/unit-red-captures.txt`）：
- 缓存：`createUiSampleCache` 尚未导出，SyntaxError。
- 预合成：各条在对应行为未实现时给出 AssertionError，模块导出缺失时给出 SyntaxError（读数逐条抄在证据文件里）。

端到端（`tests/232-ui-samples-presynth.spec.ts`）：
- 未接线的先红 `81b7d7b5`（临时分支，已删）：远端 `Expected: 98 / Received: 0 / Timeout 60000ms`，证据 `c-presynth/red-remote-*.txt`。当时的断言是「切片数等于样本数」，后来改成「完成标记」判据，于是又对最终版做了一轮先红（提交 `de054d0b`，临时分支已删），结果见「回归」。

## 改后

- 单测：`src/audio/ui/uiSamplePrewarm.test.mts` 新增 9 条，`uiSamples.test.mts` 新增 1 条缓存用例；两文件合计 14 条全绿。
- `npm run check` 退出 0（在 `28182a37` 上）：单测 9826 pass / 0 fail，`tsc` 各项通过，`test:tools` 9/9（`c-presynth/check-tail.txt`）。
- 端到端：远端 `c-presynth-cad-232`（`200729e2`，断言为切片数等于 98）通过，用例共 7.6 s（含 3 s 片头）；annotation：98 片合计 311.2 ms，最长 22.90 ms（`pauseLoop`），首片 `settingsPopIn` 11.50 ms。
  - 这次运行同时说明空闲回调大多是真空闲触发：超时是 1500 ms，预合成只能在片头（3 s）之后起跑，用例共 7.6 s，所以预合成窗口至多约 4.6 s；超时触发的切片每个要等满 1.5 s，至多约 3 片。98 片能在这个窗口里做完，说明其余都是真空闲触发。
- impeccable：`App.svelte` 的 `detect --json` 零发现（`c-presynth/impeccable-App.svelte.txt`）。本票没有模板、样式或视觉改动，不需要截图三轮。

## 回归（远端）

- 最终版先红：临时提交 `de054d0b`（App 还原到 `6d43f2c7`，模块与用例为最终版），远端 `c-presynth-red2-232`：`rc=1`，1 failed。失败点是 `tests/232-ui-samples-presynth.spec.ts:36`，`Expected: true / Received: false`，等满 60 s 的完成标记。证据 `c-presynth/final-red-remote-*.txt`。
- 最终版绿：`e60a5c91`，远端 `c-presynth-final-232`，20 份 spec，分两块：
  - 第 1 块 `rc=0`，124 passed（18.9 min），含 232（6.3 s）；
  - 第 2 块 `rc=0`，86 passed（13.0 min）。
  - 合计 210 passed，0 failed。证据 `c-presynth/final-green-*.txt`（汇总、两块的日志与 JSON）。
- 232 用例的 annotation（远端，最终版）：98 片（样本表 98 个）；首片开始到完成标记 1816 ms；切片本身合计 272.3 ms，最长 18.80 ms。
- 注释提交 `28182a37` 只改两处注释（行为与 `e60a5c91` 相同），本机 `npm run check` 在它上面退出 0：单测 9826 pass / 0 fail，`test:tools` 9/9（`c-presynth/check-tail.txt`）。
- 并入集成分支后（`b3a2a0f7`）：
  - 本机 `npm run check` 退出 0：单测 9826 pass / 0 fail，`test:tools` 9/9（`c-presynth/check-tail-merged.txt`）；
  - 远端同一份 20 份 spec 重跑，两块各占一个槽位并行：第 1 块 `rc=0`，124 passed（19.4 min）；第 2 块 `rc=0`，86 passed（13.0 min）。合计 210 passed，0 failed（`c-presynth/merged-green-*.txt`）。

受影响的 spec 面（清单 `c-presynth/rq-list-final.txt`，20 份，全部 `rc=0`）：
- 本票：`232-ui-samples-presynth`
- 界面音效（票面指定）：`44a` `44b` `44c` `44d` `44e` `44f`
- 230 与 05f（票面指定）：`230-settings-drawer-cold-open`、`05f-main-menu-fill-shadow`
- 预合成在片头后起跑，可能影响时序或长帧，一并跑：`87-restart-sound-probe`、`123-settings-drawer`、`32c-settings-drawer`、`05d-main-menu-expand-delay`、`117-main-menu-ux`、`124-ux-perf`、`140-perf-round3`、`182-toolbar-clock-idle-when-hidden`
- 对 `requestIdleCallback` 打桩的：`213-gameplay-teardown`、`218-mania-dispose-skin`（桩返回 0，预合成在这两份里不回调，两份都绿）
- 首次运行向导：`41-first-run`

全仓回归由 leader 在远端跑，这里没有跑。

## 只有远端读数、本机未测

- 所有浏览器读数来自远端 Linux + RTX 4090 D。本机浏览器锁排队，按票面优先远端，本机没有跑 `e2e.mjs`。
- 本票没有可见的视觉改动，没有截图三轮。

## 范围外发现

1. 最长的样本切片超过 `SLICE_BUDGET_MS = 4`：远端两次运行分别是 22.90 ms（`pauseLoop`，`STATIC_SPECS.pauseLoop`，`src/audio/ui/uiSamples.ts`）与 18.80 ms（最终版，没有记录 id）。合成在 `src/skin/audio/wavSynth.ts:76` 的 `synthSoundSamples`，是一次性同步循环。官方依据：无（网页侧的合成成本）。超时强制分支仍会做它，可能压住一帧。根治要把 `synthSoundSamples` 改成可分段，属于 `src/skin/`，不在本票范围；或者缩短这一个样本的时长，这是改声音参数，要 leader 定。这一项是本票唯一的未解风险，没有现象级的证据（没有测过掉帧）。
2. 230 报告 `close-2026-11-14/c-settcold.md:27` 与 `:52` 的「约 8 ms」没有留原始读数。本票的远端读数是 `settingsPopIn` 11.50 ms，同量级但不是同一次测量；对账以本票证据为准。官方依据：无。

## 处置

- 232：做了。核对成立，票内没有停下等裁定的事项。需要 leader 定的只有范围外第 1 条的根治路线（分段合成，属于 `src/skin/`；或缩短 `pauseLoop`，属于改声音参数）。
- 先红用例（一行一张）：`tests/232-ui-samples-presynth.spec.ts`（端到端，远端先红 `81b7d7b5` 与 `de054d0b`）；`src/audio/ui/uiSamplePrewarm.test.mts` 9 条；`src/audio/ui/uiSamples.test.mts` 缓存 1 条。
