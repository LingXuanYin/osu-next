# plan.tsv 的补充事实（leader 亲读，2026-10-14）

- **22f（DA）**：官方 `ManiaModDifficultyAdjust` 只覆盖 HP 与 OD 两个可调值（`ManiaModDifficultyAdjust.cs:10-20`；
  基类 `osu.Game/Rulesets/Mods/ModDifficultyAdjust.cs:38,48,58` 的 HP / OD / Extended Limits），mania 的下落速度
  是另一条线（`ManiaRulesetConfigManager.cs:22` 的 `ScrollSpeed` 1.0–40.0，与 114 同一个），归 **20b**。
  DA 与 EZ / HR 互斥（`ModDifficultyAdjust.cs:32`）。
- **20b（滚动算法）**：官方 mania 默认 `SequentialScrollAlgorithm`，另有 `ConstantScrollAlgorithm` /
  `OverlappingScrollAlgorithm` 是 player 侧的其他 `ScrollVisualisationMethod`；我们只用 Sequential
  （`src/modes/mania/scrollAlgorithm.ts:6` 注释已登记）。这三个的可见差异属 mania 专属设置的延伸，
  20b 开工时核一轮：若故事 114 / 115 覆盖不到，登记为新欠账而不是默默不做。
- **22e 的连带项**：`src/scoring/modScoreMultiplier.ts` 的 osu! 表里有 NF 的 0.5，但 SD / PF 的表项没有（只有一行注释「Sudden Death (1.0x) / Perfect (1.0x)」占位）。这两个 mod 在面板上出现之后，倍率表要按官方补全 —— 11 号票的范围，实现 22e 时一并核。
- **17c 的连带（leader 亲读 2026-10-14）**：故事 25 写「光标点击涟漪：设置里可开，**默认关闭**」——官方 `CursorRippleVisualiser.cs:22` 的默认是 **true**（开）。实现照官方默认开；spec 文字在关票时改。另核过 `PlayfieldBorder.cs:26-27`：`corner_length = 0.05f`、`corner_thickness = 2`、`fade_duration = 500`，与 Q20 的裁定一致。
