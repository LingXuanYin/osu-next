// 44 段 D（C12）：继续倒数（官方 `DelayedResumeOverlay`，`Screens/Play/DelayedResumeOverlay.cs`，pinned-b11b274d）的提示音规则。
// 倒数每变一档响一声（`:173-191`：数字变了就播，`newCount > 0` 才更新数字，但声音不看这个，数到 0 也响），数到 0 那一声音高 0.5，其余 1（`:188`）。
// 样本 `resumeCountdown`；osu! 模式的点击确认门（`OsuResumeOverlay`）官方没有任何样本，不响。

/** 倒数到 `count` 这一档时那一声的音高倍率（`DelayedResumeOverlay.cs:188`）。 */
export function resumeCountdownPitch(count: number): number {
  return count === 0 ? 0.5 : 1
}
