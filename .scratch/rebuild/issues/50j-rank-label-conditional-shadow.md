# 50j：排行榜名次标签的条件阴影（D274，官方 Shadow = !darkText）未做

**Status:** needs-triage

**类别建议**：enhancement · **区域**：选歌
**来源**：D274 名次标签条件阴影：43r brief 未纳入。（收尾批量开票 2026-11-13，leader roster）

## 现象

43r 关票评论：「D274（名次标签条件阴影）不在本票 brief 内，未做，另开票」；46d 票面：官方 BeatmapLeaderboardScore.cs:729 Shadow = !darkText。

## 证据

- src/scores/LeaderboardPanel.svelte:350-351、:778-784：名次标签 `.lb-rank`（`data-testid="score-position"`）样式里没有 text-shadow，也没有按「自己的成绩（Highlight == Own）」区分文字色与阴影。
- 官方：pinned-b11b274d osu.Game/Screens/Select/BeatmapLeaderboardScore.cs:176 `new RankLabel(Rank, sheared, darkText: Highlight == HighlightType.Own)`；:729 `Shadow = !darkText`；:736 `text.Colour = darkText ? Background3 : Content1`。

## 核实（2026-11-13，集成分支当前提交）

仍存在：未做。
