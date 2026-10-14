# plan.tsv 的补充事实（leader 亲读，2026-10-14）

- **22f（DA）**：官方 `ManiaModDifficultyAdjust` 只覆盖 HP 与 OD 两个可调值（`ManiaModDifficultyAdjust.cs:10-20`；
  基类 `osu.Game/Rulesets/Mods/ModDifficultyAdjust.cs:38,48,58` 的 HP / OD / Extended Limits），mania 的下落速度
  是另一条线（`ManiaRulesetConfigManager.cs:22` 的 `ScrollSpeed` 1.0–40.0，与 114 同一个），归 **20b**。
  DA 与 EZ / HR 互斥（`ModDifficultyAdjust.cs:32`）。
- **20b（滚动算法）**：官方 mania 默认 `SequentialScrollAlgorithm`，另有 `ConstantScrollAlgorithm` /
  `OverlappingScrollAlgorithm` 是 player 侧的其他 `ScrollVisualisationMethod`；我们只用 Sequential
  （`src/modes/mania/scrollAlgorithm.ts:6` 注释已登记）。这三个的可见差异属 mania 专属设置的延伸，
  20b 开工时核一轮：若故事 114 / 115 覆盖不到，登记为新欠账而不是默默不做。
