// #10 A7：彩色方块误差条（官方 `ColourHitErrorMeter.cs`，12df2e4 之后，`2026.1204.0-tachyon`）的模型：设置、尺寸、收哪些判定、方块序列。
// 画面在 `ColourHitErrorMeter.svelte`；这里是纯逻辑，时间由调用方传（毫秒），不读时钟。
//
// 官方：一列竖排的方块（`FillFlowContainer`，`FlowingChildren` 反序 ⇒ 新的在最上，`:81`），每块 8 × 8（`:25`）、块间距 `JudgementSpacing`；
// 每个计分、非 bonus 的判定推一块（颜色 `OsuColour.ForHitResult`，`:62-68`）；块数超过 `JudgementCount` 时最早的一块标成移除（`:116-122`），
// 200 ms OutQuint 淡出后摘掉（`:195-201`），淡出期间它仍在流里占位（排在最后）。seek 时全部立即摘掉（`Clear`，`:70-77`）。

import { isBonus, isScorable, type HitResult } from '../../scoring/hitResult.ts'

export type ColourMeterShape = 'circle' | 'square'

export interface ColourMeterSettings {
  /** `JudgementCount`：同时显示的块数（1–50）。 */
  readonly count: number
  /** `JudgementSpacing`：块间距（0–10，官方单位）。 */
  readonly spacing: number
  /** `JudgementShape`。 */
  readonly shape: ColourMeterShape
}

/** `ColourHitErrorMeter.cs:24-42`：块 8、动画 200 ms；设置缺省 20 块、间距 2、圆形（枚举缺省值 `Circle`），范围 1–50 / 0–10。 */
export const COLOUR_METER = {
  size: 8,
  animationMs: 200,
  defaults: { count: 20, spacing: 2, shape: 'circle' },
  countRange: [1, 50],
  spacingRange: [0, 10],
} as const satisfies { size: number; animationMs: number; defaults: ColourMeterSettings; countRange: readonly [number, number]; spacingRange: readonly [number, number] }

/** catch 的默认 HUD（Argon / Triangles / 旧版都一样）：28 块、间距 1.25、方形（`CatchArgonSkinTransformer.cs:51-69`、`CatchLegacySkinTransformer.cs:78-87`，官方说取自 stable）。 */
export const CATCH_COLOUR_METER: ColourMeterSettings = { count: 28, spacing: 1.25, shape: 'square' }

function clamp(value: number, [min, max]: readonly [number, number]): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * 布局 JSON 里 `ColourHitErrorMeter` 条目的 `Settings`（键是属性名的蛇形：`judgement_count`、`judgement_spacing`、`judgement_shape`，枚举存成数：0 圆、1 方）。
 * 缺的、类型不对的取官方缺省；数值夹到 `BindableNumber` 的范围里（块数取整）。
 */
export function colourMeterSettings(settings: Readonly<Record<string, unknown>>): ColourMeterSettings {
  const d = COLOUR_METER.defaults
  const count = typeof settings.judgement_count === 'number' && Number.isFinite(settings.judgement_count) ? clamp(Math.round(settings.judgement_count), COLOUR_METER.countRange) : d.count
  const spacing = typeof settings.judgement_spacing === 'number' && Number.isFinite(settings.judgement_spacing) ? clamp(settings.judgement_spacing, COLOUR_METER.spacingRange) : d.spacing
  const rawShape = settings.judgement_shape
  const shape: ColourMeterShape = rawShape === 1 || rawShape === 'Square' ? 'square' : rawShape === 0 || rawShape === 'Circle' ? 'circle' : d.shape
  return { count, spacing, shape }
}

/** 整列的高（`updateMetrics`，`:126`）：块数 × (8 + 间距) − 间距。宽是 8。 */
export function colourMeterHeight(count: number, spacing: number): number {
  return count * (COLOUR_METER.size + spacing) - spacing
}

/** 流里第 i 块（新的为 0）的纵向位置。 */
export function colourMeterSlotY(index: number, spacing: number): number {
  return index * (COLOUR_METER.size + spacing)
}

/** `OnNewJudgement` 的过滤（`:64`）：计分、且不是 bonus。失误与 tick 都收（与竖条只收「命中且有判定窗」不同）。 */
export function isColourMeterJudgement(result: HitResult): boolean {
  return isScorable(result) && !isBonus(result)
}

export interface ColourMeterEntry {
  readonly id: number
  readonly result: HitResult
  /** 推入的时刻（淡入 200 ms、从上方 8 滑进来，`:177-187`）。 */
  readonly addedMs: number
  /** 被标成移除的时刻（200 ms 淡出后摘掉）；没被移除是 undefined。 */
  removedMs?: number
}

/** 数据流里需要的判定字段（`HitEvent` 的子集，结构类型）。 */
export interface ColourFeedEvent {
  readonly result: HitResult
}

/**
 * 彩色方块条的数据流（`ArgonHud` 里喂判定，形状照 `HitErrorFeed`）：判定列表是追加的序列，逐个处理新增的；列表变短 = 倒带，全部清掉。
 * `entries` 按流的顺序：新的在前，淡出中的（最早的那几块）在最后。
 */
export class ColourMeterFeed {
  entries: ColourMeterEntry[] = []
  private count: number
  private seen = 0
  private nextId = 1

  /** `startAt`：从判定列表的第几项起收（游玩中途才建的这份不补画之前的判定）。 */
  constructor(count: number, startAt = 0) {
    this.count = count
    this.seen = startAt
  }

  /** 改块数（`JudgementCount` 变了，`:101-105`）：多出来的立即标成移除。 */
  setCount(count: number, nowMs: number): void {
    this.count = count
    this.removeExtra(nowMs)
  }

  /** 处理到 `events.length` 为止的新判定。返回方块序列有没有变。 */
  feed(events: readonly ColourFeedEvent[], nowMs: number): boolean {
    let changed = false
    if (events.length < this.seen) {
      this.clear()
      this.seen = events.length
      changed = true
    }
    for (; this.seen < events.length; this.seen++) {
      const e = events[this.seen]!
      if (!isColourMeterJudgement(e.result)) continue
      this.entries.unshift({ id: this.nextId++, result: e.result, addedMs: nowMs })
      this.removeExtra(nowMs)
      changed = true
    }
    const before = this.entries.length
    this.entries = this.entries.filter((e) => e.removedMs === undefined || nowMs < e.removedMs + COLOUR_METER.animationMs)
    if (this.entries.length !== before) changed = true
    return changed
  }

  /** seek：全部立即摘掉（官方 `ClearTransforms` + `Expire`）。 */
  clear(): void {
    this.entries = []
  }

  /** `removeExtraJudgements`（`:116-122`）：还没被移除的超过块数时，从最早的开始标。 */
  private removeExtra(nowMs: number): void {
    let remaining = this.entries.filter((e) => e.removedMs === undefined).length
    for (let i = this.entries.length - 1; i >= 0 && remaining > this.count; i--) {
      const e = this.entries[i]!
      if (e.removedMs !== undefined) continue
      e.removedMs = nowMs
      remaining--
    }
  }
}
