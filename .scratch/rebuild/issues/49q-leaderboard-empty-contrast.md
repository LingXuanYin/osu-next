# 49q：选歌页排行榜空态文字与「本地」页签直接压在背景图上，亮背景对比低

**Status:** needs-triage

**类别建议**：bug · **区域**：选歌
**来源**：选歌页排行榜空态文字与「本地」页签直接压在背景图上，亮背景对比低；官方同样无垫底（BeatmapLeaderboardWedge.cs:181-186）。来源 43q；收尾批量开票 2026-11-13，leader roster

## 现象

排行榜空态文字与页签没有垫底，直接压在谱面背景图上，亮背景下对比度低。官方同样没有垫底，是否要比官方更好留 leader 决定。

## 证据

- src/scores/LeaderboardPanel.svelte:1034-1046：`.lb-empty` 只设 `color: var(--text-primary)`，无 background。
- src/screens/SongSelect.svelte:7327-7332（`.ss-ranking-content`）、:8417（`.ss-tab`，`background: none`、`color: var(--text-secondary)`）也无垫底。
- 官方：pinned-b11b274d BeatmapLeaderboardWedge.cs:181-186（来源报告所引，无垫底）。

## 核实（2026-11-13，集成分支当前提交）

present。相关元素都没有垫底；祖先层是否有半透明垫底，本次未逐级核对。
