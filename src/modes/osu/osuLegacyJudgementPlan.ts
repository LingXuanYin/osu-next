// 39m：旧版判定「谁来画」的规则表（纯函数，不碰 Pixi、不碰皮肤实现）。
//
// 官方皮肤链是逐层问的：谱面层、玩家层各自套一个 `OsuLegacySkinTransformer`，对同一个 `SkinComponentLookup<HitResult>` 谁先答（非 null）谁赢，
// 都不答才落到后面的默认层。每一层答什么：
//   - `OsuLegacySkinTransformer.cs:123-154`：tick 命中（`LargeTickHit`）与尾命中（`SliderTailHit`）在这一层 `Version < 2` 且有 `sliderpoint30` / `sliderpoint10` 时用
//     `LegacyJudgementPieceSliderTickHit`；漏接 tick（`LargeTickMiss`）/ 漏接尾（`IgnoreMiss`）在同一个条件下（看对应的命中那张图）只认自己层的判定动画，
//     没有就是 `Drawable.Empty()`（什么都不画，不再问后面的层）。`Version` 是这一层自己答的（`GetConfig` 落到这一层的皮肤）：谱面层不答（`LegacyBeatmapSkin.GetConfig`），
//     `null < 2m` 为假，所以谱面层带这两张图也不触发。
//   - `LegacySkin.cs:475-538`：其余结果由 `getJudgementAnimation` 按结果取动画（Miss → hit0、LargeTickMiss → slidertickmiss、IgnoreMiss → sliderendmiss、Meh → hit50、Ok → hit100、Great → hit300，
//     `GetAnimation(名, true, false)`：帧 `{名}-0`、`-1`… 或单张）；有动画时，同一层有对应的 `particle50` / `particle100` / `particle300`（Meh / Ok / Great）就是新式，否则旧式；
//     没有动画就不答（`return null`）。
//
// 「一层」由调用方包成 `LegacyLayerView`；返回值只说用哪几个名字，不负责取图。

import { HitResult } from '../../scoring/hitResult.ts'

/** 皮肤链上的一层（谱面层或玩家层）对判定查找能回答的三件事。 */
export interface LegacyLayerView {
  /** 这一层有没有这个名字的动画（`{名}-0` 起的帧序列，或单张 `{名}`）：官方 `GetAnimation(名, animatable: true, …) != null`。 */
  hasAnimation(name: string): boolean
  /** 这一层有没有这张单张贴图：官方 `GetTexture(名) != null`（不查帧序列）。 */
  hasTexture(name: string): boolean
  /** 这一层答的 `[General] Version`；不答（谱面层，或皮肤没有这个键以外的来源）为 `undefined`。 */
  version(): number | undefined
}

export type LegacyJudgementPlan =
  /** `LegacyJudgementPieceOld`（`particle` 为 null）或 `LegacyJudgementPieceNew`（带粒子）。`animation` 是判定动画的名字（`hit300`…）。 */
  | { readonly kind: 'piece'; readonly layer: number; readonly animation: string; readonly particle: string | null }
  /** `LegacyJudgementPieceSliderTickHit`，`texture` 是 `sliderpoint30` 或 `sliderpoint10`。 */
  | { readonly kind: 'tickHit'; readonly layer: number; readonly texture: string }
  /** 这一层把这个结果压掉了：什么都不画，也不回落到内置。 */
  | { readonly kind: 'none' }

/** 官方 `OsuPlayfield.cs:78-87` 为 osu 建判定池的 8 种结果；只有它们会出判定。 */
export const LEGACY_JUDGEMENT_RESULTS: readonly HitResult[] = [
  HitResult.Great,
  HitResult.Ok,
  HitResult.Meh,
  HitResult.Miss,
  HitResult.LargeTickHit,
  HitResult.SliderTailHit,
  HitResult.LargeTickMiss,
  HitResult.IgnoreMiss,
]

function judgementAnimationName(result: HitResult): string | null {
  switch (result) {
    case HitResult.Miss:
      return 'hit0'
    case HitResult.LargeTickMiss:
      return 'slidertickmiss'
    case HitResult.IgnoreMiss:
      return 'sliderendmiss'
    case HitResult.Meh:
      return 'hit50'
    case HitResult.Ok:
      return 'hit100'
    case HitResult.Great:
      return 'hit300'
    default:
      return null
  }
}

function particleName(result: HitResult): string | null {
  switch (result) {
    case HitResult.Meh:
      return 'particle50'
    case HitResult.Ok:
      return 'particle100'
    case HitResult.Great:
      return 'particle300'
    default:
      return null
  }
}

/** `getSliderPointTexture`（`:146-154`）的名字：`Version < 2m` 时 tick 用 sliderpoint30、尾用 sliderpoint10；否则（含版本为 null）不取。 */
function sliderPointName(layer: LegacyLayerView, hitResult: HitResult): string | null {
  const version = layer.version()
  if (version === undefined || !(version < 2)) return null
  const name = hitResult === HitResult.LargeTickHit ? 'sliderpoint30' : 'sliderpoint10'
  return layer.hasTexture(name) ? name : null
}

/** `LegacySkin.GetDrawableComponent` 对这一层的回答；这一层没有对应动画时为 null。 */
function basePlan(layer: LegacyLayerView, index: number, result: HitResult): LegacyJudgementPlan | null {
  const animation = judgementAnimationName(result)
  if (animation === null || !layer.hasAnimation(animation)) return null
  const particle = particleName(result)
  return { kind: 'piece', layer: index, animation, particle: particle !== null && layer.hasTexture(particle) ? particle : null }
}

function layerPlan(layer: LegacyLayerView, index: number, result: HitResult): LegacyJudgementPlan | null {
  switch (result) {
    case HitResult.LargeTickHit:
    case HitResult.SliderTailHit: {
      const texture = sliderPointName(layer, result)
      if (texture !== null) return { kind: 'tickHit', layer: index, texture }
      return null // base：`getJudgementAnimation` 对命中类 tick 结果没有动画，`LegacySkin` 返回 null
    }
    case HitResult.LargeTickMiss:
    case HitResult.IgnoreMiss: {
      const hitResult = result === HitResult.LargeTickMiss ? HitResult.LargeTickHit : HitResult.SliderTailHit
      if (sliderPointName(layer, hitResult) !== null) return basePlan(layer, index, result) ?? { kind: 'none' }
      return basePlan(layer, index, result)
    }
    default:
      return basePlan(layer, index, result)
  }
}

/**
 * 皮肤链（先问的在前）对 `result` 的判定组件回答：第一个答了的层赢；都不答返回 null（调用方画内置的 Argon 判定，已知偏离：官方此时由 classic 默认层答）。
 */
export function planLegacyJudgement(result: HitResult, layers: readonly LegacyLayerView[]): LegacyJudgementPlan | null {
  for (let i = 0; i < layers.length; i++) {
    const plan = layerPlan(layers[i]!, i, result)
    if (plan !== null) return plan
  }
  return null
}
