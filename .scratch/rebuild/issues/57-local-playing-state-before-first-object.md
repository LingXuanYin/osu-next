# 57：游玩中通知关闸在首个物件之前就生效，比官方早

**Status:** needs-triage

**类别建议**：bug · **区域**：壳层 / 游玩
**来源**：48d 分诊（2026-11-14）的附带发现

## 现象

游玩中的通知关闸（`playingState === 'playing'` 时把通知排队、收走在显示的卡）在首个物件之前就关上。官方把「首个物件之前」也当作 break，这段时间照常显示通知。

## 证据

- src/screens/localPlayingState.ts 的 `deriveLocalPlayingState` 没有建模官方 `BreakTracker.cs:66` 里 `time < gameplayStartTime` 与 `HasCompleted` 两支。
- 官方 pinned-b11b274d `osu.Game/Screens/Play/BreakTracker.cs:66`：首个物件之前、以及打完之后都算 break；`Player.cs:547-559` 按 `LocalUserPlaying` 决定通知是否放行。
- 关闸实现：src/shell/overlayGate.ts:42-49、src/shell/notifications.ts:99-118。
