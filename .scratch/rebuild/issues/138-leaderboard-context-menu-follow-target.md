# 138：排行榜成绩卡的右键菜单一滚动就关，官方是跟随目标

**Status:** needs-triage

**类别建议**：bug（交互 parity） · **区域**：选歌页 / 排行榜
**来源**：120（c-ux-select，2026-11-16）实现方报告，见 `close-2026-11-14/c-ux-select.md`。

## 现象

- **官方**：右键菜单跟着目标走，见 framework `ContextMenuContainer.cs:107-131`。120 已经让面板的右键菜单（B-12）照官方跟随。
- **本仓**：排行榜成绩卡的右键菜单一滚动就关闭，见 `src/scores/LeaderboardPanel.svelte:508`。
