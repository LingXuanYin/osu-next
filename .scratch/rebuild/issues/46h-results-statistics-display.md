# 46h：结算页的统计项照官方 StatisticDisplay、HitResultStatistic 与游玩日期（追加票）

**阻塞于**：**46g**（同改 `src/screens/Results.svelte`）。**性质**：观感 parity（结构）。**起因**：46g 第二阶段审查（2026-10-28，leader；DEBTS **D322**）。

## 现象（`lane/46g` = `95e11c4`，第二阶段第 4 轮截图 `46-impeccable/46g/seg2/visual/round4-final/`）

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
