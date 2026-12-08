// #10 A15：旧版横条误差条（官方 `LegacyBarHitErrorMeter.cs`，de07bcf 实现、b45c1a2 修原点、06f2949 固定判定线宽，`2026.1204.0-tachyon`）的模型。
// 画面在 `LegacyBarHitErrorMeter.svelte`；这里是纯逻辑，时间由调用方传（毫秒），不读时钟。
//
// 官方（照 stable 的 `ScoreMeterError`）：黑底 0.6 的横条，高 3 × 4 × 1.6；正中一条高 3 × 1.6 的色带，每个命中档一段、宽 = 单侧窗 × 1.6，从宽到窄叠放；
// 正中一条白色竖线 1.5 × 1.6 宽；每个判定一条竖线（宽 3、整条高、加法混合、判定色），透明度 0.4、随后 10 s 淡出；
// 顶上一个朝下的三角箭头标出浮动误差（× 0.8 + × 0.2），800 ms `Easing.Out` 移过去。宽度由最宽的色带自动撑开。

import type { HitResult } from '../../scoring/hitResult.ts'
import { isMeterJudgement, type FeedEvent, type MeterWindow } from './hitErrorMeterModel.ts'

/** `LegacySkin.STABLE_MAGIC_SCALE_FACTOR`（`LegacySkin.cs:39`）：stable 的 480 高坐标换成 768。 */
const STABLE_SCALE = 1.6
/** `bar_height`（`LegacyBarHitErrorMeter.cs:21`）。 */
const BAR_HEIGHT = 3

/** 官方单位。 */
export const LEGACY_BAR = {
  /** `Height = bar_height × 4 × 1.6`（`:39`）。 */
  height: BAR_HEIGHT * 4 * STABLE_SCALE,
  /** 色带高 `bar_height × 1.6`（`:51`）。 */
  colourBarHeight: BAR_HEIGHT * STABLE_SCALE,
  /** 黑底透明度（`:43-47`）。 */
  backgroundAlpha: 0.6,
  /** 正中白线 `(1.5, bar_height × 4) × 1.6`（`:56-61`）。 */
  centreMarker: { width: 1.5 * STABLE_SCALE, height: BAR_HEIGHT * 4 * STABLE_SCALE },
  /** 箭头 `Triangle`，`(17, 8) × 0.6`，顶边居中、`Scale (1, −1)`（朝下，画在条内的顶部，`:68-75`）。 */
  arrow: { width: 17 * 0.6, height: 8 * 0.6 },
  /** 判定线宽 3（`:132`、`:105`）。 */
  lineWidth: 3,
  /** 判定线先到 0.4（`:145`）。 */
  lineAlpha: 0.4,
  /** 然后 10000 ms 淡到 0、摘掉（`:146-148`）。 */
  lineFadeMs: 10000,
  /** 箭头移动 800 ms、`Easing.Out`（`:112`）。 */
  arrowMoveMs: 800,
} as const

export interface LegacyBarSpec {
  readonly result: HitResult
  /** 色带宽（官方单位）= 单侧窗 × 1.6（`:82-87`）。 */
  readonly width: number
}

/** 色带（从宽到窄，即判定窗清单的顺序）、整条的宽、最大窗（至少 1，官方初值 `maxHitWindow = 1`，`:28`、`:80`）。 */
export function legacyBarSpecs(windows: readonly MeterWindow[]): { bars: LegacyBarSpec[]; width: number; maxWindowMs: number } {
  const bars = windows.map((w) => ({ result: w.result, width: w.lengthMs * STABLE_SCALE }))
  const width = bars.reduce((m, b) => Math.max(m, b.width), 0)
  return { bars, width, maxWindowMs: Math.max(1, ...windows.map((w) => w.lengthMs)) }
}

/** `getRelativeJudgementPosition`（`:115`）：clamp(偏差 / 最大窗 / 2, −0.5, 0.5)，相对整条宽、以中心为 0。 */
export function legacyRelativeX(offsetMs: number, maxWindow: number): number {
  return Math.min(0.5, Math.max(-0.5, offsetMs / Math.max(1, maxWindow) / 2))
}

/** 06f2949：判定线宽 `3 / |Scale.X|`，布局把整条放大时屏上的线宽不变（`:105`）。 */
export function legacyLineWidth(scaleX: number): number {
  return LEGACY_BAR.lineWidth / Math.abs(scaleX === 0 ? 1 : scaleX)
}

/** 判定线的透明度（`FadeTo(0.4).Then().FadeOut(10000)`，线性）：`age` 是出现后的毫秒数。 */
export function legacyLineAlpha(ageMs: number): number {
  if (ageMs <= 0) return LEGACY_BAR.lineAlpha
  if (ageMs >= LEGACY_BAR.lineFadeMs) return 0
  return LEGACY_BAR.lineAlpha * (1 - ageMs / LEGACY_BAR.lineFadeMs)
}

export interface LegacyBarLine {
  readonly id: number
  readonly result: HitResult
  /** 相对整条宽、以中心为 0（−0.5 … 0.5）。 */
  readonly x: number
  readonly startMs: number
}

/**
 * 旧版横条的数据流（`ArgonHud` 里喂判定，形状照 `HitErrorFeed`）：只收命中且有判定窗的（`:94-98` 与竖条同一个过滤，`isMeterJudgement`）；
 * 判定列表变短（倒带）或 seek 时清线（`Clear`，`:117-124`），浮动误差不动。判定线没有条数上限（官方的池只是复用，用完再建）。
 */
export class LegacyBarFeed {
  lines: LegacyBarLine[] = []
  /** 浮动误差（相对位置）：`× 0.8 + x × 0.2`（`:111`）。 */
  floatingError = 0
  readonly maxWindow: number
  private seen = 0
  private nextId = 1

  /** `startAt`：从判定列表的第几项起收（游玩中途才建的这份不补画之前的判定）。 */
  constructor(windows: readonly MeterWindow[], startAt = 0) {
    this.maxWindow = legacyBarSpecs(windows).maxWindowMs
    this.seen = startAt
  }

  /** 处理到 `events.length` 为止的新判定。返回线或浮动误差有没有变。 */
  feed(events: readonly FeedEvent[], nowMs: number): boolean {
    let changed = false
    if (events.length < this.seen) {
      this.clear()
      this.seen = events.length
      changed = true
    }
    for (; this.seen < events.length; this.seen++) {
      const e = events[this.seen]!
      if (!isMeterJudgement(e)) continue
      const x = legacyRelativeX(e.timeOffsetMs, this.maxWindow)
      this.lines.push({ id: this.nextId++, result: e.result, x, startMs: nowMs })
      this.floatingError = this.floatingError * 0.8 + x * 0.2
      changed = true
    }
    const before = this.lines.length
    this.lines = this.lines.filter((l) => nowMs < l.startMs + LEGACY_BAR.lineFadeMs)
    if (this.lines.length !== before) changed = true
    return changed
  }

  /** seek：清线，浮动误差不动。 */
  clear(): void {
    this.lines = []
  }
}
