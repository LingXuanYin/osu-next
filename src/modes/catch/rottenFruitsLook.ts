// #158：Rotten Fruits（RF）的画面——纯函数，不 import pixi。官方 `osu.Game.Rulesets.Catch/Mods/CatchModRottenFruits.cs`（tag 2026.1204.0-tachyon，ppy/osu #37065）：
//
//   · `ApplyCustomUpdateState`（`:76-101`）对每个 `DrawableHitObject`（含嵌套）：
//       - 任何状态先 `FadeColour(237, 215, 163)`（零时长，`:79`）——一直是这个米褐色；
//       - Idle 到此为止（`:81-82`）；判定之后 `FadeIn()`（`:86`）：盖掉默认的命中 `FadeOut()` / 漏接 `FadeOut(250)`，判定后 alpha 回到 1；
//       - 果汁流与香蕉雨（父物件）：`FadeOut(500).Expire()`（`:88-92`）——它们的嵌套物件是它们的孩子（`DrawableJuiceStream.cs:24-31`、
//         `DrawableBananaShower.cs:25-31`），父物件判定后整串在 500 ms 里线性淡出，颜色也是父子相乘；
//       - 其余（可接物件）：`ScaleTo(1.5, 500, OutElastic)`、`RotateTo(RNG.NextSingle(-50, 50), 500, OutElastic)`（`:94-95`），
//         漏接再 `FadeColour(Red)`（`:97-98`），`Expire()`（`:100`）：判定后再活 500 ms，期间照常下落。
//   · `CheckPosition`（`:59-73`）接住的那一刻，在接盘位置留一个 Fail 态的 hyperdash 残影（`HyperDashAfterImage`），
//     缩放是 `new Vector2(1.1f - ((CircleSize / 10) - 0.1f) + 0.3f)`（`:65`，float 运算，不带朝向）。
//
// 外层 `ScaleTo` / `RotateTo` 作用在物件自己的 drawable 上（中心原点，`DrawablePalpableCatchHitObject.cs:49`），
// 在 `ScalingContainer`（果实倾斜 / 水滴自旋 / 香蕉缩放旋转，`catchOuterTransform.ts`）的外面，二者相乘。

import { Easing, applyEasing } from '../../storyboard/easing.ts'

/** `CatchModRottenFruits.cs:79` `new Colour4(237, 215, 163, 255)`。 */
export const ROTTEN_FRUITS_TINT = 0xedd7a3
/** `CatchModRottenFruits.cs:98` `Colour4.Red`。 */
export const ROTTEN_FRUITS_MISS_TINT = 0xff0000
/** `CatchModRottenFruits.cs:84` `transition_duration`。 */
export const ROTTEN_FRUITS_TRANSITION_MS = 500
/** `CatchModRottenFruits.cs:94` `ScaleTo(new Vector2(1.5f), …)`。 */
export const ROTTEN_FRUITS_POP_SCALE = 1.5
/** `CatchModRottenFruits.cs:95` `RNG.NextSingle(-50, 50)` 的半幅（度）。 */
export const ROTTEN_FRUITS_ROTATION_RANGE_DEG = 50

/** 接住（= 漏接）那一刻留下的 Fail 残影的缩放（`CatchModRottenFruits.cs:65`，float 逐步舍入）。官方 `CatcherTrailEntry.Scale` 取代接盘本来的 `BodyScale`。 */
export function rottenFruitsAfterImageScale(circleSize: number): number {
  const cs = Math.fround(circleSize)
  const inner = Math.fround(Math.fround(cs / 10) - Math.fround(0.1))
  return Math.fround(Math.fround(Math.fround(1.1) - inner) + Math.fround(0.3))
}

/** `RNG.NextSingle(-50, 50)`：`r` 取 [0, 1) 的均匀随机数。官方用的是不带种子的全局 RNG，每次判定各抽一次。 */
export function rottenFruitsRotationTargetDeg(r: number): number {
  return -ROTTEN_FRUITS_ROTATION_RANGE_DEG + r * 2 * ROTTEN_FRUITS_ROTATION_RANGE_DEG
}

/** 两个 0xRRGGBB 颜色逐通道相乘（framework 的 `Colour` 沿 drawable 树相乘）。 */
export function multiplyTint(a: number, b: number): number {
  const ch = (shift: number): number => Math.round((((a >> shift) & 0xff) * ((b >> shift) & 0xff)) / 255)
  return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}

export interface RottenFruitsLookInput {
  /** 物件自己的判定时刻；未判定为 `null`。 */
  readonly judgedAtMs: number | null
  readonly isHit: boolean
  /** 是果汁流 / 香蕉雨的嵌套物件（父物件的颜色与淡出要乘上来）。 */
  readonly nested: boolean
  /** 父物件（果汁流 / 香蕉雨）的判定时刻：嵌套物件全部判定完的那一刻；不是嵌套物件或还没判定完为 `null`。 */
  readonly groupJudgedAtMs: number | null
  /** 这次判定抽到的旋转目标（度，`rottenFruitsRotationTargetDeg`）。 */
  readonly rotationTargetDeg: number
  readonly trackTimeMs: number
}

export interface RottenFruitsLook {
  /** 判定后的 500 ms 过完（或父物件淡完）就不再画。未判定的物件恒为真（下落窗口由调用方另判）。 */
  readonly visible: boolean
  /** 物件自身的 alpha（判定后恒 1）乘父物件的淡出。 */
  readonly alpha: number
  /** 外层缩放倍数（1 → 1.5，OutElastic）。 */
  readonly scale: number
  /** 外层旋转（度，0 → 目标，OutElastic）。 */
  readonly rotationDeg: number
  /** 外层颜色（0xRRGGBB）：米褐色，漏接换成红；嵌套物件再乘父物件的米褐色。 */
  readonly tint: number
}

export function rottenFruitsLook(input: RottenFruitsLookInput): RottenFruitsLook {
  const { judgedAtMs, isHit, nested, groupJudgedAtMs, rotationTargetDeg, trackTimeMs } = input
  const parentTint = nested ? ROTTEN_FRUITS_TINT : 0xffffff
  // 向后 seek 之后判定时刻还在「未来」的残留，按未判定画（与 `hitStateAlpha` 同一约定）。
  const elapsed = judgedAtMs === null ? null : trackTimeMs - judgedAtMs
  let groupAlpha = 1
  if (nested && groupJudgedAtMs !== null && trackTimeMs >= groupJudgedAtMs) {
    const groupElapsed = trackTimeMs - groupJudgedAtMs
    if (groupElapsed >= ROTTEN_FRUITS_TRANSITION_MS) return { visible: false, alpha: 0, scale: 1, rotationDeg: 0, tint: multiplyTint(parentTint, ROTTEN_FRUITS_TINT) }
    groupAlpha = 1 - groupElapsed / ROTTEN_FRUITS_TRANSITION_MS
  }
  if (elapsed === null || elapsed < 0) return { visible: true, alpha: 1, scale: 1, rotationDeg: 0, tint: multiplyTint(parentTint, ROTTEN_FRUITS_TINT) }
  const ownTint = isHit ? ROTTEN_FRUITS_TINT : ROTTEN_FRUITS_MISS_TINT
  if (elapsed >= ROTTEN_FRUITS_TRANSITION_MS) return { visible: false, alpha: 0, scale: ROTTEN_FRUITS_POP_SCALE, rotationDeg: rotationTargetDeg, tint: multiplyTint(parentTint, ownTint) }
  const eased = applyEasing(Easing.OutElastic, elapsed / ROTTEN_FRUITS_TRANSITION_MS)
  return {
    visible: true,
    alpha: groupAlpha,
    scale: 1 + (ROTTEN_FRUITS_POP_SCALE - 1) * eased,
    rotationDeg: rotationTargetDeg * eased,
    tint: multiplyTint(parentTint, ownTint),
  }
}
