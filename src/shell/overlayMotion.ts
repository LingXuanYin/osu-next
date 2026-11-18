// 118：浮层动效的变换原语——照 osu-framework 的 Transform 语义做，不照 CSS 过渡：
//   · 每个属性一条轨（`opacity`、`translate`、`scale`、`rotate`、`width`、`height`），互不干扰：官方 `FadeIn(125)` 与 `MoveToY(0, 500)` 是两条独立的变换，
//     时长与缓动各算各的（`Toolbar.cs:287-298`）；CSS 单独的 `translate` / `scale` / `rotate` 属性让它们在 DOM 上也是三条，不必拼一个 `transform` 串。
//   · 起点永远是当前值：新的一条变换打断旧的时，从这一刻屏幕上的值接着走，时长按新的一条算（框架的 `TransformTo` 每次从当前值起）。
//     CSS 过渡打断后回到原值时会按比例缩短时长（「反向缩短系数」），框架没有这条，所以不用 CSS 过渡。
//   · `Then()` 串起来的几段（`FadeIn(50).Then().FadeOutFromOne(800)`，`ToolbarButton.cs:176`）写成一条带中间关键帧的轨，段内缓动写在该段起点的关键帧上。
// 跑在 WAAPI 上（`opacity` / `translate` / `scale` / `rotate` 由合成器推进，不触发布局）；缓动是官方公式取样成的 CSS `linear()`（`officialEasing.ts`，Chromium 113+）。
// 测试读数：动画进行中 `getComputedStyle` 读到的是当下的动画值，`document.getAnimations()` 能列出每一条轨及其 timing。

import { animateNow } from '../design/animateNow.ts'
import { linearEasingCss } from '../design/officialEasing.ts'

export type Easing = (t: number) => number

/** 一段变换：可选的起点（`FadeOutFromOne` 这类先跳到某个值再走），终值、时长与缓动。 */
export interface MotionSegment {
  readonly from?: string
  readonly to: string
  readonly durationMs: number
  readonly easing: Easing
}

export interface TrackKeyframe {
  readonly value: string
  /** 0..1，在整条轨上的位置。 */
  readonly offset: number
  /** 从这一帧到下一帧之间的缓动（WAAPI 关键帧的 `easing` 作用于它之后的区间）。 */
  readonly easing: string
}

export interface MotionTrack {
  readonly keyframes: readonly TrackKeyframe[]
  readonly durationMs: number
}

/** 缓动取样的段数：48 段在 750 ms 的 OutElasticHalf 上相邻两点相隔约 16 ms，与一帧同量级，肉眼看不出折线。 */
const EASING_SEGMENTS = 48
const easingCssCache = new Map<Easing, string>()

function easingCss(easing: Easing): string {
  let css = easingCssCache.get(easing)
  if (css === undefined) {
    css = linearEasingCss(easing, EASING_SEGMENTS)
    easingCssCache.set(easing, css)
  }
  return css
}

/** 从当前值 `current` 起，把若干段写成一条关键帧轨（纯函数）。 */
export function buildTrack(current: string, segments: readonly MotionSegment[]): MotionTrack {
  const durationMs = segments.reduce((sum, s) => sum + Math.max(0, s.durationMs), 0)
  const frames: { value: string; atMs: number; easing: string }[] = [{ value: current, atMs: 0, easing: 'linear' }]
  let atMs = 0
  for (const segment of segments) {
    const last = frames[frames.length - 1]!
    if (segment.from !== undefined && segment.from !== last.value) frames.push({ value: segment.from, atMs, easing: 'linear' })
    frames[frames.length - 1]!.easing = easingCss(segment.easing)
    atMs += Math.max(0, segment.durationMs)
    frames.push({ value: segment.to, atMs, easing: 'linear' })
  }
  return {
    durationMs,
    keyframes: frames.map((f) => ({ value: f.value, offset: durationMs > 0 ? f.atMs / durationMs : f === frames[0] ? 0 : 1, easing: f.easing })),
  }
}

/** `width` / `height` 走主线程布局，只给音量条这类很小的元素用。（`top` 曾给固定定位的浮层跟着工具栏让位用：它让每帧布局算两遍，170 起由 `toolbarFollow.ts` 跟着每帧写。） */
export type MotionProp = 'opacity' | 'translate' | 'scale' | 'rotate' | 'width' | 'height'

/** 在跑的一条轨：动画本体，加上算它此刻的值要用的起点、各段与延迟（见 `trackValueAt`）。 */
interface RunningTrack {
  readonly animation: Animation
  readonly start: string
  readonly segments: readonly MotionSegment[]
  readonly delayMs: number
}

const running = new WeakMap<Element, Map<MotionProp, RunningTrack>>()

function tracksOf(el: Element): Map<MotionProp, RunningTrack> {
  let map = running.get(el)
  if (!map) {
    map = new Map()
    running.set(el, map)
  }
  return map
}

const NUMBER_WITH_UNIT = /^(-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)([a-z%]*)$/i

function parseNumber(value: string): { n: number; unit: string } | null {
  const m = NUMBER_WITH_UNIT.exec(value.trim())
  return m === null ? null : { n: Number(m[1]), unit: m[2]! }
}

/**
 * 193：一条轨走了 `elapsedMs`（从延迟结束算起）时的值（纯函数，与 `buildTrack` 的段语义一致：每段从上一段的终值起，段自带起点则先跳到它）。
 * 值不是「一个数加同一个单位」（`translate: 0px 12px`、`calc(…)` 这类）时返回 `null`，调用方改读计算样式。
 */
export function trackValueAt(start: string, segments: readonly MotionSegment[], elapsedMs: number): string | null {
  const first = parseNumber(start)
  if (first === null) return null
  const { unit } = first
  let cursor = first.n
  let t = Math.max(0, elapsedMs)
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]!
    const to = parseNumber(segment.to)
    if (to === null || to.unit !== unit) return null
    let from = cursor
    if (segment.from !== undefined) {
      const f = parseNumber(segment.from)
      if (f === null || f.unit !== unit) return null
      from = f.n
    }
    const duration = Math.max(0, segment.durationMs)
    if (t < duration || i === segments.length - 1) {
      const progress = duration <= 0 ? 1 : Math.min(1, t / duration)
      return `${Number((from + (to.n - from) * segment.easing(progress)).toFixed(6))}${unit}`
    }
    t -= duration
    cursor = to.n
  }
  return start
}

/** 读内联值就够的属性：值与单位不依赖布局（`width` / `height` 的百分比要换成像素再插值，仍读计算样式）。 */
const MODELLED_PROPS: ReadonlySet<MotionProp> = new Set<MotionProp>(['opacity', 'translate', 'scale', 'rotate'])

/**
 * 193：轨的起点——不读计算样式，从已知的模型值取：
 * · 这个属性上没有在跑的轨、内联样式里已有值：起点就是那个内联值（每条轨起步时都把内联值写成终值，见 `animateProp`，轨走完后动画撤掉，元素停在内联值上）；
 * · 有一条在跑的轨（要打断）：按那条轨的起点、各段与 `animation.currentTime` 算此刻的值（`trackValueAt`；读 `currentTime` 不刷样式）。
 * 读计算样式会在这一刻同步重算样式，把前面写脏的、包括可继承属性 `visibility` 那种整棵子树的重算一并做掉：工具栏出现时起轨紧跟在 `visibility` 写入之后，
 * 读的人付整棵子树的钱（169:94 偶发 9–33 ms）；时钟指针在上一轮转动未完时再转，也是这样读的。不读，重算就并进这一帧自己的样式更新。
 * 值不能建模（没有内联值、`width` / `height`、多分量或带 `calc()` 的值）时才读计算样式。
 */
function startValue(el: HTMLElement, prop: MotionProp, map: Map<MotionProp, RunningTrack>): string {
  if (MODELLED_PROPS.has(prop)) {
    const prior = map.get(prop)
    if (prior === undefined) {
      const inline = el.style.getPropertyValue(prop)
      if (inline !== '') return inline
    } else {
      const time = prior.animation.currentTime
      if (typeof time === 'number') {
        const modelled = trackValueAt(prior.start, prior.segments, time - prior.delayMs)
        if (modelled !== null) return modelled
      }
    }
  }
  return getComputedStyle(el).getPropertyValue(prop)
}

/**
 * 在 `el` 的 `prop` 上起一条轨：从此刻的值起走完 `segments`，延迟 `delayMs` 后开始（`Delay(100).ScaleTo(...)`，延迟期间停在起点值）。
 * 同一属性上正在跑的轨被打断（框架同一属性的新变换替换旧变换）。返回的 Promise 在这条轨走完时以 `true` 结束，被打断时以 `false` 结束。
 * 内联样式在起轨时就写成终值，轨走完后撤掉动画、露出终值——所以动画之外的任何时刻，元素停在最后一次要的值上。
 *
 * 起点在创建的同一刻定下（`animation.startTime = performance.now()`），不等合成器回报（199 的工具栏出现两条轨先用，202 推到本模块的所有轨）：
 * WAAPI 动画创建后默认是 pending，要等合成器把这条轨接过去、第一次提交之后才定起点：`opacity` / `translate` 这类走合成器的轨，`currentTime` 要到创建之后第 3 帧才大于 0
 * （远端暖档 50 ms；与第一次还是以后无关，也与层是否常驻无关，见 `close-2026-11-14/c-tbstart.md`）。
 * 官方的变换在调度那一帧的 `Update` 里就从 0 起步（`Transformable` 按帧时钟，`Toolbar.cs:287-298`、`ToolbarButton.cs:73-115`、`:176`），没有这段等待。
 * 起点提前定下后，合成器按这个起点算每一帧的值（和主线程读 `currentTime` 的是同一条时间线），只是第一帧画出来时已经走了一两帧的量，而不是从 0 起再晚两帧。
 * 没有例外：延迟轨（`delayMs`）的延迟照旧从这个起点数起；被打断的轨的起点读 `currentTime`（`startValue`），起点早定对它只有好处（读到的是真值，不是 0）。
 */
export function animateProp(el: HTMLElement, prop: MotionProp, segments: readonly MotionSegment[], delayMs = 0): Promise<boolean> {
  const map = tracksOf(el)
  const current = startValue(el, prop, map)
  map.get(prop)?.animation.cancel()
  map.delete(prop)
  const final = segments.length > 0 ? segments[segments.length - 1]!.to : current
  el.style.setProperty(prop, final)
  const track = buildTrack(current, segments)
  if (track.durationMs <= 0 && delayMs <= 0) return Promise.resolve(true)
  const animation = animateNow(
    el,
    track.keyframes.map((k) => ({ [prop]: k.value, offset: k.offset, easing: k.easing })),
    { duration: track.durationMs, delay: delayMs, fill: 'both' },
  )
  map.set(prop, { animation, start: current, segments, delayMs })
  return animation.finished.then(
    () => {
      if (map.get(prop)?.animation !== animation) return false
      map.delete(prop)
      animation.cancel()
      return true
    },
    () => false,
  )
}

/** 一段的简写：从当前值到 `to`。 */
export function tweenTo(el: HTMLElement, prop: MotionProp, to: string, durationMs: number, easing: Easing, delayMs = 0): Promise<boolean> {
  return animateProp(el, prop, [{ to, durationMs, easing }], delayMs)
}

/** 立即落值（框架不带时长的 `FadeTo(x)` / `ScaleTo(x)`），并打断这个属性上正在跑的轨。 */
export function setProp(el: HTMLElement, prop: MotionProp, value: string): void {
  const map = tracksOf(el)
  map.get(prop)?.animation.cancel()
  map.delete(prop)
  el.style.setProperty(prop, value)
}

/** 这个属性上有没有正在跑的轨。 */
export function isAnimating(el: Element, prop: MotionProp): boolean {
  return running.get(el)?.has(prop) ?? false
}
