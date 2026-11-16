// 16b S2：「加载已暂停…」层的透明度（官方 `BeatmapMetadataDisplay.UserBlocked`）。
//
// 官方出处（`pinned-b11b274d`，`osu.Game/Screens/Play/BeatmapMetadataDisplay.cs:52-79`）：
//   `UserBlocked = true` 时 `BeginDelayedSequence(500)`，随后 `blockingLoadLayer.FadeIn(300, Easing.Out).Then().FadeTo(0.6f, 1000, Easing.In).Loop()`。
//   注释原话：*Slight delay to avoid this flashing briefly during multiplayer load and other scenarios where load may be blocked for a short period.*
//   `UserBlocked = false` 时 `FadeOut(500, Easing.OutQuint)`。
//   `UserBlocked` 的来源：`PlayerLoader.cs:512` `!ReadyForGameplay && CurrentPlayer?.LoadState == LoadState.Ready`。
//   文案：`PlayerLoaderStrings.cs:49` 原文 *Loading paused...*。
//
// 本模块只回答「被挡住 `sinceMs` 毫秒之后，层的透明度是多少」。`sinceMs < 0` 表示没被挡住。
// 循环：每圈 1300 ms = 淡入 300 ms（Easing.Out，从当前值到 1）+ 1000 ms（Easing.In，1 → 0.6）。
// 第一圈淡入的起点是 0（层原本不可见），之后每圈淡入的起点是上一圈的终点 0.6。

import { Easing, applyEasing } from '../../storyboard/easing.ts'

/** `:73` 被挡住之后先等这么久才出现。 */
export const BLOCKED_DELAY_MS = 500
/** `:73` 淡入时长。 */
export const BLOCKED_FADE_IN_MS = 300
/** `:75` 压到 0.6 的时长。 */
export const BLOCKED_PULSE_MS = 1000
/** `:75` 脉动的低点。 */
export const BLOCKED_PULSE_LOW = 0.6

const CYCLE_MS = BLOCKED_FADE_IN_MS + BLOCKED_PULSE_MS

/** 被挡住 `sinceMs` 毫秒之后「加载已暂停」层的透明度。`sinceMs` 不是有限数或为负时返回 0。 */
export function blockedLayerAlphaAt(sinceMs: number): number {
  if (!Number.isFinite(sinceMs) || sinceMs <= BLOCKED_DELAY_MS) return 0
  const elapsed = sinceMs - BLOCKED_DELAY_MS
  const cycle = Math.floor(elapsed / CYCLE_MS)
  const within = elapsed - cycle * CYCLE_MS
  // 本圈淡入的起点：第一圈从 0，之后从上一圈的终点（脉动低点）起。
  const from = cycle === 0 ? 0 : BLOCKED_PULSE_LOW
  if (within < BLOCKED_FADE_IN_MS) {
    return from + (1 - from) * applyEasing(Easing.Out, within / BLOCKED_FADE_IN_MS)
  }
  const pulse = (within - BLOCKED_FADE_IN_MS) / BLOCKED_PULSE_MS
  return 1 + (BLOCKED_PULSE_LOW - 1) * applyEasing(Easing.In, pulse)
}

/** `:77` 撤掉时的淡出时长（OutQuint）。 */
export const BLOCKED_FADE_OUT_MS = 500

/** 121（C-09）：撤掉 `sinceMs` 毫秒之后的透明度。`fromAlpha` 是撤掉那一刻的透明度（官方 `FadeOut` 从当前值起）。 */
export function blockedLayerFadeOutAlpha(fromAlpha: number, sinceMs: number): number {
  if (!Number.isFinite(sinceMs) || sinceMs <= 0) return fromAlpha
  if (sinceMs >= BLOCKED_FADE_OUT_MS) return 0
  return fromAlpha * (1 - applyEasing(Easing.OutQuint, sinceMs / BLOCKED_FADE_OUT_MS))
}
