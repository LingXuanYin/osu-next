# 100：没有休息段箭头（BreakArrows）

**Status:** needs-triage

**类别建议**：enhancement（功能 parity） · **区域**：游玩 / 休息段
**来源**：收尾批次段 c-menu2（2026-11-16，50h 票面「范围外」要求另开）

## 现象

本仓没有休息段箭头组件。官方休息段的 `BreakArrows`（pinned-b11b274d `osu.Game/Screens/Play/Break/BreakArrows.cs`）在休息段显示，`:37`、`:62` 也包在视差容器里。

## 证据

- 50h 票面「Out of scope」；c-menu2 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-menu2.md`「旁支」2。
- 分诊时核：本仓休息段覆盖层现有哪些元素（BreakOverlay 的其它部件是否齐），箭头的版式、动效、时序照 `BreakArrows.cs` 与 `BreakOverlay.cs`。
