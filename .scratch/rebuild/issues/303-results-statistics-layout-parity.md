# 303：结算页统计区的版式改回官方 `StatisticsPanel` 的结构

**Status:** done

**类别**：enhancement（观感 parity） · **区域**：结算页
**来源**：2026-11-19 公开仓盘点（leader 本地 `<repo>/.tmp/oss/bo/plan.md`「旁支」）。

## 现象

- `src/screens/Results.svelte:739` 自己注明了：成绩卡下方的统计区，版式与官方不同。
- 官方的统计在 `StatisticsPanel` 里，从成绩卡展开。

## 待定

先截取官方结构，包括触发方式、布局和动效时序，再与本仓现状逐项对比，然后定改动范围。

## Agent Brief（2026-11-22 leader 分诊）

**Category:** enhancement（观感 parity）
**Summary:** 结算页的统计改成官方的 `StatisticsPanel`：默认隐藏，点已展开的成绩卡切换；版式、动效与返回键照官方。

**官方：** `StatisticsPanel.cs:45`（默认隐藏）、`:66-81`（内距左 360+60、右 30、上 53、下 15）、`:155-161`（项目流间距 (30,10)）、`:313-330`（淡入 350 ms OutQuint，淡出 250 ms OutQuint）；`ScorePanel.cs:317-328`、`ResultsScreen.cs:136`（点击切换）、`:440-492`（成绩卡 400 ms OutElasticQuarter 移到 x=30，背景 Gray0.5→Gray0.4，收起 250 ms 回位）、`:427-436`（返回键先关面板）；`StatisticItemContainer.cs:23-67`；`StatisticItemHeader.cs:34-67`；各模式的项见 `OsuRuleset.cs:330-357`、`TaikoRuleset.cs:258-`、`ManiaRuleset.cs:407-424`（UR 与平均误差在 Statistics 两列表里，不并进计时面板）。

**已知偏离：**
- 无 pp，不放 Performance Breakdown。
- 官方 `statistics-panel-pop-in/out` 是资源名，换原创音。
- 本仓只有一张成绩卡，没有其余成绩面板的收缩。
- 存档成绩没有命中事件时本仓重模拟（`src/scores/scoreDetail.ts:5`）。
- catch 保留现有的「无统计」提示（spec 故事 105、249）。
- 成绩卡可用 Enter / Space 切换，是本仓加的无障碍项。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Acceptance criteria:**
- [ ] 进入结算页时统计不可见。
- [ ] 点卡后：卡 left=30u（±1）；面板内距 420u / 30u；动画时长与缓动与官方一致（读 `getAnimations`）。
- [ ] Esc 先关面板，再按才退出。
- [ ] 容器几何、标题下划线、间距做等值断言；四个模式各截图一次。
- [ ] 用例先写，接线前红；截图三轮；impeccable。
- [ ] 引用统计 testid 的 7 份 spec 改成先点卡，每处写「原值 → 新值 + 理由」：results-screen、46g-results-look、46a-a11y、30-score-detail、48o、local-scores、gameplay-rate-wiring。

## Comments

- 2026-11-23 leader 关票：并入集成分支 `82f67e9f0`。c-results303 已合并。结算页统计改成官方的 StatisticsPanel：默认隐藏，点成绩卡展开；成绩卡移到 30u；背景压暗到 0.2（展开 400 ms，收起 250 ms）；面板与压暗的缓动按 outQuint 采样；Esc 和返回键先收面板。审查提出的六条已改，包括入场中途点卡的用例（修正前实测 34.6u，红）。远端 green-9：58 过，0 失败。8 份 spec 共 14 处改成「先点卡」，46e 已纳入。直方图与热力图高度另开 323。报告：`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-results303.md`。
