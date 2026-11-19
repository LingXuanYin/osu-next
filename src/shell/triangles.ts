// 三角纹的纯函数部分：官方 `Triangles`（v1）与 `TrianglesV2`（v2）的布局与运动参数（pinned-b11b274d
// `osu.Game/Graphics/Backgrounds/Triangles.cs`、`TrianglesV2.cs`，两份常量与随机序列一致处合用一套代码）。
// 渲染在 `Triangles.svelte`；本文件不碰 DOM，单测在 `triangles.test.mts`。
//
// 官方的两个类都是逐帧更新每个三角形的位置；本仓把「逐帧」折成每个三角形的一条循环（`triangleTopAt`）：从底边（y = 高）出发，匀速上升，
// 直到整个三角形越过顶边（官方 `bottomY < 0`），然后回到底边重来。285 起 `Triangles.svelte` 每帧按它在一个画布上画（此前是每个三角形一条 CSS 动画）。
// 与官方的有意偏离：官方重生时重新抽 x（v1）或整个换一个新三角形（v2：新的 x 与新的速度乘数），这里每个「槽位」循环里保持自己的 x 与速度。
// 换来的是位置是时间的闭式函数（暂停、改速都只是换时钟）；差别是同一个三角形每圈走同一条竖线。

import { DotNetRandom } from '../mods/dotnetRandom.ts'

const f = Math.fround

/** 官方 `triangle_size`：三角形宽（单位）。两个类相同。 */
export const TRIANGLE_SIZE = 100
/** 官方 `base_velocity`：Velocity 为 1 时的上升速度（单位/秒）。 */
export const BASE_VELOCITY = 50
/** 官方 `equilateral_triangle_ratio`（sqrt(3) / 2 的 0.866 近似）：三角形高 ÷ 宽。 */
export const EQUILATERAL_RATIO = 0.866
/** 官方 `max_triangles = ushort.MaxValue / (IRenderer.VERTICES_PER_QUAD + 2)`，VERTICES_PER_QUAD = 4。 */
export const MAX_TRIANGLES = 10922
/** 官方 `Triangles.Reset` 的面积密度（`DrawWidth * DrawHeight * 0.002f`）。 */
const V1_DENSITY = f(0.002)
/** 官方 `TrianglesV2.addTriangles` 的宽度密度（`DrawWidth * 0.02f`）。 */
const V2_DENSITY = f(0.02)
/** 官方 `CreateTriangle` 里的 `std_dev`、`mean`；下限 `0.1f`。 */
const STD_DEV = f(0.16)
const MEAN = f(0.5)
const MIN_SCALE = f(0.1)
/** 官方 `Math.Max(0.5f, …)`：尺寸（v1）或速度乘数（v2）低于它时按它算速度。 */
const MIN_SPEED_FACTOR = 0.5

export type TrianglesVariant = 'v1' | 'v2'

export interface TrianglesLayoutInput {
  variant: TrianglesVariant
  /** 官方构造参数 `seed`（`new Random(seed)`）。 */
  seed?: number
  /** 层的宽、高（单位，不是像素：见 `Triangles.svelte` 的 designWidth / designHeight）。 */
  width: number
  height: number
  /** v1 的 `TriangleScale`，缺省 1。 */
  triangleScale?: number
  /** v2 的 `ScaleAdjust`，缺省 1。 */
  scaleAdjust?: number
  /** 两者都有的 `SpawnRatio`，缺省 1。 */
  spawnRatio?: number
  /** 两者都有的 `Velocity`，缺省 1。 */
  velocity?: number
}

export interface TriangleSpec {
  /** 创建顺序（官方抽随机数的顺序）。 */
  index: number
  /** 顶点的 x，层宽的比例（[0, 1)）。 */
  x: number
  /** 初始的顶边 y（单位，层顶为 0，向下为正）；可以略小于 0（官方允许三角形一开始露在上方）。 */
  y0: number
  /** v1：该三角形的 `scale`（已含 `TriangleScale`）；v2：`ScaleAdjust`。宽 = 100 × size。 */
  size: number
  /** 三角形的宽、高（单位）。 */
  width: number
  height: number
  /** v1 的 `ColourShade`（[0, 1)：0 = ColourDark，1 = ColourLight）；v2 没有，恒为 0。 */
  shade: number
  /** 上升速度（单位/秒）。 */
  speed: number
  /** 一圈的时长（秒）：(层高 + 三角形高) ÷ 速度。 */
  period: number
  /** 起点落在一圈里的时刻（秒）：(层高 − y0) ÷ 速度（`triangleTopAt` 的时钟零点）。 */
  phase: number
  /** 绘制顺序：0 在最下。v1 大的在下、小的在上（官方 `CompareTo` 按 scale 从大到小排，后画的在上）；v2 就是 index。 */
  z: number
}

/**
 * 285：时钟走到 `timeSec`（秒，0 = 布局那一刻）时三角形顶边的 y（单位，层顶为 0、向下为正）。
 * 一圈 = 从顶边在层高处（整个在底边之下）匀速升到顶边在 −三角形高处（整个越过顶边），`phase` 是 t = 0 时已经走过的时长，所以 t = 0 时顶边在 `y0`。
 */
export function triangleTopAt(t: TriangleSpec, layerHeight: number, timeSec: number): number {
  const into = (((timeSec + t.phase) % t.period) + t.period) % t.period
  return layerHeight - into * t.speed
}

/** 官方 `Triangles.Reset` / `TrianglesV2.addTriangles` 的数量。每一步按 C# float 运算的顺序舍入。 */
export function triangleCount(input: Pick<TrianglesLayoutInput, 'variant' | 'width' | 'height' | 'triangleScale' | 'spawnRatio'>): number {
  const spawnRatio = f(input.spawnRatio ?? 1)
  if (input.variant === 'v1') {
    const ts = f(input.triangleScale ?? 1)
    const raw = f(f(f(f(input.width * input.height) * V1_DENSITY) / f(ts * ts)) * spawnRatio)
    // `(int)Math.Min(max_triangles, raw)`：NaN / 负数在 C# 里的强转没有意义，这里压成 0。
    return Math.max(0, Math.trunc(Math.min(MAX_TRIANGLES, Number.isFinite(raw) ? raw : 0)))
  }
  const raw = f(f(input.width * V2_DENSITY) * spawnRatio)
  return Math.trunc(Math.min(MAX_TRIANGLES, Math.max(1, Number.isFinite(raw) ? raw : 1)))
}

/**
 * 初始布局：官方 `Reset()` 做完之后的那一刻，加上每个三角形的循环参数。
 * 随机数流是 `new Random(seed)`（`DotNetRandom`），每个三角形依次抽：u1、u2（`CreateTriangle` 的正态抽样）、y、x，v1 再抽一个 shade。
 * 下标 i 的三角形只取决于前 i 个的抽取，所以数量变大只会在末尾追加。
 */
export function layoutTriangles(input: TrianglesLayoutInput): TriangleSpec[] {
  const { variant, width, height } = input
  const velocity = input.velocity ?? 1
  const triangleScale = input.triangleScale ?? 1
  const scaleAdjust = input.scaleAdjust ?? 1
  const count = triangleCount(input)
  const rng = new DotNetRandom(input.seed ?? 0)
  /** 官方 `nextRandom()`：`(float)stableRandom.NextDouble()`。 */
  const next = (): number => f(rng.nextDouble())

  const list: TriangleSpec[] = []
  for (let index = 0; index < count; index++) {
    // CreateTriangle：u1、u2 ∈ (0, 1]；Box-Muller 取标准正态；均值 0.5、标准差 0.16，下限 0.1。
    const u1 = f(1 - next())
    const u2 = f(1 - next())
    const normal = f(Math.sqrt(-2 * Math.log(u1)) * Math.sin(2 * Math.PI * u2))
    const sample = f(MEAN + f(STD_DEV * normal))
    // v1 的样本是尺寸（乘 TriangleScale），v2 的样本是速度乘数。
    const scale = variant === 'v1' ? Math.max(f(triangleScale * sample), MIN_SCALE) : 0
    const speedMultiplier = variant === 'v2' ? Math.max(sample, MIN_SCALE) : 0

    const size = variant === 'v1' ? scale : scaleAdjust
    const triWidth = TRIANGLE_SIZE * size
    const triHeight = triWidth * EQUILATERAL_RATIO
    // getRandomPosition(randomY = true)：y 在 [−triHeight, 层高] 里均匀（官方 `Interpolation.ValueAt(r, -maxOffset, 1, 0, 1)`，y 是相对值）。
    const yRandom = next()
    const y0 = -triHeight + (height + triHeight) * yRandom
    const x = next()
    const shade = variant === 'v1' ? next() : 0

    // 速度：v1 = max(0.5, scale) × Velocity × 50 ÷ TriangleScale；v2 = max(0.5, 乘数) × Velocity × 50。
    const speed =
      variant === 'v1'
        ? (Math.max(MIN_SPEED_FACTOR, scale) * velocity * BASE_VELOCITY) / triangleScale
        : Math.max(MIN_SPEED_FACTOR, speedMultiplier) * velocity * BASE_VELOCITY

    list.push({
      index,
      x,
      y0,
      size,
      width: triWidth,
      height: triHeight,
      shade,
      speed,
      period: (height + triHeight) / speed,
      phase: (height - y0) / speed,
      z: index,
    })
  }

  if (variant === 'v1') {
    // 官方 `parts.Sort(Comparer.Default)`：按 scale 从大到小，先画大的，小的盖在上面。名次就是 z。
    const order = [...list].sort((a, b) => b.size - a.size || a.index - b.index)
    order.forEach((t, rank) => {
      list[t.index]!.z = rank
    })
  }
  return list
}

// 形状（234）：SVG 路径数据，坐标 = 三角形元素盒（宽 100 : 高 86.6）的百分比，配 `viewBox="0 0 100 100"`、`preserveAspectRatio="none"` 用。
// 43n 起是 `clip-path` 多边形，点与这里逐个相同；234 改成元素自己的内容：带 transform 动画的三角形各自成层，`clip-path` 让每层多一份蒙版
// 与一个 render pass（231 c-logotrace 的 GPU 进程读数），官方 `TrianglesV2` 也是一次画完、没有逐个蒙版（`OsuLogo.cs:193-202`）。

/** 一条闭合子路径。 */
function subpath(points: ReadonlyArray<readonly [number, number]>): string {
  return points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${Number(x.toFixed(3))} ${Number(y.toFixed(3))}`).join('') + 'Z'
}

const OUTER: ReadonlyArray<readonly [number, number]> = [
  [50, 0],
  [100, 100],
  [0, 100],
]

/** 填充三角形（v1）：顶点居中、底边铺满。官方 v1 把 `Thickness` 固定为 1（`fill = 1f`），即实心。 */
export function fillPath(): string {
  return subpath(OUTER)
}

/** 描边三角形的内三角相对外三角的缩放 k（以重心为中心）：k = 1 − 3 × Thickness，夹在 [0, 1]。推导见 `ringPath`。 */
export function ringInset(thickness: number): number {
  return Math.min(1, Math.max(0, 1 - 3 * thickness))
}

/**
 * 描边三角形（v2）：外三角与内三角两条子路径，配 `fill-rule: evenodd` 掏空。
 * 内三角是外三角以重心（= 内心，等边）为中心缩放 k；环宽（垂直于边）= 内切圆半径 × (1 − k)。
 * 本站把官方 `Thickness` 定义为「环宽 ÷ 三角形高」：内切圆半径恰是高的 1/3，所以 k = 1 − 3 × Thickness，
 * 0.02（官方默认）= 1.7 个单位，0.01（难度面板）= 0.87 个单位，是细线。
 * 依据与不确定：官方着色器 `TriangleBorder` 在 osu-resources（非 MIT，不读不抄），`Thickness` 的度量读不到；
 * 能读到的是 `TrianglesV2.cs:197` 的 `texelSize = 1.5f / triangleQuad.Height`，抗锯齿宽度以三角形的高为 1，这里的环宽取同一个量纲。
 */
export function ringPath(thickness: number): string {
  const k = ringInset(thickness)
  // 重心在盒高的 2/3 处（百分比）；缩放之后各点：顶 (50, 200/3 × (1 − k))，底边 y = 200/3 + 100/3 × k，x = 50 ± 50k。
  const apexY = (200 / 3) * (1 - k)
  const baseY = 200 / 3 + (100 / 3) * k
  return (
    subpath(OUTER) +
    subpath([
      [50, apexY],
      [50 + 50 * k, baseY],
      [50 - 50 * k, baseY],
    ])
  )
}
