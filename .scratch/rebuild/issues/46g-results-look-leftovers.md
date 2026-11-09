# 46g：结算页剩下的官方观感缺口（追加票）

**Status:** done

**阻塞于**：**46e**（同改 `src/screens/Results.svelte`）；**46f**（也改 `Results.svelte`，2026-10-27 补）。**性质**：观感 parity。**起因**：46e 第二阶段的视觉循环里实现方查出，leader 读官方源码核实（2026-10-27，DEBTS **D286**、**D287**、**D288**；46e 票面「第二阶段审查」）。第 4 项准确率圈是 leader 写本票 brief 时查出的（DEBTS **D290**），评级字母的出场时刻就挂在它的时间线上，所以并进本票。

## 现象与官方（leader 已核，`pinned-b11b274d`）

1. **计时直方图的空桶**（D286）
   - 本地：计数为 0 的桶画成整格宽、1 px 高的绿线（46e 第二阶段报告第 6 节）。
   - 官方 `osu.Game/Screens/Ranking/Statistics/HitEventTimingDistributionGraph.cs`：
     - 空桶画一个灰点，正中那一桶是白色（`:258-271`）；
     - 每根柱子最矮也有图高的 2%（`minimum_height = 0.02f`，`:213`；`heightForValue`，`:351-353`）；
     - 柱子是圆角的 `Circle`（`:245-251`）。
2. **评级字母的出场动画**（D287）
   - 本地：没有。
   - 官方 `osu.Game/Screens/Ranking/Expanded/Accuracy/RankText.cs` 的 `Appear()`（`:100-135`），由 `AccuracyCircle.cs:318-320` 在准确率圈开始填充 1500 ms 后调用（`TEXT_APPEAR_DELAY`，`:54`；2026-10-27 订正，原写「在准确率圈的动画之后」）：
     - A 以下：从上方 20 落下，200 ms，OutBounce（`:106-108`）；D 及以下在 700 ms 后再转 5°、下移 3，150 ms，In（`:110-115`）；200 ms 淡入，OutQuint（`:117`）。
     - A 及以上：等级色的闪光层（同一个字母，模糊 35、放大 1.8、加法混合，`:73-96`）从 1 淡出：X 及以上 3000 ms、线性，其余 1200 ms、OutQuint（`:121`、`:126-134`）。
     - S 及以上：字母从 1.05 缩回 1，3000 ms，OutQuint（`:123-124`）。
     - X 及以上：另有一层白色大光晕（150 见方的白块，模糊 85，加法混合，`:54-72`）800 ms 淡出，OutQuint（`:129`）。
3. **滚动条**（D288）
   - 本地：结算页的滚动区没设滚动条样式，Windows 上的真 Chrome 露出浏览器默认的滚动条（无头截图里看不到）。选歌页、排行榜各自设了样式（`SongSelect.svelte` 的 `scrollbar-width: thin`，`LeaderboardPanel.svelte` 隐藏）。
   - 官方 `osu.Game/Graphics/Containers/OsuScrollContainer.cs` 的 `OsuScrollbar`（`:88-127`）：圆角 5、两侧留 3 的细条，平时 `Gray8`，悬停 `GrayF`，拖动时高亮色。
4. **准确率圈与成绩面板的入场时间线**（D290，2026-10-27 并入）
   - 本地：评级字母单独一个，外面没有圈（46e 第 6 轮截图 `46-impeccable/46e/seg2/shots/r6/ss-1280-top.png`）。
   - 官方 `osu.Game/Screens/Ranking/Expanded/Accuracy/AccuracyCircle.cs`，在成绩面板的谱面信息下面，放在高 230 的容器里，按 `FillMode.Fit` 居中（`ExpandedPanelMiddleContent.cs:106-120`）：
     - 底圈：灰色、半透明、满圈，内半径比准确率圈多 0.01（`:145-155`）；
     - 准确率圈：竖直渐变，内半径 0.2（`:156-164`）。目标值有三处修正：落在分级段的缝里时挪出半个缝；不是 SS 就封顶在 SS 段之前；减去视觉对齐偏移 0.001（`:243-267`）；
     - 分级圈：容器缩到 0.8、内边距 2.5，D、C、B、A、S、SS 六段各用等级色，段间留 `GRADE_SPACING_PERCENTAGE`（2/360），内半径 0.05（`:165-176`、`GradedCircles.cs`）；SS 段固定画成 1% 宽（`VIRTUAL_SS_PERCENTAGE`）；
     - 评级徽章：六个 28×14 的评级小牌（`DrawableRank`），沿圈摆放，位置从正上方开始按准确率逆时针算（`RankBadge.cs:57-60`、`:97-104`；各徽章的位置参数 `AccuracyCircle.cs:177-192`）；
     - 圈心是评级字母（`:193`）。准确率够 S 却因为 miss 只拿到 A 时，还有一层 S 字母，先出现，再变红掉落（`:137`、`:196-197`、`:337-357`）。
   - 入场时间线：
     - 0 ms：整个圈从 0 放大到 1，200 ms，OutQuint（`:216`）；
     - 150 ms：分级圈用 800 ms 展开，`OutPow10`（`:89`、`:230-231`）；
     - 450 ms：准确率圈用 3000 ms 填到目标值，`OutPow10`（`:233`、`:269`）。不高于本局评级的徽章，在圈填到它的准确率时出现（时刻由 `inverseEasing` 反解，`:292-302`、`:409`）：50 ms 淡入，光晕层 500 ms 淡出（`RankBadge.cs:89-93`）。评级为 F 时不出徽章（`:292`）；
     - 450 + 1500 ms：评级字母 `Appear()`，见第 2 项；
     - 成绩面板的分数在 450 ms 淡入，统计项从那时起每隔 200 ms 依次淡入，每项 100 ms（`ExpandedPanelMiddleContent.cs:244-258`、`Statistics/StatisticDisplay.cs:92`）。
   - 什么时候播：从游玩、或从不是 autoplay 的回放进结算页时播（`ResultsScreen.cs:184-187`）。其余情况直接显示终态（`ExpandedPanelMiddleContent.cs:262-263` 的 `FinishTransforms(true)`），例如从排行榜打开成绩。
   - 不做：
     - 时间线上的音效，归 44（D291）；
     - 分数从 0 滚到终值：Q31 裁定不做，分数一进页面就是终值（spec 故事 235）。淡入是入场视觉效果，照做。

## 要做

1. 四项照官方实现，参数照官方；颜色用本仓的令牌，不抄官方色值（`CLAUDE.md`「素材版权边界」里的设计规则）。
2. 滚动条：先列出本仓所有可滚动区域，各自现在是什么样；结算页照官方改，其余不一致的写进报告，由 leader 定是否一并改。
3. 动效遵守 `prefers-reduced-motion`，照本仓现有的写法（`Results.svelte`、`LoadingSpinner.svelte` 里已有）：`reduce` 下第 2、4 项直接显示终态，与不播时间线时一样。（2026-10-27 订正：原写「46b 的约定」，46b 还没开工。）
4. 准确率圈与时间线（第 4 项）：
   - 时间线各层在某一时刻的状态，用一个纯函数算（输入评级、准确率、各档分数线、经过的时间），配单测；
   - 什么时候播：把官方的条件对到本仓进结算页的每一个入口（`src/App.svelte` 里挂 `Results` 的各条路径），逐条写进报告；autoplay 怎么认，照本仓现有的做法，开工时查；
   - 评级小牌：本仓已有的（排行榜等处，开工时 grep）能用就用，不另画一份；
   - 现有 spec 读的 `data-testid` 一律保留（`results-rank`、`results-rank-glow` 等）。`tests/shell-toolbar-jukebox.spec.ts` 读光晕上的节拍脉冲，改动不能让它失效。

## 验收

- 单测：时间线纯函数的各个时刻对照官方常数；准确率圈目标值的三处修正各一例；徽章的出现时刻（`inverseEasing`）至少两例。
- 端到端从真实入口进结算页：
  - 空桶：读空桶的颜色、高度与形状；
  - 出场动画：A 以下、A、S、X 四档各一局，在几个时刻读字母的位移、旋转、缩放与闪光层的不透明度，对照官方曲线；
  - 滚动条：读计算样式；
  - 准确率圈：
    - 终态：圈填到的角度对照修正后的目标值；徽章的个数与位置；
    - 从游玩进结算：在几个时刻读圈的填充、徽章与字母的出现，对照官方；从不播时间线的入口进：第一帧就是终态；
    - 准确率够 S、因为 miss 只拿到 A 的一局：读那层 S 字母的出现与掉落。
  - 按时刻读数时，经过的时间与读数在同一个回调里取，断言比的是与官方曲线的残差。
- 视觉循环 ≥ 3 轮，1280×720 与 1920×1080，亲眼看 PNG。截图要有：时间线中途的一张；终态四档各一张。
- 拔线（在 `mut-copy` 的副本里改）：每项各一根，对应的断言必须红；第 4 项另加一根「不播时间线的入口也播」。
- 检查链退出码 0。

## 第一阶段审查（2026-10-27，leader）

[报告](../lane-reports-2026-10-01/46-impeccable/46g/seg1-report.md)原样落盘，证据在 [seg1/](../lane-reports-2026-10-01/46-impeccable/46g/seg1/)：单测与拔线的运行原文、检查链首尾。实现方抄出的官方源码（`off-*.cs`、`fw-*.cs`）没入库，用 `git show pinned-b11b274d:<路径>` 看。代码由 leader 按路径提交在 `lane/46g`（`6d43025`）。这一次的实现方是第二次派出的；第一次的上下文过大、停住，由 leader 停掉。

**leader 复核**
- 直接：在工作树里逐文件重跑单测，`resultsAccuracyTimeline` 16/16、`resultsHistogramBars` 4/4、`resultsHistogram` 8/8（`seg1/leader/`）。三根单测层拔线的运行原文逐份读过：m1 红 2、m2 红 1、m3 红 4，与报告一致。
- 直接，回源（`pinned-b11b274d`）：
  - 目标值的三处修正：`AccuracyCircle.cs:243-267`。`Precision.AlmostEquals(p, target, 半个缝)` 就是 `|p − target| ≤ 半个缝`，与 `accuracyFillTarget` 一致。`inverseEasing`（`:409-426`）逐行一致。
  - 失败的 S（`:337-357`）：1750 ms 起 200 ms 淡入；1950 ms 起变红、转 10°、下移 100、淡出；准确率圈 70 ms 拉回到 S 线以下；S 徽章 70 ms 淡出。与单测一致。
  - 字号 76：`RankText.cs:51`。
- 间接（读 diff）：`results-rank`、`results-rank-glow` 两个 testid 还在，挪进了 `AccuracyCircle.svelte`。`App.svelte` 只加了 `playTimeline` 一个字段：`lastPlay` 为空或 autoplay 时为假。本仓从排行榜点成绩是先看回放、再进结算，走的是同一个入口，所以「从排行榜打开成绩」这条官方路径本仓确实没有。

**裁定**
1. **准确率圈、时间线纯函数、字母出场、直方图空桶与最矮 2%、滚动条、播放条件：接受。**
2. **截断准确率要按模式取，而且只能有一份。** 官方 `AccuracyCircle` 从该局 ruleset 的 `ScoreProcessor` 取各档截断（`AccuracyCircle.cs:127-135`）。catch 覆写了 `AccuracyCutoffFromRank`（`osu.Game.Rulesets.Catch/Scoring/CatchScoreProcessor.cs:14-19`、`:108-135`）：S 0.98、A 0.94、B 0.9、C 0.85。本仓的时间线写死了基类的值，catch 局的分级圈、缝的修正、徽章位置都会错。本仓 catch 的评级是 `src/scoring/scoreProcessor.ts:411-416` 里的内联数字，与新模块各写一份。修复轮照官方：计分处理器给出 `accuracyCutoffFromRank`，基类与 catch 各一份，`rankFromScore` 用同一组常数；时间线的截断由调用方按该局的模式传入。
3. **评级小牌：新做一份，接受，但要单独成组件。** 官方排行榜的成绩行（`osu.Game/Screens/Select/BeatmapLeaderboardScore.cs`）不用 `DrawableRank`，所以本仓排行榜的 `.lb-grade` 本来就不是它，无从复用。官方用 `DrawableRank` 的地方还有选歌页面板的本地成绩（`PanelLocalRankDisplay.cs`，归 43v）、结算页收起的面板、HUD。修复轮把徽章抽成 `src/scores/DrawableRank.svelte`，以后这些地方复用它。
4. **评级字母只能有一份。** `AccuracyCircle.svelte` 的 `badgeLabel` 与 `resultsRank.ts` 的 `computeRankDisplay` 各写了一份 rank → 字母，修复轮收成 `resultsRank.ts` 里的一个导出函数，三处都用它：圈心字母、徽章、排行榜。
   - 银色评级显示什么字母：本仓照 Q31 的字面写成 XH/SH（`resultsRank.ts` 头注释）。官方 `DrawableRank.GetRankLetter`（`DrawableRank.cs:70-84`）在圈心、徽章上都显示 SS/S，只换成银色。（2026-10-28 改判为官方的读法，见下面「裁定补记（2026-10-28）」。）
5. **分数与统计项的淡入，照下面对应：**
   - 官方：450 ms 时分数直接显示（`FadeIn()` 没有时长）；统计项从 450 ms 起每隔 200 ms 一项（`ExpandedPanelMiddleContent.cs:244-258`）。每项只淡入数值，100 ms；标题一直显示，数值隐藏时仍占位（`StatisticDisplay.cs:80-81`、`:92`）。顺序是准确率、最大连击、pp，然后是各判定结果。
   - 本仓：`results-score` 在 450 ms 直接显示。`dl.stats` 里的准确率 450、最大连击 650。判定次数排在官方 pp 的位置，850。本仓不做 pp，这一格给判定次数，后面的时刻就与官方相同。判定明细的各行（官方的 `HitResultStatistic`，顺序相同）从 1050 起，每行加 200。
   - 只动透明度：文本从第一帧起就是终值（Q31、spec 故事 235）。不播时间线、或 `prefers-reduced-motion: reduce` 时，直接是终态。
6. **直方图按判定结果分色堆叠，并进本票（D295）。** 官方每根柱子按判定结果分段，颜色取判定色，正中那一桶的第一段是白色（`HitEventTimingDistributionGraph.cs` 的 `Bar`，`:206`；分色 `:250`，空桶 `:260`）。每段高度 `0.02 + 0.98 × 值 / 最大值`，按前面各段的累计值上移（`:319-335`、`:351-353`）。载入时各段用 300 ms、OutQuint 长到终值（`:226`、`:279`、`:329-330`）。本仓的桶里已经有逐判定的计数（`resultsHistogram.ts` 的 `HistogramBin.counts`）。
7. 失败的 S 变红，用本仓令牌里的红色，不写字面色值。官方是 `Color4.Red`，不抄。
8. **端到端 spec 没写**：实现方说从 46e 的 spec 里搬谱面构造与滑条脚本，上下文不够。修复轮 B 先把它们抽成 `tests/helpers/` 下的 helper，46e 的 spec 改为 import，断言不动，再写本票的 spec。

**修复轮**（都不开浏览器；为控制上下文，分两轮，各派一个新的实现方）
- **A**：裁定 2、3、4、5、6、7，加上它们的单测与单测层拔线，检查链。[brief](../lane-reports-2026-10-01/46-impeccable/46g/fix-a-brief.md)。
- **B**：裁定 8，抽 helper，写好端到端 spec，不跑。
- 第二阶段：端到端、端到端拔线、回归、视觉循环，按票面「验收」。

## 修复轮 A 审查（2026-10-27，leader）

实现方报告写在返回文本里，leader 没有单独落盘，要点记在这里；证据是 `lane/46g` 工作树里的 `.tmp/46g/evidence/fix-a/`。代码由 leader 按路径提交在 `lane/46g`（`cc3dbe6`）。没开浏览器。

**leader 复核**
- 直接：逐文件重跑单测：`scoreProcessor` 20/20、`resultsAccuracyTimeline` 23/23、`resultsHistogramBars` 11/11、`resultsRank` 7/7、`resultsHistogram` 8/8、`resultsBreakdown` 16/16。三根单测层拔线的运行原文逐份读过：a1（按模式取截断永远给基类的）红 2，a4（统计项不错开）红 1，a5（分段上移量写成 0）红 2。
- 直接，回源：官方基类 `RankFromScore`（`osu.Game/Rulesets/Scoring/ScoreProcessor.cs:559-572`）只按截断分档，catch 的覆写同一形状、换一组截断。本仓 catch 现在只覆写 `accuracyCutoffs()`，沿用基类的 `rankFromScore`，与官方等价。
- 间接（读 diff）：
  - 直方图每段的高与上移量照 `heightForValue` / `offsetForValue`。正中那一桶的第一段与正中的空点是白色，其余空桶灰色。载入时高与上移量乘同一个缓动进度，等价于官方两个变换同时从 0 开始走。
  - `Results.svelte` 的时钟用了 `svelte/store`，不用 `$state`：这个组件的 prop 叫 `state`，`$state` 会被编译器当成对它的订阅（Svelte 的 `store_rune_conflict`）。接受。
  - 按模式取截断，结算页的接线（`Results.svelte` 传 `accuracyCutoffsForMode(mode)`）没有单测，由修复轮 B 的 catch 端到端证明。

**留给第二阶段的**
- `DrawableRank` 现在只是一个色块配一个字母。官方 `osu.Game/Online/Leaderboards/DrawableRank.cs:25-62`：64×32 的胶囊，底色是评级色，上面一层 Triangles 纹理，字母按评级取色（`:89-115`：S、X 是竖直的金色渐变，银色评级是银白渐变，A–D 各一色），Numeric 字、字距 −3、阴影。第二阶段的视觉循环照这个结构做（用 impeccable），颜色进令牌。
- `46a-a11y` 在结算页按渲染像素读对比度。统计项现在会淡入，读数的时机可能落在淡入中途。第二阶段先跑它，红了就看读数时刻。

**修复轮 B**：[brief](../lane-reports-2026-10-01/46-impeccable/46g/fix-b-brief.md)。结算页的时钟改成可注入（照 `src/screens/loader/loaderClock.ts`），抽 helper，写端到端 spec，不跑。D293 一并做。
- autoplay 进结算不播时间线：产品里没有开 autoplay 的入口（D211）。端到端与「不播时间线的入口也播」那根拔线做不了，登记 **D296 → 22g**。

## 修复轮 B 审查（2026-10-27，leader）

[报告](../lane-reports-2026-10-01/46-impeccable/46g/fix-b-report.md)原样落盘。代码由 leader 按路径提交在 `lane/46g`（`fe7295c`）。没开浏览器，新 spec 没跑。

**leader 复核**
- 直接：`src/screens/results/resultsClock.test.mts` 2/2；`tsc -p tsconfig.tests.json` 退出 0。
- 读 diff：
  - 两个组件只把 `performance.now()` 换成 `resultsNow()`，另加读数用的 `data-elapsed`、`data-start`、`data-end`、`data-result`、`data-count`。没注入时行为不变。
  - 46e 的 spec 只有删掉的函数体、常量、随之不用的 import，加一行 helper 的 import。删掉的两行 `expect` 在搬走的 `playSliderRound` 里，helper 里原样都在。用例与断言没改。
  - `results-screen.spec.ts` 只改了头注释（D293）。

**裁定**
1. **新 spec 的设计：接受。** 时钟冻结后在同一次 `page.evaluate` 里读 `data-elapsed` 与计算样式，先断言 `data-elapsed` 就是定格的时刻，再比残差。四档评级与「够 S 只因 miss 拿 A」都是从真实游玩打出来的，打法写在 spec 头注释里。
2. **拔线打在组件接线上：接受。** spec 的期望值由同一批纯函数算出，拔纯函数本身，期望值跟着变，spec 不会红；纯函数本身由单测与单测层拔线把守。
3. **直方图的两处覆盖缺口，第二阶段处理：**
   - 正中桶为空时的白点：加一局，所有物件都晚按约 40 ms。这一局正中那一桶没有计数，读那个点的颜色。
   - 一根柱子里有两种判定（多段堆叠）：两种判定要落进同一个桶，打点时刻得准到约 1 ms，端到端做不到。多段的高度与上移量由 `histogramSegments` 的单测把守；DOM 的接线与单段是同一条代码路径。这一项在第二阶段的报告里记为 PARTIAL。
4. brief 里说 `advanceLoaderClock` 在 `navigation.ts`，写错了，实际在 `tests/helpers/loader16b.ts`。这次没用到，不影响。

**第二阶段**（浏览器通道排到时）：跑新 spec，加上裁定 3 的那一局；回归跑报告第 3 节的清单；端到端拔线跑报告第 4 节的七根；视觉循环 ≥ 3 轮，1280×720 与 1920×1080，含「修复轮 A 审查」留下的 `DrawableRank` 结构，用 impeccable 定样式。

## 裁定补记（2026-10-28，leader）：银色评级的字母照官方

- **裁定**：银色评级照官方显示 SS、S，只换成银色。XH 显示 SS，SH 显示 S（`osu.Game/Online/Leaderboards/DrawableRank.cs:70-84` 的 `GetRankLetter`；银色是 `:93-95` 的竖直渐变，白 → `#afdff0`）。圈心字母、排行榜行、徽章都经 `rankLetter`，一处改、处处跟着变。
- **依据**：
  - Q31 的裁定原文是「失败时改用官方的 F、银色 XH/SH 做」，理由是「评级语义的功能 parity」（`.scratch/restart-2026-09/decision-sheet.md:289`）。同一题的分叉写的是「开 HD/FL 打出的 SS/S 要不要显示成银色 XH/SH」（`:284`）：问的是做不做银色评级，XH、SH 是官方 `ScoreRank` 的枚举名，不是在定显示的字母。照功能 parity 做银色评级，显示的就是官方的 SS、S 加银色。
  - Q31 属于所有者答「都按你的来」的那一批，是授权 leader 按推荐落定的，所有者没有逐条点过（`.scratch/restart-2026-09/issues/22-walk-decisions-low.md:80-93`）。字面写成「XH/SH」两个字母不是所有者的原话，所以照 CLAUDE.md「parity 上的取舍由 leader 裁定」，由 leader 定，不再等答复。
  - 31 号票的实现方当时已在 `src/screens/resultsRank.ts:15-19` 记下这另一种读法：官方文字仍是 SS/S，只换配色。
- **做法**：并进 46g 第二阶段（brief 第 0 条）。
  - 改 `rankLetter` 与 `resultsRank.ts` 的头注释，以及 `resultsRank.test.mts` 里断言 XH/SH 文本的地方。
  - 银色不能再靠文本认出来。圈心字母（`results-rank`）与排行榜行（`score-rank`）加 `data-rank`，写枚举名（如 `SH`），供 spec 读。
  - `tests/22h4-silver-rank.spec.ts` 改成断言 `data-rank` 是 SH/XH、文本是 S/SS、颜色取银色的令牌；`tests/43p-songselect-leaderboard-look.spec.ts` 里断言字母文本的地方照改。

## 第二阶段审查（2026-10-28，leader）

[报告](../lane-reports-2026-10-01/46-impeccable/46g/seg2-report.md)原样落盘，证据在 [seg2/](../lane-reports-2026-10-01/46-impeccable/46g/seg2/)（视觉循环只入库第 1、4 轮）。代码由 leader 按路径提交在 `lane/46g`（`9627c14`）。

**leader 复核**
- 直接：最终构建上 `46g-results-look` 10/10、`46a-a11y` 23/23（JSON 计数，`seg2/final/`）；端到端拔线 8 根的 JSON 逐份看过，都红。
- 直接：亲眼看了第 4 轮的 `S-1280x720-terminal.png` 与 `X-1280x720-terminal-4x.png`，下面第 4、5 条就是从这两张里看出来的。
- 回归：两遍的汇总（`seg2/reg/summary.txt`、`seg2/reg-final/summary.txt`）。`shell-toolbar-jukebox:1204` 红一次，属于 D315。`:964` 第一遍红、第二遍过，同属 D315（02k 票面「D315 同一写法还有两处」）。
- 回源（`pinned-b11b274d`）：`AccuracyCircle.cs:177-192`（徽章容器内边距上下 −15、左右 −20）、`RankBadge.cs:97-104`、`ExpandedPanelMiddleContent.cs:96-229`、`TotalScoreCounter.cs:60-68`、`RankText.cs`、`osu.Game/Graphics/Sprites/GlowingDrawable.cs:30-37`、`GlowingSpriteText.cs:67-71`。

**裁定**
1. **接受**：评级小牌按官方结构重写、直方图分段改用 `data-seg-count`（46a 回归）、银色评级显示 SS/S、正中空点那一局、两份 spec 照改、`LeaderboardPanel.svelte` 多出的两行 import。
2. **正中空点的颜色用令牌，接受。** 产品用 `--text-primary`，官方是白色。「要做」第 1 条定的是颜色用本仓令牌、不抄官方色值，官方的白在本仓就对应这个令牌。spec 断言的是令牌，不改。
3. **评级小牌的配色照官方，不为对比度改色。**
   - 在结算页上，小牌是准确率圈这张图的一部分，评级由圈心的字母表达。
   - 现在小牌没有设 `aria-hidden`，读屏会把六个字母读出来，修复轮 C 补上。
   - 以后在选歌页面板的本地成绩那里复用它时，它是评级唯一的载体，可读名称与对比度到那里再定：登记 **D321 → 43v**。
4. **评级字母：字距照官方，字族和画法要改**（修复轮 C）：
   - 字距：46e「第一阶段审查」裁定 5 已经定了照官方的负字距，官方的 SS 本来就叠着，不改。
   - 字族：官方圈心字母与小牌用的是同一个字族（`OsuFont.Numeric`，`RankText.cs:51`、`DrawableRank.cs` 的字母）。本仓的圈心用基础字族、800，小牌用 `ui-monospace`：后者各平台解析不同，本机是 Consolas。两处统一成基础字族，用本仓打包的最粗字重。
   - 画法：第 4 轮 `X-1280x720-terminal-4x.png` 里，第二个 S 的颜色盖到了第一个 S 的字面上。官方的光晕是整串字模糊后画在字的下面（`GlowingDrawable` 是 `BufferedContainer`，`DrawOriginal = true`），字本身不带阴影（`GlowingSpriteText.cs:71`），所以字面是纯白的，重叠处也是白的。照这个改。`.rank` 的 `#fff`、失败 S 里的 `#fff` 改用令牌。
5. **成绩面板的上下顺序照官方**（修复轮 C；顶上的 S/SS 小牌压住星数那一行，根子在这里）：
   - 官方顺序（`ExpandedPanelMiddleContent.cs:96-190`）：标题与艺术家 → 上边距 40 → 高 230 的准确率圈 → 总分（大号计数）→ 星数、难度图标、mods 一行 → 难度名与谱师 → 统计项。
   - 本仓现在是：标题、艺术家、难度名、谱师、星数与 mods → 准确率圈 → 统计项（分数在统计项第一行）。
   - 小牌的轨道在圈外上下 15、左右 20（`AccuracyCircle.cs:180`）。最上面的 SS 小牌伸到圈顶上方约 22，官方靠那 40 的上边距放下它。本票「现象与官方」第 4 项写的「在成绩面板的谱面信息下面」不准，以这一条为准。
   - 总分照 `TotalScoreCounter.cs:60-68`：Torus 60、Light、等宽、字距 −5、千分位。字族与字重用本仓令牌，`results-score` 挪到这里。
   - 星数那一行与难度、谱师挪到总分下面。`data-testid` 一律不变。
6. **多段堆叠记 PARTIAL**：照「修复轮 B 审查」裁定 3，接受。
7. **统计项与判定明细的样式、游玩日期，不在本票做**：官方是 `StatisticDisplay` 的三行网格，标题写在小牌上（`ExpandedPanelMiddleContent.cs:192-233`）。新开 [46h](46h-results-statistics-display.md)，登记 **D322 → 46h**。

**修复轮 C**（开浏览器，排进浏览器通道）：裁定 3 的 `aria-hidden`，裁定 4、5，视觉循环 ≥ 3 轮（用 impeccable），回归。[brief](../lane-reports-2026-10-01/46-impeccable/46g/fix-c-brief.md)。

## 修复轮 C 审查（2026-10-29，leader）

实现方的报告写在返回文本里，证据在 `lane/46g` 工作树的 `.tmp/46g/evidence/fix-c/`（`visual/round-1..3/`、`mut/c1..c5`、`reg/summary.txt`、`probe/`）。代码由 leader 按路径提交在 `lane/46g`（`f49f3a7`）。

**做到了**（实现方的数，leader 抽看了截图）
- 成绩卡照官方顺序：标题、艺术家 → 上边距 40 → 圈 → 总分（60 px Light、等宽、千分位）→ 星数与 mods → 难度名、谱师 → 统计项。实现方读数：艺术家下缘到圈上缘 40.00 px。
- 小牌整层 `aria-hidden`；小牌与圈心字母用新令牌 `--font-family-rank`（基础字族，字重 700，两份令牌文件一致）。
- spec 新增一条用例（各块上下顺序、圈上边距 40、小牌不与标题、艺术家、星数一行、总分相交，小牌字族），11/11；拔线 c1–c5 都红。
- 回归 12 份：11 份全过，`shell-toolbar-jukebox` 红在 `:964`、`:1204`（D315）。检查链退出 0，单测 4232 全过。

**leader 看图查出的**：圈心字母的阴影没去干净。
- 现象：`fix-c/visual/round-3/X-1280x720-terminal-4x.png` 里，第二个 S 的左下缘在第一个 S 的字面上留了一道灰弧；两个 S 的下方各有一道暗带。`X-1920x1080-terminal.png` 原尺寸就看得出。
- 原因（leader 读码）：字面是 `FixedWidthText` 渲染的，每个字形在自己的 `.fw-glyph` 里（`src/shell/FixedWidthText.svelte`）。全站阴影写在 `:where(*)` 上，逐元素声明（`app.css:1816-1819`），不靠继承。修复轮 C 只在 `.rank`、`.rank-glow` 本身写了 `text-shadow: none`，里面的 `.fw-glyph` 仍各自带阴影，后一个字形的阴影照旧压在前一个字形的字面上。实现方报告说探针 E6 消除了暗楔，与最终代码不一致，要查明。
- 这一条进修复轮 D。

**裁定**
1. **字面颜色**：用 `--text-primary`，接受。brief 写的「字面纯白」指字面不被别的颜色污染，不是要 #fff；色值照设计规则走令牌。
2. **1280×720 下判定明细被底栏截掉**（实现方第 9 节）：起因是圈上的 40 px 与 60 px 的总分把它往下推了，和 46e 定的「判定明细在底栏之上、不用滚动」冲突（`Results.svelte:484` 的注释，D253 的视觉第 2 轮）。
   - 官方的判定结果在成绩面板自己的统计网格里（`ExpandedPanelMiddleContent.cs:192-229`），整块在 1280×720 下不用滚动。
   - 这一块由 46h 重做，本票不再挤间距：D322 补上这一条，46h 的验收加「1280×720 下三行统计全在底栏之上」。
3. 总分的字距 −5、`.super-flash` 的 `#fff` 不改（官方的值；闪光层不在本票的令牌清单里）。
4. impeccable 那次没改写环境变量的 `context` 调用：leader 查过 `~/.impeccable` 下没有 2026-10-28 以后的文件。

### 修复轮 D（浏览器，接着修复轮 C 的 agent）

- 圈心字面、光晕层里的每个字形都不带阴影；
- spec 加一条：`results-rank` 与 `results-rank-glow` 之下每个元素的计算 `text-shadow` 都是 `none`，配拔线；
- 视觉三轮，只截圈心字母（X、S、A 的 4 倍与 1920×1080）；
- 回归：46g、46e、results-screen、46a、shell-toolbar-jukebox。

## 修复轮 D 审查与关票（2026-10-29，leader）

实现方的报告写在返回文本里，证据入库在 [46-impeccable/46g/fix-d/](../lane-reports-2026-10-01/46-impeccable/46g/fix-d/)（修复轮 C 的要件在同级的 `fix-c/`）。代码由 leader 按路径提交在 `lane/46g`（`69d6dd5`）。

**做到了**
- `AccuracyCircle.svelte:307-310`：`.rank :global(*)`、`.rank-glow :global(*)` 写 `text-shadow: none`，`FixedWidthText` 的每个后代都不带阴影；上面的注释写明为什么容器上的 none 不够。
- spec 加一条：`results-rank`、`results-rank-glow` 之下每个元素（含伪元素）的计算 `text-shadow` 都是 `none`。拔线 c6（删掉这条规则）红在 `results-rank-glow 之下的 span.fixed-width`，读到 `color(srgb 0 0 0 / 0.164125) 0px 4.56px 0px`（`fix-d/mut/c6-red.txt`、`c6.diff`）。
- 修复前后的探针（`fix-d/probe/before`、`after`）：光晕隐藏时，X 交界窗口里的中性灰像素从 152 降到 12（剩下的是字形轮廓的抗锯齿），字下比背景暗的像素从 11,699 降到 0。
- 视觉三轮（`fix-d/visual/round-1..3/`，每轮先落预测）：X、S、A 圈心 4 倍，FS 2050 ms，第三轮光晕隐藏再量一次，外加 X 的 1920×1080 终态。
- 回归（`fix-d/reg/summary.txt`）：46g 12/12，46e 5 过 2 跳（`OW_46E_SHOTS` 的截图用例），results-screen 2/2，46a 23/23；shell-toolbar-jukebox 红在 `:964`、`:1204`（D315，集成分支上本来就时红时绿）。检查链退出 0。

**修复轮 C 那句「探针 E6 消除了暗楔」**：实现方查明是探针的问题。第一次探针每张图沿用同一个裁切框，字母在两张图之间挪了 8 px；第二、三次每张图重取裁切框，却又把视口从 1280×720 改成了 1264×625，或在截图后被重置。第四次换成不改视口的截法（`Page.captureScreenshot` 的 `clip.scale = 4`），第五次加了光晕隐藏的一组，就是入库的 `before`。前三次留在 lane 工作树的 `fix-d/probe/run*`，没入库。实现方在修复轮 C 第 3 轮的笔记末尾补了更正。

**leader 看图**：X、S、A 的 4 倍图各看了一遍，字面是一种颜色，交界没有灰弧，字下没有暗带，光晕只在字的外面。

**并入集成分支后**（`a082cd3`，leader 在合并后的树上跑，独显，[merged/summary.txt](../lane-reports-2026-10-01/46-impeccable/46g/merged/summary.txt)）：检查链退出 0，单测 4246 全过；46g 12/12、46e 5 过 2 跳、results-screen 2/2、46a 23/23。合并只多出 20f 的 `ManiaRuleset.ts` 与它的单测，与结算页无交集（`git diff --stat lane/46g a082cd3 -- src`）。

**关票**：D286、D287、D288、D290、D293、D295 核销。1280×720 下判定明细被底栏截掉，转给 46h（D322，见修复轮 C 审查的裁定 2）。46h 的阻塞解除；46b、46c 还要等 32c。
