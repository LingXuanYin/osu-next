# c-interp（收尾批次，2026-11-17）：172

分支 `impl/c-interp`，基于集成分支 86003880，交付前并入集成分支 a546a23c，再并入 76306b46（141 改了 PixiApp / Gameplay.svelte）。证据在 `c-interp/172/`。本段不改 `.svelte` / CSS，无 impeccable 项；用户看得见的变化是看回放 / autoplay 时光标在帧间平滑移动，由 17c R1 的 rAF 逐帧采样验证（见下），没有静态截图可比的差异。

## 172 回放 / autoplay 的光标在相邻两帧之间线性插值

### 核对

brief 成立，且比票面写的更确定：
- 官方 `OsuFramedReplayInputHandler.CollectReplayInputs`（pinned-b11b274d `osu.Game.Rulesets.Osu/Replays/OsuFramedReplayInputHandler.cs:24`）用 `Interpolation.ValueAt(CurrentTime, StartFrame.Position, EndFrame.Position, StartFrame.Time, EndFrame.Time)`；`StartFrame` = 不晚于当前时刻的最后一帧，`EndFrame` = 下一帧，没有帧之前两者都是第一帧（`FramedReplayInputHandler.cs:49-74`）；`SetFrameFromTime` 把时刻夹在 [frameStart, frameEnd]（`:166`）。`Interpolation.ValueAt(Vector2)`（pinned-framework-2026.629.0 `osu.Framework/Utils/Interpolation.cs:351-361`）：时长或偏移为 0 取起点，否则 `val1 + t·(val2 − val1)`。
- 本仓：`CursorTrack.positionAt`（`src/modes/osu/cursorTrack.ts`）本来就在**已记录的**采样之间插值，但 `ReplayPlayer.advanceTo`（`src/replay/player.ts`）对每帧是先 `advance(frame.timeMs)` 再 `applyInput`，所以判定查询的时刻永远晚于最后一个已记录的采样，`positionAt` 夹到上一帧——两帧之间光标停在上一帧，在下一帧的时刻也还是上一帧的位置。c-auto3 报告里「判定路径用 `positionAt` 在相邻帧之间插值，不依赖帧密度」这句在 172 之前不成立。
- 「重要帧」：官方 `inImportantSection`（`FramedReplayInputHandler.cs:106-117`）只在 `FrameAccuratePlayback` 为真时生效，游戏代码里没有任何地方设它（`git grep FrameAccuratePlayback` 只有 `osu.Game.Tests/NonVisual/FramedReplayInputHandlerTest.cs:397`），所以游戏里恒为假。始终生效的只有「时间越过下一帧时精确停在那一帧的时刻」（`:146-151`），本仓 `ReplayPlayer.advanceTo` 已经对每一帧 `advance(frame.timeMs)`，每一帧都被精确经过。这一半不用改。

### 做法

- `ReplayPlayer.advanceTo` 每次 `advance` 之前调 `ruleset.setReplayLookahead?.(frames, cursor)`（`AdvanceableRuleset` 上的可选方法；不实现的模式不受影响）。
- `OsuRuleset.setReplayLookahead`：从 `frames[cursor]` 起取第一个会记光标采样的帧（`applyInput` 里 move / down / up 记采样，actionUp 不记），交给 `CursorTrack.setLookahead`；没有了就清除。
- `CursorTrack`：`lookahead` 不是采样（不进 `samples`、不占序号、不参与转盘积分 `samplesAfterSeq`）。`positionAt` 在最后一个采样之后、下一帧之前的时刻按官方公式插值并夹到下一帧；一个采样都没有时取下一帧位置（官方 `currentFrameIndex == -1`）；`truncateAfter`（seek）清除它。现场输入从不设下一帧，现场行为不变。
- 官方是单精度运算，这里与 `positionAt` 原有的插值一样用双精度（判定链上的球位置也都是双精度），差在 1e-5 px 量级。
- `autoplay/osu.ts` 头注释里「advance 先于 applyInput，判定读到上一个采样」两段改成 172 之后的说法。

### 先红

- 单测 `src/modes/osu/OsuRuleset.replayInterpolation.test.mts` 4 条（seam：`ReplayPlayer.advanceTo` + `OsuRuleset.cursorPositionAt` / `getScoreState`），改前 4/4 红（`172/red.txt`）：
  1. 两帧间隔 16.7 ms、位移 (100, 50)，1008 ms 的读数 = ValueAt 手算 (147.9041916, 123.9520958)，改前读到 x=100；正好在下一帧时刻读数是下一帧位置。
  2. 第一帧之前读数是第一帧位置（改前 null）。
  3. 倒放 seek 之后插值两端是落点两侧的帧；seek 与下一次 `advanceTo` 之间不朝 seek 之前的「下一帧」插值。
  4. 滑条 tick 落在 1000 / 1600 两帧之间：官方 ValueAt(1500) = (240,192) 正在球上 ⇒ LargeTickHit；改前光标停在 (100,192)，离球 140 px > 跟随区 76.8 ⇒ LargeTickMiss。
- 2、3 是实现之后补的，先红靠把 `src/` 三个文件换回 86003880 跑出；另做了人为缺陷：去掉 `truncateAfter` 的清除、去掉「没有采样取下一帧」，对应 3、2 两条红（`172/mutation-seek-firstframe.txt`）。
- e2e：`tests/17c-osu-cursor-layer.spec.ts` R1（回放光标沿直线，每 100 ms 一帧）原来按「停在较早那一帧」判、容差 8 osu px；改成按插值位置 `posAt(t)` 判、容差 1.5 osu px。只有测试的提交 de8fde8d（临时分支 `impl/c-interp-red`）远端 `--repeat-each=3` 3/3 红，典型 `t=1548 光标位置 4.02 > 2.25`（canvas px，`172/remote-17c-red*.txt`）。

### 12 组计分夹具

沿用 67 的 `measure67`（`172/measure67.tmp.mts.txt`），判定、整圈数、bonus、总分、rank、累计旋转度数与 167 的 `fixture-after.txt` 逐字节相同（`172/fixture-after.txt`，`diff` 为空）。全是转盘夹具，转盘积分不读插值，符合预期。

### 166 / 167 随机谱面对拍重跑

沿用 166 / 167 的 `fuzz` 脚本（种子 3：用 167 报告里 map 274 的谱面与 overlap 组 WORSE 行的物件数反查出来），每张谱面跑四遍：166 / 167 生成器 × 插值关 / 开（插值关 = 实例上的 `setReplayLookahead` 换成空函数，等价 172 之前）。脚本 `172/fuzz2.tmp.mts.txt`，输出 `172/fuzz-*.txt`。overlap 组的 19 张 WORSE 编号与 167 报告逐张相同。

167 变差的 19 张（overlap 组，最多 25 个物件）插值之后：

| 去向 | 张数 | 编号 |
| --- | --- | --- |
| 回到 166 的分数或更高 | 11 | 15、26、39、72、89（高于 166）、91、174、180、206、228、274 |
| 不变（仍是 167 的分数） | 5 | 116、140、192、285、288 |
| 比 167 更差 | 3 | 10、20、120 |

overlap3 组 167 变差的 2 张（179、274）都回到 166 的分数。near（300 张）与 seq（150 张）两组插值前后一张都没变。

- 不变的 5 张：166 生成器开插值仍高，差别来自 60 Hz 帧在「只跟随最近的物件」时被删掉的那段（167 报告的 map 274 那一类），插值补不出没有帧的路径。这是官方帧列表的结果。
- 更差的 3 张：map 10 在 166 生成器下开插值也掉到同一个分数（336121），说明是插值本身造成的。探针（`172/probe.tmp.mts.txt`，输出 `172/probe-overlap-10.txt`）：滑条 0 的 tick（3892.86 ms）落在 3883.67 / 3900.33 两帧之间，光标在跟另一个滑条；按探针打出的帧位置与 tick 位置 (261,160) 手算：插值位置 (172.8,116) 离 tick 约 98.6 px，跟随区 98.34 ⇒ miss；停在上一帧 (175.3,116) 时约 96.3 px ⇒ hit。光标正背离 tick 移动，官方在不早于 tick 的那次更新判，读到的只会更远，推断同样 miss（没有跑官方）。

overlap 组插值整体：167 生成器下 60 张变化（27 更好、33 更差），166 生成器下 49 张变化。逐张核过的两例：
- map 99（`172/probe-overlap-99.txt`）：滑条尾在宽限窗开头 2591 ms，光标正在转盘里画圈。插值后读数就是 2591 那一帧，(261.6,241.7)，离球（按直线滑条手算约 (258.5,163)）约 78.8 px，超出跟随区 76.8 ⇒ 不判，最后尾 miss。停在上一帧 2574 的 (296.5,221.3) 时约 69.6 px 才判成 hit，是滞后的位置碰巧在圈里。官方在 2591 读的正是那一帧的位置。
- map 14（`172/probe-overlap-14.txt`）：判定计数完全相同，只是滑条 4 的尾早一帧判（3696 而不是 3712），与另一个滑条 tick 的 miss 同帧。同一帧里两个判定的入账顺序随之变化，最高连击 5 → 4、总分差 3850。同帧顺序由 27-2 的 `PassiveJudgementBatch` 决定，不是 172 新加的规则；这一帧内的具体顺序我没有逐条核。
重度重叠谱面里 autoplay 本来就打不出全连，插值让判定读到官方读的那个位置，分数涨跌两个方向都有。

### 验证

- `npm run check` 退出 0：合并前 9722/9722；并入 a546a23c 后 9722/9722；并入 76306b46 后 9729/9729（`172/check-tail20.txt`）。
- 远端回归：见下节，102/102。
- 本机没有跑浏览器（先红、改后、回归都在远端）。

## 受影响面

- 所有经 `ReplayPlayer.advanceTo` 的 osu! 路径：看回放、autoplay / Cinema、`resimulateReplay`（成绩详情页按回放重算的统计）、seek / 逐帧步进。判定改变只出现在「判定时刻落在两帧之间、且两帧位置相差较大」的情况；autoplay 正常谱面（seq / near 450 张）一张没变。
- 看回放 / autoplay 时光标层、拖尾、FL 洞心在帧间平滑移动；第一帧之前光标与 FL 洞心在第一帧位置（原来没有位置：光标不画，FL 洞心落在左上角），与官方一致。
- taiko / mania / catch 不实现 `setReplayLookahead`，行为不变。
- e2e：票面点名的 27-2、27-3-seek-budget、27-3-watch-controls、27-3d-catch-up、22g、106、47s、47t、25e，加上读回放光标 / FL / 回放判定的 17c、22h4-flashlight、24c / 24e-replay-fidelity、25d、30、48l、47u、48w、122、48r。

## 远端（RTX 4090 D）

- 先红：只有测试的提交 de8fde8d，17c R1 `--repeat-each=3` 3/3 红（`172/remote-17c-red*.txt`）。
- 改后回归：提交 0843aebe（与 f60dce77 同一棵树，只改了提交信息），上面「受影响面」列的 20 个 spec 共 102 条，102 过 0 败（`172/remote-reg*.txt`）。并入 a546a23c 带进来的只有 37b / 19f / 36c 的测试辅助改动，与这 20 个 spec 不相交，没有重跑。
- 并入 76306b46 之后（提交 7ca2f134）：17c、27-3-watch-controls、25e 共 34 条，34 过（`172/remote-post-merge.txt`）。
