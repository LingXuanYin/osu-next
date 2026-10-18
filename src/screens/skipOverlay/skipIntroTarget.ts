// 16c 号票 S4a：跳过前奏的落点。逐字移植官方 `MasterGameplayClockContainer.Skip`
// （`pinned-b11b274d:osu.Game/Screens/Play/MasterGameplayClockContainer.cs:119-131`）。
//
// 纯函数：只回答「此刻按跳过，应该 seek 到哪里」。不调用任何外部函数——宿主拿到数字后自己
// 走 `requestSeek`（`Gameplay.svelte`），跳过按钮的状态机见 `skipOverlayModel.ts`。

/** `MasterGameplayClockContainer.MINIMUM_SKIP_TIME`（`MasterGameplayClockContainer.cs:34`）：
 *  跳过按钮要求「前奏尽头」之前至少还剩这么长；也是落点比 `GameplayStartTime` 早的那一截。
 *  `skipOverlayModel.ts` 的 `fadeOutBeginTimeMs = startTimeMs − MINIMUM_SKIP_TIME_MS` 引用同一个常量
 *  （`SkipOverlay.cs:121` 同样引用官方的这一个）。 */
export const MINIMUM_SKIP_TIME_MS = 1000

export interface SkipIntroTargetInput {
  /** 官方 `GameplayClock.CurrentTime`：此刻的谱面时间（毫秒，可为负）。 */
  currentTimeMs: number
  /** 官方 `GameplayStartTime`：第一个物件的「该出现了」时刻（osu! 模式是 `S − max(2000, preempt)`，
   *  本仓由 `src/modes/shared/gameplayStartTime.ts` 给出）。 */
  gameplayStartTimeMs: number
  /** 官方 `MasterGameplayClockContainer.StartTime`：本局时钟的起播值（`findEarliestStartTime`，
   *  `MasterGameplayClockContainer.cs:79-100`），即 `min(0, gst, 故事板最早事件, 首物件 − AudioLeadIn)`；
   *  **不是**上面那个 `GameplayStartTime`。本仓对应 `Gameplay.svelte` 的 `startTimeMsForRun()`。 */
  startTimeMs: number
  /** 官方 `fullLength`：为真时跳到离游玩最近的点，不走「双段跳」例外。默认 false（`SkipOverlay` 的
   *  `RequestSkip → Player.RequestIntroSkip → Skip(false)`，`Player.cs:713-732`）。 */
  fullLength?: boolean
}

/** `MasterGameplayClockContainer.Skip`（`:119-131`）。返回应当 seek 到的谱面时间；**不该跳**时返回 `null`
 *  （官方在这里直接 `return`，什么也不做）。
 *
 *  1. `:121` `CurrentTime > gst − 1000` → 不跳（**严格大于**：恰好等于 `gst − 1000` 时仍会 seek 到
 *     `gst − 1000`，即原地不动；按钮在这一刻已经不可用，见 `skipOverlayModel.ts`）。
 *  2. `:124` 目标 = `gst − 1000`。
 *  3. `:126-128` 「双段跳」例外：`!fullLength && StartTime < −10000 && CurrentTime < 0 && 目标 > 6000`
 *     （三处比较全是严格的）时目标改成 0——故事板前奏特别长（起播早于 −10 秒）时，第一次先跳到 0。
 *     `目标 > 6000` 即 `gst > 7000`。 */
export function skipIntroTargetMs(input: SkipIntroTargetInput): number | null {
  const { currentTimeMs, gameplayStartTimeMs, startTimeMs, fullLength = false } = input

  if (currentTimeMs > gameplayStartTimeMs - MINIMUM_SKIP_TIME_MS) return null

  let skipTarget = gameplayStartTimeMs - MINIMUM_SKIP_TIME_MS

  // 官方注释：double skip exception for storyboards with very long intros
  if (!fullLength && startTimeMs < -10000 && currentTimeMs < 0 && skipTarget > 6000) skipTarget = 0

  return skipTarget
}
