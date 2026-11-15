// 48j：游玩排行榜行内的动画（面板位移、左右两层宽、行的位置）按官方 transform 的语义逐帧取值，出处见 `leaderboardMotion.test.mts` 头注释。
//
// 为什么不用 CSS 过渡：
//   · 官方 `Update()` 每帧按右层此刻的宽度切换行内文字（`DrawableGameplayLeaderboardScore.cs:383-406`），要知道「此刻的宽度」，宽度动画就得在这里算；
//   · CSS 过渡插值的是算出来的屏幕像素，视口一缩放单位就变、过渡被重新触发（行与面板短暂错位、弹性曲线再弹一次）。官方的 HUD 在参考画布里，
//     缩放只改外层的比例、不改这些成员的值。这里的值都是官方单位，组件写成 `calc(var(--gl-u) * 值)`，缩放下一帧就是新单位下的终值；
//   · CSS 在过渡途中反向时会按已走的比例缩短时长，官方 `TransformTo` 是从此刻的值起步、走完整的时长。
// 时间只由调用方传入的 `nowMs` 决定，本文件不读时钟。

import { outElastic, outQuint } from '../../design/officialEasing.ts'

export type MotionEasing = 'outQuint' | 'outElastic'

const EASINGS: Readonly<Record<MotionEasing, (t: number) => number>> = { outQuint, outElastic }

/** 一个按官方 transform 过渡的标量（不可变：改目标返回新值）。 */
export interface Motion {
  readonly from: number
  readonly to: number
  readonly startMs: number
  readonly durationMs: number
  readonly easing: MotionEasing
}

/** 静止在 `value`（官方 `FinishTransforms` 之后 / 新加进来的行）。 */
export function still(value: number): Motion {
  return { from: value, to: value, startMs: 0, durationMs: 0, easing: 'outQuint' }
}

export function motionValue(motion: Motion, nowMs: number): number {
  if (motion.durationMs <= 0) return motion.to
  const t = (nowMs - motion.startMs) / motion.durationMs
  if (t >= 1) return motion.to
  if (t <= 0) return motion.from
  return motion.from + (motion.to - motion.from) * EASINGS[motion.easing](t)
}

export function motionRunning(motion: Motion, nowMs: number): boolean {
  return motion.durationMs > 0 && nowMs - motion.startMs < motion.durationMs
}

/** 官方 `TransformTo(to, duration, easing)`：从 `nowMs` 此刻的值起步、走完整的 `durationMs`。目标没变时原样返回（不重新起步）；时长 ≤ 0 立即到位。 */
export function moveTo(motion: Motion, to: number, nowMs: number, durationMs: number, easing: MotionEasing): Motion {
  if (to === motion.to) return motion
  return { from: motionValue(motion, nowMs), to, startMs: nowMs, durationMs, easing }
}

/** `DrawableGameplayLeaderboardScore.cs:37-38`。 */
const ACCURACY_COMBO_WIDTH_CUTOFF = 150
const USERNAME_SCORE_WIDTH_CUTOFF = 50

/** `DrawableGameplayLeaderboardScore.Update()`（`:398-406`）：按右层此刻的宽度（官方单位）决定行内哪几段文字显示。 */
export function rowTextVisibility(rightLayerWidth: number): { accuracyAndCombo: boolean; usernameAndScore: boolean } {
  return { accuracyAndCombo: rightLayerWidth >= ACCURACY_COMBO_WIDTH_CUTOFF, usernameAndScore: rightLayerWidth >= USERNAME_SCORE_WIDTH_CUTOFF }
}
