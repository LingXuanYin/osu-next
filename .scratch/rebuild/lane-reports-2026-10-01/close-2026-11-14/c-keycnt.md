# c-keycnt：255（游玩中按键计数器显隐的 100 ms 淡入淡出，复查 D-N3）

分支 `impl/c-keycnt`，起点集成分支 `f1f30101`，并入集成分支 `<pruned>`（249 catch Autoplay，与本票文件无重叠）后的代码提交 `0bd9f2b1`。交付前又并入集成分支 `dd6ea9d3`（250 星级 Worker、256 开票）：并入的文件不含 `src/settings/` 与 `tests/255-*`，与本票没有交集。合并提交 `20e3fc6d` 是现行代码。下文没有标「合并后」的结果都是在 `0bd9f2b1` 上跑的。本报告在 `20e3fc6d` 之后提交，代码未变。证据在 `c-keycnt/`。

## 结论

- 做了：计数器的显隐两条路径都照官方 `KeyCounterDisplay.cs` 做 100 ms 线性淡入淡出；淡出走完才摘 DOM（官方 `AlwaysPresent = visible`）。
- 修前修后的可见差别：修前开局挂上时第一帧不透明度为 1（瞬时出现），修后从 0 线性升到 1。远端先红（`5e8a12f6`）红在这一条断言上。
- 审计 D-N3 的复现步骤（游玩中暂停，打开设置切换计数器）在本仓当前构建里走不通：设置抽屉与工具栏快捷键在暂停期间也被挡（见「旁支」1）。所以 D-N3 说的「游玩中切换」目前不可达。修复的淡出与中途改向路径由单测覆盖，UI 上可见的只有开局淡入。
- 回归：远端 reg-2 在 `0bd9f2b1` 上 87 passed、1 failed。红的是 `25e:334`（mania 键位区的采样帧数），与计数器的数值和不透明度无关；同一条复跑 4 次全绿，基线 4 次全绿。判为偶发，未证实，留给 leader 的全量回归看（见「回归」）。
- 合并后（现行 `20e3fc6d`）：`npm run check` 退出 0，9881 个单测、9 个工具测试全部通过（`check-34a84971.txt`）；本机 e2e 1 passed（`e2e-local-merged-34a84971.txt`）；远端 `c-keycnt-green-3`（e2e ×3，`20e3fc6d`）：3 passed（51.7 s，远端 NVIDIA RTX 4090 D）。

## 核对

- 官方依据成立：`osu.Game/Screens/Play/HUD/KeyCounterDisplay.cs:41`（`duration = 100`）、`:70-80`（`Content.FadeTo(visible ? 1 : 0, duration)`，`Content.AlwaysPresent = visible`）。
- 缓动：`FadeTo` 缺省 `Easing.None`（`osu.Framework/Graphics/TransformableExtensions.cs:323`，`pinned-framework-2026.629.0`），即线性。brief 的「缓动按官方」取线性。
- 位置：审计写的 `src/settings/KeyCounter.svelte:68`（`{#if visible && legacy}`）与 `:109`（`{:else if visible}`）与修前代码一致。
- 开局也是淡入：官方 `Content` 初值 `Alpha = 0`（`KeyCounterDisplay.cs:32-36`），`LoadComplete` 时 `UpdateVisibility()` 就 `FadeTo(1, 100)`（`:59-68`）。所以修复对开局路径同样生效，这是真实可见的差别。
- 审计的复现步骤不成立：设置抽屉在游玩相位里不渲染（`src/App.svelte:405` `want = settingsOpen && !inGameplay`），`:699` 强制关闭，`:723` 工具栏快捷键 `toolbarShortcutsEnabled: () => !inGameplay`。`inGameplay`（`:689`）只看 `screen.phase === 'playing'`，暂停不改相位：`:1194` 是创建时的初值，`:1413` 与 `:1433` 是之后的相位变化，都不在暂停路径上。远端 `c-keycnt-red-1` 的失败现场（`red-1-art/`）里 Ctrl+O 之后 `.settings-overlay` 始终没有 `data-shown`，与此一致。
- 所以审计「只在实况中改设置时遇到」在当前构建里不可达。修正为：当前可达的只有开局挂上的瞬时出现。

## 改动

- `src/settings/keyCounterFade.ts`（新）：`use:keyCounterFade` action。显隐变化时用一条线性 Web Animation 把根元素的不透明度从此刻的值走到目标（起点由 `animateNow` 定在创建那一刻，`src/design/animateNow.ts`）；中途改向从当前值接着走；淡出用 `fill: forwards`，走完调 `onHidden`；`destroy` 取消动画。
- `src/settings/KeyCounter.svelte`：挂载改为 `mounted` 状态（可见时挂上，淡出走完由 `hideFinished` 摘掉），两个根元素挂 action，去掉 `{#if visible}` 的瞬切。布局、数据、样式、testid 都不动。
- `src/settings/keyCounterFade.test.mts`（新）：6 条单测，假节点与假时钟。
- `tests/255-key-counter-fade.spec.ts`（新）：1 条 e2e，开局路径（见「先红」）。

## 先红

- `8d1d6b15`，实况暂停 → Ctrl+O → 切换计数器（审计原复现路径）：远端 `c-keycnt-red-1` 2 failed，两条全部卡在 setup（抽屉没有 `data-shown`），没有到淡出判据。这条路径走不通，作废。证据 `red-1-pause-path-setup-fail.txt`、`red-1-art/`。
- `789b9766`，同一路径的修订（淡出中途改向）：排队时被取消，没有跑出结果；随 `8d1d6b15` 作废。
- `5e8a12f6`，开局路径（现行 e2e，改前）：远端 `c-keycnt-red-3` 1 failed，红在预期的断言上：`第一帧不透明度应从 0 起（瞬时出现时是 1），实测 1`。证据 `red-3-remote-pre-fix-summary.txt`、`red-3-remote-pre-fix-chunk.txt`、`red-3-remote-env.txt`。
- 单测 `keyCounterFade.test.mts` 是在 action 写完之后才写的，不是先红写的。补做的先红对照：把同一份测试文件跑在空实现上（`unit-stub-implementation.txt`，只导出同名符号、什么也不做），6 条里 5 条红（`unit-stub-red.txt`）；剩下那条是 100 ms 常量，空实现也导出了它，所以不红。

## 改后

- 合并后（代码 `20e3fc6d`）远端 `c-keycnt-green-3`（e2e ×3，`--repeat-each=3`）：3 passed（51.7 s，远端 NVIDIA RTX 4090 D，`PASS-NVIDIA-WEBGL`；环境见 `green-3-remote-env.txt`）。拟合读数（`green-3-fit.json`，同名文件同样只留最后一次运行）：对线性 100 ms 淡入的最大误差 0.004，拟合时长偏差 0 ms；拟合起点比挂载前最后一帧晚 102 ms（green-2 为 80 ms）。两次偏移不同，与上文的推断一致，仍未用 trace 核实（`green-3-remote-summary.txt`、`green-3-remote-chunk.txt`、`green-3-fit.json`）。
- 合并前（代码 `0bd9f2b1`）远端 `c-keycnt-green-2`（e2e ×3，`--repeat-each=3`）：3 passed（51.2 s）（`green-2-remote-summary.txt`、`green-2-remote-chunk.txt`）。拟合读数（`green-2-fit.json`，同名文件每次运行覆盖，这里只有最后一次的读数，其余两次没有保留）：对线性 100 ms 淡入的最大误差 0.004（占 1 的比例，断言上限 0.12）；拟合时长偏差 0 ms。拟合起点比「挂载前最后一帧」晚 80 ms：我判断这是采样的时间基准（采样戳是帧开始时的 rAF 时间，挂载那次在一段长任务里执行，读数晚于戳），动画的起点与挂载同时。这一条是推断，没有用 trace 核实。
- 本机 e2e：`node tools/local/e2e.mjs c-keycnt 42640 --gpu tests/255-key-counter-fade.spec.ts`。第一次带构建时拿不到浏览器锁（rc=75，`e2e-local-attempt1-lock75.txt`），`--no-build` 复跑 rc=0：1 passed（27.4 s），在 `785d7789` 上（`e2e-local-pass.txt`）。合并后在 `20e3fc6d` 上带构建重跑：1 passed（18.2 s；前两次拿不到浏览器锁、退出码 75，排队重试，第三次拿到锁跑完，rc=0）（`e2e-local-merged-34a84971.txt`）。
- 单测：`keyCounterFade.test.mts` 6/6 绿（`unit-keyCounterFade.txt`）。
- `npm run check` 在 `0bd9f2b1` 上退出 0：9870 个单测、9 个工具测试全部通过（`check-tail.txt`）。

## 回归

- 远端 `c-keycnt-reg-2`（代码 `0bd9f2b1`，12 个文件，分两块）：87 passed，1 failed。
  - 唯一红的是 `tests/25e-playback-input-feedback.spec.ts:334`（T5 mania 回放：键位区按下态）：`第 1 列按住期间应采到帧（至少 2 帧才能证明「保持」）`，期望 ≥ 2，实测 1。这条断言数的是键位区的采样帧，不读按键计数器的数值，也不读计数器的不透明度；计数的断言（`key0:1, key1:1, key2:0, key3:1`）在它之后，没有跑到。
  - 票面点名的 122-ux-hud（6 条：D-01 两条、D-06、D-03、D-04、D-02）、48j（6 条）、243（2 条）都绿。
  - T5 复跑（`--repeat-each=4`，只跑 `:334`）：`0bd9f2b1` 4 passed（`c-keycnt-t5-mine.log`）；集成基线 `<pruned>` 4 passed（`c-keycnt-t5-base.log`）。所以共 5 次跑 `0bd9f2b1` 只红过 1 次（reg-2 那一次），基线 0/4。
  - 判断：这条断言数的是键位区 60 ms 窗口里的 rAF 采样（`tests/helpers/input25e.ts:187-217`，只读 `__owManiaColumns()` 的逻辑态与计数行的文字），不读计数器的 DOM 不透明度。本票在计数器上新增的只有挂载时 100 ms 的 WAAPI 淡入，T5 的窗口在 2000–4150 ms，早已结束。红的那一次只采到 1 帧，像是远端共享机上的单帧停顿。证据只有 1 次红加 4 次复跑，不能完全排除，我没有再加跑。请 leader 在全量回归里留意这条是否复现；若复现，归因到基线的同一条也要比。
- 受影响面（`git grep` 找到的用到计数器的 spec）：`07b-hud-argon`、`25e-playback-input-feedback`、`32b-settings-reach-game`（FPS 表与计数器不重叠）、`39i-legacy-hud-skin`（旧版形态，同一 action）、`47u-replay-overlay-layout`、`48l-replay-seek-keycount`、`20c-mania-sliding-samples`、`22d-mania-rate-hit-windows`、`122-ux-hud`（D-01）、`122-ux-hud-shots`、`243-gameplay-start-frames`、`48j-hud-overlay`。票面点名的 122-ux-hud、48j、243 都在回归清单里。
- 本机没有跑存量 spec（浏览器锁排队长，回归一律走远端）。
- 合并后（`20e3fc6d`）只重跑了本段 spec（远端 green-3）与 check。存量 spec 没有在合并后的代码上重跑，交 leader 的全量回归。

## 截图（视觉验证，三轮）

- 第一轮（`785d7789` 的构建，冻结动画在 0 / 25 / 50 / 75 / 100 / 200 ms，1280×720 与 1920×1080，DPR 2，`frames-round1/`）：看了 1280 的 0、25、50、100 ms 与 1920 的 50 ms。0 ms 空，25 ms 淡，50 ms 半，100 ms 满；淡入期间几何不动，两个视口一致。没有需要改的。
- 第二轮（真实渲染的慢放）：第一次跑出的读数全是 0，这是测试本身的错：CDP `Animation.setPlaybackRate` 把整条文档时间线减速，而动画起点用 `performance.now()`，两者不同步，动画停在负的本地时间上。这一轮的图已丢弃，只留它的读数记录（`round2-invalid-log/`）。把速率改成只作用在计数器自己的动画上（0.05）后重跑，见 `round2b-slowmo/`。读数：不透明度与动画的 currentTime 逐点相等（1280：3 ms 0.030 … 95 ms 0.952，100 ms 为 1.000；1920 同样），即真实渲染的值就是线性曲线。看了 1280 的第 4 张（约 45 ms，半淡）与 1920 的第 8 张（约 95 ms，几乎满）：淡入中间的样子正常，几何与终态一致。这一轮没有需要改的。
- 第三轮（合并后的树重新构建，不带 `--no-build`，DPR 2，`frames-final/`）：冻结帧 0 / 25 / 50 / 75 / 100 / 200 ms 的不透明度为 0 / 0.25 / 0.50 / 0.75 / 1 / 1，两个视口一致；真实渲染慢放的读数与 currentTime 逐点相等（1280：6 ms 0.059 … 97 ms 0.965，100 ms 为 1.000；1920：20 ms 0.199 … 100 ms 0.996）。看了 1280 慢放的第 3 张（约 51 ms，0.512）与 1920 冻结的 25 ms（0.25，暗）：与第二轮一致，几何不动，没有需要改的。三轮之间产品代码没有改动，只改过第二轮的测试驱动（见上）。
- 没有看的：旧版形态（39i 皮肤）的计数器。它与 Argon 共用同一个 action，但没有截图。

## impeccable

`impeccable detect --json src/settings/KeyCounter.svelte`：`[]`（`impeccable-KeyCounter.json`）。`keyCounterFade.ts` 是 `.ts`，不在 detect 范围内。

## 旁支（范围外，交 leader 定）

1. 游玩中设置抽屉与工具栏快捷键在暂停时也被挡。本仓：`src/App.svelte:689`（`inGameplay` 只看 `screen.phase`，暂停不改相位）、`:405`、`:699`、`:723`。官方：`osu.Game/Screens/Play/Player.cs:547-559`（暂停时 `inBreak` 为真，`playingState = Break`，`OverlayActivationMode = UserTriggered`；只有判定中才 `Disabled`），`osu.Game/Overlays/Toolbar/Toolbar.cs:276`（`blockShow = hiddenByUser || OverlayActivationMode == Disabled`，暂停时只剩用户自己收起工具栏的情况会拦）。这与官方不符，也是 D-N3 复现步骤不可达的原因。要不要照官方改，是产品行为，归 leader 裁；建议开票。
2. 审计 D-N3 的严重度（低，inferred）要重看：修后在当前构建里可见的只有开局淡入。
3. 旧版形态（39i）的计数器没有截图验证，只有同一 action 的单测与 e2e 覆盖的 Argon 形态。
