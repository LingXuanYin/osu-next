// 119（A-13）：片头「故障三角」层的纯模型，移植自官方 `osu.Game/Screens/Menu/IntroTriangles.cs`
// （pinned-b11b274d）`GlitchingTriangles`：
//   - `Update()`：`lastGenTime == null || Time.Current - lastGenTime > 22` 时生成一个，`lastGenTime` 以 22 ms 为节拍累加
//     （每帧至多一个，不补跳过的帧）；
//   - 每个三角 `new OutlineTriangle(RNG.NextBool(), (RNG.NextSingle() + 0.2f) * 80)`，`Position = (RNG.NextSingle(), RNG.NextSingle())`
//     （相对容器 0..1，容器尺寸 0.4 × 0.16 屏幕，居中），`FadeOutFromOne(120)`（线性）。
// 渲染（canvas、加色混合）在 Intro.svelte；本文件不碰 DOM，rng 与时间都由调用方传入以便离线单测。

/** 官方 `time_between_triangles`。 */
export const GLITCH_SPAWN_MS = 22
/** 官方 `triangle.FadeOutFromOne(120)`。 */
export const GLITCH_FADE_MS = 120

export interface GlitchTriangle {
  readonly id: number
  /** 官方 `RNG.NextBool()`：true 时只画描边（中间挖空）。 */
  readonly outlineOnly: boolean
  /** 边长（逻辑 px）。 */
  readonly size: number
  /** 在容器里的相对位置 0..1（三角左上角，可以越出容器）。 */
  readonly x: number
  readonly y: number
  /** 当前不透明度 1→0。 */
  readonly alpha: number
}

interface Born {
  readonly id: number
  readonly bornMs: number
  readonly outlineOnly: boolean
  readonly size: number
  readonly x: number
  readonly y: number
}

export interface GlitchTrianglesState {
  lastGenMs: number | null
  nextId: number
  born: Born[]
}

export function createGlitchTriangles(): GlitchTrianglesState {
  return { lastGenMs: null, nextId: 0, born: [] }
}

/** 推进到 `nowMs`（片头时间轴上的毫秒），返回此刻仍存活的三角。 */
export function stepGlitchTriangles(state: GlitchTrianglesState, nowMs: number, rng: () => number): readonly GlitchTriangle[] {
  if (state.lastGenMs === null || nowMs - state.lastGenMs > GLITCH_SPAWN_MS) {
    state.lastGenMs = (state.lastGenMs ?? nowMs) + GLITCH_SPAWN_MS
    // 求值顺序同官方对象初始化器：构造参数（NextBool、NextSingle）先于 Position。
    const outlineOnly = rng() < 0.5
    const size = (rng() + 0.2) * 80
    const x = rng()
    const y = rng()
    state.born.push({ id: state.nextId++, bornMs: nowMs, outlineOnly, size, x, y })
  }
  state.born = state.born.filter((b) => nowMs - b.bornMs < GLITCH_FADE_MS)
  return state.born.map((b) => ({
    id: b.id,
    outlineOnly: b.outlineOnly,
    size: b.size,
    x: b.x,
    y: b.y,
    alpha: 1 - (nowMs - b.bornMs) / GLITCH_FADE_MS,
  }))
}

/** 官方 `OutlineTriangle`：只描边的那种在外三角上居中盖一个边长 `size - 5` 的黑三角（`Blending = None`，即挖空）。 */
export const GLITCH_OUTLINE_INSET = 5

export type Point = readonly [number, number]

export interface GlitchTriangleShape {
  /** 外三角三个顶点（屏幕 px）：顶边中点、右下、左下（osu-framework `Triangle` 在自身盒子里的形状）。 */
  readonly outer: readonly [Point, Point, Point]
  /** 只描边时挖掉的同心内三角；实心时 null。 */
  readonly inner: readonly [Point, Point, Point] | null
}

function trianglePoints(left: number, top: number, side: number): [Point, Point, Point] {
  return [
    [left + side / 2, top],
    [left + side, top + side],
    [left, top + side],
  ]
}

/**
 * 125：一个故障三角在屏幕上的形状。`box` 是 0.4 × 0.16 屏幕的容器（px），`unit` 是屏幕单位 u（px / 官方单位）：
 * 官方边长 `(rand + 0.2) × 80` 与挖空的 5 都是 `ScalingContainer` 里的单位，屏幕上乘 u。
 */
export function glitchTriangleShape(t: GlitchTriangle, box: { x: number; y: number; w: number; h: number }, unit: number): GlitchTriangleShape {
  const left = box.x + t.x * box.w
  const top = box.y + t.y * box.h
  const side = t.size * unit
  const outer = trianglePoints(left, top, side)
  if (!t.outlineOnly) return { outer, inner: null }
  const innerSide = Math.max(0, t.size - GLITCH_OUTLINE_INSET) * unit
  const off = (side - innerSide) / 2
  return { outer, inner: trianglePoints(left + off, top + off, innerSide) }
}
