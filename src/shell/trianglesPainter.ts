// 285：三角纹的绘制面。每个 `Triangles.svelte` 实例一个 `<canvas>`，全站共用一条逐帧循环把所有在画的实例画一遍。
// 官方 `TrianglesV2` / `Triangles` 是一个 drawable，`TrianglesDrawNode` 一次批量画完全部三角形（`osu.Game/Graphics/Backgrounds/TrianglesV2.cs`、
// `Triangles.cs`；logo 上的见 `OsuLogo.cs:193-202`），每帧只更新顶点。此前本仓是每个三角形一个元素一条 CSS 动画：选歌页难度面板里 37–128 个合成层
// （263，`close-2026-11-14/c-perf2.md`），logo 的 24 条动画每帧在主线程记样式失效（277，`c-perfdiag.md`）。
//
// 时钟：每个实例在自己的画布上挂一条**空关键帧**的 Web Animation（无限循环，`clock`），三角形的位置 = `triangleTopAt(…, clock.currentTime)`。
// 这样外面对「动画」的操作原样生效、不用另开接口：
//   - 选歌页挂起时暂停子树里在跑的动画（`SongSelect.svelte` 的 `pausedForDormant`），三角纹随之停住，不再重画；
//   - logo 的速度是改 `playbackRate`（`MenuLogo.svelte` 的 `setMotion()`），当前进度不跳；
//   - 空关键帧不改任何样式属性，不产生样式失效；无限循环的动画 `hoverWatch.ts` 不当作「在动的命中区域」。
//
// 颜色：调用方给的是 CSS 颜色（`var()`、`color-mix()`、`rgb(from currentColor …)` 都有），画布认不了 `var()`，所以把它写在层里两个 `display: none` 的
// 探针元素的 `color` 上，由浏览器解析（`currentColor` 取宿主的文字色，与原先写在三角形元素上同义），每帧在读取段（`shell/frameReads.ts`，本帧任何写入之前）
// 读计算值。星级色随星级刷新、按钮色随悬停过渡变，逐帧读才跟得上；样式是干净的时候读一个属性是微秒级。
//
// 只画看得见的：交叉观察（`IntersectionObserver`）说不在视口里（含 `display: none` 的祖先、被滚出列表）的不画；`visibility` 不是 `visible` 的不画；
// 时钟停着、尺寸与颜色都没变的不重画（画布留着上一帧）。

import { frameReads } from './frameReads.ts'
import { ringInset, triangleTopAt, type TriangleSpec } from './triangles.ts'

/** sRGB 0–1 的颜色与不透明度。 */
export type Rgba = readonly [number, number, number, number]

/**
 * 计算值里的颜色串 → sRGB 0–1。Chromium 的计算值有 `rgb(r, g, b)`、`rgba(r, g, b, a)`（0–255），以及 `color-mix()` / 相对颜色解析出来的
 * `color(srgb r g b / a)`、`color(srgb-linear …)`（0–1）。认不出的返回 null。
 * 各通道截到 0–1：相对颜色 `rgb(from … calc(r * 1.1) …)` 的计算值会留在色域外（如 `color(srgb 1.05 …)`），官方 `Lighten` / `Multiply`
 * 在取色时就 `Math.Min(1, …)` 截断（`osu.Framework/Extensions/Color4Extensions/Color4Extensions.cs`，43n 评级小牌），先截再插值。
 */
export function parseComputedColour(css: string): Rgba | null {
  const nums = css.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi)?.map(Number)
  if (!nums || nums.length < 3) return null
  const unit = (v: number): number => Math.min(1, Math.max(0, v))
  const alpha = unit(nums[3] ?? 1)
  if (css.startsWith('rgb')) return [unit(nums[0]! / 255), unit(nums[1]! / 255), unit(nums[2]! / 255), alpha]
  if (css.startsWith('color(srgb-linear')) {
    const encode = (v: number): number => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
    return [unit(encode(nums[0]!)), unit(encode(nums[1]!)), unit(encode(nums[2]!)), alpha]
  }
  if (css.startsWith('color(srgb')) return [unit(nums[0]!), unit(nums[1]!), unit(nums[2]!), alpha]
  return null
}

/** `color-mix(in srgb, b w, a)`：sRGB 里按预乘不透明度插值（CSS Color 5）。`w` 是 b 的份额。 */
export function mixSrgb(a: Rgba, b: Rgba, w: number): Rgba {
  const alpha = a[3] * (1 - w) + b[3] * w
  if (alpha <= 0) return [0, 0, 0, 0]
  const ch = (i: number): number => (a[i]! * a[3] * (1 - w) + b[i]! * b[3] * w) / alpha
  return [ch(0), ch(1), ch(2), alpha]
}

/**
 * 竖直渐变在 m 处的颜色（m = 1 在层顶，0 在层底）：上端色带 m 倍不透明度盖在下端色上（source-over）。
 * 与原先「下平面铺 bottom、上平面 top 带 1 → 0 的竖直蒙版」逐点相同（`Triangles.svelte` 头注释）；bottom 透明时就是 top 的不透明度乘 m。
 */
export function rampColourAt(top: Rgba, bottom: Rgba, m: number): Rgba {
  const ta = top[3] * m
  const alpha = ta + bottom[3] * (1 - ta)
  if (alpha <= 0) return [top[0], top[1], top[2], 0]
  const ch = (i: number): number => (top[i]! * ta + bottom[i]! * bottom[3] * (1 - ta)) / alpha
  return [ch(0), ch(1), ch(2), alpha]
}

function css(c: Rgba): string {
  return `rgba(${(c[0] * 255).toFixed(2)},${(c[1] * 255).toFixed(2)},${(c[2] * 255).toFixed(2)},${c[3].toFixed(4)})`
}

/** 渐变的取样数：两端之一不透明或全透明时两点就够（逐点线性），其余带不透明度的组合按 9 点折线逼近。 */
const RAMP_STOPS = 9

/** 一个实例此刻要画什么（`Triangles.svelte` 每帧给，读的是 `$derived`，不建新对象时也行）。 */
export interface TrianglesPaintConfig {
  readonly variant: 'v1' | 'v2'
  /** 层高（单位）。层的实际高 = height × 单位，所以一个单位的 px = 画布 CSS 高 ÷ height。 */
  readonly height: number
  readonly specs: readonly TriangleSpec[]
  /** v2 的环宽（`ringPath` 的 Thickness）。 */
  readonly thickness: number
  /** 画布比层左右各宽出多少单位（`ClampAxes = Y` 时让三角形伸出层的左右边；否则 0）。 */
  readonly padUnits: number
  /** v2：有竖直渐变（给了 bottom）。 */
  readonly ramp: boolean
}

export interface TrianglesPainter {
  /** 本实例的时钟（空关键帧的 Web Animation）。 */
  readonly clock: Animation
  /** 测试读数：最近一次画的时刻（ms，时钟时间）、画过几帧、解析出来的两种颜色。 */
  debug(): { timeMs: number; frames: number; colours: readonly (Rgba | null)[]; unitPx: number; cssWidth: number; cssHeight: number }
  dispose(): void
}

interface Instance {
  readonly canvas: HTMLCanvasElement
  readonly ctx: CanvasRenderingContext2D | null
  readonly clock: Animation
  readonly config: () => TrianglesPaintConfig
  readonly canvasStyle: CSSStyleDeclaration
  readonly probeStyles: readonly CSSStyleDeclaration[]
  /** 交叉观察的结论（初值按看得见算，第一次回调很快就到）。 */
  intersecting: boolean
  /** 本帧读取段读到的：`visibility` 是 visible、两个探针的颜色串。 */
  shown: boolean
  colourText: string[]
  colours: (Rgba | null)[]
  /** 画布的 CSS 尺寸与设备像素尺寸（`ResizeObserver`）。 */
  cssWidth: number
  cssHeight: number
  pxWidth: number
  pxHeight: number
  /** 上一次画的时钟时刻、配置、颜色；都没变且时钟停着就不重画。 */
  drawnAt: number
  drawnConfig: TrianglesPaintConfig | null
  dirty: boolean
  /** 上一次画的是空白（看不见）。 */
  blank: boolean
  frames: number
  /** 按颜色与尺寸缓存的填充样式：v2 一个（纯色或渐变），v1 每个三角形一个。 */
  fills: (string | CanvasGradient)[]
  fillsKey: string
  fillsConfig: TrianglesPaintConfig | null
}

const instances = new Set<Instance>()
const byCanvas = new Map<Element, Instance>()
let raf = 0
let removeReader: (() => void) | null = null
let resizeObserver: ResizeObserver | null = null
let intersectionObserver: IntersectionObserver | null = null

function observers(): { resize: ResizeObserver | null; intersection: IntersectionObserver | null } {
  if (!resizeObserver && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const inst = byCanvas.get(entry.target)
        if (!inst) continue
        const box = entry.contentBoxSize?.[0]
        inst.cssWidth = box ? box.inlineSize : entry.contentRect.width
        inst.cssHeight = box ? box.blockSize : entry.contentRect.height
        const device = entry.devicePixelContentBoxSize?.[0]
        const dpr = globalThis.devicePixelRatio || 1
        const w = Math.max(0, Math.round(device ? device.inlineSize : inst.cssWidth * dpr))
        const h = Math.max(0, Math.round(device ? device.blockSize : inst.cssHeight * dpr))
        if (w !== inst.pxWidth || h !== inst.pxHeight) {
          inst.pxWidth = w
          inst.pxHeight = h
          inst.canvas.width = w
          inst.canvas.height = h
        }
        inst.dirty = true
        inst.fillsKey = ''
      }
    })
  }
  if (!intersectionObserver && typeof IntersectionObserver !== 'undefined') {
    intersectionObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const inst = byCanvas.get(entry.target)
        if (!inst) continue
        if (entry.isIntersecting && !inst.intersecting) inst.dirty = true
        inst.intersecting = entry.isIntersecting
      }
    })
  }
  return { resize: resizeObserver, intersection: intersectionObserver }
}

/** 这一帧要不要碰它：看得见、尺寸有了，且时钟在走或有别的东西变了。 */
function wantsFrame(inst: Instance): boolean {
  if (!inst.intersecting || inst.pxWidth === 0 || inst.pxHeight === 0) return false
  return inst.dirty || Number(inst.clock.currentTime ?? 0) !== inst.drawnAt || inst.drawnConfig !== inst.config()
}

/** 读取段：只读计算样式，不写 DOM。 */
function readAll(): void {
  for (const inst of instances) {
    if (!wantsFrame(inst)) continue
    inst.shown = inst.canvasStyle.visibility === 'visible'
    for (let i = 0; i < inst.probeStyles.length; i++) {
      const text = inst.probeStyles[i]!.color
      if (text !== inst.colourText[i]) {
        inst.colourText[i] = text
        inst.colours[i] = parseComputedColour(text)
        inst.dirty = true
      }
    }
  }
}

function fillsFor(inst: Instance, cfg: TrianglesPaintConfig): (string | CanvasGradient)[] {
  const key = `${inst.colourText.join('|')}|${inst.cssHeight}|${cfg.ramp}|${cfg.variant === 'v1' ? cfg.specs.length : 0}`
  if (key === inst.fillsKey && cfg === inst.fillsConfig) return inst.fills
  const [a, b] = inst.colours
  const fills: (string | CanvasGradient)[] = []
  if (cfg.variant === 'v1') {
    // 每个三角形的颜色在 ColourDark（a）与 ColourLight（b）之间按 shade 取（官方 `Interpolation.ValueAt(shade, ColourDark, ColourLight)`；原先是 `color-mix(in srgb, light s%, dark)`）。
    const dark = a ?? [0, 0, 0, 1]
    const light = b ?? [1, 1, 1, 1]
    for (const t of cfg.specs) fills[t.index] = css(mixSrgb(dark, light, t.shade))
  } else if (cfg.ramp && inst.ctx) {
    const top = a ?? [1, 1, 1, 1]
    const bottom = b ?? [0, 0, 0, 0]
    const g = inst.ctx.createLinearGradient(0, 0, 0, inst.cssHeight)
    const twoPoint = bottom[3] === 0 || (bottom[3] === 1 && top[3] === 1)
    const stops = twoPoint ? 2 : RAMP_STOPS
    for (let i = 0; i < stops; i++) {
      const offset = i / (stops - 1)
      // bottom 全透明时末端取 top 的颜色、不透明度 0（与蒙版把 top 压到 0 同义），免得中段被插成发灰的黑。
      const c = bottom[3] === 0 ? ([top[0], top[1], top[2], top[3] * (1 - offset)] as Rgba) : rampColourAt(top, bottom, 1 - offset)
      g.addColorStop(offset, css(c))
    }
    fills.push(g)
  } else {
    fills.push(css(a ?? [1, 1, 1, 1]))
  }
  inst.fills = fills
  inst.fillsKey = key
  inst.fillsConfig = cfg
  return fills
}

function paint(inst: Instance): void {
  const ctx = inst.ctx
  if (!ctx) return
  const cfg = inst.config()
  const timeMs = Number(inst.clock.currentTime ?? 0)
  if (!inst.dirty && inst.drawnConfig === cfg && inst.drawnAt === timeMs) return
  const blank = !inst.shown || !(cfg.height > 0) || inst.cssHeight <= 0
  // 看不见（`visibility: hidden`，如没有持有者的共享 logo）：清一次，之后不再每帧清。
  if (blank && inst.blank && !inst.dirty) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, inst.pxWidth, inst.pxHeight)
  inst.drawnAt = timeMs
  inst.drawnConfig = cfg
  inst.dirty = false
  inst.blank = blank
  inst.frames++
  if (blank) return
  const fills = fillsFor(inst, cfg)
  ctx.setTransform(inst.pxWidth / inst.cssWidth, 0, 0, inst.pxHeight / inst.cssHeight, 0, 0)
  const unitPx = inst.cssHeight / cfg.height
  const pad = cfg.padUnits * unitPx
  const layerWidth = inst.cssWidth - 2 * pad
  const ring = cfg.variant === 'v2'
  const k = ring ? ringInset(cfg.thickness) : 1
  const timeSec = timeMs / 1000
  for (const t of order(cfg)) {
    const h = t.height * unitPx
    const top = triangleTopAt(t, cfg.height, timeSec) * unitPx
    if (top >= inst.cssHeight || top + h <= 0) continue
    const w = t.width * unitPx
    const cx = pad + t.x * layerWidth
    ctx.beginPath()
    ctx.moveTo(cx, top)
    ctx.lineTo(cx + w / 2, top + h)
    ctx.lineTo(cx - w / 2, top + h)
    ctx.closePath()
    if (ring) {
      // 内三角：外三角以重心为中心缩放 k（`ringPath` 的同一组点，盒高的百分比换成 px）。
      const apexY = top + h * (2 / 3) * (1 - k)
      const baseY = top + h * (2 / 3 + k / 3)
      ctx.moveTo(cx, apexY)
      ctx.lineTo(cx + (w / 2) * k, baseY)
      ctx.lineTo(cx - (w / 2) * k, baseY)
      ctx.closePath()
    }
    ctx.fillStyle = cfg.variant === 'v1' ? fills[t.index]! : fills[0]!
    ctx.fill('evenodd')
  }
}

/** 绘制顺序（z 从小到大）；v2 的 z 就是 index。按配置缓存。 */
const orderCache = new WeakMap<TrianglesPaintConfig, readonly TriangleSpec[]>()
function order(cfg: TrianglesPaintConfig): readonly TriangleSpec[] {
  let list = orderCache.get(cfg)
  if (!list) {
    list = cfg.variant === 'v1' ? [...cfg.specs].sort((a, b) => a.z - b.z) : cfg.specs
    orderCache.set(cfg, list)
  }
  return list
}

function frame(): void {
  raf = requestAnimationFrame(frame)
  // 读取段没在跑（单测、未经 `main.ts` 启动）：当场读，与读取段读到的一样。
  if (!frameReads.running()) readAll()
  for (const inst of instances) if (wantsFrame(inst)) paint(inst)
}

/**
 * 登记一个画布。`probes` 是两个探针元素（颜色写在它们的 `color` 上：v2 = top、bottom；v1 = ColourDark、ColourLight）。
 * `config` 每帧调，返回同一个对象表示没变。
 */
export function attachTrianglesPainter(canvas: HTMLCanvasElement, probes: readonly HTMLElement[], config: () => TrianglesPaintConfig): TrianglesPainter {
  // 空关键帧、1 s 一圈无限循环：只当时钟用（见文件头）。
  const clock = canvas.animate([], { duration: 1000, iterations: Infinity })
  const inst: Instance = {
    canvas,
    ctx: canvas.getContext('2d'),
    clock,
    config,
    canvasStyle: getComputedStyle(canvas),
    probeStyles: probes.map((p) => getComputedStyle(p)),
    intersecting: true,
    shown: true,
    colourText: probes.map(() => ''),
    colours: probes.map(() => null),
    cssWidth: 0,
    cssHeight: 0,
    pxWidth: 0,
    pxHeight: 0,
    drawnAt: Number.NaN,
    drawnConfig: null,
    dirty: true,
    blank: false,
    frames: 0,
    fills: [],
    fillsKey: '',
    fillsConfig: null,
  }
  instances.add(inst)
  byCanvas.set(canvas, inst)
  const { resize, intersection } = observers()
  try {
    resize?.observe(canvas, { box: 'device-pixel-content-box' })
  } catch {
    resize?.observe(canvas)
  }
  intersection?.observe(canvas)
  if (!removeReader) removeReader = frameReads.add(readAll)
  if (raf === 0) raf = requestAnimationFrame(frame)
  return {
    clock,
    debug: () => ({
      timeMs: inst.drawnAt,
      frames: inst.frames,
      colours: inst.colours,
      unitPx: inst.cssHeight / (config().height || 1),
      cssWidth: inst.cssWidth,
      cssHeight: inst.cssHeight,
    }),
    dispose() {
      clock.cancel()
      resize?.unobserve(canvas)
      intersection?.unobserve(canvas)
      instances.delete(inst)
      byCanvas.delete(canvas)
      if (instances.size === 0) {
        cancelAnimationFrame(raf)
        raf = 0
        removeReader?.()
        removeReader = null
      }
    },
  }
}
