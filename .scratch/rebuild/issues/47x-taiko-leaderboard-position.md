# 47x：taiko 排行榜位置落在左上 (36,115)，官方是 BottomLeft (36,-140)

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：（07b）taiko 排行榜官方 BottomLeft (36,-140) 高 140（TaikoArgonSkinTransformer.cs:40-42），40 号落在左上 (36,115)；收尾批量开票 2026-11-13，leader roster

## 现象

默认 Argon 外观下，taiko 的游玩排行榜在左上 (36,115)；官方 taiko 把它放在 BottomLeft、位置 (36,-140)、高 140。

## 证据

- src/screens/leaderboard/GameplayLeaderboard.svelte:110-111：默认 Argon 的 `frameStyle` 固定 `left:36u; top:115u`（注释引 `ArgonSkin.cs:109-139`），没有按玩法分支。
- src/screens/hud/hudLayout.ts 里没有排行榜的 taiko 位置。
- 官方：pinned-b11b274d osu.Game.Rulesets.Taiko/Skinning/Argon/TaikoArgonSkinTransformer.cs:40-42：`Anchor = Origin = BottomLeft; Position = (36, -140); Height = 140`。

## 核实（2026-11-13，集成分支当前提交）

present。Argon 路径没有 taiko 分支，位置仍是 (36,115)。
