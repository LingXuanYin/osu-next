# 46e：结算页照官方结构：成绩面板的谱面信息与 mods、常驻底栏、完整的判定明细（追加票，46 的子票）

**Status:** done

**阻塞**：**46a**（同改 `src/screens/Results.svelte`）。46c 的结算页那一部分排在本票之后：先定结构，再接缩放链。
**性质**：观感 parity（结构）与功能 parity（底栏的回放、重试）。**起因**：46 号票 critique 合成报告的第 3 条优先问题（2026-10-19，DEBTS D253；[报告](../lane-reports-2026-10-01/46-impeccable/critique-report.md)）。

## 现象（基线 `d6c9769`；46 号票 A 段截图 `17-results`、`17b-results-full`，leader 亲眼看过）

- 整页单列，1310 px 高，「返回选歌」在 y≈1241，1280×720 与 1920×1080 下都在一屏之外。
- 顶部只有评级、分数、准确率、最大连击、判定物件，不写谱面标题、艺术家、谱师、难度名、星级、mods。
- 判定明细只有 GREAT / MISS 两行，外加「共 84 次判定」。上面「判定物件 94 / 94」多出的 10 次（滑条尾）没有出现在任何一行里。
- `UR`、`落后 4.90ms`、`平均偏差` 没有说明。
- 没有重试，也没有看回放的入口，只能回选歌。
- `Results.svelte` 的 `main { max-width: 640px }` 是票 43 留下的开放问题 Q2（`issues/43-wide-layout-parity.md`「开放问题」），一直没裁。

## 官方（leader 已核，`pinned-b11b274d`）

- **成绩面板**（`osu.Game/Screens/Ranking/Expanded/ExpandedPanelMiddleContent.cs`）：星级 `StarRatingDisplay`（`:136`）、`ModDisplay`（`:148`）、难度名（`:170`）、标题（`:289`）、艺术家（`:297`）。
- **底栏常驻**（`osu.Game/Screens/Ranking/ResultsScreen.cs:148-166`）：有回放（`ReplayDownloadButton`，`:198`）与重试（`RetryButton`，`:213`），进场时淡入（`:405`）。
- **判定明细**（`osu.Game/Scoring/ScoreInfo.cs:363-380` 的 `GetStatisticsForDisplay`）：基础判定逐项列出；slider tick（`LargeTickHit`）、slider end（`SliderTailHit`）等，在满数大于 0 时以「x / 满数」列出。
- **统计项的标题用全称**：`UnstableRate.cs:22` 用 `RankingStatisticsStrings.UnstableRateTitle`，`AverageHitError.cs:22` 用 `RankingStatisticsStrings.AverageHitErrorTitle`（都在 `osu.Game/Screens/Ranking/Statistics/`）。
- **统计面板是另一层**（判定分布、UR 等，`StatisticsPanel.cs`），点成绩面板才展开。30 号票的追加核过它的数据来源。

## 要建什么

1. 结算页照官方结构：
   - 上面是成绩面板：谱面信息、星级、mods、评级、准确率、判定明细；
   - 视口内是常驻底栏：回放、重试、返回；
   - 判定分布、UR、热力图这些统计照官方的层次，放在面板之下或展开层里。
2. 判定明细照 `GetStatisticsForDisplay`：按 ruleset 列出全部基础判定；滑条 tick、滑条尾等带满数的项，照官方条件出现。「共 N 次判定」这类合计与上面的计数口径一致。
3. 统计项的标题照官方的全称，缩写放在全称旁边。
4. 底栏的回放用本局刚录下的回放（25 号票的录制路径）；重试走选歌页的同一条开局路径。
5. 票 43 的 Q2 在本票裁定：照官方的全宽结构删掉 `max-width: 640px` 的封顶，或者写明保留的理由。
6. 本票只改结构与内容。缩放由 46c 接（按 `--u` 等比），无障碍语义沿用 46a 改好的部分。

## 验收

1. 端到端：打完一局，在 1280×720 与 1920×1080 的视口内，能读到谱面标题、难度名、星级、mods，以及回放、重试、返回三个按钮。
   - 判定明细的计数之和等于「判定物件」的满数：用自造的、带滑条的夹具，读 DOM 断言。
2. 回放按钮进入的是本局的回放；重试开的是同一张谱面、同一组 mods。
3. 拔线：判定明细去掉滑条尾一项，计数之和的断言红；底栏挪回页面底部，视口内的断言红。
4. 回归：`results-screen`、`local-scores`、`22h4-silver-rank` 与结算相关的其余 spec，开工时 grep 列全。
5. 视觉循环至少 3 轮，两种视口，对照官方结构写下看到了什么。
6. `npm run check` 退出 0；关票时核销 D253。

## 第一阶段审查（2026-10-23，leader）

交付：[报告](../lane-reports-2026-10-01/46-impeccable/46e/seg1-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。代码在工作树 `.claude/worktrees/46e` 里，还没提交。

**结论：结构接受。按下面的裁定出第一阶段 b，不开浏览器；之后等浏览器通道放行第二阶段。**

**leader 已核的官方事实**（`pinned-b11b274d`）：
- **Miss 行恒显示**：`Ruleset.cs` 的 `GetStatisticsForDisplay` 里有 `if (result == HitResult.Miss || validResults.Contains(result)) yield return`（`:384` 一带）。
- **重试**：结算页的重试是 `player.Restart()`（`osu.Game/Screens/Ranking/RetryButton.cs:51`）。
- **最近游玩时间**：每次进入游玩循环都会写 `LastPlayed`（`osu.Game/Screens/Play/SubmittingPlayer.cs:205-216`）。所以重开一局也写，不只是从选歌页进入时才写。
- **评级字母**：`RankText.cs` 的 `Spacing = (-15, 0)` 在 `:49`，字号 76 在 `:51`。D271 与本票之前引的 `:45`、`:47` 是错的，以此为准。

**裁定**：
1. **`tests/results-screen.spec.ts:141`**：照官方改断言，Miss 行恒在，完美局里计数为 0。断言旁边写明「原值 → 新值 + 理由」。
2. **Q2**：删掉 `max-width: 640px`，接受。
   - 官方结算页没有整页的宽度上限。
   - 有出处的几个宽度：成绩卡 360（`ScorePanel.cs:41`），统计区两侧各 30（`StatisticsPanel.cs:34`）。
3. **重试要更新最近游玩时间**。
   - 在 `App.svelte` 的重试入口，调用选歌页用的同一个标记函数，不改 `SongSelect.svelte`。
   - 端到端里核它：重试之后，这张谱面的最近游玩时间有更新。
4. **「共 N 次判定」**：取各显示行之和，接受。
   - 被隐藏的 tick miss 体现在对应行的「x / 满数」里。
   - 「计数之和等于满数」这条验收只对通过的局成立；失败局在失败之后的判定本来就不计。
5. **D271 的负字距**：照官方实施。官方「SS」两个字母本来就是叠着的，第二阶段的 SS 截图看过再定。
6. **底栏图标**：46f 并入之后，底栏三个按钮如果要用图标，改用 `Icon.svelte`，在第二阶段做。

## 第一阶段 b 审查（2026-10-23，leader）

交付：[报告](../lane-reports-2026-10-01/46-impeccable/46e/seg1b-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。

**结论：接受。补两条裁定之后进第二阶段（等浏览器通道放行）。**

- **订正**：「Miss 恒显示」的条件写在 `Ruleset.cs` 的 `GetHitResultsForDisplay`（`:364-387`）里。前面审查写的是 `GetStatisticsForDisplay`，那是 `ScoreInfo.cs:363-391`。实现方按实际函数名写注释，接受。
- **裁定 7：「共 N 次判定」改用判定总数**（实现方的候选 (b)）。
  - 按显示行求和时，tick miss 的通过局会出现「共 2 次判定」对「判定物件 3 / 3」，这正是 D253 那一类错位。
  - 判定总数 = 显示行之和 + 被隐藏的 tick miss，也就是 `scoreResultCounts` 之和。这样它与「判定物件」的已判数一致；失败局也一致，因为失败之后的判定本来就都不计。
  - spec 改成断言两者相等，并加一个 tick miss 的场景。
  - 这一条取代第一阶段审查的裁定 4。
- **裁定 8：重看的回放、autoplay 的结算，回放钮也可用。** 官方 `AllowWatchingReplay` 默认为真，从回放进入的结算页同样显示回放钮。现在这两种情况下钮是禁用的，改成可用，点了重看同一份回放。
- **重试没走选歌页的 `start()`，也没做点唱机对齐**：接受。官方的重试是 `player.Restart()`，不经选歌页，重开的是同一张谱面、同一条音轨。第二阶段在浏览器里看一眼重试之后的音乐状态。
- **新拔线**：重试时不调标记函数，断言最近游玩时间更新的那条必须红。这条纳入第二阶段的拔线表。

## 第一阶段 b 第二轮审查（2026-10-23，leader）

交付：[报告](../lane-reports-2026-10-01/46-impeccable/46e/seg1b2-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。

**leader 已核的官方事实**（`pinned-b11b274d`）：
- 选歌页开局时，带生成回放的 mod（autoplay）用 `ReplayPlayer`，其余用 `SoloPlayer`（`osu.Game/Screens/Select/SoloSongSelect.cs:135-142`）。
- `ReplayPlayer : Player`（`ReplayPlayer.cs:31`），它不是 `SubmittingPlayer`，所以看回放不写 `LastPlayed`。
- 重试是 `player.Restart()`（`RetryButton.cs:50-51`），重开同一类 player，提示文字分「replay」与「retry」两种。

**裁定**：
- **裁定 9：页脚「共 N 次判定」= `scoreResultCounts` 各类之和**，包括 taiko 强击的 IgnoreMiss、mania 断开的 hold 身体（ComboBreak）。取代裁定 7 里「显示行之和 + 被隐藏的 tick miss」的字面公式。
  - 这一行的含义是判定总数，所以直接从计数取数，不从显示行反推。
  - 核对「判定物件」的已判数是否取自同一来源。不是的话，改成同一来源。
  - 各行百分比的分母仍用显示行之和，各行加起来是 100%，接受。
- **裁定 10：重试照官方重开同一类局**。
  - 实况的结算 → 实况重开，写最近游玩时间（裁定 3）。
  - 重看回放的结算 → 再看同一份回放，不写最近游玩时间。
  - autoplay 的结算 → 再开一次 autoplay，不写最近游玩时间。
  - 实现方提的「从重看的结算页重试时没有 md5」就此不用处理：重看的重试不写最近游玩时间，所以不必改 `SongSelect.svelte`。
- **autoplay 没有产品入口**：照代码实现，不加端到端。

实现方提议的两根新拔线，纳入第二阶段：
- 页脚改回显示行之和；
- `canWatchReplay` 改回只看录制。

## 第一阶段 b 第三轮审查（2026-10-23，leader）

交付：[报告](../lane-reports-2026-10-01/46-impeccable/46e/seg1b3-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。裁定 9、10 已实现，检查链退出 0。

**实现方查出的问题**：「判定物件」原来数的是物件（`judgedCount/totalCount`），`scoreResultCounts` 数的是判定次数。两者在 taiko 强击第二击 miss（1 个物件、2 次判定）与 mania 断开的 hold 身体（2 个物件、3 次判定）上不同。

**裁定 11**：
- 两行合成一行，标签改成「判定次数 x / y」：
  - x = `scoreResultCounts` 之和；
  - y = `maximumResultCounts` 之和；
  - testid 仍是 `results-judged`。
- 删掉页脚「共 N 次判定」。它与 x 是同一个数，留着就重复。官方结算页这两行都没有，属于本仓自加的信息，留一行就够。
- 依赖页脚的断言改成读 `results-judged`。票面要求「合计与上面的计数口径一致」，同源一行之后自然成立。
- 「判定明细之和等于满数」这条验收的读法：各显示行 + 被隐藏的 tick miss = x；通过且全部判完的局，x = y。

**结论**：接受。按裁定 11 改完，就停下来等第二阶段。

## 第一阶段 b 第四轮审查（2026-10-24，leader）

交付：[报告](../lane-reports-2026-10-01/46-impeccable/46e/seg1b4-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。裁定 11 已实现，检查链退出 0。

**实现方查出的问题**：mania 断过身体的通过局，x = 3、y = 2，裁定 11「通过且全部判完 → x = y」不成立。单测驱动真实的 `ManiaRuleset` 读到。
- leader 核过官方（`pinned-b11b274d`）：身体（`HoldNoteBodyJudgement.cs:10-11`）和长条本身（`HoldNote.cs:126`，`IgnoreJudgement`）各判一次，都进 `ScoreResultCounts`（`ScoreProcessor.cs:247`）。出处细节见 20e 票面「官方」。
- 本地 mania 只在身体断开时发 ComboBreak，满中时不发；长条本身两种情况都不发（`ManiaRuleset.ts` 类头注释与 `judgeTailAndBody`）。

**裁定 12：取 (a)，mania 照官方给身体与长条本身各发一次判定。**
- 要改 `src/modes/mania/ManiaRuleset.ts`。这个文件在 27-2 的工作树里有未提交的改动，所以另开 **20e**，排在 27 之后（DEBTS **D277**）。
- 46e 这边，断体那条单测拆成两条：
  - 照常跑：各显示行之和 + 隐藏的判定 = x。隐藏的判定按「不进任何显示行的类别」从计数里求和，不写死 1，这样 20e 加了判定之后它仍然成立。
  - 标 `todo: 'D277 → 20e：…'`：断体的通过局 x = y。20e 去掉 `todo`。
- 20e 并入之前，mania 断过身体的通过局，结算页会显示 x > y，例如「3 / 2」。这一条登记在 D277。

**裁定 13：排布照实现方的读法**：dt 是「判定次数」，dd 是「x / y」，在同一行；`results-judged` 在 dd 上。

**结论**：接受。按裁定 12 拆完单测就停下来，等第二阶段放行浏览器通道。

### 裁定 12、13 的实现（2026-10-24，leader 审）

交付：[报告](../lane-reports-2026-10-01/46-impeccable/46e/seg1b5-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。**接受。**
- **读 diff**：断体那条单测拆成两条，共用同一份局面 `brokenHoldState()`：
  - 「各显示行之和 + 隐藏的判定 = x」照常跑；
  - 「x = y」标 `todo: 'D277 → 20e：…'`。
  - 隐藏的判定由 `hiddenJudgementCount(counts, rows)` 从计数里求和，单测里不再写死 1。
  - 裁定 13 的排布，`Results.svelte` 本来就是这样，没改。
- **读数**（实现方）：
  - 这个文件单独跑 16 例：15 过，1 todo，退出 0。todo 那条在 TAP 里是 `not ok … # TODO`，读到 3 ≠ 2。
  - 检查链退出 0，TAP 4021 例：4020 过，1 todo。
- **注意（给以后数通过数的人）**：node 的 JUnit 报告把 todo 写成 `<skipped type="todo">`，里面再带一个 `<failure>`。按 JUnit 逐文件数的工具会把它算成 1 红。门禁与检查链看的是退出码，不受影响。20e 去掉 `todo` 之后，这一条自然消失。

## 第二阶段审查（2026-10-27，leader）

交付：[报告](../lane-reports-2026-10-01/46-impeccable/46e/seg2-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。**接受，另出一个小修复轮**（下面第 2、3 条）。

1. **验收对照**（实现方读数，leader 关票前抽核证据原件）：
   - 第 1、2 条：`46e-results-structure` 两个视口 5 过、2 跳过（视觉取证，环境变量门控）。
   - 第 3 条：拔线 M1–M6 全红；M7 是空变异，见第 2 条。
   - 第 5 条：视觉三轮，两个视口；impeccable 检测器输出空。
   - 第 6 条：检查链退出 0，4106 例，1 todo（D277 → 20e）。
   - D282（白字加等级色光晕）、D271（字距 −15/76，保留）的读数见报告第 4 节。
2. **M7 换一种拔法（修复轮）。** 重看局的结算页上，重试不写最近游玩时间，是因为那条路径上没有 md5，所以原来的变异改了也没有效果，断言没被证明能红。在副本里让这条路径用当前谱面的 md5 去调标记函数，断言必须红。
3. **「结算」大标题：视觉隐藏，保留给读屏（修复轮）。** 官方结算页没有这个标题；读屏要靠它认出这一屏。
4. **`tests/shell-toolbar-jukebox.spec.ts` 不在清单里，改动接受。** D282 把节拍脉冲从字母的 `text-shadow` 挪到了光晕的 `filter`，用例跟着改读光晕，断言的用意不变。
5. **实现方改了 `.scratch/DEBTS.md`：撤掉。** 这份文件归 leader，D253、D271、D282 由 leader 关票时核销。撤掉之前的 diff 存在 `seg2/agent-debts-edit.diff`。
6. **报告里票外的发现**：
   - 计时直方图的空桶、评级字母的出场动画、滚动条：登记 D286、D287、D288，新开 [46g](46g-results-look-leftovers.md)。
   - 打完一局回到选歌页，选中的 mod 清空了：读代码核实是选歌页卸载时丢的，与 46e 无关。登记 D289，新开 [22m](22m-selected-mods-persist.md)。
   - SS 等字母色用本仓调色板：照 `CLAUDE.md`「素材版权边界」里的设计规则，不是缺口。
   - 字号 4rem 对官方 76：等比缩放归 46c。

## 修复轮与关票（2026-10-27，leader）

三个修复轮，报告都原样落盘：[修复轮 1](../lane-reports-2026-10-01/46-impeccable/46e/seg2-fix1-report.md)、[修复轮 2](../lane-reports-2026-10-01/46-impeccable/46e/seg2-fix2-report.md)、[修复轮 3](../lane-reports-2026-10-01/46-impeccable/46e/seg2-fix3-report.md)。证据在 [seg2/](../lane-reports-2026-10-01/46-impeccable/46e/seg2/)：中间轮次的全量单测输出与 300 KB 以上的 JSON 报告没入库；截图入库第 3 轮（标题还在时）与第 6 轮（终版）。

- **修复轮 1**：M7 换了拔法，重看局的重试用当前谱面的 md5 调标记函数，断言变红。标题当时做成透明字，leader 不接受：标题盒子仍占约 81 px，Windows 高对比度下字会露出来。
- **修复轮 2**：标题改成标准的视觉隐藏。第 5 轮截图查出歌名框（y 24–54）钻到了 40 px 的工具栏下面。原因是结算页的滚动区顶部只留 24 px，此前被那 81 px 的标题垫住，没有暴露。
- **修复轮 3**：
  - 结算页照选歌页与设置浮层的做法，给工具栏让出 `--toolbar-height`（官方的屏幕内容同样从工具栏下面开始）。
  - 纵向间距收了 40 px，1280×720 下判定明细整块（四档加滑条两行）仍在底栏之上。
  - 视觉隐藏的写法与 `SongSelect.svelte` 的 `.ss-visually-hidden` 逐条相同。
  - 46e spec 加了「歌名框中心点落在歌名自己身上」的断言；拔线 M8（去掉让位）两个视口都红。
- **leader 直接核**：
  - 抽看第 6 轮截图 `ss-1280-top`、`f-fail-1920-top`：歌名完整在工具栏下面，SS 带等级色光晕，1280 下判定明细整块在底栏之上。
  - 合并后的集成分支 `e080f9b` 上跑检查链，退出 0：4106 例，4105 过，1 todo（D277 → 20e）。读数在 `seg2/leader/check-chain-212aa50.txt`。
- **端到端读数**（实现方，终版）：`46e-results-structure` 两个视口 5 过，2 条视觉取证按环境变量门控跳过；`46a-a11y` 23 过。第二阶段的回归 231 过之后，修复轮只动了结算页的版式与这两份 spec，所以只重跑了这两份。
- **核销**：D253、D271、D282。
- **关票。** 结算页的观感余项归 46g（D286–D288），选中的 mod 跨屏保留归 22m（D289）。D277 的 `todo` 随 20e 第二阶段去掉。
