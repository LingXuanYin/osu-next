// 118：浮层动效的变换原语——照 osu-framework 的 Transform 语义做，不照 CSS 过渡：
//   · 每个属性一条轨（`opacity`、`translate`、`scale`、`rotate`、`width`、`height`），互不干扰：官方 `FadeIn(125)` 与 `MoveToY(0, 500)` 是两条独立的变换，
//     时长与缓动各算各的（`Toolbar.cs:287-298`）；CSS 单独的 `translate` / `scale` / `rotate` 属性让它们在 DOM 上也是三条，不必拼一个 `transform` 串。
//   · 起点永远是当前值：新的一条变换打断旧的时，从这一刻屏幕上的值接着走，时长按新的一条算（框架的 `TransformTo` 每次从当前值起）。
//     CSS 过渡打断后回到原值时会按比例缩短时长（「反向缩短系数」），框架没有这条，所以不用 CSS 过渡。
//   · `Then()` 串起来的几段（`FadeIn(50).Then().FadeOutFromOne(800)`，`ToolbarButton.cs:176`）写成一条带中间关键帧的轨，段内缓动写在该段起点的关键帧上。
// 跑在 WAAPI 上（`opacity` / `translate` / `scale` / `rotate` 由合成器推进，不触发布局）；缓动是官方公式取样成的 CSS `linear()`（`officialEasing.ts`，Chromium 113+）。
// 测试读数：动画进行中 `getComputedStyle` 读到的是当下的动画值，`document.getAnimations()` 能列出每一条轨及其 timing。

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

const running = new WeakMap<Element, Map<MotionProp, Animation>>()

function tracksOf(el: Element): Map<MotionProp, Animation> {
  let map = running.get(el)
  if (!map) {
    map = new Map()
    running.set(el, map)
  }
  return map
}

/** 读内联值就够的属性：值与单位不依赖布局（`width` / `height` 的百分比要换成像素再插值，仍读计算样式）。 */
const INLINE_START_PROPS: ReadonlySet<MotionProp> = new Set<MotionProp>(['opacity', 'translate', 'scale', 'rotate'])

/**
 * 193：轨的起点。这个属性上没有在跑的轨、内联样式里已有值时，起点就是那个内联值——每条轨起步时都把内联值写成终值（见下面 `animateProp`），
 * 轨走完后动画撤掉，元素停在内联值上，所以它就是此刻的值；不用读计算样式。
 * 读计算样式会在这一刻同步重算样式（要把前面写脏的、包括可继承属性 `visibility` 那种整棵子树的重算一并做掉）：工具栏出现时起轨紧跟在 `visibility` 写入之后，
 * 读的人付整棵子树的钱（169:94 偶发 9–33 ms）。不读，重算就并进这一帧自己的样式更新。
 * 轨在跑时（要打断）、没有内联值时，才读计算样式。
 */
function startValue(el: HTMLElement, prop: MotionProp, map: Map<MotionProp, Animation>): string {
  if (!map.has(prop) && INLINE_START_PROPS.has(prop)) {
    const inline = el.style.getPropertyValue(prop)
    if (inline !== '') return inline
  }
  return getComputedStyle(el).getPropertyValue(prop)
}

/**
 * 在 `el` 的 `prop` 上起一条轨：从此刻的值起走完 `segments`，延迟 `delayMs` 后开始（`Delay(100).ScaleTo(...)`，延迟期间停在起点值）。
 * 同一属性上正在跑的轨被打断（框架同一属性的新变换替换旧变换）。返回的 Promise 在这条轨走完时以 `true` 结束，被打断时以 `false` 结束。
 * 内联样式在起轨时就写成终值，轨走完后撤掉动画、露出终值——所以动画之外的任何时刻，元素停在最后一次要的值上。
 */
export function animateProp(el: HTMLElement, prop: MotionProp, segments: readonly MotionSegment[], delayMs = 0): Promise<boolean> {
  const map = tracksOf(el)
  const current = startValue(el, prop, map)
  map.get(prop)?.cancel()
  map.delete(prop)
  const final = segments.length > 0 ? segments[segments.length - 1]!.to : current
  el.style.setProperty(prop, final)
  const track = buildTrack(current, segments)
  if (track.durationMs <= 0 && delayMs <= 0) return Promise.resolve(true)
  const animation = el.animate(
    track.keyframes.map((k) => ({ [prop]: k.value, offset: k.offset, easing: k.easing })),
    { duration: track.durationMs, delay: delayMs, fill: 'both' },
  )
  map.set(prop, animation)
  return animation.finished.then(
    () => {
      if (map.get(prop) !== animation) return false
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
  map.get(prop)?.cancel()
  map.delete(prop)
  el.style.setProperty(prop, value)
}

/** 这个属性上有没有正在跑的轨。 */
export function isAnimating(el: Element, prop: MotionProp): boolean {
  return running.get(el)?.has(prop) ?? false
}
