// 判定之后的外观变换（77）——纯函数，不 import pixi。
//
// 官方 `DrawableManiaHitObject.UpdateHitStateTransforms`（`osu.Game.Rulesets.Mania/Objects/Drawables/DrawableManiaHitObject.cs:73-85`，pinned-b11b274d）：
//   - `ArmedState.Miss`：`this.FadeOut(150, Easing.In)`——150 ms，`Easing.In` = t²（framework `DefaultEasingFunction.cs:46-48`），不透明度 1 − (Δ/150)²；
//   - `ArmedState.Hit`：`this.FadeOut()`——`TransformableExtensions.cs:307` 的 duration 缺省 0，判定那一刻不透明度就是 0（当即消失）。
// 起点：`DrawableHitObject.UpdateState`（`:482-483`）在 `HitStateUpdateTime` 起套变换，`HitStateUpdateTime = Result?.TimeAbsolute ?? HitObject.GetEndTime()`（`:688`）。
// 所以起点是判定时刻（`Result.TimeAbsolute`），不是物件自己的时刻；`:487-488` 把变换结束时刻定为生命期终点，淡出走完之后物件不再存在。
// 单点与长条同一套（`DrawableNote`、`DrawableHoldNote`、`DrawableHoldNoteTail`、`DrawableHoldNoteBody` 都没有覆盖）；
// 长条头 `DrawableHoldNoteHead.cs:56-65` 压掉自己的变换、随父长条，所以整条只按长条本身的结果走。
//
// 同类：catch 的 `catchHitState.ts`（19f，Miss 是 `FadeOut(250)`，Hit 同样当即消失）。

import { Easing, applyEasing } from '../../storyboard/easing.ts'

/** Miss 的淡出时长（`FadeOut(150, Easing.In)`，`DrawableManiaHitObject.cs:77`）。 */
export const MANIA_MISS_FADE_MS = 150

/**
 * 判定之后某一刻的不透明度（0..1）。
 * - 未判（`resultTimeMs === null`），或还没到判定时刻（往回 seek 之后的残留）：1；
 * - 命中：判定时刻起恒 0；
 * - Miss：判定时刻起 150 ms 内 1 − (Δ/150)²，之后 0。
 */
export function maniaHitAlpha(resultTimeMs: number | null, isHit: boolean, nowMs: number): number {
  if (resultTimeMs === null) return 1
  const elapsed = nowMs - resultTimeMs
  if (elapsed < 0) return 1
  if (isHit || elapsed >= MANIA_MISS_FADE_MS) return 0
  return 1 - applyEasing(Easing.In, elapsed / MANIA_MISS_FADE_MS)
}

/** 物件此刻是否还要画：未判、或命中前、或 Miss 淡出还没走完（不透明度 > 0）。 */
export function maniaHitVisible(resultTimeMs: number | null, isHit: boolean, nowMs: number): boolean {
  return maniaHitAlpha(resultTimeMs, isHit, nowMs) > 0
}
