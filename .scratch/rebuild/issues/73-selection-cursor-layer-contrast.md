# 73：选歌行的选中层与键盘光标层没进对比度模型，active + hover 副行可能低于 4.5:1

**Status:** needs-triage

**类别建议**：bug · **区域**：选歌
**来源**：收尾批次段 c-ins3（2026-11-14，47i）实现方回报

## 现象

47i 把悬停层（`PanelLayers.svelte`）接进了对比度单测，真实模型下所有星级、状态都 ≥ 4.5:1，最紧的是 active+hover 副行 4.972:1 @4.2★。但还有两层没进模型：

- 选中层 `.pl-selection`：官方 `osu.Game/Screens/SelectV2/Panel.cs:277-284`。
- 键盘光标层：`src/screens/SongSelect.svelte:6527`（a425b409 上的行号）。

实现方按选中层 alpha 0.1 粗估：active 副行最低 4.678:1，active+hover 副行 3.743:1，贴着或低于门槛。要看真实像素才能定。

## 证据

- 对比度单测：`src/screens/songSelectRowContrast.test.mts`（47i 改过）。
- 端到端仪器：`tests/43e-songselect-active-contrast.spec.ts:162`、`:178` 的注释还写着 `.ss-row:hover`。这个仪器只读 computed style，看不到 `.pl-hover` 的加色，所以它的「选中 + 悬停」读数不含悬停层。
- 47i 报告：`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ins3.md`。
