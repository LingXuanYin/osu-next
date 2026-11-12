# 47z：hud-progress 视觉隐藏的读数官方没有

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：（07b）hud-progress 视觉隐藏读数官方没有；收尾批量开票 2026-11-13，leader roster

## 现象

进度条组件里有一段「已判定 / 总数」文字，视觉隐藏、只给读屏与测试读（`data-testid="hud-progress"`）；官方没有这个读数。07b 票面另写 27-3b 做 Argon 进度条、实况 hud-progress 文字它不动。

## 证据

- src/screens/hud/ArgonSongProgress.svelte:26 注释「官方没有这个读数；本仓保留为只给读屏与测试读的隐藏文字」，:63 `<span class="sr" data-testid="hud-progress">{judged} / {total}</span>`。
- src/screens/hud/legacy/LegacySongProgress.svelte:20、:48 同样一段。

## 核实（2026-11-13，集成分支当前提交）

present：两个进度条组件里仍有这段视觉隐藏文字，不是产品可见元素，是读屏与测试钩子。
