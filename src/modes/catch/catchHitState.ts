// 判定之后的外观变换（19f-a，DEBTS D65）——纯函数，不 import pixi。
//
// 官方 `DrawableCatchHitObject.UpdateHitStateTransforms`（`osu.Game.Rulesets.Catch/Objects/Drawables/
// DrawableCatchHitObject.cs:74-86`，pinned-b11b274d）：
//   - Hit：`this.FadeOut()`（`:82-83`）——零时长，判定那一刻 alpha 直接为 0（瞬时消失）；
//   - Miss：`this.FadeOut(250).RotateTo(Rotation * 2, 250, Easing.Out)`（`:78-79`）。
//
// **19f 裁定 A**：`Rotation` 是外层 `DrawableCatchHitObject` 自己的，catch 里没有任何地方给它赋值（`git grep`
// 只命中 `ScalingContainer.Rotation`：`DrawableFruit.cs:35`、`DrawableDroplet.cs:48`、`DrawableBanana.cs:75`，
// 与 `CaughtObject.cs:61`），所以目标角度恒为 0，`RotateTo` 是空操作；Miss 的实际效果只有 `FadeOut(250)`（线性，
// `Easing.None`）。spec 故事 86 / 500 与 Q33 里的「旋转」是读错了源码。
// **19f 裁定 B**：Miss 期间物件照常下落（见 `catchFall.ts`），不在判定位置冻结。
// 官方 catch 没有任何漏接变色（D65 追加项），灰色 0x555555 删除，见 `CatchPlayfieldRenderer.ts` 接线计划。

/** `FadeOut(250)`（`DrawableCatchHitObject.cs:79`）。 */
export const MISS_FADE_MS = 250

/** Miss 的外层旋转目标：恒 0（裁定 A，出处见文件头）。 */
export const MISS_OUTER_ROTATION_RAD = 0

/** 判定后某一刻的 alpha（0..1）。
 *  - 未判定（`judgedAtMs === null`）或时间还没到判定时刻（向后 seek 之后的残留）：1；
 *  - Hit：判定时刻起恒 0（`FadeOut()` 零时长）；
 *  - Miss：判定时刻起 250ms 线性 1 → 0。 */
export function hitStateAlpha(judgedAtMs: number | null, isHit: boolean, trackTimeMs: number): number {
  if (judgedAtMs === null) return 1
  const elapsed = trackTimeMs - judgedAtMs
  if (elapsed < 0) return 1
  if (isHit) return 0
  return Math.max(0, 1 - elapsed / MISS_FADE_MS)
}

/** 物件可见的最后时刻（不含）：未判定 = +Infinity；Hit = 判定时刻；Miss = 判定时刻 + 250。 */
export function hitStateEndMs(judgedAtMs: number | null, isHit: boolean): number {
  if (judgedAtMs === null) return Number.POSITIVE_INFINITY
  return isHit ? judgedAtMs : judgedAtMs + MISS_FADE_MS
}

/** 该物件在 `trackTimeMs` 是否应占用一份下落视觉：已出现（`>= appearAtMs`）且未过 `hitStateEndMs`。 */
export function hitStateVisible(appearAtMs: number, judgedAtMs: number | null, isHit: boolean, trackTimeMs: number): boolean {
  if (trackTimeMs < appearAtMs) return false
  return trackTimeMs < hitStateEndMs(judgedAtMs, isHit)
}
