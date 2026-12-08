# 计分显示模式（Classic / Standardised 切换）

**拒绝日期：** 2026-11-17（票 90 分诊）

官方设置里有 `ScoringMode` 下拉（`GeneralSettings.cs:24-32`），但它属于 Classic 兼容层。所有者在决策地图 Q6 裁定「选 (a)，完全不做」旧版兼容层，Q6 (b)「只做显示层，加一个换算成经典大数字的开关」也一并否掉了（[`.scratch/restart-2026-09/decision-sheet.md:56-64`](https://github.com/LingXuanYin/osu-next/blob/archive/pre-cleanup-2026-12/.scratch/restart-2026-09/decision-sheet.md)）。spec 的 Out of Scope 一节列有这一项。

只有所有者改判 Q6 才重开。重开时的落点：settings schema 加新项；换算公式照 `ScoreProcessor.cs` 的 `ConvertFromStandardised`。
