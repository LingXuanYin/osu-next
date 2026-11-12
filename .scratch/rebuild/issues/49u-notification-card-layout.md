# 49u：通知卡 / 托盘版式与官方不同

**Status:** needs-triage

**类别建议**：bug · **区域**：壳层
**来源**：（38h）普通 info / error 通知没有 40 宽图标区，文字比进度卡左 40px（Notification.cs:170-174、SimpleNotification.cs:60-80）；托盘固定 320 px 而页面按比例缩，1920 下偏小（NotificationOverlay.cs:38）；进行中卡悬停时空进度轨几乎看不见（--surface-5 on --surface-4）（收尾批量开票 2026-11-13，leader roster）

## 现象

三点：info/error 通知无 40 宽图标区、托盘固定 320 px、悬停时空进度轨几乎看不见。

## 证据

- src/shell/NotificationTray.svelte:232-241：图标区 `.state-cell` 只在 `item.kind === 'progress'` 时渲染，info / error 卡直接是 `<p class="message">`。
- src/shell/NotificationTray.svelte:296：`width: 320px`（固定像素）。
- src/shell/NotificationTray.svelte:333 卡底 `var(--surface-4)`、:412 `.progress-track` `var(--surface-5)`。
- 官方：Notification.cs:170-174、SimpleNotification.cs:60-80、NotificationOverlay.cs:38（pinned-b11b274d osu.Game/Overlays/ 与 Overlays/Notifications/ 下）。

## 核实（2026-11-13，集成分支当前提交）

仍存在：三点在当前代码里都与报告一致（悬停态的对比度没有截图验证）。
