# 62：回放面板视觉 / 音频组的组头与官方 SettingsToolboxGroup 不符

**Status:** needs-triage

**类别建议**：bug · **区域**：回放 / 过渡屏
**来源**：收尾批次段 c-watch（2026-11-14）实现方回报

## 现象

回放面板里视觉、音频两组的组头，1280×720 截图上没看到展开 / 收起钮；英文标题是否大写没核对。

## 证据

- 官方 `osu.Game/Overlays/SettingsToolboxGroup.cs`（pinned-b11b274d）：组头是大写标题加展开钮。
- 本仓回放面板的两组与过渡屏右栏是同一个组件（`src/replay/WatchControls.svelte` 里 D400 那一处注释）。
- 截图：c-watch 段证据 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-watch/`。

## 要查清的

过渡屏右栏的组头是否已照官方（有展开钮、标题大写）；回放面板里是否因为套用方式不同而丢了。
