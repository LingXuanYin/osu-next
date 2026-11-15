# 84：通知托盘与设置变更提示条不随外层 UI 缩放（s1）

**Status:** needs-triage

**类别建议**：bug · **区域**：壳层
**来源**：收尾批次段 c-vol（2026-11-15，64）实现方回报；与 64（音量浮层）同一根因

## 现象

64 让音量浮层按外层单位 s1 等比之后，同在官方外层缩放容器里的另外两个浮层仍是固定 CSS 像素：

1. 通知托盘：`src/shell/NotificationTray.svelte:296-297`（`width: 320px; padding: 20px`，f7b359f0 上的行号）。
2. 设置变更提示条（OSD）：`src/shell/OnScreenDisplay.svelte:108-109`（`height: 110px; min-width: 240px`）、`:139`。

1024×768 以外的视口里，它们相对官方或大或小。

## 证据

- 官方 pinned-b11b274d `osu.Game/OsuGame.cs:1147-1148` 外层 ScalingContainer(Everything)；`NotificationOverlay` 加在 `rightFloatingOverlayContent`（`OsuGame.cs:1204-1208`），宽度 `osu.Game/Overlays/NotificationOverlay.cs:38` 的 320 是外层单位；`OnScreenDisplay` 经 `OsuGame.cs:1202` 加在游戏内容里，高度 `osu.Game/Overlays/OSD/OnScreenDisplay.cs:46`（路径分诊时核）是外层单位。
- 64 与 49y 已确立 `--s1` 的写法和等比用例模板：`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-vol.md`。

### leader 追加（2026-11-15，c-menu 报回）

第 1 项（通知托盘）已被 49u 做掉（托盘宽 320·s1，`src/shell/NotificationTray.svelte:300`）。本票只剩第 2 项 `OnScreenDisplay.svelte`。
