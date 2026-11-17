# c-judge2：181 判定采样不随帧步长变；180 被动判定时刻细节

分支 `impl/c-judge2`，基于集成分支 eda14dd4，交付前并入到 0c7f4e53。证据在 `c-judge2/181/`、`c-judge2/180/`。本段只改 `src/modes/osu/OsuRuleset.ts`、`src/modes/osu/cursorTrack.ts` 与单测，另加一个读数 spec `tests/181-judgement-sampling-perf.spec.ts`；不碰 `.svelte` / CSS，无 impeccable 项、无截图项（用户看得见的只有分数 / 连击 / HP 读数）。taiko / mania 核对后一致，没改。

## 181：滑条跟踪 / tick / 尾宽限按 1 ms 网格补采样

### 官方的推进步长（pinned-b11b274d，osu-framework pinned-framework-2026.629.0）

- 更新频率：`GameHost.updateFrameSyncMode`（`osu.Framework/Platform/GameHost.cs:1327-1378`）：`updateLimiter = 刷新率 × 2`，默认 `FrameSync.Limit2x`（`FrameworkConfigManager.cs:42`）再 × 2，即刷新率的 4 倍；上限 `maximum_sane_fps = 1000`（`:1314-1325`，注释「We only harvest input at 1000hz」）。60 Hz 屏约 4.17 ms 一次，≥ 250 Hz 屏为 1 ms。
- 帧稳定：`FrameStabilityContainer.UpdateSubTree`（`osu.Game/Rulesets/UI/FrameStabilityContainer.cs:107-124`）每次更新至少推进一次整棵子树；落后时每步至多 1000/60 ms（`applyFrameStability`，`:254-278`）。
- 回放：`updateReplay` → `FramedReplayInputHandler.SetFrameFromTime`（`osu.Game/Rulesets/Replays/FramedReplayInputHandler.cs:127-164`），越过下一回放帧时这次更新停在该帧时刻，所以每一回放帧都有自己的一次更新；两帧之间按更新时刻插值光标（`OsuFramedReplayInputHandler.cs:24`）。`FrameAccuratePlayback` 游戏里没人设（只在测试里），重要区段不额外停。
- 判定：每次更新 `SliderInputManager.Update` → `updateTracking(IsMouseInFollowArea(Tracking))`（`SliderInputManager.cs:72-76`），同一次更新里 tick / 尾读这个 Tracking（`:142-177`）。

所以官方的采样点 = 每次更新（≥ 1 ms 间隔，随屏幕刷新率变）+ 每个回放帧。官方自己也随刷新率变；本仓取它的上限 1 ms 作为固定网格：网格点只由谱面时间决定，advance 按多大步长调都落在同一组整毫秒（加上回放帧与 advance 自己的时刻）上，判定与渲染帧率无关。

### 改动

- `OsuRuleset.samplePassiveBefore(until)`：advance 与输入前的扫除在 (上次采样, until) 里每个整毫秒补一次圆圈被动 miss 与滑条跟踪 / tick / 尾的求值（与 `passivePass` 同一套判据；不发滑条循环音、不推转盘——转盘按光标采样逐点积分，本来不随帧步长变）。判定照常进 176 的批，帧末按实际时刻排序入账。扫描跳过已判完的前缀、按开始时刻提前停；`seekTo` 从重推起点接着采。
- 性能配套（结果不变）：`CursorTrack.positionAt` 历史时刻改二分（原来从头线性扫描，现场 1000 Hz 指针一局几十万采样）；`isDownAt` 从后往前找；`isTrackingAt` 读光标用不分配版本；一次补采样内同一滑条的打头键解锁时刻记一次。
- `OsuRuleset.feedback.test.mts` 追踪切换用例：松开 1050 后记 false 的时刻 1060 → 1051（网格上松开后的第一个采样点；原来是下一次 advance 的时刻）。

### 先红

`src/modes/osu/OsuRuleset.subframeSampling.test.mts`（seam：`ReplayPlayer.advanceTo` + `getScoreState()`），改前 2/2 红（`181/red.txt`）：
1. 光标只在两帧之间（约 1207.5–1212.5）扫过尾宽限窗里的球：1 ms 步进尾 hit（连击 2），16 ms 步进尾 miss。
2. 176 stepfuzz（生成器原样搬进测试）overlap 组 176 后仍随步长变的 15 张谱面：改前 15 张全不同。

### 改后与回归

- 单测 2/2 绿；`src/modes` + `src/scoring` + `src/replay` 3007/3007。
- 步长对拍（`181/stepfuzz.tmp.mts.txt`，176 的生成器、种子 3、autoplay）：

  | 组 | 张数 | 16 vs 1 改前 | 16 vs 1 改后 | 16.67 vs 1（60 Hz）改前 → 改后 | 6.94 vs 1（144 Hz） | 33.3 vs 1（30 Hz） |
  | --- | --- | --- | --- | --- | --- | --- |
  | overlap | 300 | 15 | **0** | 16 → **0** | 10 → **0** | 19 → **0** |
  | near | 300 | 0 | 0 | | | |
  | seq | 150 | 0 | 0 | | | |

  改后与 176 比（`181/cmp.tmp.mjs.txt`）：overlap 变了的恰好是那 15 张，每张 16 ms 读数都变成 176 的 1 ms 读数，全部比 176 的 16 ms 分数高（没有一张变低）；near / seq 一张没变。1 ms 步进的读数本身不变（1 ms 步进本来就逐毫秒采样）。
- 12 组计分夹具（172 的 `measure67`）：`181/fixture-after.txt` 与 176 `fixture-after.txt` 逐字节相同。
- `npm run check` 9742/9742（181 提交时）。

### 帧耗时

- 远端成对（RTX 4090 D，`tests/181-judgement-sampling-perf.spec.ts`，48 s 重叠滑条 autoplay，每局量谱面时间 5–20 s，`--repeat-each=3`，每轮新浏览器：冷 = 第一局、暖 = 同一浏览器第二局；改前 5b6e1878 = eda14dd4 + 读数 spec，改后 64592301；两次相隔约 5 分钟、各占一个槽位）：

  | 档 | 指标 | 改前（3 轮） | 改后（3 轮） |
  | --- | --- | --- | --- |
  | 冷 | 帧间隔 p50 / p95 | 16.7 / 16.7–16.8 | 16.7 / 16.8 |
  | 冷 | > 25 ms 帧（约 895 帧中） | 4, 7, 2 | 5, 2, 3 |
  | 冷 | ScriptDuration / 帧 | 5.62, 5.74, 5.61 ms | 5.83, 5.92, 5.72 ms |
  | 冷 | TaskDuration / 帧 | 11.89, 11.80, 11.77 ms | 11.95, 11.77, 11.81 ms |
  | 暖 | 帧间隔 p50 / p95 | 16.7 / 16.7–16.8 | 16.7 / 16.7–16.8 |
  | 暖 | > 25 ms 帧 | 3, 4, 1 | 2, 1, 1 |
  | 暖 | ScriptDuration / 帧 | 5.54, 5.66, 5.66 ms | 5.62, 5.76, 5.73 ms |
  | 暖 | TaskDuration / 帧 | 11.77, 11.76, 11.83 ms | 11.82, 11.73, 11.84 ms |

  帧间隔与长帧没有回退；脚本时间每帧多约 0.1–0.15 ms（冷）/ 0.08 ms（暖），在总任务时间里看不出来（± 0.05 ms 内）。这一轮是在 unlockMemo / 不分配读光标之前测的，之后 node 读数又降了一截（下条）。
- node 探针（同一进程，最好 5 次）：同一谱面 autoplay 每帧 ruleset 耗时改前 0.011–0.020 ms、改后 0.025–0.032 ms（`181/autobench.tmp.mts.txt`）；现场形态（1000 Hz 指针、5 分钟滑条谱，`181/livebench.tmp.mts.txt`，`bench-live-*.txt`）本机负载很重、墙钟噪声大，按 CPU profile 看改后多出来的是 `isValidTrackingKeyAt`（打头键规则的线性扫描），已用补采样内记一次压掉大半。

## 180：被动判定时刻细节

### 第 1 项：被头卡住的 tick 读哪一刻的跟踪 —— 不一致，已改

- 官方：tick / 折返要等头判完（`SliderInputManager.cs:171-172`），放行那次更新读这次更新算出的 Tracking（`:72-76`，`:174-177`）。尾在结束之后才放行时同理，且结束之后只要还没判完 Tracking 照常更新、跟随点夹在结尾（`:263-266`、`:191`）。
- 原实现：读 tick 自己时刻的跟踪（`evalTime = Math.min(n.time, trackTimeMs)`，核对时在 `OsuRuleset.ts:1750`，与票面一致）。
- 改：`advanceSlider` 认出「上一次采样时已经到期却没判」的嵌套物件（只可能是被卡住的），读放行这次采样的跟踪（`trackingAtRelease`；结束之后用 `isTrackingAt(…, pastEnd)`），在批里的时刻记放行时刻。没被卡住的照旧读自己时刻（181 之后两者最多差 1 ms）。
- 先红：`OsuRuleset.passiveTiming.test.mts` 第 1 条：OD 0、头没人点、tick 1125 时在跟踪、1160 起离开；官方放行（> 1200）时已离开 ⇒ miss，最高连击 0；改前 16 ms 与 1 ms 都是 1（`180/red.txt`）。

### 第 2 项：转盘转满一圈的 tick / bonus 入账先后 —— 不一致，已改

- 官方：`DrawableSpinner.UpdateAfterChildren`（`DrawableSpinner.cs:318-330`）先 `base.UpdateAfterChildren()`（转盘自己的 `CheckForResult`，`:247-272`），再 `updateBonusScore()`（`:335-361`）当场入账；转动量在处理指针事件的那次更新加上，所以入账时刻 = 跨过整圈的那个光标采样所在的更新。
- 原实现：`onSpinnerSpinCompleted` 立即入账（不进批），排在本帧全部被动判定之前。核对：回放与 autoplay 里跨整圈的采样都在上一次 advance 之后紧接着施加，它的时刻就是本批窗口的起点，立即入账恰好也是最早，**结果一致**；不一致的是两种情形：
  1. SO：旋转量按 advance 一次性加，整圈实际在 (上次, 本次] 里某个时刻完成，却排在本帧所有被动判定之前；
  2. 现场输入：输入前的扫除（`sweepPassiveBefore`）先把 (采样, 下一个输入) 之间的被动判定判掉、入账，转盘的采样要到帧末 advance 才消费，转满排到了它们后面。
- 改：转满的 tick / bonus 进批，时刻 = 跨整圈的采样时刻（SO 按线性插出实际完成时刻），同刻树序排在转盘自己的判定之后（`PASSIVE_RANK.spinnerSpin`）；扫除时先消费这次输入之前已到达的转盘采样（只换旋转量与转满入账，`processedUntilMs` / RPM / 阻尼仍在 advance 里按帧更新）；扫除开头把判定栈的键推到扫除时刻（与 advance 开头同一做法，批内重排后键不倒序）。`CursorTrack.samplesAfterSeq` 改二分起点（扫除每个指针事件都会调到，原来整表 filter）。
- 先红：同文件第 2、3 条（HP 上限 1、不掉血；圆圈被动 miss 早于转满、同在一个 16 ms 帧）：SO 改前 16 ms 0.970000 vs 1 ms 0.977459；现场改前 16 ms 0.977348 vs 1 ms 0.970000（`180/red.txt`）。
- 12 组计分夹具：`180/fixture-after.txt` 与 176 逐字节相同（全是 autoplay 转盘，按上面的核对本来就一致）。
- 顺带修掉的存量性能缺陷（为扫除消费转盘采样时量出来的）：`CursorTrack.samplesAfterSeq` 原来整表 `filter`，而 `advanceSpinner` 每帧对**每一个还没判定的转盘**（含还没开始的，它们的 `consumedCursorSeq` 是 -1）都调一次，开销 = 未判转盘数 × 全局光标采样数，随局内时间线性增长。现场形态探针（5 分钟谱、约 10 个转盘、1000 Hz 指针，`180/livebench.tmp.mts.txt`）：改前每帧 advance 平均 54.5 ms、最长 5.9 s，CPU profile 93.6% 在这一行（`180/livebench-spin-before.txt`）；改后（二分找 seq 与时刻两个下界中较晚的一个，结果与 filter 相同）平均 0.0085 ms、最长 4.2 ms，分数与连击逐位相同（`180/livebench-spin-after.txt`）。回放 / autoplay 的采样是 60 Hz，同样随局长增长，只是小一个量级。

### 第 3 项：taiko / mania 同一时刻的入账顺序 —— 一致（结果上），不改

两个模式进批的被动判定只有「不加分、不加连击、HP 不增」的几类，同一时刻之内谁先谁后改变不了任何状态：

- taiko（本仓 `TaikoRuleset.passivePass`）：Hit 过窗 Miss（官方 `DrawableHit.cs:109-116`）；大音符第二击过窗 IgnoreMiss（`DrawableHit.cs:220-237`）；鼓卷 tick 过窗 IgnoreMiss（`DrawableDrumRollTick.cs:54-59`）；鼓卷本体 IgnoreHit（`DrawableDrumRoll.cs:155-163`）；转盘到点未满 IgnoreMiss（`DrawableSwell.cs:133-155`；满了在按键那一下就入账，`:130-131`，本仓 `TaikoRuleset.ts:912`）。
- mania（`ManiaRuleset.passivePass` / `finishTailForcefully`）：note / 头 / 尾过窗 Miss（`DrawableNote.cs:85-92`，尾 `DrawableHoldNoteTail.cs:58-60`）；长条本体 IgnoreMiss、身体 ComboBreak（`DrawableHoldNote.cs:278-289`）。
- 这些结果：连击只会被清零（顺序无关）；分数不加；HP 增量都 ≤ 0，带 [0, 1] 夹取的累加对非正增量与顺序无关；失败时刻取判定的处理时刻，同刻相同；准确率只受 Miss 影响，同刻的 Miss 彼此等价。只有 hit events 的列表顺序会变（结算页统计不依赖顺序）。
- 官方同刻顺序本身（开始时刻晚的先，`HitObjectContainer.cs:179-187`）与本仓的加入顺序确实不同，但在上述结果集合里观察不到；以后若某个被动路径能产出加分 / 加连击的结果（例如 taiko 鼓卷 tick 的大音符被动 bonus 进批），需要补树序。

### 改后与回归

- 单测 3/3 绿；`src/modes` + `src/scoring` + `src/replay` 3007/3007（并入集成分支 46a3bdef 后 3015/3015）；27-2 掉血用例（`replayFailGate.test.mts`）原样通过。
- 步长对拍：overlap / near / seq 与 181 改后逐张相同（autoplay 里没有被头卡住的 tick），16 vs 1、16.67 vs 1 都是 0（`180/stepfuzz-after-*.txt`）。

## 交付前回归（远端，日志在 `c-judge2/remote/`）

| 轮 | 提交 | 清单 | 结果 |
| --- | --- | --- | --- |
| `181-reg-1` | 9c91653a（181） | 176 的 22 个 spec | 102 passed、2 failed：`27-2-replay-fail.spec.ts:377`（低通读数比值 1.52，`c-auto3.md:62` 记过的同一类墙钟抖动）与 `25d-replay-analysis.spec.ts:304`（还没开隐藏开关时光标周围亮像素 0）。两条在下一轮同一 spec 都过；25d 这条读的是 600 ms 处的光标像素，181 改的 `positionAtInto` 二分与原线性扫描取同一对采样（`cursorTrack.ts` 注释），判为偶发 |
| `final-reg-1` | 25d7debc（180 + 并入 46a3bdef） | `remote-list.txt` 30 个 spec | 148 passed |
| `final-spin-1` | 3a0b376d（`samplesAfterSeq` 起点追补） | 转盘 / 现场输入 8 个 spec（`final-spin-list.txt`） | 46 passed |
| `final-reg-2` | 55a1fb24（再并入 d7905405） | 同 30 个 | 148 passed |
| `final-reg-3` | ac582251（再并入 45acb989，173 渲染改动） | 同 30 个 | 148 passed |
| `final-reg-4` | 64559815（再并入 0c7f4e53，只动 `Results.svelte` / 主菜单 / 工具栏） | 30 个里经过结算页的 9 个（`final-results-list.txt`） | 54 passed |

`npm run check`：55a1fb24 9757/9757；ac582251 与 64559815 都是 9774/9774（`c-judge2/check-tail20-merged.txt` 是最后一次）。

## 受影响面

- 所有 osu! 被动判定：现场游玩、看回放、autoplay / Cinema、`resimulateReplay`、seek 后重推。判定结果只在「两帧之间发生跟踪变化 / 进出尾宽限窗」「头晚判卡住 tick」时改变；入账顺序只在「同一帧里转满一圈与被动判定」时改变。
- 追踪切换记录（`trackingTransitions`，跟随圈动画读）的时刻从 advance 时刻变成网格点，更早、更准。
- e2e：176 的 22 个回放 / 判定 spec，加转盘与现场输入相关的 8 个（清单 `c-judge2/remote-list.txt`）。

## 范围外发现

1. 现场游玩每个指针事件都整表扫一遍被动判定：`sweepPassiveBefore` → `passivePass`（`OsuRuleset.ts` 的 `passivePass`）遍历全部圆圈 / 滑条（`sliderPassiveDueAt` 还对每条滑条 `nested.some`）/ 转盘。1000 Hz 指针、5 分钟谱的现场探针里它占 ruleset CPU 的 55%（`181/livebench.tmp.mts.txt` 的 profile），每帧约 0.05 ms，随物件数线性。不是 parity 问题、不随局长增长；可以复用 181 的「已判完前缀 + 按开始时刻提前停」扫描游标。
2. `CursorTrack.earliestReleaseAt` / `isDownAt`（结果为 false 时）仍是 O(按键次数) 的线性扫描（`cursorTrack.ts`），每条跟踪中的滑条每次采样调一次；181 已在补采样内记一次解锁时刻，剩余开销很小。要彻底变成 O(log n) 需要给区间表维护前缀最大结束时刻。
3. taiko 鼓卷 tick 的大音符 bonus：官方是 tick 判完后的下一次更新被动入账（`DrawableDrumRollTick.cs:110-115`，结果取决于 tick 是否命中，可以是 LargeBonus），本仓在 tick 判定的同一调用里一并入账（`TaikoRuleset.ts:887-892`）。时刻差一次更新、不进批；本段没有展开核。
