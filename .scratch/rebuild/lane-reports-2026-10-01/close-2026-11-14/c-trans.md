# c-trans：139 Svelte 过渡第一帧（收尾批次，2026-11-17/18）

分支 `impl/c-trans`，一个提交叠在集成分支 `45acb989` 之上（可快进）。

## 结论（先说坏消息）

**票面的前提不成立，没有做「全站迁移到 WAAPI」。** 但 121 F-08 剩余开销的真正来源找到了，已修，阈值 ≤ 2 帧在远端 ×10 全绿。

1. 票面说 Svelte 先放占位动画、真动画晚 1–2 帧才建（`transitions.js:405`、`:466`）。本仓的 Chromium 里占位动画（时长 0）在第一帧的「更新动画并发事件」一步就结束，真动画在**第一个 rAF 回调之前**已经建好（pending）。旧代码在第一个 rAF 里就读得到时长 > 0 的真动画（`remote-pairs.txt` 第 1 节，resultsExit / gateIn / panelIn 各 6 次全是 `firstRealFrame: 0`）。
2. 我先照票面做了一版 `src/shell/immediateTransition.ts`（过渡函数体里直接 `node.animate()`，覆盖 Results / ResumeGate / SongSelect / ModCustomisationPanel / GameplayMenu / FileDropOverlay / FirstRunSetup / App screen-dim 共约 20 处），远端成对测量（同一份用例、旧 Svelte 版 vs 自研版，各 ×6）：起步延迟没有差别（resultsExit 24–44 对 42–55，gateIn 19–104 对 13–71，panelIn 29–48 对 29–52 ms）。原因：WAAPI 的动画不论在哪里创建，起步都要等下一帧合成器分配起点（pending），直接 `animate()` 并不比 Svelte 的两段式更早。**整套迁移已撤掉**（该提交在历史里没有保留，`immediateTransition.ts` 已删），避免只增加风险（Svelte 对 out 配置缓存、反向打断等语义要自己补）。
3. 所以未迁移的清单是**全部**约 20 处（Results、ResumeGate、SongSelect 的 panelIn/panelOut/tabContentOut/scopeBanner/noResults/页签 fade、ModCustomisationPanel grow/shrink、GameplayMenu、FileDropOverlay、FirstRunSetup、App screen-dim），理由同上：迁移没有可测的收益。

## 121 F-08 的真正来源

用 Chrome trace（`disabled-by-default-devtools.timeline.invalidationTracking`）+ 本机微基准（`microbench-style-recalc.json`）定位，结算页根节点约 450 个元素：

- **Svelte 的 outro 给挂了 `out:` 的元素设 `inert`**（`transitions.js` 的 `out()`）：`inert` 变化让整棵子树重算样式，实测 **9–17 ms**（对比：`opacity` 0.3 ms、`position: fixed` 0.7 ms、`pointer-events: none` 3.5–4.4 ms、新增一个全屏透明挡板 0.4 ms）。129 报告里的「`inert` / 固定定位约 25 ms」里，固定定位本身只占不到 1 ms，大头是 `inert`。
- **节拍同步继续写 `<main>`**：回到选歌页那一刻点唱机换节拍源，`beatSync.ts:265-268` 改写 `<main>` 的 `--beat-length` 与 `beat-live` / `idle` 类名，又是一次整棵子树重算 **18–20 ms**（trace 里 `StyleRecalcInvalidationTracking` 指到 `MAIN` 的 "Inline CSS style declaration was mutated"，在按键后 22 ms、108 ms、140 ms 各一次）。
- 加上：WAAPI 动画在 pending 期间不推进，起点要等合成器分配，所以起步 = 创建所在帧 + 1 帧。官方 `FadeOut(100)` 的起点是调用时的帧时钟（`Transformable.cs:35` `TransformStartTime = Clock.CurrentTime + TransformDelay`，即上一帧的时刻），下一次 `Update` 已经走了一帧的量。

## 改动

- `src/screens/Results.svelte`：根节点 `<main>` 不再挂 `out:`，退场挂在旁边一个空标记元素 `.rs-exit-marker` 上（Svelte 只管计时与摘除、触发 `onoutroend`，`inert` 落在没有子孙的标记上）；淡出由 `resultsExit` 在状态切换那次刷新里直接起 `root.animate()`（透明度 100 ms 线性，关键帧里带 `position: fixed; inset: 0; z-index: 25`，同改前），起点回填为 `document.timeline.currentTime`；不可交互改用全屏透明挡板（`body` 下，z-index 26，`onoutroend` 与 `onDestroy` 里摘）+ `aria-hidden` + 把焦点从按钮上移走；`testid` 改名与 `accuracyCircle.exitScreen()` 不变；退场开始时 `beatHandle.detach()`。`rs-background` 的 `out:` 保留（元素少，没有量到成本）。
- `tests/139-transition-first-frame.spec.ts`（新）：四条。前三条（resultsExit / gateIn / panelIn：第一个 rAF 里读得到真动画）是**回归守卫，不是先红**，原因见上；resultsExit 这条另外要求第一个 rAF 里动画不在 pending 且已走了一段（先红）。第四条（退场期间结算页根节点不被设 `inert`、行内样式与类名不被改写）是 DOM 层先红。
- `tests/121-ux-play-around.spec.ts`：F-07 / F-08 从 C-02 的用例里拆成单独一条（`:157`），自己进结算页；加「按键到淡出起步 ≤ 2 帧」阈值断言（帧长取本次实测中位数）。拆开的原因：同一条用例里先做 C-02 的三次改视口与六张元件截图再按 Esc，远端读到按键后第一帧 47–57 ms，干净流程 9–38 ms（改视口那一项本机单独试过不重现，来源没拆开）。

## 先红 → 改后（远端 RTX 4090 D，帧长 16.7 ms）

- 先红：旧代码 `284fa5ee` + 新用例（`red5`，×3）：resultsExit 3/3 红（第一个 rAF 里动画 pending）、第四条 3/3 红（`names: inert, data-testid, style, class`，`inertSeen: true`）；其余两条守卫绿。
- 改后（`green5`，×3）：四条全绿；第四条读到 `names: data-testid, aria-hidden`，`inertSeen: false`；resultsExit 起点读数 −15.9 / −25.9 / −23.7 ms（起点已回填到最近一帧）。
- 121 F-08（`:157`）×10：旧代码 10/10 红（fadeStart 68–113 ms）；只去掉 inert / 停节拍时 10/10 仍红（45–149）；**最终版 10/10 绿**（fadeStart −42…12 ms，`remote-pairs.txt` 第 2 节）。
- 本机 `--gpu`（RDP 32 Hz）：`node tools/local/e2e.mjs c-trans 42872 --gpu tests/139-transition-first-frame.spec.ts tests/121-ux-play-around.spec.ts:122`（回填起点之前的版本）5 passed。
- 去掉 129 的 `covered` 延后（实验分支，仅 App 一行）：远端 ×10 全红，淡出中途停住（`fading` 帧不足），所以**这段延后不能去**（选歌页重新露面的样式重算 + 光栅与结算页淡出叠在一起，见 177）。已还原，没有进分支。

## 门禁

`npm run check` 退出 0，9769/9769（`c-trans/check-tail.txt`，并入 `45acb989` 之后）。impeccable `detect --json src/screens/Results.svelte` 零发现（`c-trans/impeccable.json`）；本票没有改动用户看得见的版式 / 配色 / 文案，淡出曲线与时长不变（100 ms 线性，官方 `ResultsScreen.cs:420-421`），所以没有走截图三轮。

## 受影响的 spec

用到结算页退场 / `results-leaving` / 结算页根节点的：121（C-02、F-07/F-08、C-01/C-08）、129、154、16d-restart-loader、48m-results-retry-restart、99-results-background、46e/46g/46h、50i、results-screen、gameplay-results-delay-focus、21b-2。远端回归（`624795ee`，上面 16 个 spec 文件，`c-trans-139-reg`）：102 passed、3 skipped（存量 skip）、0 failed。

## 范围外发现

1. `src/screens/SongSelect.svelte:4845` `inert={receding}`：结算页退场走完、选歌页露面那一刻，trace 里一次 298 个元素的样式重算 15–19 ms（`trace-remote-postfix-inval.json`，按键后约 165 ms），与 177 的露面成本同一处；可以试着不用 `inert` 切换整个根节点（挡板或 `pointer-events` 只在需要时用）。
2. Svelte `out:` 都会给元素设 `inert`：任何大子树挂 `out:` 都付这笔钱。没有逐个量过，候选是 `FirstRunSetup.svelte` 根节点（`:216`）、`ModCustomisationPanel.svelte` 内容区；`panelOut` 挂在面板上、元素少，不是问题。
3. 121 的 C-02 流程之后按 Esc 第一帧多约 40 ms：来源没拆开（改视口本机不重现；截图是否相关没试）。

## 证据

`c-trans/`：`remote-pairs.txt`（起步延迟与 F-08 成对读数）、`microbench-style-recalc.json`、`trace-remote-postfix-inval.json`、`diag-trace-spec.ts.txt` / `diag-microbench-spec.ts.txt`（临时诊断用例，没有入库）、`check-tail.txt`、`impeccable.json`。
