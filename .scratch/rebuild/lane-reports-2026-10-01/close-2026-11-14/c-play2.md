# c-play2 段报告：48a → 48l

- 分支 `impl/c-play2`，基于 `53260b82`；集成分支并入过七次（`5880645f` → `0d8908ad`，`9bfaa0bb` → `0d9ae6e6`，`<pruned>` → `<pruned>`，`39653798` → `29003fa2`，`aa3cf019` → `9b79dd63`，`28df0aaa` → `d052ee50`，`3bcd8816` → `6d43d6d2`），都无冲突。
- 本段提交：`3423adec`（48a）、`a324ddec`（48l）、`eeb9e112`（48a spec 修正），之后是证据与报告。
- 证据目录 `c-play2/`（同名子目录），文件名见各票。

## 48a 等故事板尾声时的 Esc 与失焦

**处置：已做。**

### 核实

- 官方 `Player.checkScoreCompleted`（`Player.cs:805-850`）：`HasPassed = true`（`:833`）、`ValidForResume = false`（`:837`），`storyboardStillRunning` 时只 `skipOutroOverlay.Show()`（`:839-847`）。
- `pausingSupportedByCurrentState`（`:1054-1060`）要求 `ValidForResume`，所以为假：Esc → `PerformExitWithConfirmation`（`:642-666`）落到 `PerformExit`，`HasPassed && !isRestarting` → `progressToResults(false)`（`:684-688`）；暂停键（`GlobalAction.PauseGameplay`）在实况里走同一个 `HoldForMenuButton` → `Confirm`（`HUD/HoldForMenuButton.cs:320-331`）。失焦 → `updatePauseOnFocusLostState` 第一句返回（`:569`）。
- 本仓 HEAD：等尾声时状态仍是 `playing`，`requestPause` 不知道已通关——实况 Esc / 失焦都弹暂停菜单，观看 Esc 退回选歌页（`quitRun`）。
- brief 说「标志取 `decideOutro` 的输出，不另判」：状态机加输入 `awaitingOutro`，`Gameplay` 传 `outroRun !== null`（尾声按钮实例由帧循环按 `decideOutro(...).overlay` 挂摘，`syncOutroOverlay`）。
- **多做的一条**：按住快速退出（`quickExit`，官方 `PerformExit(skipTransition: true)`）走的是同一个 `HasPassed` 分支，等尾声时同样去结算（原先是 `quitRun`）。同一根因、同一行官方代码，一并改了，有单测。

### 红 → 绿

- 单测 `gameplayPlayState.outro.test.mts` 7 条，改前 4 红（`48a-unit-red.txt`），改后 52/52（含原有三份状态机单测，`48a-unit-green.txt`）。原有用例一条没改。
- e2e `tests/48a-outro-wait-exit.spec.ts` 3 条，改前全红（`red-e2e-base-48b2d607.txt`：①③ Esc 之后结算页没出现、② 失焦后谱面时间停了）。
  - ① 实况 Esc（按下时谱面时间 < 3500）：3 s 内进结算页，进结算页之前记到的状态只有 `playing`（没有 `paused`、没有排 1000 ms 延迟的 `resultsPending`），暂停菜单没出现过。
  - ② 实况 blur + `visibilitychange`（hidden）：谱面时间照走、仍是 `playing`、没有暂停菜单；尾声放完 `playing → resultsPending`，`resultsPending` 在 ≥ 6900 ms。
  - ③ Autoplay 观看 Esc：进结算页，不是选歌页；之前只有 `playing`。
  - 状态日志不断言 `finished`：进 `finished` 的同一拍 App 换成结算页、游玩屏卸载，这一格常来不及写进 DOM（第一次全量里 3 条因此红，见「本机 e2e」；37c 同样只断言没有 `resultsPending`）。

## 48l 回放 seek 之后的按键计数

**处置：已做。**

### 核实

- 官方 `InputTrigger.cs:52-68`：正向播放按下 +1、反向播放松开 −1；方向取 `Clock.Rate >= 0`（`KeyCounterActionTrigger.cs:26`、`:35`）。帧稳定时钟倒着经过落点之后的帧，于是计数 = 时刻 ≤ 落点的按下次数，按下态 = 落点那一刻按着的。
- 本仓 HEAD：`KeyCounterStore` 只有 +1 与清零；`performSeek` 往回 seek 不碰计数器，之后再播把落点之后的按下又加一遍。另外两处同根：
  - 观看暂停中往前 seek，追帧喂的按下被 `playState !== 'playing'` 门挡掉不计——与「追帧照旧每个按下 +1」不符；
  - osu 不指明动作的合并松开（`kind: 'up'`）换不出键 id，计数器的按下态一直亮着（自动挡、这类回放都是）。合并松开只在左右键都放开时发（`InputCapture.ts:322` 的 `activeClickActions.size === 0`、`:392`），所以它等于两个键都松开。brief 要求 seek 后「按住集合 = 落点那一刻按着的」，连续播放这一侧不修就对不上，一并修了。

### 做法（与 brief 字面的差别）

brief 的接口写「把计数与按住集合设成给定值（或按动作减计数）的入口；数字来自回放帧」。实现选了后者的一般形式：`KeyCounterStore` 的按下 / 松开带通知里的谱面时刻（就是回放帧的时刻）记下，新 `rewindTo(T)` 撤掉 T 之后的那些，重算计数与按下态；`reset` 不变。`performSeek` 在挂着回放、走回退分支（`ruleset.seekTo` + `replayPlayer.seekTo`）时同步调它；没挂回放（实况）不碰。
理由：数字本来就来自回放帧——每一次被记下的按下都是某个帧经 ruleset 施加后发出的通知，时刻就是帧时刻；撤回到 T 与「帧里时刻 ≤ T 的按下次数」逐一相等。这样不用为四个模式另写一份「哪种帧算按下」的分类（那会是 brief 说的「另起一份判定」，且与各 ruleset 的通知条件——osu `heldOnly`、taiko `blocked`、mania 越界列、catch `position`——容易走样）。官方的做法也正是倒着撤销，不是重新数。

### 红 → 绿

- 单测（`48l-unit-red.txt` → `48l-unit-green.txt`，25/25）：`keyCounterStore.test.mts` 两条（`rewindTo`）、`gameplayKeyCounter.test.mts` 两条（`feedKeyCounter`：osu 合并松开、实况暂停门）、新 `gameplaySeek.keyCounter.test.mts` 四条——真实 `ReplayPlayer` + 真实 `KeyCounterStore` 经 `performSeek`：从 4000 往回到 2300 计数与按住集合、往回再播回原处不重复、往前 seek 追帧等于连续播放、没挂回放不动。预期值从帧表手数。
- e2e `tests/48l-replay-seek-keycount.spec.ts` 2 条，改前全红（`red-e2e-base-48b2d607.txt`：taiko 往回 seek 之后计数没退回；osu 连续播放后按下态卡在 `leftButton,rightButton`）。每个检查点读 `__owWatchProbe().playfieldTimeMs`，预期从帧表数：taiko 连续播到 ~5000（A）→ 往回 seek 到 3020（B，一下按着）→ 再播过 A → 暂停中往前 seek 到 9030；osu 连续播放后按下态熄灭 → 往回 seek 到右键按着的时刻 → 再播。
- 实况计数：`feedKeyCounter` 的按下门在实况仍是 `playState === 'playing'`，`performSeek` 没挂回放时不调 `rewindTo`（单测「没有挂回放的 seek」）。

## 本机 e2e

命令：`node tools/local/e2e.mjs c-play2 42661 --gpu <spec…>`（RTX 4060 Laptop）。

1. **第一次，20 份 spec、131 条**（本段三份 + 受影响的 `22g 27-3-watch-controls 25d 47t 47u 33d-i18n 44d 50a 50b 37c gameplay-pause-fail gameplay-results-delay-focus 25e 07b 32b 39i 27-3d-catch-up`）：**123 过、8 红**，全是测试一侧（`e2e-run1-tail60.txt`，完整日志被第二次覆盖）：
   - `48a` ×3：状态日志断言了 `finished`，但进 `finished` 的同一拍游玩屏卸载，这一格没写进 DOM；其余断言（结算页出现、没暂停菜单、谱面时间照走）都过了。改成断言进结算页之前只有 `playing`（或 `playing → resultsPending`），同 37c。
2. **第二次，修正后的 `48a 33d-i18n 48l`、17 条：17 过**（`e2e-run2.txt`）。
3. **第三次（交付前，`<pruned>` = 并入 `9bfaa0bb` 之后）**：本段三份 7 条 + 远端红过的 `36b:293`、`37b:590`、`47r:123`：**9 过、1 红**（`e2e-run3-final.txt`）。本段 7 条、`37b:590`、`47r:123` 全过；`36b:293` 红，报错与远端基线完全相同（见下表与「范围外发现」5）。
4. **远端**（leader 新开的 RTX 4090 D 门禁，提交 `eeb9e112`，标签 `c-play2-affected-1`）：本段三份 + `33d` + 「影响面」里列的 19 份存量 spec，结果见下「远端回归」。

### 远端回归（Linux + NVIDIA；读数与本机不一致处以本机 `--gpu` 为准）

每个标签的汇总与逐条结果摘在 `remote-summary.txt`（原始日志在主仓库 `<gate-dir>/<标签>*.log`）。

`c-play2-affected-1`（23 份、210 条）：**206 过、4 红**，本段三份与 `33d` 全过。4 条红逐条对了集成分支基线（同一远端、同时段跑）：

| 用例 | 基线（不含本段） | 本段 | 结论 |
| --- | --- | --- | --- |
| `36c:238` 模糊 σ（DPR 2）最大偏差 17.7 > 12 | — | 红 | 远端在 `e657c737` / `3feebf9d` / `9047efa8` / `2634932b` 的全量里都是这一条红（`F2-4` `F512-3` `FF2-3` `S9c-2`），DPR 1 那条过。远端读数问题，与本段无关 |
| `47r:123` 失败层「退出」后改视口 | `9bfaa0bb` ×4：5/8 红（`c-play2-cmp-base-3`） | `0d9ae6e6` ×4：5/8 红（`c-play2-cmp-after-3`） | 两边一样，远端既有；本机 `<pruned>` 过 |
| `36b:293` 两个 stage 的 dim 应到 0.7（读到 NaN） | `5880645f` ×3：2 红；`9bfaa0bb` ×6：4 红（`c-play2-cmp-base-1/2`） | `eeb9e112` ×3：3 红；`0d9ae6e6` ×6：6 红（`c-play2-cmp-after-1/2`） | 基线同样的报错、同样常红：这条要在「起播后 800 ms ～ 300 ms 的圈被判 miss」约 1.6 s 的平台上读到 0.7，计分完成后游玩屏进结算、钩子返回 null 即 NaN，远端轮询常错过。本段没有改动起播、计分或故事板。本机 `<pruned>` 也红了一次，报错相同；基线本机没跑（要另开一份带依赖的基线工作树再排一次浏览器锁），以远端同时段基线同样常红为据判为既有，见「范围外发现」5 |
| `37b:590` 静态背景压暗 0.7 读到 0 | `5880645f` ×3、`9bfaa0bb` ×6：全过 | `eeb9e112` 首跑 1 红、×3 1 红；`0d9ae6e6` ×6：全过 | 最终提交 6/6 过，本机 `<pruned>` 过；本段没有改动背景路径 |

`c-play2-final-1`（并入 `9bfaa0bb` 之后的 `<pruned>`；本段三份 + 本段改过断言的 `33d 22g 44d 47t` + `27-3-watch-controls 25e 37c`）：**74 过、0 红**。

`c-play2-final-2`（并入 `39653798` 之后的 `29003fa2`，含 `<pruned>`；本段三份 + `33d 22g 44d 47t 50a`）：**43 过、1 红**——`44d:636` C14「分析开关 hide-cursor 整行悬停」没听到悬停音。对照 ×4：基线 `39653798` 4/4 过、`29003fa2` 4/4 过（`c-play2-cmp-base-4` / `c-play2-cmp-after-4`），偶发。

`c-play2-final-3`（最后并入 `28df0aaa` 之后的交付提交 `d052ee50`；本段三份）：**7 过、0 红**。

## check

`npm run check` 在 `6d43d6d2`（最后一次并入 `3bcd8816` 之后）退出 0：9216 条单测全过（并入 `5880645f` 后 9120、`9bfaa0bb` 后 9148、`39653798` 后 9213、`aa3cf019` 后 9215、`28df0aaa` 后 9216，每次并入后都跑过）。末 20 行在 `check-tail20.txt`。`aa3cf019` 相对 `39653798` 只改了测试（`src/*.test.mts` 两份、`tests/` 三份）；`28df0aaa` 只改选歌页（`SongSelect.svelte`、选歌页 i18n、`officialEasing`、选歌页的 spec），与本段改过的文件不重叠；`3bcd8816` 只改 `.scratch/rebuild/issues/` 下的票面，所以 `c-play2-final-3`（`d052ee50`）的端到端结果对 `6d43d6d2` 同样成立。

## 影响面（全量回归请 leader 跑）

改到的面与本机没跑、建议 leader 全量时留意的 spec（本机跑过的见上「本机 e2e」；下面列的已在远端 `c-play2-affected-1` 跑过，结果见「远端回归」）：

- **暂停 / 快速退出状态机**（`awaitingOutro` 只在为 true 时改走向；`Gameplay` 只在尾声按钮挂着、即通关后故事板还在放时传 true，平常的暂停 / 快速退出路径不变）：会走到尾声按钮的现有 spec 只有 `37c`（本机已跑）；普通暂停 / 快速退出用得多的有 `47r-exit-window-pageerror`、`21b-1-fail-overlay`、`16d-restart-loader`、`46a-a11y`。
- **按键计数**（`feedKeyCounter`：osu 合并松开熄灭左右键；观看时按下不再看 `playState`；`performSeek` 挂着回放的回退分支调 `rewindTo`）：`27-3-seek-budget`、`24c-interleave-held-state`、`24c-blocked-press-held-state`、`24e-slider-head-key-rule`、`24e-replay-fidelity`、`24c-replay-fidelity`、`20c-mania-sliding-samples`、`22d-mania-rate-hit-windows`（后两者只读计数器行数，不受影响）。

## 范围外发现

1. **按住 HoldForHUD（缺省 Ctrl）不会叫出被隐藏的 HUD。** `src/screens/Gameplay.svelte` 的 `showHud`（`:544`）只看 `hudVisibilityMode` 与 `localPlayingState`，`holdingForHud`（:740）只传给排行榜（`GameplayLeaderboard` 的 `holdingForHud`）。官方 `HUDOverlay.updateVisibility`：`if (holdingForHUD.Value) { ShowHud.Value = true; return; }`（`HUDOverlay.cs:338-342`），按下 / 松开都触发 `updateVisibility`（`:222`、`:397`、`:431`）。
2. **ToggleInGameInterface（缺省 Shift+Tab）在游玩屏没有接。** 官方 `HUDOverlay.OnPressed` 在 Never → HideDuringGameplay → Always → Never 之间轮换 `HUDVisibilityMode`（`HUDOverlay.cs:400-416`）；本仓只有改键面板里的文案（`src/settings/actionDescriptions.ts:60`），`Gameplay.svelte` 没有处理它的地方。
3. **HUD 隐藏是瞬时的，官方是 300 ms OutQuint 淡出。** `Gameplay.svelte:3265` 的 `.hud-hidden { display: none }`（32b 的选择，注释写明是为了「看不见」断言读真实渲染结果）；官方 `ShowHud` 变化时 `hideTargets` 做 `FadeTo(…, FADE_DURATION = 300, OutQuint)`（`HUDOverlay.cs:37-39`、`:220`）。
4. **皮肤的游玩区层随 HUD 一起隐藏。** 本仓 `SkinLayoutLayer container="Playfield"` 挂在 `ArgonHud` 里（`src/screens/hud/ArgonHud.svelte:338`），在 `.hud` 之内；官方 `hideTargets` 只有 `mainComponents`、`TopRightElements`、`rulesetComponents`、`TopLeftElements`（`HUDOverlay.cs:178-183`），`PlayfieldSkinLayer` 不随 HUD 可见性隐藏。HUD 可见性设为 Never 时两边不一样。
5. **`tests/36b-storyboard-gameplay.spec.ts:293` 在集成分支上常红（不是本段引入）。** 报错恒为 `:317-322`「两个 stage 的 dim 应过渡到平台值 0.7」、最后一次读数 `[NaN, NaN]`：远端基线 `5880645f` ×3 红 2、`9bfaa0bb` ×6 红 4（`c-play2-cmp-base-1/2`），本段提交远端 ×10 全红，本机 `<pruned>` 红 1/1；更早的远端全量（`3feebf9d`、`9047efa8`）里它是过的。读数机制：这段 poll 要求恰好等于 0.7，平台只在「起播 −1700 + 800 ms 过渡 ～ 300 ms 的圈判 miss（≈ 700 ms）」之间，而 poll 要等前一个「3 个精灵在场」的 poll 在 t ≥ 0 才开始；5 s 超时的最后一次采样落在故事板结束（3500）+ 结算延迟（1000）之后，游玩屏已卸载，`__owStoryboardState` 返回 null，于是报 NaN——真正的问题是平台期内的采样没有读到恰好 0.7（时序不够或数值不是精确 0.7），本段没有往下查。建议开 `needs-triage` 票。

