// 25d：osu! 回放分析叠层的 Pixi 层——把 `replayAnalysis.ts` 折叠出来的三条时间轴按「现在」画成点击标记、逐帧标记与光标轨迹。规则、几何与官方出处全在 `replayAnalysis.ts` 的文件头。
//
// 只在观看里存在：`OsuPlayfieldRenderer.setReplayAnalysis()` 才构造这个类（游玩屏只在回放 / autoplay 时调），实况里它的节点与钩子都不会出现。
//
// 画法：每一层一个节点，按「活着的那一段」重画——活着的集合没变（同一段下标、同一个换算、同一种开关）就不重画（暂停时每帧都是这样）。
// 画之前先把这一段的画布坐标写进「画单」（复用的类型化数组，稳态不分配），图元只读画单；测试钩子读的也是画单与图元的包围盒，不是公式副本。
// 层次从下到上：轨迹、点击标记（中心点 → 环）、逐帧标记。同一层里按时间先后画，后出现的盖在上面。
//
// 全部自绘矢量（标记、半环、折线），没有任何贴图；颜色是官方 `OsuColour` 里的值（`replayAnalysis.ts` 文件头）。
// 185：画布不开 MSAA（173），`Graphics` 的边是阶梯。光标轨迹是官方的 `SmoothPath`（`CursorPathContainer.cs:14`，`engine/smoothPathView.ts`），
// 点击标记的点与环、逐帧标记的圆与半环是带抗锯齿的图元（`engine/smoothShapesView.ts`；官方是 `Circle` / `HalfRing` 的遮罩着色器抹边）。

import type { Container } from 'pixi.js'
import type { SmoothPathView } from '../../engine/smoothPathView.ts'
import type { SmoothShapes } from '../../engine/smoothShapesView.ts'
import type { PlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import type { OsuNodeFactory } from './osuFeedbackStats.ts'
import {
  BUTTON_LEFT,
  BUTTON_RIGHT,
  REPLAY_ANALYSIS_RULES,
  aliveRangeInto,
  buildReplayAnalysisTrack,
  clickMarkerGeometry,
  frameMarkerGeometry,
  normalizeDisplayLengthMs,
  type AliveRange,
  type AnalysisFrameSource,
  type ClickMarkerGeometry,
  type FrameMarkerGeometry,
  type HalfRingGeometry,
  type ReplayAnalysisTrack,
} from './replayAnalysis.ts'

/** 叠层每帧读的设置（渲染器从设置单例读来传进来，复用同一个对象）。 */
export interface OsuReplayAnalysisSettings {
  clickMarkers: boolean
  frameMarkers: boolean
  cursorPath: boolean
  /** 毫秒；不要求已经合法，层里取整夹域。 */
  displayLengthMs: number
}

export interface Bounds {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
}

/** 钩子 `window.__owOsuReplayAnalysis()` 读到的：这一帧真正交给 `Graphics` 的值（画布像素）。调用时才分配，逐帧路径不碰。 */
export interface OsuReplayAnalysisReading {
  readonly trackTimeMs: number
  /** 1 个 osu 像素的画布像素数。 */
  readonly canvasScale: number
  readonly displayLengthMs: number
  /** 整份回放是否已折叠（第一次有开关开着才折叠）。 */
  readonly trackBuilt: boolean
  /** 各层累计重画了几次。 */
  readonly paints: { readonly clicks: number; readonly frames: number; readonly path: number }
  readonly clicks: {
    readonly visible: boolean
    readonly markers: ReadonlyArray<{
      readonly timeMs: number
      readonly x: number
      readonly y: number
      readonly button: 'left' | 'right'
      /** 画了哪一侧的半环。 */
      readonly halves: 'left' | 'right'
      /** 整个标记的直径（画布像素）。 */
      readonly diameterPx: number
    }>
    /** `Graphics` 的包围盒（Pixi 按它的绘制指令算的）；没画过为 null。 */
    readonly boundsPx: Bounds | null
  }
  readonly frames: {
    readonly visible: boolean
    readonly markers: ReadonlyArray<{ readonly timeMs: number; readonly x: number; readonly y: number; readonly left: boolean; readonly right: boolean; readonly discRadiusPx: number }>
    readonly boundsPx: Bounds | null
  }
  readonly path: {
    readonly visible: boolean
    readonly vertices: ReadonlyArray<{ readonly timeMs: number; readonly x: number; readonly y: number }>
    /** 线段数：顶点数减一，不足两个顶点为 0（framework `Path.DrawNode.cs:53`）。 */
    readonly segments: number
    readonly lineWidthPx: number
    readonly boundsPx: Bounds | null
  }
}

type HookWindow = { __owOsuReplayAnalysis?: () => OsuReplayAnalysisReading }

/** 装钩子，返回成对的卸载函数。非浏览器环境（node 单测无 window）什么也不做。 */
export function installOsuReplayAnalysisHook(read: () => OsuReplayAnalysisReading): () => void {
  if (typeof window === 'undefined') return () => undefined
  const w = window as unknown as HookWindow
  w.__owOsuReplayAnalysis = read
  return () => {
    if (w.__owOsuReplayAnalysis === read) delete w.__owOsuReplayAnalysis
  }
}

const NOT_PAINTED = -1

/** 类型化数组画单：按需翻倍增长。 */
function grown(current: Float64Array<ArrayBuffer>, needed: number): Float64Array<ArrayBuffer> {
  if (needed <= current.length) return current
  const next = new Float64Array(Math.max(needed, current.length * 2, 64))
  next.set(current)
  return next
}

export class OsuReplayAnalysisLayer {
  readonly root: Container

  private readonly frames: readonly AnalysisFrameSource[]
  private track: ReplayAnalysisTrack | null = null
  private readonly removeHook: () => void

  private readonly pathView: SmoothPathView
  private readonly clickDots: SmoothShapes
  private readonly clickRings: SmoothShapes
  private readonly frameGraphics: SmoothShapes
  /** 轨迹的点（osu 像素；复用的对象，稳态不分配）与轨迹纹理上次设置的半径。 */
  private pathPoints: Array<{ x: number; y: number }> = []
  private pathColoursFor = -1

  private readonly clickGeometry: ClickMarkerGeometry = clickMarkerGeometry()
  private readonly frameIdle: FrameMarkerGeometry = frameMarkerGeometry(false)
  private readonly frameHeld: FrameMarkerGeometry = frameMarkerGeometry(true)

  private readonly range: AliveRange = { lo: 0, hi: 0 }
  private lastTrackTimeMs = 0
  private lastScale = 1
  private lastLengthMs: number = REPLAY_ANALYSIS_RULES.displayLength.default

  // ---- 画布原点（osu 像素 (0, 0) 的画布坐标），按 transform 的身份缓存 ----
  private originFor: PlayfieldTransform | null = null
  private originX = 0
  private originY = 0

  // ---- 画单与「画的是哪一段」的缓存键（`transform` 换了、下标段变了才重画） ----
  private pathTransform: PlayfieldTransform | null = null
  private pathLo = NOT_PAINTED
  private pathHi = NOT_PAINTED
  private pathPlanX = new Float64Array(64)
  private pathPlanY = new Float64Array(64)
  private pathShown = 0

  private clickTransform: PlayfieldTransform | null = null
  private clickLo = NOT_PAINTED
  private clickHi = NOT_PAINTED
  private clickPlanX = new Float64Array(64)
  private clickPlanY = new Float64Array(64)
  private clickPlanButton = new Uint8Array(64)
  private clickShown = 0

  private frameTransform: PlayfieldTransform | null = null
  private frameLo = NOT_PAINTED
  private frameHi = NOT_PAINTED
  private framePlanX = new Float64Array(64)
  private framePlanY = new Float64Array(64)
  private framePlanButtons = new Uint8Array(64)
  private frameShown = 0

  private pathPaints = 0
  private clickPaints = 0
  private framePaints = 0

  constructor(nodes: OsuNodeFactory, frames: readonly AnalysisFrameSource[]) {
    this.frames = frames
    this.root = nodes.container()
    this.root.label = 'osu-replay-analysis'
    this.pathView = nodes.smoothPath()
    this.clickDots = nodes.smoothShapes()
    this.clickDots.blendMode = 'add' // 中心点加色混合（`ClickMarker.cs:34`）
    this.clickRings = nodes.smoothShapes()
    this.frameGraphics = nodes.smoothShapes()
    // 次序：轨迹 → 点击标记 → 逐帧标记（`ReplayAnalysisOverlay.cs:88-91`，后加的在上）。
    this.root.addChild(this.pathView.root, this.clickDots, this.clickRings, this.frameGraphics)
    for (const g of [this.pathView.root, this.clickDots, this.clickRings, this.frameGraphics]) g.visible = false
    this.removeHook = __OW_TEST_HOOKS__ ? installOsuReplayAnalysisHook(() => this.readings()) : () => undefined
  }

  /** 每帧一次。`trackTimeMs` 是游玩时间（与光标层同一个）。 */
  update(trackTimeMs: number, transform: PlayfieldTransform, settings: OsuReplayAnalysisSettings): void {
    this.lastTrackTimeMs = trackTimeMs
    this.lastScale = transform.scale
    const lengthMs = normalizeDisplayLengthMs(settings.displayLengthMs)
    this.lastLengthMs = lengthMs

    this.pathView.root.visible = settings.cursorPath
    this.clickDots.visible = settings.clickMarkers
    this.clickRings.visible = settings.clickMarkers
    this.frameGraphics.visible = settings.frameMarkers

    // 关着的层把缓存键作废、画单清空：再打开时按那一刻的窗口重画。
    if (!settings.cursorPath) this.dropPath()
    if (!settings.clickMarkers) this.dropClicks()
    if (!settings.frameMarkers) this.dropFrames()
    if (!settings.cursorPath && !settings.clickMarkers && !settings.frameMarkers) return

    // 第一次需要显示才折叠整份回放（`ReplayAnalysisOverlay.cs:67-68`）。
    const track = (this.track ??= buildReplayAnalysisTrack(this.frames))
    if (this.originFor !== transform) {
      const origin = transform.toCanvas(0, 0)
      this.originFor = transform
      this.originX = origin.x
      this.originY = origin.y
    }
    const range = this.range
    if (settings.cursorPath) {
      aliveRangeInto(range, track.pathTimeMs, track.pathCount, trackTimeMs, lengthMs)
      if (this.pathTransform !== transform || this.pathLo !== range.lo || this.pathHi !== range.hi) this.paintPath(track, range.lo, range.hi, transform)
    }
    if (settings.clickMarkers) {
      aliveRangeInto(range, track.clickTimeMs, track.clickCount, trackTimeMs, lengthMs)
      if (this.clickTransform !== transform || this.clickLo !== range.lo || this.clickHi !== range.hi) this.paintClicks(track, range.lo, range.hi, transform)
    }
    if (settings.frameMarkers) {
      aliveRangeInto(range, track.frameTimeMs, track.frameCount, trackTimeMs, lengthMs)
      if (this.frameTransform !== transform || this.frameLo !== range.lo || this.frameHi !== range.hi) this.paintFrames(track, range.lo, range.hi, transform)
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 轨迹
  // ---------------------------------------------------------------------------------------------

  private dropPath(): void {
    if (this.pathLo === NOT_PAINTED) return
    this.pathLo = NOT_PAINTED
    this.pathHi = NOT_PAINTED
    this.pathTransform = null
    this.pathShown = 0
    this.pathView.setPath(this.pathPoints, 0, REPLAY_ANALYSIS_RULES.pathRadiusOsu)
  }

  private paintPath(track: ReplayAnalysisTrack, lo: number, hi: number, transform: PlayfieldTransform): void {
    const k = transform.scale
    const n = hi - lo
    this.pathPlanX = grown(this.pathPlanX, n)
    this.pathPlanY = grown(this.pathPlanY, n)
    const px = this.pathPlanX
    const py = this.pathPlanY
    for (let i = 0; i < n; i++) {
      px[i] = this.originX + track.pathX[lo + i]! * k
      py[i] = this.originY + track.pathY[lo + i]! * k
    }
    this.pathShown = n
    this.pathLo = lo
    this.pathHi = hi
    this.pathTransform = transform
    this.pathPaints += 1

    // 官方 `CursorPathContainer : SmoothPath`（`PathRadius` 在 osu 像素里，容器原点 = 画布原点、整体按画布比例缩放）：点用 osu 坐标，`root` 放在 osu 原点并缩放。
    const view = this.pathView
    while (this.pathPoints.length < n) this.pathPoints.push({ x: 0, y: 0 })
    for (let i = 0; i < n; i++) {
      const pt = this.pathPoints[i]!
      pt.x = track.pathX[lo + i]!
      pt.y = track.pathY[lo + i]!
    }
    const radius = REPLAY_ANALYSIS_RULES.pathRadiusOsu
    if (this.pathColoursFor !== radius) {
      const c = REPLAY_ANALYSIS_RULES.colours.pink2
      const rgba: readonly [number, number, number, number] = [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255, 1]
      view.setColours(radius, () => rgba)
      this.pathColoursFor = radius
    }
    // 一个顶点没有线段，官方什么都不画（framework `Path.DrawNode.cs:53`）。
    view.setPath(this.pathPoints, n < 2 ? 0 : n, radius)
    view.root.position.set(this.originX, this.originY)
    view.root.scale.set(k)
  }

  // ---------------------------------------------------------------------------------------------
  // 点击标记
  // ---------------------------------------------------------------------------------------------

  private dropClicks(): void {
    if (this.clickLo === NOT_PAINTED) return
    this.clickLo = NOT_PAINTED
    this.clickHi = NOT_PAINTED
    this.clickTransform = null
    this.clickShown = 0
    this.clickDots.clear()
    this.clickRings.clear()
  }

  private paintClicks(track: ReplayAnalysisTrack, lo: number, hi: number, transform: PlayfieldTransform): void {
    const k = transform.scale
    const n = hi - lo
    this.clickPlanX = grown(this.clickPlanX, n)
    this.clickPlanY = grown(this.clickPlanY, n)
    if (this.clickPlanButton.length < n) this.clickPlanButton = new Uint8Array(Math.max(n, this.clickPlanButton.length * 2))
    const px = this.clickPlanX
    const py = this.clickPlanY
    const pb = this.clickPlanButton
    for (let i = 0; i < n; i++) {
      px[i] = this.originX + track.clickX[lo + i]! * k
      py[i] = this.originY + track.clickY[lo + i]! * k
      pb[i] = track.clickButton[lo + i]!
    }
    this.clickShown = n
    this.clickLo = lo
    this.clickHi = hi
    this.clickTransform = transform
    this.clickPaints += 1

    const geometry = this.clickGeometry
    const colours = REPLAY_ANALYSIS_RULES.colours
    const dots = this.clickDots
    const rings = this.clickRings
    dots.clear()
    rings.clear()
    // 外圈：边框 2.2 画在内侧，所以描边的中线在外径减半个线宽；颜色是白色边框乘容器的 Gray5（`replayAnalysis.ts` 文件头 ②）。
    const ringWidth = geometry.outerRadius - geometry.ringInnerRadius
    const ringMid = geometry.outerRadius - ringWidth / 2
    for (let i = 0; i < n; i++) {
      const cx = px[i]!
      const cy = py[i]!
      dots.disc(cx, cy, geometry.dotRadius * k, { color: colours.gray5 })
      rings.ring(cx, cy, ringMid * k, ringWidth * k, { color: colours.gray5 })
      this.strokeHalf(rings, geometry, pb[i] === BUTTON_RIGHT, cx, cy, k)
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 逐帧标记
  // ---------------------------------------------------------------------------------------------

  private dropFrames(): void {
    if (this.frameLo === NOT_PAINTED) return
    this.frameLo = NOT_PAINTED
    this.frameHi = NOT_PAINTED
    this.frameTransform = null
    this.frameShown = 0
    this.frameGraphics.clear()
  }

  private paintFrames(track: ReplayAnalysisTrack, lo: number, hi: number, transform: PlayfieldTransform): void {
    const k = transform.scale
    const n = hi - lo
    this.framePlanX = grown(this.framePlanX, n)
    this.framePlanY = grown(this.framePlanY, n)
    if (this.framePlanButtons.length < n) this.framePlanButtons = new Uint8Array(Math.max(n, this.framePlanButtons.length * 2))
    const px = this.framePlanX
    const py = this.framePlanY
    const pb = this.framePlanButtons
    for (let i = 0; i < n; i++) {
      px[i] = this.originX + track.frameX[lo + i]! * k
      py[i] = this.originY + track.frameY[lo + i]! * k
      pb[i] = track.frameButtons[lo + i]!
    }
    this.frameShown = n
    this.frameLo = lo
    this.frameHi = hi
    this.frameTransform = transform
    this.framePaints += 1

    const g = this.frameGraphics
    g.clear()
    for (let i = 0; i < n; i++) {
      const held = pb[i]!
      const geometry = held !== 0 ? this.frameHeld : this.frameIdle
      const cx = px[i]!
      const cy = py[i]!
      g.disc(cx, cy, geometry.discRadius * k, { color: geometry.discColour })
      if ((held & BUTTON_LEFT) !== 0) this.strokeHalf(g, geometry, false, cx, cy, k)
      if ((held & BUTTON_RIGHT) !== 0) this.strokeHalf(g, geometry, true, cx, cy, k)
    }
  }

  /** 一个黄色半环：环外沿 `halfOuterRadius`、环宽 = 外径 − 内径（中线在两者正中，平头）。右半从正上方顺时针到正下方，左半从正下方顺时针到正上方。 */
  private strokeHalf(g: SmoothShapes, geometry: HalfRingGeometry, right: boolean, cx: number, cy: number, k: number): void {
    const width = geometry.halfOuterRadius - geometry.halfInnerRadius
    const mid = geometry.halfOuterRadius - width / 2
    const x = cx + (right ? geometry.rightHalfCentreX : geometry.leftHalfCentreX) * k
    g.halfRing(x, cy, mid * k, width * k, right ? 0 : Math.PI, { color: REPLAY_ANALYSIS_RULES.colours.yellow })
  }

  // ---------------------------------------------------------------------------------------------
  // 钩子与销毁
  // ---------------------------------------------------------------------------------------------

  private static boundsOf(g: SmoothShapes, painted: boolean): Bounds | null {
    if (!painted) return null
    const b = g.bounds
    return { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY }
  }

  /** 轨迹的包围盒（画布像素）：路径网格的世界包围盒；没画（不足两个顶点）为 null。 */
  private pathBounds(): Bounds | null {
    if (this.pathShown < 2) return null
    const b = this.pathView.root.getBounds()
    return { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY }
  }

  /** 17c 式测试钩子的读数：标记与顶点来自画单（`Graphics` 实际收到的坐标），包围盒来自 `Graphics` 本身。 */
  readings(): OsuReplayAnalysisReading {
    const track = this.track
    const k = this.lastScale
    const clicks: Array<OsuReplayAnalysisReading['clicks']['markers'][number]> = []
    if (track) {
      for (let i = 0; i < this.clickShown; i++) {
        const right = this.clickPlanButton[i] === BUTTON_RIGHT
        clicks.push({
          timeMs: track.clickTimeMs[this.clickLo + i]!,
          x: this.clickPlanX[i]!,
          y: this.clickPlanY[i]!,
          button: right ? 'right' : 'left',
          halves: right ? 'right' : 'left',
          diameterPx: this.clickGeometry.outerRadius * 2 * k,
        })
      }
    }
    const frames: Array<OsuReplayAnalysisReading['frames']['markers'][number]> = []
    if (track) {
      for (let i = 0; i < this.frameShown; i++) {
        const held = this.framePlanButtons[i]!
        frames.push({
          timeMs: track.frameTimeMs[this.frameLo + i]!,
          x: this.framePlanX[i]!,
          y: this.framePlanY[i]!,
          left: (held & BUTTON_LEFT) !== 0,
          right: (held & BUTTON_RIGHT) !== 0,
          discRadiusPx: (held !== 0 ? this.frameHeld : this.frameIdle).discRadius * k,
        })
      }
    }
    const vertices: Array<OsuReplayAnalysisReading['path']['vertices'][number]> = []
    if (track) {
      for (let i = 0; i < this.pathShown; i++) vertices.push({ timeMs: track.pathTimeMs[this.pathLo + i]!, x: this.pathPlanX[i]!, y: this.pathPlanY[i]! })
    }
    return {
      trackTimeMs: this.lastTrackTimeMs,
      canvasScale: k,
      displayLengthMs: this.lastLengthMs,
      trackBuilt: track !== null,
      paints: { clicks: this.clickPaints, frames: this.framePaints, path: this.pathPaints },
      clicks: {
        visible: this.clickRings.visible,
        markers: clicks,
        boundsPx: OsuReplayAnalysisLayer.boundsOf(this.clickRings, this.clickShown > 0),
      },
      frames: {
        visible: this.frameGraphics.visible,
        markers: frames,
        boundsPx: OsuReplayAnalysisLayer.boundsOf(this.frameGraphics, this.frameShown > 0),
      },
      path: {
        visible: this.pathView.root.visible,
        vertices,
        segments: Math.max(0, this.pathShown - 1),
        lineWidthPx: 2 * REPLAY_ANALYSIS_RULES.pathRadiusOsu * k,
        boundsPx: this.pathBounds(),
      },
    }
  }

  /** 销毁全部节点，并从父容器上摘下。 */
  dispose(): void {
    this.removeHook()
    this.pathView.destroy()
    this.clickDots.destroy()
    this.clickRings.destroy()
    this.frameGraphics.destroy()
    this.root.destroy({ children: false })
  }
}
