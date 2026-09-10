// "尾声延迟进结算"：官方 `Player.checkScoreCompleted()` 里，玩家通关（非失败）后，如果故事板
// 还在播（`DimmableStoryboard.ContentDisplayed && !HasStoryboardEnded`），先展示跳过按钮、
// 等故事板放完（或玩家主动跳过）才真正进结算；`HasStoryboardEnded` 本身是
// `Time.Current >= Storyboard.LatestEventTime`（`osu.Game/Storyboards/Drawables/DrawableStoryboard.cs`）。
// 这里只搬运判定逻辑本身（纯函数，见 36 号票硬约束），不管理任何计时器/回调——
// 调用方（21 号票拥有的 `Gameplay.svelte`）在 `ruleset.isComplete()` 为真之后，每帧用当前
// `trackTimeMs` 调 `shouldDelayResultsForStoryboard`，为真就继续推进故事板画面 + 跳过按钮可见，
// 为假（或玩家点了跳过）才调用 `onFinish`。

/**
 * @param latestEventTime `Storyboard.latestEventTime`；没有故事板（或故事板没有任何元素）时为
 *   `null`——此时永远不延迟（官方 `lastEventEndTime == null` 分支同样直接算作"已结束"）。
 * @param trackTimeMs 当前谱面时间（毫秒）。
 * @param skipRequested 玩家是否点了跳过尾声按钮——一旦为真就不再延迟,即使故事板事实上没播完。
 */
export function shouldDelayResultsForStoryboard(latestEventTime: number | null, trackTimeMs: number, skipRequested: boolean): boolean {
  if (skipRequested) return false
  if (latestEventTime === null) return false
  return trackTimeMs < latestEventTime
}
