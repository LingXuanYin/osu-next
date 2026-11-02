# 46h：结算页的统计项照官方 StatisticDisplay、HitResultStatistic 与游玩日期（追加票）

**阻塞于**：**46g**（同改 `src/screens/Results.svelte`）。**性质**：观感 parity（结构）。**起因**：46g 第二阶段审查（2026-10-28，leader；DEBTS **D322**）。

## 现象（`lane/46g` = `9627c14`，第二阶段第 4 轮截图 `46-impeccable/46g/seg2/visual/round4-final/`）

- 准确率圈下面是一列「标题 数值」的行：分数、准确率、最大连击、判定次数。
- 各判定的计数在成绩卡下面单独的「判定明细」面板里，每行一条进度条加百分比。
- 没有游玩日期。

## 官方（leader 已核，`pinned-b11b274d`）

- `osu.Game/Screens/Ranking/Expanded/ExpandedPanelMiddleContent.cs:192-229`：成绩面板下部是三行 `GridContainer`，行距 5：
  - 第一行是 `topStatistics`：准确率、最大连击、pp；
  - 第二行是不高于 `Perfect` 的判定结果；
  - 第三行是高于 `Perfect` 的判定结果。
- 每一项是 `osu.Game/Screens/Ranking/Expanded/Statistics/StatisticDisplay.cs`：上面是高 12 的圆角小牌（底色 `#222`），写大写的标题（Torus 12 SemiBold）；下面是数值。判定结果那几项见同目录的 `HitResultStatistic.cs`，准确率、连击、计数见 `AccuracyStatistic.cs`、`ComboStatistic.cs`、`CounterStatistic.cs`。
- 成绩带日期时，面板上还有游玩时间（`:232-233` 的 `PlayedOnText`，同目录 `PlayedOnText.cs`）。

## 要做

1. 先把上面几个文件读全，写出各项的尺寸、字体、颜色、间距与出现条件，带 file:line。颜色用本仓的令牌，不抄官方色值。
2. 照官方结构做成绩面板下部的三行。本仓不做 pp，这一格给判定次数（46g 票面「第一阶段审查」裁定 5）。
3. 判定明细面板的进度条与百分比：先查官方结算页（含点开成绩面板之后的 `StatisticsPanel`）有没有对应物，写进票面，由 leader 定去留。
4. 游玩日期：本仓成绩记录里有没有时间，先查。有就照官方显示，没有就写明。
5. 统计项的淡入时刻沿用 46g 的时间线（`resultsAccuracyTimeline` 的统计项错开）。
6. 现有 spec 读的 `data-testid` 一律保留。

## 验收

- 端到端从真实入口进结算页：三行的项目、顺序、标题与数值；标题小牌的计算样式；判定结果按 ruleset 出现的项与官方一致（osu、taiko、catch、mania 各一局）。
- 视觉循环 ≥ 3 轮，1280×720 与 1920×1080，亲眼看 PNG，用 impeccable。
- 拔线：每一项各一根，对应断言必须红。
- 回归：`46e-results-structure`、`46g-results-look`、`results-screen`、`46a-a11y`、`local-scores`。
- 检查链退出码 0。

## 补充（2026-10-29，leader，46g 修复轮 C 审查裁定 2）

- 验收加一条：1280×720 下，三行统计与判定结果全在底栏之上，不用滚动（46e 定的「判定明细在底栏之上」，`Results.svelte:484`）。46g 修复轮 C 之后判定明细被底栏截掉，起因见 DEBTS D322 的补记。

## 派发（2026-10-29，leader）

- 第一阶段派出，不开浏览器。
  - 工作树 `.claude/worktrees/46h`，分支 `lane/46h`，起点是集成分支 `8a912809`。
  - haiku max，[brief](../lane-reports-2026-10-01/46-impeccable/46h/seg1-brief.md)。
- 第二阶段开浏览器，排进浏览器通道。
- `App.svelte` 现在 32c 与 21e 也在改。本票只许改结算页 screen 的一个字段、构造处、挂载处，以及把同一个时刻传给落库，别处不动。

**leader 读官方后的裁定**（`pinned-b11b274d`，「要做」第 3、4 条的去留由此定）：
1. **三行网格**：
   - 照 `ExpandedPanelMiddleContent.cs:192-229`：行距 5，每行一个 `GridContainer`，项在整行宽里均分。
   - 第一行是准确率、最大连击、判定次数（判定次数占 pp 的格，46g「第一阶段审查」裁定 5）。
   - 第二行是 `GetStatisticsForDisplay` 里不高于 `Perfect` 的判定结果，第三行是高于 `Perfect` 的（tick、滑条尾、bonus，带「/满数」）。
2. **每一项**照 `StatisticDisplay.cs`：
   - 标题：高 12 的胶囊小牌，底色 `#222`（走令牌），标题大写、12、SemiBold、居中。判定结果的标题颜色取该判定的颜色（`HitResultStatistic.cs`）。
   - 数值：在小牌下方居中，20、等宽、字距 −2（`StatisticCounter.cs`、`AccuracyStatistic.cs`）。有满数时后面跟「/满数」，12、等宽、字距 −2，底对齐（`CounterStatistic.cs`）。
   - 最大连击等于本局最大可达连击时，右边 10 处有 PERFECT 标记：11、SemiBold、竖直渐变。时刻是这一项淡入后 1500 ms，50 ms 淡入（`ComboStatistic.cs`）。
3. **数值不滚动**：官方用 `RollingCounter` 从 0 滚到终值。本仓照 Q31（spec 故事 235）从第一帧起就是终值，只动透明度，与 46g 裁定 5 相同。
4. **判定明细的进度条、百分比、「判定明细」标题去掉。**
   - 官方成绩面板里没有它们。点开后的 `StatisticsPanel` 里，各模式给的是计时分布、热力图、平均误差与 UR、表现分解（如 `OsuRuleset.cs` 的 `CreateStatisticsForScore`），也没有逐判定的进度条。
   - 46e 定的「判定明细」指的是 `GetStatisticsForDisplay` 的各项（46e 票面「要做」第 2 条），并进网格的第二、三行之后仍然都在。
   - 计数的 `data-testid` 挪到网格项上。
5. **游玩日期**：
   - 官方在成绩带日期时显示 `PlayedOnText`（`ExpandedPanelMiddleContent.cs:232-233`）：底部居中，10、SemiBold。实况局的日期在进结算页前取（`SubmittingPlayer.cs:196`），看回放时是那条成绩的日期。
   - 本仓的文字用中文，与界面其余部分一致：「游玩于」接 `formatAbsoluteDateTime`。这个函数已经是官方 `d MMMM yyyy HH:mm` 的中文写法，排行榜悬停提示也在用，不另写一份。
   - 官方 12/24 小时制跟设置 `Prefer24HourTime` 走，默认值看系统区域（`OsuConfigManager.cs:138`）。本仓还没有这个设置，沿用 `formatAbsoluteDateTime` 的 24 小时制。这个设置已登记在 D154，归 33；33 做的时候，`formatAbsoluteDateTime` 一处改，结算页与排行榜跟着变。

## 第一阶段审查（2026-10-29，leader）

实现方的报告写在返回文本里，要点记在这里；证据在 `lane/46h` 工作树的 `.tmp/46h/evidence/seg1/`。中途中断，第一个实现方停在删旧样式那一步，换了一个新的实现方从 `progress.txt` 接着做。代码由 leader 按路径提交在 `lane/46h`（`e03ba6f9`）。没开浏览器，新 spec 没跑。

**leader 复核**
- 直接：逐文件重跑单测，`statisticGrid` 13/13、`resultsBreakdown` 14/14。
- 读 diff：
  - `App.svelte` 只有四处：类型字段、取时刻、构造、挂载，外加 `saveScore` 的 `now`，共 +8 行。
  - `results-accuracy`、`results-max-combo`、`results-judged`、`results-breakdown`、`results-breakdown-row-*`、`results-breakdown-count-*`（含 `data-count`、`data-max`）都还在。
  - `results-screen.spec.ts:132` 删了读百分比的那一条；同一判定的计数断言 `:131` 还在。
- 回源（`pinned-b11b274d`）：
  - `ScoreInfoExtensions.cs:69` 的 `GetMaximumAchievableCombo` 就是满数里影响连击的判定之和，`maxAchievableCombo` 照它算，接受。
  - `RollingCounter` 的默认 `FormatCount` 只写数字，`StatisticCounter` 没有覆写；`CounterStatistic.cs:64` 满数写成 `/{maxCount}`，中间没有空格。
  - `OsuColour.ForHitResult`（`OsuColour.cs:114-145`）：tick 与滑条尾跟 Great 同色（Blue），bonus 跟 Perfect 同色（BlueLight）。

**裁定**
1. **最大连击照官方写成「连击 /满数」，去掉 `x`。**
   - 官方 `ComboStatistic(score.MaxCombo, score.GetMaximumAchievableCombo())` 走 `CounterStatistic`：数字后面跟一个小号的「/满数」。本仓的 `Nx` 是 31 号票时的写法，没有出处。
   - 读 `Nx` 的现有断言照改：`local-scores.spec.ts:183`、`gameplay-osu-tracer.spec.ts:214`，以及新 spec 的 `:70`。
2. **满数写成 `/N`，不带空格**，照 `CounterStatistic.cs:64`。读 `1 / 1` 的现有断言照改：`46e-results-structure.spec.ts:210-211`、`:414-415`。判定次数那一格是本仓占 pp 的格，没有官方对应，`a / b` 不改。
3. **tick、滑条尾、bonus 的标题颜色照官方分组。**
   - 官方 tick 与滑条尾跟 Great 同色，bonus 跟 Perfect 同色。本仓的令牌只有四档，Perfect 本来就并进 great 档（`judgementColourVar`），所以这几项都用 `--judgement-great`。
   - 46e 给它们定的是 `--text-secondary`，理由是它们不算准确率里的判定档。官方的颜色按判定结果给，不按算不算准确率给，所以改判。
   - `statisticColourVar` 与它的单测照改。计时直方图用的是 `judgementColourVar`，不受影响。
4. **不按键的 taiko、catch、mania 局未必进得了结算页。**
   - 21b-1 之后，失败会弹失败层，不再进结算页。新 spec 第 3–5 条与第 2 条都是不按键的局，实现方假定它们会失败后进结算页，这条假定已经不成立。
   - 修复轮先在 node 里核：拿夹具走各模式的 ruleset，全部漏判，看 HP 会不会掉到 0。写法参照现有的 `*Ruleset.hpTopLevel.test.mts` 一类。
   - 会失败的局，改成通过的局：新夹具写进新的 helper，现有 helper 不改。
5. `formatStatisticCount` 删掉（已无引用）、PERFECT 多一条「可达连击大于 0」的守卫、没有复用 46g 的构造：接受。
6. **看回放进结算页的游玩日期，等 32c 并入后做（修复轮 B）**：
   - 从排行榜看已存的成绩，要让 `SongSelect.svelte` 的 `onWatch` 带上那条记录的 `playedAt`。这个文件现在归 32c。
   - 实况局打完后，在结算页点「回放」再看一遍，回来时也要显示同一个日期：`App.svelte` 的 `lastPlay` 记下实况局的 `playedAt`。
   - 两处都在 32c 并入集成分支之后、46h 第二阶段之前做。
7. 第二阶段的回归加三份：`gameplay-osu-tracer`、`17d-osu-stacked-press`、`43p-songselect-leaderboard-look`。

**修复轮 A**（不开浏览器，现在派）：裁定 1–4，[brief](../lane-reports-2026-10-01/46-impeccable/46h/fix-a-brief.md)。

## 修复轮 A 审查（2026-10-29，leader）

实现方的报告写在返回文本里；证据在 `lane/46h` 工作树的 `.tmp/46h/evidence/fix-a/`。代码由 leader 按路径提交在 `lane/46h`（`ca368195`）。没开浏览器。

**leader 复核**
- 直接：逐文件重跑单测，`statisticGrid` 15/15、`resultsBreakdown` 15/15。
- 读 diff：`App.svelte`、`SongSelect.svelte` 没动。现有断言照「第一阶段审查」裁定 1、2 改了七处。读「判定次数」的 `4 / 4` 没动。
- 回源：官方摇铃的 tick 是 `IgnoreJudgement`（`osu.Game.Rulesets.Taiko/Objects/SwellTick.cs:11`），不进结算页的判定行。所以本仓摇铃只出一个 LargeBonus，与官方一致。

**不按键的局**（实现方在 node 里推进 ruleset，全程不输入，读 `hasFailed`）：
- osu、catch、mania 的夹具都不失败。
- taiko 的原夹具（5 个 don）会失败。taiko 的血量从 0 往上攒（`AccumulatingHealthProcessor`），一下不按，判完最后一个物件就失败。
- 改用只有一个摇铃的新夹具：官方在整谱没有加血物件时把血拉满（`TaikoHealthProcessor.cs:34-38`），所以不失败。

**裁定**
1. 接受。
2. `tests/helpers/visibility22h4-fixtures.ts` 的注释说「HP 0：整局全漏接也不会失败」，对 taiko 不成立。第二阶段顺手改这一句注释，只改注释。

## 修复轮 B 派发（2026-10-29，leader）

- 32c 关票，集成分支 `<pruned>` 已并进 `lane/46h`（合并提交 `46740820`，自动合并）。
- 不开浏览器，haiku max，[brief](../lane-reports-2026-10-01/46-impeccable/46h/fix-b-brief.md)：看回放进结算页时显示那条成绩的日期（`onWatch` 带 `playedAt`），实况局在结算页点「回放」看完回来也显示同一个日期（`lastPlay` 记下）；结算页 screen 的日期只在构造处一处决定；spec 补两条用例，第二阶段再跑。

## 修复轮 B 审查（2026-10-29，leader）

- 接受，提交为 `lane/46h` `ef302eac`。证据在该工作树 `.tmp/46h/evidence/fix-b/`。
- 读 diff：
  - `SongSelect.svelte` 只加两行：`onWatch` 的类型、`handleWatch` 传 `record.playedAt`。
  - `App.svelte`：`lastPlay` 记 `playedAt`。实况局在 `handleFinish` 取的那一刻，与落库同一个值。看回放取 `onWatch` 带来的那个。结算页「回放」再看时，把 `lastPlay` 记的值传给 `handleWatch`。
  - 结算页 screen 的日期只在构造处一处决定。
- 检查链：改前、改后都退出 0，单测 4408 条。
- spec 两条只写不跑，第二阶段跑：`tests/46h-results-statistics.spec.ts:218`（实况局、结算页「回放」、回来日期相同）、`:238`（排行榜点开、日期相同），各带一根拔线。
- **出处更正**：官方显示日期在 `ExpandedPanelMiddleContent.cs:235-236`，不是上面「要做」裁定 5 写的 `:232-233`（实现方核出，leader 回源确认）。

## 第二阶段 brief（2026-10-30，leader）

[brief](../lane-reports-2026-10-01/46-impeccable/46h/seg2-brief.md) 已写好：跑九条用例与各自的拔线，视觉循环 ≥ 3 轮（impeccable，四个模式各一张），票面列的八份回归，顺手改 `visibility22h4-fixtures.ts` 那句注释。派发时先把集成分支并进 `lane/46h`，起点写在派发消息里。

## 第二阶段派发（2026-11-02，leader）

- 工作树从分支重建，集成分支 `<pruned>` 并进 `lane/46h`，得到 `3ce1cffa`。冲突一处，在 `App.svelte` 结算页的挂载处：保留本票的 `playedAt={screen.playedAt}`，三个回调用集成分支（10c）带 `.catch(ignoreReportedStorageFailure)` 的写法。
- 派发前检查链在 `3ce1cffa` 上跑过：退出 0，单测 5621/5621，svelte-check 0 错误。
- 04:42Z 派出，haiku max，按 [brief](../lane-reports-2026-10-01/46-impeccable/46h/seg2-brief.md)。回归对照用的集成分支提交是 `<pruned>`；端口 42670，拔线副本 42671 起。每批浏览器运行开跑前读一次可用内存，不低于 4 GB 才开。

## 第二阶段中断（2026-11-02，leader）

所有者暂停项目，leader 在 05:3xZ 停掉实现方，留下的进程按 PID 收掉。WIP 在 `lane/46h` = `218df9eb`（已推远端），没审、没并；提交说明写了停在哪，证据在那条分支的 `46-impeccable/46h/seg2/`。恢复时先看[停工交接](../../handoff-2026-11-02/README.md)：本票是 leader 审查时开的，先过 `/triage`。
