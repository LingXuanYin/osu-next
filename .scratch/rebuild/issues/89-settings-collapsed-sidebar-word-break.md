# 89：设置页侧栏收起时，英文分区名「Gameplay」折成「Gamepla / y」

**Status:** needs-triage

**类别建议**：bug · **区域**：设置页
**来源**：收尾批次段 c-set2（2026-11-15）实现方回报

## 现象

设置页侧栏收起态宽 70·s1。分区名用了 `overflow-wrap: anywhere`（`src/settings/SettingsScreen.svelte:1653`），收起态的字号在 `:1661-1665`。英文界面下「Gameplay」在这个宽度里被拆成「Gamepla」「y」两行。33 段 C 的注释只考虑过中文四字名和「User Interface」。

## 证据

- 截图 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-set2/shots/r2/50d-en-category-dropdown.png` 左栏。
- c-set2 报告「本段之外的发现」第 2 条。
- 分诊时对照官方收起态侧栏的分区按钮（`osu.Game/Overlays/Settings/Sidebar*.cs`，路径分诊时核）：官方收起态是否显示文字。
