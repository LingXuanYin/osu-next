# 66：seek 同一帧被拦下的按键不闪红（官方的闪红不因 seek 清掉）

**Status:** needs-triage

**类别建议**：bug · **区域**：osu! 游玩 / 回放
**来源**：收尾批次段 c-osu1（2026-11-14）实现方回报

## 现象

Single Tap / Alternate 拦下按键时光标闪红（51 P1-43）。回放或测试里 seek 之后，光标层下一帧才看到这次 seek，并清掉待处理的闪红；按键早于这一帧到达时，闪红就丢了。

## 证据

- `src/modes/osu/osuCursorLayer.ts:505-507`、`:582-589`：看到 seek 时清待处理的闪红。
- 官方 pinned-b11b274d `osu.Game.Rulesets.Osu/Mods/InputBlockingMod.cs:84`：闪红不因 seek 被清掉。
- 测试侧的竞态（`tests/24c-blocked-press-held-state.spec.ts:201-217`，seek 后立刻按键）已在 c-osu1 段改为先等一帧再按。
