// 外层变换（19f-b，裁定 D：两条路径都做）——纯函数，不 import pixi。
//
// 这些变换在官方 `DrawablePalpableCatchHitObject.ScalingContainer` 上，与皮肤无关，对 legacy 皮肤同样生效：
//   - 果实：`DrawableFruit.cs:35` `ScalingContainer.Rotation = (RandomSingle(1) - 0.5f) * 40`（度，固定值）；
//   - 水滴：`DrawableDroplet.cs:38` `startRotation = RandomSingle(1) * 20`；`:47-48`
//     `Rotation = Lerp(startRotation, startRotation + 720, preemptProgress)`，`preemptProgress =
//     (Time.Current - (StartTime - InitialLifetimeOffset)) / (TimePreempt + 2000)`，**不封顶**（`:45` 注释：
//     「They also never end up on the plate, so they shouldn't stop spinning when caught」）；
//   - 香蕉：`DrawableBanana.cs:52-62` 起始缩放 `0.6 + 1.6 * RandomSingle(3)`、终值 0.6，起止角
//     `180 * (RandomSingle(series) * 2 - 1)`（series 1 → 2）；`:68-75` 缩放 = `HitObject.Scale * Lerp(…)`、
//     旋转 = `Lerp(startAngle, endAngle, preemptProgress)`，`preemptProgress = (Time.Current - (StartTime -
//     InitialLifetimeOffset)) / TimePreempt`；**命中后封顶 1**（`:71-72`，`Result.IsHit`），漏接则自由外推（`:70` 注释）。
//   - `RandomSingle(series)` = `StatelessRNG.NextSingle(RandomSeed, series)`（`DrawableCatchHitObject.cs:38`），
//     `RandomSeed = (int)StartTime`（`CatchHitObject.cs:147`）。本仓 `statelessRng.ts` 已逐字移植，所以这里的
//     角度/缩放起止值与官方**逐位相同**（官方此处不是随机的）。
//   - 盘上/掉落物件（`CaughtObject.cs:61`）冻结在放盘那一刻的 `DisplayRotation`，不再继续转。
//
// **进度原点是 `S − P`，不是存活起点**（19h 裁定 3）：官方两处都写 `StartTime - InitialLifetimeOffset`，而
// `DrawableCatchHitObject.cs:23` `InitialLifetimeOffset => HitObject.TimePreempt`；存活起点是 `S − L`（`catchFall.ts`）、
// 与它不同。`P` 由调用方从 `catchFallModel(AR).timePreemptMs` 传入，本文件不写死任何时长，原点在函数内由 `objectTimeMs − P` 导出。

import { nextSingle } from './statelessRng.ts'

/** 官方 `RandomSeed => (int)StartTime`。 */
export function catchRandomSeed(timeMs: number): number {
  return Math.trunc(timeMs)
}

/** `DrawableFruit.cs:35`。 */
export function fruitTiltDeg(randomSeed: number): number {
  return (nextSingle(randomSeed, 1) - 0.5) * 40
}

/** `DrawableDroplet.cs:38`。 */
export function dropletStartRotationDeg(randomSeed: number): number {
  return nextSingle(randomSeed, 1) * 20
}

/** `DrawableDroplet.cs:48` 的 720°。 */
export const DROPLET_SPIN_DEG = 720
/** `DrawableDroplet.cs:47` 分母里的 `+ 2000`。 */
export const DROPLET_SPIN_EXTRA_MS = 2000

/** 水滴外层旋转（度）。进度 = `(t − (S − P)) / (P + 2000)`（`DrawableDroplet.cs:47`）；不封顶（判定后继续转）。 */
export function dropletRotationDeg(randomSeed: number, trackTimeMs: number, objectTimeMs: number, timePreemptMs: number): number {
  const start = dropletStartRotationDeg(randomSeed)
  const progress = (trackTimeMs - (objectTimeMs - timePreemptMs)) / (timePreemptMs + DROPLET_SPIN_EXTRA_MS)
  return start + DROPLET_SPIN_DEG * progress
}

/** `DrawableBanana.cs:52` 的 `end_scale`。 */
export const BANANA_END_SCALE = 0.6
/** `DrawableBanana.cs:53` 的 `random_scale_range`。 */
export const BANANA_RANDOM_SCALE_RANGE = 1.6

export function bananaStartScale(randomSeed: number): number {
  return BANANA_END_SCALE + BANANA_RANDOM_SCALE_RANGE * nextSingle(randomSeed, 3)
}

/** `getRandomAngle(series)`：`180 * (RandomSingle(series) * 2 - 1)`（`DrawableBanana.cs:61`）。 */
export function bananaAngleDeg(randomSeed: number, series: 1 | 2): number {
  return 180 * (nextSingle(randomSeed, series) * 2 - 1)
}

export interface BananaOuter {
  /** 实际用到的进度（命中后已封顶）。 */
  readonly progress: number
  /** `ScalingContainer.Scale`（含 `HitObject.Scale`）。 */
  readonly scale: number
  /** `ScalingContainer.Rotation`（度）。 */
  readonly rotationDeg: number
}

/** 香蕉外层缩放与旋转。进度 = `(t − (S − P)) / P`（`DrawableBanana.cs:68`）；`isHit` = `Result.IsHit`（只有命中才封顶进度）。 */
export function bananaOuter(randomSeed: number, objectScale: number, trackTimeMs: number, objectTimeMs: number, timePreemptMs: number, isHit: boolean): BananaOuter {
  let progress = (trackTimeMs - (objectTimeMs - timePreemptMs)) / timePreemptMs
  if (isHit) progress = Math.min(1, progress)
  const startScale = bananaStartScale(randomSeed)
  const scale = objectScale * (startScale + (BANANA_END_SCALE - startScale) * progress)
  const a0 = bananaAngleDeg(randomSeed, 1)
  const a1 = bananaAngleDeg(randomSeed, 2)
  return { progress, scale, rotationDeg: a0 + (a1 - a0) * progress }
}

export type CatchObjectKindName = 'fruit' | 'droplet' | 'tinyDroplet' | 'banana'

export interface OuterTransform {
  /** `ScalingContainer.Rotation`（度）。 */
  readonly rotationDeg: number
  /** 乘在 `objectScale × kindScaleFactor` 之上的额外缩放倍数（只有香蕉不是 1）。 */
  readonly scaleMultiplier: number
}

/** 任意 kind 在 `trackTimeMs` 的外层变换。`objectScale` = `csScaleNoFudge(CS)`（`HitObject.Scale`），只给香蕉用。
 *  `isHit`：该物件是否已被命中（香蕉封顶用）。 */
export function outerTransformAt(kind: CatchObjectKindName, objectTimeMs: number, objectScale: number, trackTimeMs: number, timePreemptMs: number, isHit: boolean): OuterTransform {
  const seed = catchRandomSeed(objectTimeMs)
  switch (kind) {
    case 'fruit':
      return { rotationDeg: fruitTiltDeg(seed), scaleMultiplier: 1 }
    case 'droplet':
    case 'tinyDroplet':
      return { rotationDeg: dropletRotationDeg(seed, trackTimeMs, objectTimeMs, timePreemptMs), scaleMultiplier: 1 }
    case 'banana': {
      const b = bananaOuter(seed, objectScale, trackTimeMs, objectTimeMs, timePreemptMs, isHit)
      return { rotationDeg: b.rotationDeg, scaleMultiplier: b.scale / objectScale }
    }
  }
}

/** 盘上 / 掉落物件的冻结旋转（`CaughtObject.cs:61`）：取判定那一刻的外层旋转。 */
export function caughtRotationDeg(kind: CatchObjectKindName, objectTimeMs: number, objectScale: number, judgedAtMs: number, timePreemptMs: number): number {
  return outerTransformAt(kind, objectTimeMs, objectScale, judgedAtMs, timePreemptMs, true).rotationDeg
}
