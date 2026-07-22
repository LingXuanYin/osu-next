// DOM/CSS 驱动的故事板渲染器 —— 把 ./model.ts 的 Storyboard AST 挂到一个宿主元素上，逐帧
// (update) 按当前播放时间求值每个 sprite 的命令时间线并只改样式(transform/opacity/visibility/
// mix-blend-mode/tint)。不引入第二个 WebGL 上下文：本屏所有非 playfield 视觉(backdrop、
// flashlight、HUD、HitErrorBar)本就是 DOM/CSS + `playbackTimeMs` 驱动，故事板走同一模式(见集成
// 说明)。时间源是 GameplayScreen 每帧传入的同一个 AudioClock 时间(与判定同钟)，因此本渲染器容忍
// 非单调时间(seek/restart)——所有求值都是时间 t 的纯函数，缓存只用来省 DOM 写。
//
// 官方对照(raw.githubusercontent.com/ppy/osu[-framework]/master):
//   - 坐标/缩放:  Storyboards/Drawables/DrawableStoryboard.cs —— 画布 640×480，
//                 `DrawScale = Parent.DrawHeight / 480`，Anchor/Origin=Centre(整体按高缩放、居中)。
//   - 缩放/翻转:  Drawables/DrawableStoryboardSprite.cs —— 最终缩放 =
//                 (FlipH?-X:X, FlipV?-Y:Y) * VectorScale；S 命令写 base 缩放(两轴相等)，V 写 VectorScale。
//   - 初值语义:   StoryboardSprite.cs `ApplyTransforms` —— 每个属性最早(按 StartTime)的命令
//                 `ApplyInitialValue`，即“首命令开始前保持其 startValue”；无该类命令时才用默认/InitialPosition。
//   - 生命周期:   同上 `EarliestTransformTime`/`EndTime` —— [最早命令开始, 最晚命令结束]。
//   - 循环展开:   Commands/StoryboardLoopingGroup.cs —— 命令 `.Loop(groupDuration-cmdDuration, iterations)`，
//                 即每条命令以 groupDuration(=组内 maxEnd-minStart) 为周期重复 iterations 次。
//   - 动画帧:     Drawables/DrawableStoryboardAnimation.cs —— 帧文件名 `path.Replace(".", i + ".")`，
//                 播放位置相对 EarliestTransformTime，LoopForever 取模、LoopOnce 钳到末帧。
//   - 缓动:       osu-framework Graphics/Transforms/DefaultEasingFunction.cs(公式逐条搬运)。

import {
  STORYBOARD_WIDTH,
  STORYBOARD_HEIGHT,
  StoryboardLayer,
  AnimationLoopType,
} from './model'
import type {
  Storyboard,
  StoryboardElement,
  Command,
  Colour,
  StoryboardOrigin,
} from './model'

// ---------------------------------------------------------------------------------------------
// 缓动 —— osu-framework DefaultEasingFunction.ApplyEasing 的逐条移植。`easing` 是 model.Easing
// 的原始枚举下标(见 osu-framework Graphics/Easing.cs)，`t` 已被调用方钳在 [0,1]。未列出的编号
// (>35 等)落到 default=线性。
// ---------------------------------------------------------------------------------------------

const ELASTIC_CONST = (2 * Math.PI) / 0.3
const ELASTIC_CONST2 = 0.3 / 4
const BACK_CONST = 1.70158
const BACK_CONST2 = BACK_CONST * 1.525
const BOUNCE_CONST = 1 / 2.75
const EXPO_OFFSET = 2 ** -10
const ELASTIC_OFFSET_FULL = 2 ** -11
const ELASTIC_OFFSET_HALF = 2 ** -10 * Math.sin((0.5 - ELASTIC_CONST2) * ELASTIC_CONST)
const ELASTIC_OFFSET_QUARTER = 2 ** -10 * Math.sin((0.25 - ELASTIC_CONST2) * ELASTIC_CONST)
const IN_OUT_ELASTIC_OFFSET = 2 ** -10 * Math.sin((1 - ELASTIC_CONST2 * 1.5) * (ELASTIC_CONST / 1.5))

/** DefaultEasingFunction 的 OutBounce 分支(InBounce/InOutBounce 复用它)。 */
function outBounce(t: number): number {
  if (t < BOUNCE_CONST) return 7.5625 * t * t
  if (t < 2 * BOUNCE_CONST) {
    t -= 1.5 * BOUNCE_CONST
    return 7.5625 * t * t + 0.75
  }
  if (t < 2.5 * BOUNCE_CONST) {
    t -= 2.25 * BOUNCE_CONST
    return 7.5625 * t * t + 0.9375
  }
  t -= 2.625 * BOUNCE_CONST
  return 7.5625 * t * t + 0.984375
}

/** 官方缓动编号 → 缓动函数([0,1]→值，超出 [0,1] 由 Back/Elastic/Bounce 自身允许)。 */
export function applyEasing(easing: number, time: number): number {
  switch (easing) {
    case 1: // Out
    case 4: // OutQuad
      return time * (2 - time)
    case 2: // In
    case 3: // InQuad
      return time * time
    case 5: // InOutQuad
      return time < 0.5 ? time * time * 2 : 1 - 2 * (time - 1) * (time - 1)
    case 6: // InCubic
      return time * time * time
    case 7: // OutCubic
      return (time - 1) ** 3 + 1
    case 8: // InOutCubic
      return time < 0.5 ? time * time * time * 4 : (time - 1) ** 3 * 4 + 1
    case 9: // InQuart
      return time ** 4
    case 10: // OutQuart
      return 1 - (time - 1) ** 4
    case 11: // InOutQuart
      return time < 0.5 ? time ** 4 * 8 : (time - 1) ** 4 * -8 + 1
    case 12: // InQuint
      return time ** 5
    case 13: // OutQuint
      return (time - 1) ** 5 + 1
    case 14: // InOutQuint
      return time < 0.5 ? time ** 5 * 16 : (time - 1) ** 5 * 16 + 1
    case 15: // InSine
      return 1 - Math.cos(time * Math.PI * 0.5)
    case 16: // OutSine
      return Math.sin(time * Math.PI * 0.5)
    case 17: // InOutSine
      return 0.5 - 0.5 * Math.cos(Math.PI * time)
    case 18: // InExpo
      return 2 ** (10 * (time - 1)) + EXPO_OFFSET * (time - 1)
    case 19: // OutExpo
      return -(2 ** (-10 * time)) + 1 + EXPO_OFFSET * time
    case 20: // InOutExpo
      return time < 0.5
        ? 0.5 * (2 ** (20 * time - 10) + EXPO_OFFSET * (2 * time - 1))
        : 1 - 0.5 * (2 ** (-20 * time + 10) + EXPO_OFFSET * (-2 * time + 1))
    case 21: // InCirc
      return 1 - Math.sqrt(1 - time * time)
    case 22: // OutCirc
      return Math.sqrt(1 - (time - 1) * (time - 1))
    case 23: // InOutCirc
      return (time *= 2) < 1
        ? 0.5 - 0.5 * Math.sqrt(1 - time * time)
        : 0.5 * Math.sqrt(1 - (time -= 2) * time) + 0.5
    case 24: // InElastic
      return (
        -(2 ** (-10 + 10 * time)) * Math.sin((1 - ELASTIC_CONST2 - time) * ELASTIC_CONST) +
        ELASTIC_OFFSET_FULL * (1 - time)
      )
    case 25: // OutElastic
      return (
        2 ** (-10 * time) * Math.sin((time - ELASTIC_CONST2) * ELASTIC_CONST) +
        1 -
        ELASTIC_OFFSET_FULL * time
      )
    case 26: // OutElasticHalf
      return (
        2 ** (-10 * time) * Math.sin((0.5 * time - ELASTIC_CONST2) * ELASTIC_CONST) +
        1 -
        ELASTIC_OFFSET_HALF * time
      )
    case 27: // OutElasticQuarter
      return (
        2 ** (-10 * time) * Math.sin((0.25 * time - ELASTIC_CONST2) * ELASTIC_CONST) +
        1 -
        ELASTIC_OFFSET_QUARTER * time
      )
    case 28: // InOutElastic
      if ((time *= 2) < 1) {
        return (
          -0.5 *
          (2 ** (-10 + 10 * time) * Math.sin((1 - ELASTIC_CONST2 * 1.5 - time) * (ELASTIC_CONST / 1.5)) -
            IN_OUT_ELASTIC_OFFSET * (1 - time))
        )
      }
      return (
        0.5 *
          (2 ** (-10 * (time -= 1)) * Math.sin((time - ELASTIC_CONST2 * 1.5) * (ELASTIC_CONST / 1.5)) -
            IN_OUT_ELASTIC_OFFSET * time) +
        1
      )
    case 29: // InBack
      return time * time * ((BACK_CONST + 1) * time - BACK_CONST)
    case 30: // OutBack
      return (time - 1) * (time - 1) * ((BACK_CONST + 1) * (time - 1) + BACK_CONST) + 1
    case 31: // InOutBack
      return (time *= 2) < 1
        ? 0.5 * time * time * ((BACK_CONST2 + 1) * time - BACK_CONST2)
        : 0.5 * ((time -= 2) * time * ((BACK_CONST2 + 1) * time + BACK_CONST2) + 2)
    case 32: // InBounce
      return 1 - outBounce(1 - time)
    case 33: // OutBounce
      return outBounce(time)
    case 34: // InOutBounce
      return time < 0.5 ? 0.5 - 0.5 * outBounce(1 - time * 2) : outBounce((time - 0.5) * 2) * 0.5 + 0.5
    case 35: // OutPow10
      return (time - 1) * time ** 10 + 1
    default: // 0 None / 未知 → 线性
      return time
  }
}

// ---------------------------------------------------------------------------------------------
// 命令时间线 —— 把每个 sprite 的命令(含 loop 展开)按属性拆成标量/颜色/参数时间线，逐帧求值。
// ---------------------------------------------------------------------------------------------

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

interface ScalarKey {
  easing: number
  startTime: number
  endTime: number
  startValue: number
  endValue: number
}

interface ColourKey {
  easing: number
  startTime: number
  endTime: number
  startValue: Colour
  endValue: Colour
}

interface ParamKey {
  startTime: number
  endTime: number
  startValue: boolean
  endValue: boolean
}

/**
 * 求标量属性在时间 t 的值。语义对齐 osu 的 `ApplyTransforms`:
 *   - 无命令 → 默认值 `def`；
 *   - t 在首命令开始前 → 首命令的 startValue(= ApplyInitialValue)；
 *   - 落在某命令区间内 → 按 easing 插值；命令间的空档保持上一条 endValue；
 *   - 重叠命令“后开始者胜”(按 startTime 升序扫描、不提前 break)。
 * keys 必须已按 startTime 升序。
 */
function evalScalar(keys: ScalarKey[], t: number, def: number): number {
  if (keys.length === 0) return def
  let value = keys[0].startValue
  for (const k of keys) {
    if (t < k.startTime) break // 后续命令开始更晚，无需再看
    if (t >= k.endTime) {
      value = k.endValue
      continue
    }
    const dur = k.endTime - k.startTime
    const p = dur > 0 ? clamp01((t - k.startTime) / dur) : 1
    value = k.startValue + (k.endValue - k.startValue) * applyEasing(k.easing, p)
  }
  return value
}

/** 颜色版 evalScalar；无命令返回 null(= 白色/不着色)。 */
function evalColour(keys: ColourKey[], t: number): Colour | null {
  if (keys.length === 0) return null
  let value = keys[0].startValue
  for (const k of keys) {
    if (t < k.startTime) break
    if (t >= k.endTime) {
      value = k.endValue
      continue
    }
    const dur = k.endTime - k.startTime
    const p = dur > 0 ? clamp01((t - k.startTime) / dur) : 1
    const e = applyEasing(k.easing, p)
    value = {
      r: k.startValue.r + (k.endValue.r - k.startValue.r) * e,
      g: k.startValue.g + (k.endValue.g - k.startValue.g) * e,
      b: k.startValue.b + (k.endValue.b - k.startValue.b) * e,
    }
  }
  return value
}

/** 离散参数(additive/flipH/flipV)在时间 t 是否生效。区间内为 startValue(=true)，区间后回到
 *  endValue(瞬时命令为 true 表示永久，否则 false)。 */
function evalParam(keys: ParamKey[], t: number): boolean {
  let active = false
  for (const k of keys) {
    if (t < k.startTime) break
    active = t >= k.endTime ? k.endValue : k.startValue
  }
  return active
}

// ---------------------------------------------------------------------------------------------
// origin(9 锚点) → transform-origin 的分数((0,0)=左上 …(1,1)=右下)。也用作 sprite 位置
// (px,py) 对齐到图片上哪一点。
// ---------------------------------------------------------------------------------------------

const ORIGIN_ANCHOR: Record<StoryboardOrigin, { x: number; y: number }> = {
  TopLeft: { x: 0, y: 0 },
  TopCentre: { x: 0.5, y: 0 },
  TopRight: { x: 1, y: 0 },
  CentreLeft: { x: 0, y: 0.5 },
  Centre: { x: 0.5, y: 0.5 },
  CentreRight: { x: 1, y: 0.5 },
  BottomLeft: { x: 0, y: 1 },
  BottomCentre: { x: 0.5, y: 1 },
  BottomRight: { x: 1, y: 1 },
}

// 正常游玩(非 fail)时可见的层：Background(0)/Pass(2)/Foreground(3)/Overlay(4)。Fail(1) 只在失败态
// 显示、Video(5) 由独立 <video> 组件承载 —— 二者都跳过(见文件尾“未覆盖项”注释)。
const VISIBLE_LAYERS = new Set<StoryboardLayer>([
  StoryboardLayer.Background,
  StoryboardLayer.Pass,
  StoryboardLayer.Foreground,
  StoryboardLayer.Overlay,
])

// ---------------------------------------------------------------------------------------------
// 每个 sprite 预创建的渲染态
// ---------------------------------------------------------------------------------------------

interface Prepared {
  /** 承接 transform/opacity/visibility/mix-blend-mode 的元素：无 C 命令时就是 img 本身，有 C 命令
   *  时是包住 img 的 wrapper(见 tint)。 */
  el: HTMLElement
  img: HTMLImageElement
  /** 仅当 sprite 含 colour(C) 命令时存在：叠在 img 上、`mix-blend-mode:multiply` 并被 img 形状 mask
   *  的着色层，逐帧改 backgroundColor 实现 texel×colour 的乘法着色。 */
  tint: HTMLDivElement | null
  originX: number
  originY: number
  /** transform 尾部固定项 `translate(-originX%,-originY%)`，把锚点对到 (px,py)。预算一次省字符串拼接。 */
  originTail: string
  initX: number
  initY: number

  alpha: ScalarKey[]
  scale: ScalarKey[]
  rotate: ScalarKey[]
  x: ScalarKey[]
  y: ScalarKey[]
  vsx: ScalarKey[]
  vsy: ScalarKey[]
  colour: ColourKey[]
  additive: ParamKey[]
  flipH: ParamKey[]
  flipV: ParamKey[]

  /** 生命周期 [最早命令开始, 最晚命令结束](含 loop 展开)。窗外不挂 DOM。 */
  startTime: number
  endTime: number

  /** 动画帧 blobURL(按帧序)；静态 sprite 为 null。 */
  frameUrls: (string | null)[] | null
  frameCount: number
  frameDelay: number
  loopForever: boolean

  mounted: boolean
  // —— 上帧样式缓存，避免重复写 DOM ——
  lastTransform: string
  lastOpacity: string
  lastVisibility: string
  lastBlend: string
  lastTint: string
  lastFrame: number
}

export interface StoryboardRendererOptions {
  /** 宿主元素；渲染器会在其中创建自己的容器 div 并只操作该容器，dispose 时移除。 */
  root: HTMLElement
  storyboard: Storyboard
  /** 把 sprite 引用的(已 CleanFilename 的)图片名解析成可用 URL(通常是归档里取字节后的 blobURL)；
   *  找不到返回 null。渲染器会缓存结果(每个唯一文件名只调一次)，且不负责 revoke(归属调用方)。 */
  resolveUrl: (filename: string) => string | null
  /** 是否宽屏故事板([General] WidescreenStoryboard)。默认 true(现代谱面基本都开)。仅影响非宽屏时
   *  是否把两侧裁到中央 4:3 区域；坐标映射本身与该标志无关(始终按高缩放、居中于 x=320)。 */
  widescreen?: boolean
}

/**
 * DOM/CSS 故事板渲染器。
 *
 * 用法:
 * ```ts
 * const r = new StoryboardRenderer({ root, storyboard, resolveUrl })
 * // 每帧(与 GameplayScreen 判定同钟):
 * r.update(playbackTimeMs)
 * // 卸载:
 * r.dispose()
 * ```
 *
 * 坐标映射(对齐 DrawableStoryboard):
 *   scale = root高 / 480；(cx,cy) = root 中心；
 *   px = cx + (x - 320) * scale，py = cy + (y - 240) * scale。
 * 即 480 故事板单位铺满 root 高度、整体水平居中于故事板 x=320，宽屏内容自然溢出到两侧(由容器
 * overflow 裁剪)。图片按其原始像素当作故事板单位(1:1)，再由 transform 里的 scale 乘上全局 scale。
 */
export class StoryboardRenderer {
  private readonly root: HTMLElement
  private readonly resolveUrl: (filename: string) => string | null
  private readonly widescreen: boolean
  private readonly container: HTMLDivElement
  private readonly resizeObserver: ResizeObserver
  private readonly urlCache = new Map<string, string | null>()
  private prepared: Prepared[] = []
  private viewWidth = 0
  private viewHeight = 0

  constructor(options: StoryboardRendererOptions) {
    this.root = options.root
    this.resolveUrl = options.resolveUrl
    this.widescreen = options.widescreen ?? true

    this.container = document.createElement('div')
    // 铺满 root、裁掉溢出、事件穿透。z-index 靠每个元素自身(见 prepare 里的 zIndex)。
    const cs = this.container.style
    cs.position = 'absolute'
    cs.left = '0'
    cs.top = '0'
    cs.right = '0'
    cs.bottom = '0'
    cs.overflow = 'hidden'
    cs.pointerEvents = 'none'
    this.root.appendChild(this.container)

    this.viewWidth = this.root.clientWidth
    this.viewHeight = this.root.clientHeight

    this.resizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) {
        this.viewWidth = rect.width
        this.viewHeight = rect.height
      } else {
        this.viewWidth = this.root.clientWidth
        this.viewHeight = this.root.clientHeight
      }
      this.applyClip()
    })
    this.resizeObserver.observe(this.root)

    this.prepare(options.storyboard)
    this.applyClip()
  }

  /** 非宽屏故事板：把容器裁到中央 4:3(640 宽)区域，屏蔽宽屏溢出。宽屏则不裁。 */
  private applyClip(): void {
    if (this.widescreen) {
      this.container.style.clipPath = ''
      return
    }
    const scale = this.viewHeight / STORYBOARD_HEIGHT
    const halfW = (STORYBOARD_WIDTH / 2) * scale
    const cx = this.viewWidth / 2
    const left = Math.max(0, cx - halfW)
    const right = Math.max(0, this.viewWidth - (cx + halfW))
    this.container.style.clipPath = `inset(0 ${right.toFixed(1)}px 0 ${left.toFixed(1)}px)`
  }

  private resolve(filename: string): string | null {
    const cached = this.urlCache.get(filename)
    if (cached !== undefined) return cached
    let url: string | null = null
    try {
      url = this.resolveUrl(filename)
    } catch {
      url = null
    }
    this.urlCache.set(filename, url)
    return url
  }

  private prepare(storyboard: Storyboard): void {
    // 按 (layer, 插入序) 排序决定 z 叠放；用 z-index 而非 DOM 顺序，这样可自由挂/卸活跃元素而不乱序。
    const ordered = storyboard.elements
      .map((element, index) => ({ element, index }))
      .filter((e) => VISIBLE_LAYERS.has(e.element.layer))
      .sort((a, b) => a.element.layer - b.element.layer || a.index - b.index)

    ordered.forEach((entry, zIndex) => {
      const p = this.prepareElement(entry.element, zIndex)
      if (p) this.prepared.push(p)
    })
  }

  private prepareElement(element: StoryboardElement, zIndex: number): Prepared | null {
    const alpha: ScalarKey[] = []
    const scale: ScalarKey[] = []
    const rotate: ScalarKey[] = []
    const x: ScalarKey[] = []
    const y: ScalarKey[] = []
    const vsx: ScalarKey[] = []
    const vsy: ScalarKey[] = []
    const colour: ColourKey[] = []
    const additive: ParamKey[] = []
    const flipH: ParamKey[] = []
    const flipV: ParamKey[] = []

    let startTime = Infinity
    let endTime = -Infinity

    const push = (cmd: Command) => {
      if (cmd.startTime < startTime) startTime = cmd.startTime
      if (cmd.endTime > endTime) endTime = cmd.endTime
      const base = { easing: cmd.easing, startTime: cmd.startTime, endTime: cmd.endTime }
      switch (cmd.type) {
        case 'fade':
          alpha.push({ ...base, startValue: cmd.startValue, endValue: cmd.endValue })
          break
        case 'scale':
          scale.push({ ...base, startValue: cmd.startValue, endValue: cmd.endValue })
          break
        case 'rotate':
          rotate.push({ ...base, startValue: cmd.startValue, endValue: cmd.endValue })
          break
        case 'moveX':
          x.push({ ...base, startValue: cmd.startValue, endValue: cmd.endValue })
          break
        case 'moveY':
          y.push({ ...base, startValue: cmd.startValue, endValue: cmd.endValue })
          break
        case 'move':
          // M 在 osu 里等价于分别作用于 X/Y —— 与 MX/MY 合流到同一条 x/y 时间线。
          x.push({ ...base, startValue: cmd.startValue.x, endValue: cmd.endValue.x })
          y.push({ ...base, startValue: cmd.startValue.y, endValue: cmd.endValue.y })
          break
        case 'vectorScale':
          vsx.push({ ...base, startValue: cmd.startValue.x, endValue: cmd.endValue.x })
          vsy.push({ ...base, startValue: cmd.startValue.y, endValue: cmd.endValue.y })
          break
        case 'colour':
          colour.push({ ...base, startValue: cmd.startValue, endValue: cmd.endValue })
          break
        case 'param': {
          const key: ParamKey = {
            startTime: cmd.startTime,
            endTime: cmd.endTime,
            startValue: cmd.startValue,
            endValue: cmd.endValue,
          }
          if (cmd.param === 'additive') additive.push(key)
          else if (cmd.param === 'flipH') flipH.push(key)
          else flipV.push(key)
          break
        }
      }
    }

    // 根命令 + 展开后的 loop 命令(见 collectLoopCommands)。触发器(T)不求值 —— 其激活依赖本层看不到的
    // gameplay 事件，故整体跳过(见文件尾“未覆盖项”)。
    for (const cmd of element.commands) push(cmd)
    for (const cmd of collectLoopCommands(element)) push(cmd)

    // 无任何命令 = 无生命周期，osu 里不显示 —— 跳过，不建 DOM。
    if (startTime === Infinity) return null

    // 时间线按 startTime 升序，供 evalScalar 顺序扫描。
    const byStart = (a: { startTime: number }, b: { startTime: number }) => a.startTime - b.startTime
    alpha.sort(byStart)
    scale.sort(byStart)
    rotate.sort(byStart)
    x.sort(byStart)
    y.sort(byStart)
    vsx.sort(byStart)
    vsy.sort(byStart)
    colour.sort(byStart)
    additive.sort(byStart)
    flipH.sort(byStart)
    flipV.sort(byStart)

    // 解析图片/帧 URL。缺图直接跳过(无可显示内容)。
    let frameUrls: (string | null)[] | null = null
    let firstUrl: string | null
    if (element.kind === 'animation') {
      frameUrls = []
      for (let i = 0; i < element.frameCount; i++) {
        frameUrls.push(this.resolve(framePath(element.path, i)))
      }
      firstUrl = frameUrls[0] ?? null
    } else {
      firstUrl = this.resolve(element.path)
    }
    if (!firstUrl) return null

    // —— DOM —— 静态 sprite 直接一个 <img>；含 C 命令的用 wrapper 包 img + tint 叠色层。
    const img = document.createElement('img')
    img.decoding = 'async'
    img.draggable = false
    img.alt = ''
    img.style.display = 'block'
    img.style.pointerEvents = 'none'
    img.src = firstUrl

    const anchor = ORIGIN_ANCHOR[element.origin]
    const originTail = `translate(${(-anchor.x * 100).toFixed(4)}%,${(-anchor.y * 100).toFixed(4)}%)`

    let el: HTMLElement
    let tint: HTMLDivElement | null = null
    if (colour.length > 0) {
      const wrapper = document.createElement('div')
      // 绝对定位 + 只设 left/top(不设宽高) → 收缩到 img 原始尺寸，故 tint 的 100% 与 -origin% 都以图片
      // 尺寸为基准。isolation 让内部 multiply 只作用于本组(img)。
      wrapper.style.position = 'absolute'
      wrapper.style.left = '0'
      wrapper.style.top = '0'
      wrapper.style.isolation = 'isolate'
      wrapper.appendChild(img)

      tint = document.createElement('div')
      const ts = tint.style
      ts.position = 'absolute'
      ts.left = '0'
      ts.top = '0'
      ts.right = '0'
      ts.bottom = '0'
      ts.mixBlendMode = 'multiply'
      ts.pointerEvents = 'none'
      // 用 img 形状做 mask，使乘法着色只落在不透明像素上。
      applyMask(tint, firstUrl)
      wrapper.appendChild(tint)
      el = wrapper
    } else {
      img.style.position = 'absolute'
      img.style.left = '0'
      img.style.top = '0'
      el = img
    }

    el.style.transformOrigin = '0 0'
    el.style.pointerEvents = 'none'
    el.style.visibility = 'hidden'
    el.style.zIndex = String(zIndex)

    return {
      el,
      img,
      tint,
      originX: anchor.x,
      originY: anchor.y,
      originTail,
      initX: element.initialPosition.x,
      initY: element.initialPosition.y,
      alpha,
      scale,
      rotate,
      x,
      y,
      vsx,
      vsy,
      colour,
      additive,
      flipH,
      flipV,
      startTime,
      endTime,
      frameUrls,
      frameCount: element.kind === 'animation' ? element.frameCount : 1,
      frameDelay: element.kind === 'animation' ? element.frameDelay : 0,
      loopForever: element.kind === 'animation' ? element.loopType === AnimationLoopType.LoopForever : false,
      mounted: false,
      lastTransform: '',
      lastOpacity: '',
      lastVisibility: 'hidden',
      lastBlend: '',
      lastTint: '',
      lastFrame: 0,
    }
  }

  /**
   * 按当前播放时间求值所有 sprite 并更新样式。`currentTimeMs` 应是 GameplayScreen 每帧传入的
   * AudioClock(判定同钟)时间；本方法对非单调时间(seek/restart)安全 —— 全部是 t 的纯函数。
   */
  update(currentTimeMs: number): void {
    const t = currentTimeMs
    const scale = this.viewHeight / STORYBOARD_HEIGHT
    const cx = this.viewWidth / 2
    const cy = this.viewHeight / 2
    const halfW = STORYBOARD_WIDTH / 2
    const halfH = STORYBOARD_HEIGHT / 2

    for (const p of this.prepared) {
      // 生命周期外：卸载 DOM(cull)。
      if (t < p.startTime || t > p.endTime) {
        if (p.mounted) {
          this.container.removeChild(p.el)
          p.mounted = false
        }
        continue
      }

      if (!p.mounted) {
        this.container.appendChild(p.el)
        p.mounted = true
      }

      // alpha —— osu 的 flicker 兼容：Alpha>1 时取小数部分(Alpha %= 1)。
      let alpha = evalScalar(p.alpha, t, 1)
      if (alpha > 1) alpha -= Math.floor(alpha)

      if (alpha <= 0) {
        if (p.lastVisibility !== 'hidden') {
          p.el.style.visibility = 'hidden'
          p.lastVisibility = 'hidden'
        }
        continue // 全透明：不必算 transform/frame
      }
      if (p.lastVisibility !== 'visible') {
        p.el.style.visibility = 'visible'
        p.lastVisibility = 'visible'
      }

      // 动画帧(相对生命周期起点，≈ EarliestTransformTime)。
      if (p.frameUrls) this.updateFrame(p, t)

      const x = evalScalar(p.x, t, p.initX)
      const y = evalScalar(p.y, t, p.initY)
      const s = evalScalar(p.scale, t, 1)
      const vx = evalScalar(p.vsx, t, 1)
      const vy = evalScalar(p.vsy, t, 1)
      const rot = evalScalar(p.rotate, t, 0)
      const flipH = evalParam(p.flipH, t)
      const flipV = evalParam(p.flipV, t)
      const additive = evalParam(p.additive, t)

      const px = cx + (x - halfW) * scale
      const py = cy + (y - halfH) * scale
      // 图片原始像素=故事板单位，故最终缩放 = 全局 scale × S × V ×(翻转符号)。
      const sx = scale * s * vx * (flipH ? -1 : 1)
      const sy = scale * s * vy * (flipV ? -1 : 1)

      // transform-origin=0 0；先平移到 (px,py)，旋转/缩放绕锚点(靠尾部 translate(-origin%) 把锚点移到原点)。
      const transform = `translate(${px.toFixed(2)}px,${py.toFixed(2)}px) rotate(${rot.toFixed(3)}deg) scale(${sx.toFixed(5)},${sy.toFixed(5)}) ${p.originTail}`
      if (transform !== p.lastTransform) {
        p.el.style.transform = transform
        p.lastTransform = transform
      }

      const opacity = alpha.toFixed(3)
      if (opacity !== p.lastOpacity) {
        p.el.style.opacity = opacity
        p.lastOpacity = opacity
      }

      const blend = additive ? 'screen' : ''
      if (blend !== p.lastBlend) {
        p.el.style.mixBlendMode = blend
        p.lastBlend = blend
      }

      if (p.tint) {
        const c = evalColour(p.colour, t)
        const col = c
          ? `rgb(${Math.round(clamp01(c.r) * 255)},${Math.round(clamp01(c.g) * 255)},${Math.round(clamp01(c.b) * 255)})`
          : ''
        if (col !== p.lastTint) {
          p.tint.style.backgroundColor = col
          p.lastTint = col
        }
      }
    }
  }

  private updateFrame(p: Prepared, t: number): void {
    const frames = p.frameUrls
    if (!frames) return
    let frame: number
    const total = p.frameCount * p.frameDelay
    if (p.frameDelay <= 0 || p.frameCount <= 1 || total <= 0) {
      frame = 0
    } else if (p.loopForever) {
      let m = (t - p.startTime) % total
      if (m < 0) m += total
      frame = Math.floor(m / p.frameDelay)
    } else {
      const elapsed = t - p.startTime
      frame = elapsed >= total ? p.frameCount - 1 : Math.floor(Math.max(0, elapsed) / p.frameDelay)
    }
    if (frame < 0) frame = 0
    else if (frame > p.frameCount - 1) frame = p.frameCount - 1

    if (frame !== p.lastFrame) {
      const url = frames[frame]
      if (url) {
        p.img.src = url
        if (p.tint) applyMask(p.tint, url) // 着色 mask 需跟随当前帧形状
      }
      p.lastFrame = frame
    }
  }

  /** 卸载：断开观察器、移除容器。不 revoke blobURL(归属调用方/归档生命周期)。 */
  dispose(): void {
    this.resizeObserver.disconnect()
    if (this.container.parentNode) this.container.parentNode.removeChild(this.container)
    this.prepared = []
    this.urlCache.clear()
  }
}

// ---------------------------------------------------------------------------------------------
// 辅助
// ---------------------------------------------------------------------------------------------

/** 动画帧文件名：osu 的 `path.Replace(".", i + ".")` —— 把帧号插到第一个 "." 之前。 */
function framePath(path: string, index: number): string {
  return path.replace('.', `${index}.`)
}

/** 同时设标准与 -webkit- 的 mask，最大化浏览器兼容;栅格图默认按 alpha 作为遮罩。 */
function applyMask(el: HTMLElement, url: string): void {
  const value = `url("${url}")`
  el.style.setProperty('mask-image', value)
  el.style.setProperty('-webkit-mask-image', value)
  el.style.setProperty('mask-size', '100% 100%')
  el.style.setProperty('-webkit-mask-size', '100% 100%')
  el.style.setProperty('mask-repeat', 'no-repeat')
  el.style.setProperty('-webkit-mask-repeat', 'no-repeat')
}

/**
 * 把一个 sprite/animation 的所有 loop 组展开成带绝对时间的命令。对齐 osu 的
 * `command.ApplyTransforms(d).Loop(groupDuration - cmdDuration, iterations)`：每条命令以
 * groupDuration(= 组内 maxEnd-minStart) 为周期、重复 iterations 次；模型里 loop 命令时间相对 loop.startTime。
 */
function collectLoopCommands(element: StoryboardElement): Command[] {
  const out: Command[] = []
  for (const loop of element.loops) {
    if (loop.commands.length === 0) continue
    let minStart = Infinity
    let maxEnd = -Infinity
    for (const c of loop.commands) {
      if (c.startTime < minStart) minStart = c.startTime
      if (c.endTime > maxEnd) maxEnd = c.endTime
    }
    const period = Math.max(0, maxEnd - minStart)
    const iterations = Math.max(1, loop.iterationCount)
    // period=0(所有命令同一瞬间)时各次迭代完全重合，展开一次即可。
    const n = period > 0 ? iterations : 1
    for (let i = 0; i < n; i++) {
      const offset = loop.startTime + i * period
      for (const c of loop.commands) {
        out.push(shiftCommand(c, offset))
      }
    }
  }
  return out
}

/** 返回把时间平移了 offset 的命令副本(值不变)。 */
function shiftCommand(cmd: Command, offset: number): Command {
  return { ...cmd, startTime: cmd.startTime + offset, endTime: cmd.endTime + offset }
}
