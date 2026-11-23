// 308：mod 卡悬停提示的时序与位置。纯函数与状态对象，时间、坐标、尺寸都由调用方注入（单测不碰 DOM）。
//   · 停留判定：`TooltipContainer.handlePotentialTarget`（`TooltipContainer.cs:279-325`），每 AppearDelay/10 记一个采样；
//   · 延迟按透明度缩短：`OsuTooltipContainer.AppearDelay`（`OsuTooltipContainer.cs:27`）对 AppearDelay 再乘一次 (1 - alpha)，
//     `handlePotentialTarget` 的窗口（`:306`）又乘一次——两次都照做，官方就是这样；
//   · 淡入淡出：`ModButtonTooltip.PopIn / PopOut`（`ModButtonTooltip.cs:51-52`），各 200 ms OutQuint，从当前透明度起算；
//   · 位置：`computeMouseTooltipPosition`（`TooltipContainer.cs:106-143`）。
// 半径与边距是官方单位（20、5），由调用方乘上本仓的单位 u 再传进来。

/** `TooltipContainer.AppearDelay`（`:38`）。 */
export const APPEAR_DELAY_MS = 220
/** `TooltipContainer.AppearRadius`（`:44`），官方单位。 */
export const APPEAR_RADIUS_UNITS = 20
/** `ModButtonTooltip.PopIn / PopOut`（`ModButtonTooltip.cs:51-52`）。 */
export const FADE_MS = 200
/** `computeMouseTooltipPosition` 里右边界留的空（`TooltipContainer.cs:133`、`:137`），官方单位。 */
export const EDGE_MARGIN_UNITS = 5

export interface Point {
  readonly x: number
  readonly y: number
}

export interface Size {
  readonly w: number
  readonly h: number
}

/** 官方 `Easing.OutQuint`。 */
export function easeOutQuint(t: number): number {
  const u = 1 - t
  return 1 - u * u * u * u * u
}

/** `TooltipContainer.handlePotentialTarget`（`:279-325`）的移植：候选是否已经停留够久、可以显示。 */
export class AppearIntent {
  private samples: { readonly t: number; readonly p: Point }[] = []
  private lastRecordedAt = Number.NEGATIVE_INFINITY
  private lastCandidate: string | null = null

  /** 卸载时清掉采样与候选（官方 `TooltipContainer` 随浮层一起没了）。 */
  reset(): void {
    this.samples = []
    this.lastRecordedAt = Number.NEGATIVE_INFINITY
    this.lastCandidate = null
  }

  /** 每帧调用。`alpha` 是提示当前的透明度；返回 true 表示这一帧候选可以显示。 */
  update(now: number, candidate: string | null, pointer: Point, alpha: number, radiusPx: number): boolean {
    // `findTooltipTarget` 里：候选变了（包括变成 null）就清采样（`:260-265`）。
    if (candidate !== this.lastCandidate) {
      this.samples = []
      this.lastCandidate = candidate
    }
    if (candidate === null) return false

    // `OsuTooltipContainer.AppearDelay`：提示越透明，要等的越久。
    const appearDelay = (1 - alpha) * APPEAR_DELAY_MS
    const interval = appearDelay / 10
    if (now - this.lastRecordedAt >= interval) {
      this.lastRecordedAt = now
      this.samples.push({ t: now, p: pointer })
    }

    // 采样还没攒够一整段延迟（`:295-296`）。
    if (appearDelay > 0 && (this.samples.length === 0 || this.lastRecordedAt - this.samples[0]!.t < appearDelay - interval)) return false

    for (let i = this.samples.length - 1; i >= 0; i--) {
      if (now - this.samples[i]!.t > appearDelay) this.samples.splice(i, 1)
    }

    // 窗口内的采样都要落在窗口里最早那一点的半径之内（`:306-323`）。
    const windowDelay = (1 - alpha) * appearDelay
    const radiusSq = radiusPx * radiusPx
    let first: Point | null = null
    for (const sample of this.samples) {
      if (now - sample.t > windowDelay) continue
      first ??= sample.p
      const dx = sample.p.x - first.x
      const dy = sample.p.y - first.y
      if (dx * dx + dy * dy > radiusSq) return false
    }
    return true
  }
}

/**
 * 光标东南方向的提示左上角（`computeMouseTooltipPosition`，`:106-143`）：
 * 先放在圆周的东南点，右边界超出就夹到 `视口宽 - 提示宽 - margin`，然后按夹过的 x 在圆周上取 y；
 * 东南点的 y 超过 `视口高 - 提示高 - margin` 时翻到光标上方。
 */
export function mouseTooltipPlacement(input: {
  readonly cursor: Point
  readonly boundingRadiusPx: number
  readonly size: Size
  readonly viewport: Size
  readonly marginPx: number
}): Point {
  const { cursor, boundingRadiusPx: r, size, viewport, marginPx } = input
  const diagonal = r * Math.SQRT1_2
  const southEastY = cursor.y + diagonal
  const x = Math.min(cursor.x + diagonal, viewport.w - size.w - marginPx)
  const dX = Math.max(0, x - cursor.x)
  const dY = Math.sqrt(Math.max(0, r * r - dX * dX))
  const y = southEastY > viewport.h - size.h - marginPx ? cursor.y - dY - size.h : cursor.y + dY
  return { x, y }
}

/**
 * 每个卡片的悬停状态机，对应官方 `TooltipContainer.Update`（`:188-217`）：
 * 候选 = 当前悬停的卡；候选停留够久就显示；显示中的卡不再悬停了就淡出（`ShallHideTooltip`，`:355`）。
 * 从一张卡直接换到另一张，提示保持同一个实例，内容换成新卡（`:200-201`）。
 */
export class ModButtonTooltipState {
  private hovered: string | null = null
  private displayed: string | null = null
  private lastShown: string | null = null
  private readonly intent = new AppearIntent()
  private fadeFrom = 0
  private fadeTo = 0
  private fadeStart = 0

  enter(acronym: string): void {
    this.hovered = acronym
  }

  leave(acronym: string): void {
    if (this.hovered === acronym) this.hovered = null
  }

  /** 透明度（OutQuint 从当前值起算，`FADE_MS` 内走完）。 */
  alphaAt(now: number): number {
    const t = Math.min(1, Math.max(0, (now - this.fadeStart) / FADE_MS))
    return this.fadeFrom + (this.fadeTo - this.fadeFrom) * easeOutQuint(t)
  }

  /** 卸载时调用：清掉候选、内容、透明度与采样。模块级的状态要是不清，下一次挂载会沿用旧内容、从旧透明度淡出。 */
  reset(): void {
    this.hovered = null
    this.displayed = null
    this.lastShown = null
    this.intent.reset()
    this.fadeFrom = 0
    this.fadeTo = 0
    this.fadeStart = 0
  }

  /** 淡出之中仍保留上一次的内容，供渲染用。 */
  contentAt(): string | null {
    return this.displayed ?? this.lastShown
  }

  /** 每帧调用。返回当前显示的卡（淡出中为 null）与透明度。 */
  frame(now: number, pointer: Point, radiusPx: number): { readonly displayed: string | null; readonly alpha: number } {
    const alphaNow = this.alphaAt(now)
    const target = this.intent.update(now, this.hovered, pointer, alphaNow, radiusPx) ? this.hovered : null
    if (target !== null && target !== this.displayed) {
      this.displayed = target
      this.lastShown = target
      this.startFade(1, now)
    }
    if (this.displayed !== null && this.hovered !== this.displayed) {
      this.displayed = null
      this.startFade(0, now)
    }
    return { displayed: this.displayed, alpha: this.alphaAt(now) }
  }

  private startFade(to: number, now: number): void {
    this.fadeFrom = this.alphaAt(now)
    this.fadeTo = to
    this.fadeStart = now
  }
}
