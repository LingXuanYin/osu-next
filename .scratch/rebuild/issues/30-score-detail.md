# 30: 成绩详情页（重放驱动）

**What to build:** 点开一条历史成绩，看判定分布、UR、mods、以及进回放的入口。

**由重放驱动，不固化统计字段**：详情页的统计数字靠重新模拟那次回放算出，而不是在结算时把数字
写进成绩记录。好处是口径永远跟当前计分规则一致；代价是它依赖「回放携带 mods」——而那条已定为必做。

**这也是「玩法可无渲染上下文加载」那条接口能力的第一个真实消费者**：打开一条历史成绩不该启动图形引擎。

**Blocked by:** 29, 25

**Status:** done

- [ ] 从排行榜点进详情页，判定分布 / UR / mods 正确
- [ ] 统计数字由重放重新算出，与原局结算页一致
- [ ] 重模拟不需要真实渲染上下文（有测试在无渲染环境下驱动）

---

## 追加（2026-09-13，leader 核实）：官方怎么做，以及本票为什么比官方多走一步

`$OW_REF_ROOT/osu` @ `pinned-b11b274d`，`osu.Game/Screens/Ranking/Statistics/StatisticsPanel.cs`：

| 事实 | 行号 |
| --- | --- |
| 统计项来自 `Ruleset.CreateStatisticsForScore(score, playableBeatmap)`；playable beatmap 用 `GetPlayableBeatmap(score.Ruleset, score.Mods)` 在后台任务里生成 | `:115`、`:224` |
| 存档成绩**不带 `HitEvents`**（只在刚打完那一局的 `ScoreProcessor.PopulateScore` 里填，`ScoreProcessor.cs:486`）；`StatisticItem.RequiresHitEvents` 的项在没有命中事件时**被跳过** | `:117`、`:165-173` |
| 全部统计项都需要命中事件时，整块换成占位 `"Extended statistics are only available after watching a replay!"` + `ReplayDownloadButton` | `:122-139` |
| 部分需要时，末尾追加 `"More statistics available after watching a replay!"` + 同一个按钮 | `:182-199` |
| 🔴 官方自己在这里留了 TODO：*Eventually we'll both generate the playable beatmap _and_ run through it in a background task to generate the hit events.* | `:114` |
| osu! 的统计项：`Performance Breakdown`、`Timing Distribution`（`HitEventTimingDistributionGraph`）、`AverageHitError` + `UnstableRate` | `osu.Game.Rulesets.Osu/OsuRuleset.cs:330-354` |

⇒ **本票的"重放驱动重算"是所有者的显式裁定（spec 故事 250，04 号票 Q3），不是 parity 偏差**，且正是官方 TODO 里预定的方向。照票面做。

## Comments

- 2026-11-10 leader 关票：并入集成分支 `95e71b5e`。成绩详情页：点成绩卡进详情（官方 PresentScore），回放从详情页「回放」进，日期两条来源都落到 Gameplay 横幅与结算页；速率档判定抽到 src/mods/rateMode.ts，WU/WD 重模拟。30-score-detail 5/5、43r 9/9、27-3-watch-controls 13/13（3 条计时用例在 --gpu 复跑过；先前红是漏 --gpu 走软件渲染）；check 6551/6551。
