# 90：缺「计分显示模式」设置（Standardised / Classic）

**Status:** needs-triage

**类别建议**：enhancement（功能 parity） · **区域**：设置 / 计分显示
**来源**：收尾批次段 c-set2（2026-11-15）实现方回报

## 现象

官方设置页「游玩 → 通用」有 ScoreDisplayMode（Standardised / Classic 计分显示），本仓没有对应设置项。

## 证据

- 官方 pinned-b11b274d `osu.Game/Overlays/Settings/Sections/Gameplay/GeneralSettings.cs:24-32`。
- c-set2 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-set2.md`「本段之外的发现」第 3 条。
- 分诊时要核：spec 有没有把 Classic 计分显示列进范围或排除项（spec「Out of Scope」、`.out-of-scope/`）；设置项影响的显示面（HUD 分数、结算、成绩列表、排行），以及 Classic 换算公式在 `osu.Game` 里的位置。
