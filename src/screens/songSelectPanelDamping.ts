// 43n：选歌页轮播的面板位置阻尼与滚动平移——纯状态机，`SongSelect.svelte` 只负责把它的输出写成每块面板的 translateY。
//
// 官方（`pinned-b11b274d`，`osu.Game/Graphics/Carousel/`）：
//   · `Carousel.cs:996-997`：面板的绘制位置 `DrawYPosition` 每帧向目标位置 `CarouselYPosition` 做
//     `Interpolation.DampContinuously(DrawYPosition, CarouselYPosition, 50, Time.Elapsed)`——半衰期 50 ms，与帧率无关；
//   · `Carousel.cs:894-902` + `Carousel.ScrollContainer.cs:63-70`：选择变化之后重排 Y（`refreshAfterSelection`），
//     若**键盘选中项没换**、它的 Y 变了 Δ，就 `OffsetScrollPosition(Δ)`：滚动位置与**所有面板的绘制位置**一起 + Δ，选中项在视野里的位置不变
//     （`setKeyboardSelection` 会把 `YPosition` 清成 null，所以换了选中项不平移，`:849-852`、`:871-902`）；
//   · `Carousel.cs:1100-1146`：新挂载的面板初始绘制位置 = 目标位置；布局变化时新出现的面板里，落在视口内、且不是视口内第一块也不是最后一块的，
//     绘制位置取视口内上一块面板的**当前**绘制位置（「从上一块面板下面长出来」，最后一块不做，官方注释：动画尾部看着难看）。
//
// 坐标：一律是内容坐标（相对第一项顶，与 `carouselLayout.tops` 同一套，px）。「剩余距离」`residual = 绘制位置 − 目标位置`，面板的实际画法是
// 在它排版位置（目标）上再加 `translateY(residual)`，所以静止时（residual 全 0）没有任何 transform 写入。
// 这个类只持有挂载窗口里那几块面板的状态（官方也只给显示范围里的面板维护 DrawYPosition），不随库的大小增长。

import { dampContinuously } from '../engine/clockInterpolation.ts'

/** `Carousel.cs:997` 的半衰期（ms）。 */
export const PANEL_DAMP_HALF_TIME_MS = 50

/** 剩余距离小于它就当到位（px）；远低于 1/64 px 的排版精度。 */
const SETTLED_EPS_PX = 0.01

export interface PanelWindow {
  /** 此刻挂载的面板的键，显示顺序。 */
  readonly keys: readonly string[]
  /** 与 `keys` 对应的目标顶（内容坐标，px）。 */
  readonly tops: readonly number[]
  readonly heights: readonly number[]
  /** 视口在内容坐标里的上下沿（px；调用方用「滚动位置 − 首部留白」与滚动口高算，尚未加上本次平移 Δ）。 */
  readonly viewTop: number
  readonly viewBottom: number
  /** 键盘选中项的键与中心 Y（内容坐标）；没有或不在列表里 ⇒ null。 */
  readonly focus: { readonly key: string; readonly centre: number } | null
  /** 布局的身份：布局（面板顺序、高度、间距）变了就换一个对象；只是挂载窗口随滚动移动时保持不变。只用来区分「新面板是不是布局变化带出来的」。 */
  readonly layout: object
  /** px / 单位。变了就把已存的位置整体按比例换算（窗口缩放不是滑动）。 */
  readonly scale: number
}

export class PanelDamping {
  /** 上一次的目标顶，只含当前挂载窗口里的面板。 */
  private tops = new Map<string, number>()
  /** 非 0 的剩余距离（绘制位置 − 目标）。 */
  private residuals = new Map<string, number>()
  private lastLayout: object | null = null
  private lastFocus: { key: string; centre: number } | null = null
  private lastScale = 0

  /** 面板 `key` 此刻的剩余距离（px，绘制位置 − 目标位置）。 */
  residual(key: string): number {
    return this.residuals.get(key) ?? 0
  }

  has(key: string): boolean {
    return this.tops.has(key)
  }

  /** 还有没到位的面板（有它才需要继续逐帧 `step`）。 */
  get active(): boolean {
    return this.residuals.size > 0
  }

  /**
   * 用新的挂载窗口重排：延续的面板保持上一次的**绘制位置**（所以剩余距离 = 旧绘制位置 + Δ − 新目标）；
   * 返回要同步平移的滚动量 Δ（没有则 0）。
   */
  update(w: PanelWindow): number {
    const ratio = this.lastScale > 0 && w.scale !== this.lastScale ? w.scale / this.lastScale : 1
    if (ratio !== 1) {
      for (const [k, v] of this.tops) this.tops.set(k, v * ratio)
      for (const [k, v] of this.residuals) this.residuals.set(k, v * ratio)
      if (this.lastFocus) this.lastFocus = { key: this.lastFocus.key, centre: this.lastFocus.centre * ratio }
    }
    this.lastScale = w.scale

    // 滚动平移 Δ：键盘选中项还是同一个、中心 Y 变了（`Carousel.cs:899-902`）
    const delta = w.focus && this.lastFocus && w.focus.key === this.lastFocus.key && w.focus.centre !== this.lastFocus.centre ? w.focus.centre - this.lastFocus.centre : 0
    this.lastFocus = w.focus ? { key: w.focus.key, centre: w.focus.centre } : null

    const layoutChanged = this.lastLayout !== null && w.layout !== this.lastLayout
    this.lastLayout = w.layout

    const nextTops = new Map<string, number>()
    const nextResiduals = new Map<string, number>()
    const drawn = new Float64Array(w.keys.length)
    const isNew: boolean[] = new Array(w.keys.length)

    for (let i = 0; i < w.keys.length; i++) {
      const key = w.keys[i]!
      const top = w.tops[i]!
      nextTops.set(key, top)
      const oldTop = this.tops.get(key)
      if (oldTop === undefined) {
        isNew[i] = true
        drawn[i] = top
      } else {
        isNew[i] = false
        drawn[i] = oldTop + (this.residuals.get(key) ?? 0) + delta
      }
    }

    // 布局变化时新出现、落在视口内的面板，从视口内上一块面板的当前绘制位置出发（`Carousel.cs:1121-1146`）。视口与面板位置都带上本次的 Δ。
    if (layoutChanged) {
      const vt = w.viewTop + delta
      const vb = w.viewBottom + delta
      const onScreen: number[] = []
      for (let i = 0; i < w.keys.length; i++) {
        const y = isNew[i] ? w.tops[i]! : drawn[i]!
        if (y < vb && y + w.heights[i]! > vt) onScreen.push(i)
      }
      for (let n = 1; n < onScreen.length - 1; n++) {
        const i = onScreen[n]!
        if (isNew[i]) drawn[i] = drawn[onScreen[n - 1]!]!
      }
    }

    for (let i = 0; i < w.keys.length; i++) {
      const r = drawn[i]! - w.tops[i]!
      if (Math.abs(r) >= SETTLED_EPS_PX) nextResiduals.set(w.keys[i]!, r)
    }
    this.tops = nextTops
    this.residuals = nextResiduals
    return delta
  }

  /** 前进 `elapsedMs`：每个剩余距离按半衰期 50 ms 衰减；返回是否还有没到位的。 */
  step(elapsedMs: number): boolean {
    if (this.residuals.size === 0) return false
    for (const [key, r] of this.residuals) {
      const next = dampContinuously(r, 0, PANEL_DAMP_HALF_TIME_MS, elapsedMs)
      if (Math.abs(next) < SETTLED_EPS_PX) this.residuals.delete(key)
      else this.residuals.set(key, next)
    }
    return this.residuals.size > 0
  }
}
