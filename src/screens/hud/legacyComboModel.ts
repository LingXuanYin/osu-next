// 39i：旧版连击数的显示状态机。出处：
//   - osu / taiko：`LegacyDefaultComboCounter.cs`（`osu.Game/Skinning/`，`pinned-b11b274d`）；
//   - mania：`LegacyManiaComboCounter.cs`（`osu.Game.Rulesets.Mania/Skinning/Legacy/`）。
// 纯函数 + 一个随时间推进的状态，不碰 DOM；画面在 `legacy/LegacyComboCounter.svelte`。时间由调用方给（`performance.now()` 或测试里的整数）。
//
// 官方的动画是框架的 transform：同一个属性上后加的命令接着前一个的值走。这里每个属性一条「轨」，新命令替换整条时间线（前一条的剩余部分作废）。
// 已知偏离：官方里一条已经在走的 transform 走完时还会把终值再写一次（例如 mania 断连时 `displayed.FadeTo(0.5, 300)` 在 300 ms 后把透明度写回 0.5，
// 即使中间显示值变化已经把它设成了 1）；本仓的轨被后来的命令替换后不再回写。

import { Easing, applyEasing } from '../../storyboard/easing.ts'

export type ComboKind = 'default' | 'mania'

type Ease = (t: number) => number
const linear: Ease = (t) => t
const easeOut: Ease = (t) => applyEasing(Easing.Out, t) // `Easing.Out` = OutQuad（`DefaultEasingFunction.cs:50-52`）
const easeIn: Ease = (t) => applyEasing(Easing.In, t) // `Easing.In` = InQuad（`:46-48`）

interface Step {
  readonly to: number
  readonly duration: number
  readonly ease?: Ease
}

interface Segment {
  readonly start: number
  readonly end: number
  readonly from: number
  readonly to: number
  readonly ease: Ease
}

/** 一个属性的时间线：`run` 从此刻起顺序执行若干步，替换之前的全部命令。 */
class Track {
  #base: number
  #segments: Segment[] = []

  constructor(initial: number) {
    this.#base = initial
  }

  sample(nowMs: number): number {
    let value = this.#base
    for (const s of this.#segments) {
      if (nowMs < s.start) break
      if (nowMs >= s.end) value = s.to
      else value = s.from + (s.to - s.from) * s.ease((nowMs - s.start) / (s.end - s.start))
    }
    return value
  }

  run(nowMs: number, steps: readonly Step[]): void {
    let value = this.sample(nowMs)
    let cursor = nowMs
    const segments: Segment[] = []
    for (const step of steps) {
      segments.push({ start: cursor, end: cursor + step.duration, from: value, to: step.to, ease: step.ease ?? linear })
      cursor += step.duration
      value = step.to
    }
    this.#base = this.sample(nowMs)
    this.#segments = segments
  }

  /** 立即设值。 */
  set(nowMs: number, value: number): void {
    this.run(nowMs, [{ to: value, duration: 0 }])
  }
}

/** osu 的大弹出 300 ms（`LegacyDefaultComboCounter.cs:23`），小弹出 100 ms（`:25`），淡出 100 ms（`:27`），倒数每个 20 ms（`:32`；mania 同，`LegacyManiaComboCounter.cs:59`）。 */
const BIG_POP_OUT_MS = 300
const SMALL_POP_OUT_MS = 100
const FADE_OUT_MS = 100
const ROLLING_MS_PER_COUNT = 20

export interface ComboView {
  /** 显示值那一块当前的文字（osu / taiko 带 `x`，mania 不带）。 */
  readonly displayedText: string
  readonly displayedAlpha: number
  /** 显示值那一块的缩放（osu 两个分量相等；mania 只有纵向弹）。 */
  readonly displayedScale: { readonly x: number; readonly y: number }
  /** 弹出的副本（加色混合）。 */
  readonly popText: string
  readonly popAlpha: number
  readonly popScale: number
}

export interface ComboModel {
  readonly kind: ComboKind
  previousValue: number
  displayedCount: number
  isRolling: boolean
  scheduledId: number
  /** 小弹出的预约（官方 `Scheduler.AddDelayed`）。 */
  scheduled: { dueMs: number; id: number }[]
  roll: { fromValue: number; toValue: number; startMs: number; durationMs: number } | null
  displayedText: string
  popText: string
  readonly displayedAlpha: Track
  readonly displayedScaleX: Track
  readonly displayedScaleY: Track
  readonly popAlpha: Track
  readonly popScale: Track
}

function format(model: ComboModel, count: number): string {
  return model.kind === 'default' ? `${count}x` : String(count)
}

export function createComboModel(kind: ComboKind, combo: number, nowMs: number): ComboModel {
  const model: ComboModel = {
    kind,
    previousValue: 0,
    displayedCount: 0,
    isRolling: false,
    scheduledId: 0,
    scheduled: [],
    roll: null,
    displayedText: '',
    popText: '',
    displayedAlpha: new Track(0),
    displayedScaleX: new Track(1),
    displayedScaleY: new Track(1),
    popAlpha: new Track(0),
    popScale: new Track(1),
  }
  // `LoadComplete`（`LegacyDefaultComboCounter.cs:113-120`）：先把两块文字写成当前连击，再跑一次 `updateCount`
  model.displayedText = format(model, combo)
  model.popText = format(model, combo)
  updateCount(model, nowMs, combo)
  return model
}

/** 官方 `Current` 变了（连击数变化）。 */
export function comboModelSet(model: ComboModel, nowMs: number, combo: number): void {
  advance(model, nowMs)
  updateCount(model, nowMs, combo)
}

function updateCount(m: ComboModel, now: number, current: number): void {
  const rolling = current === 0
  const prev = m.previousValue
  m.previousValue = current
  if (m.kind === 'default') {
    if (!rolling) {
      finishRoll(m, now)
      m.isRolling = false
      setDisplayed(m, now, prev)
      if (prev + 1 === current) defaultIncrement(m, now, prev, current)
      else defaultChange(m, now, current)
    } else {
      defaultRolling(m, now, m.displayedCount, current)
      m.isRolling = true
    }
    return
  }
  if (!rolling) {
    finishRoll(m, now)
    if (prev + 1 === current) maniaIncrement(m, now, current)
    else maniaChange(m, now, current)
  } else {
    maniaRolling(m, now, current)
  }
}

/** `FinishTransforms(false, nameof(DisplayedCount))`：倒数还没走完就一步走完，终值经 setter 写入。 */
function finishRoll(m: ComboModel, now: number): void {
  if (m.roll === null) return
  const target = m.roll.toValue
  m.roll = null
  setDisplayed(m, now, target)
}

/** `DisplayedCount` 的 setter（osu：`LegacyDefaultComboCounter.cs:88-105`；mania：`LegacyManiaComboCounter.cs:30-43`）。 */
function setDisplayed(m: ComboModel, now: number, value: number): void {
  if (m.displayedCount === value) return
  if (m.kind === 'mania') {
    m.displayedAlpha.set(now, value === 0 ? 0 : 1)
    m.displayedText = format(m, value)
  } else if (m.isRolling) {
    // `onDisplayedCountRolling`（`:245-253`）
    if (value === 0) m.displayedAlpha.run(now, [{ to: 0, duration: FADE_OUT_MS }])
    else m.displayedAlpha.set(now, 1)
    noPopOut(m, now, value)
  } else if (m.displayedCount + 1 === value) {
    // `onDisplayedCountIncrement`（`:261-265`）：小弹出
    m.displayedAlpha.set(now, 1)
    m.displayedText = format(m, value)
    m.displayedScaleX.run(now, [{ to: 1, duration: 0 }, { to: 1.1, duration: SMALL_POP_OUT_MS / 2, ease: easeIn }, { to: 1, duration: SMALL_POP_OUT_MS / 2, ease: easeOut }])
    m.displayedScaleY.run(now, [{ to: 1, duration: 0 }, { to: 1.1, duration: SMALL_POP_OUT_MS / 2, ease: easeIn }, { to: 1, duration: SMALL_POP_OUT_MS / 2, ease: easeOut }])
  } else {
    // `onDisplayedCountChange`（`:255-259`）
    m.displayedAlpha.set(now, value === 0 ? 0 : 1)
    noPopOut(m, now, value)
  }
  m.displayedCount = value
}

/** `transformNoPopOut`（`:176-183`）。 */
function noPopOut(m: ComboModel, now: number, value: number): void {
  m.displayedText = format(m, value)
  m.displayedScaleX.set(now, 1)
  m.displayedScaleY.set(now, 1)
}

function startRoll(m: ComboModel, now: number, from: number, to: number): void {
  const durationMs = Math.abs(from - to) * ROLLING_MS_PER_COUNT
  if (durationMs === 0) {
    m.roll = null
    setDisplayed(m, now, to)
    return
  }
  m.roll = { fromValue: from, toValue: to, startMs: now, durationMs }
}

// ---- osu / taiko（`LegacyDefaultComboCounter.cs`） ----

function defaultIncrement(m: ComboModel, now: number, currentValue: number, newValue: number): void {
  m.scheduledId++
  if (m.displayedCount < currentValue) setDisplayed(m, now, m.displayedCount + 1)
  m.displayedAlpha.set(now, 1)
  // `transformPopOut`（`:165-174`）
  m.popText = format(m, newValue)
  m.popScale.run(now, [{ to: 1.56, duration: 0 }, { to: 1, duration: BIG_POP_OUT_MS }])
  m.popAlpha.run(now, [{ to: 0.6, duration: 0 }, { to: 0, duration: BIG_POP_OUT_MS }])
  m.scheduled.push({ dueMs: now + BIG_POP_OUT_MS - 140, id: m.scheduledId })
}

function defaultChange(m: ComboModel, now: number, newValue: number): void {
  m.scheduledId++
  if (newValue === 0) m.displayedAlpha.set(now, 0)
  setDisplayed(m, now, newValue)
}

function defaultRolling(m: ComboModel, now: number, currentValue: number, newValue: number): void {
  m.scheduledId++
  // 从 0 涨到 1 还没完成就断了：隐藏显示值（`:228-230`）
  if (currentValue === 0 && newValue === 0) m.displayedAlpha.run(now, [{ to: 0, duration: FADE_OUT_MS }])
  startRoll(m, now, currentValue, newValue)
}

// ---- mania（`LegacyManiaComboCounter.cs`） ----

function maniaIncrement(m: ComboModel, now: number, current: number): void {
  m.popAlpha.set(now, 0)
  setDisplayed(m, now, current)
  m.displayedScaleX.set(now, 1)
  m.displayedScaleY.run(now, [{ to: 1.4, duration: 0 }, { to: 1, duration: 300, ease: easeOut }])
  m.displayedAlpha.run(now, [{ to: 1, duration: 120 }])
}

function maniaChange(m: ComboModel, now: number, current: number): void {
  m.popAlpha.set(now, 0)
  if (current === 0) m.displayedAlpha.set(now, 0)
  setDisplayed(m, now, current)
  m.displayedScaleX.set(now, 1)
  m.displayedScaleY.set(now, 1)
}

function maniaRolling(m: ComboModel, now: number, current: number): void {
  if (m.displayedCount > 0) {
    m.popText = format(m, m.displayedCount)
    m.popAlpha.run(now, [{ to: 0.8, duration: 0 }, { to: 0, duration: 200 }])
    m.popScale.run(now, [{ to: 1, duration: 0 }, { to: 4, duration: 200 }])
    m.displayedAlpha.run(now, [{ to: 0.5, duration: 300 }])
  }
  if (m.displayedCount === 0 && current === 0) m.displayedAlpha.run(now, [{ to: 0, duration: FADE_OUT_MS }])
  startRoll(m, now, m.displayedCount, current)
}

// ---- 随时间推进 ----

function advance(m: ComboModel, now: number): void {
  // 预约的小弹出（官方调度器在帧头执行）：按到期顺序，任期内连击数没再变（id 没换）才生效（`scheduledPopOutSmall`，`:196-203`）
  m.scheduled.sort((a, b) => a.dueMs - b.dueMs)
  while (m.scheduled.length > 0 && m.scheduled[0]!.dueMs <= now) {
    const event = m.scheduled.shift()!
    if (event.id === m.scheduledId) setDisplayed(m, event.dueMs, m.displayedCount + 1)
  }
  // 断连的倒数：`TransformTo(DisplayedCount, 目标, 时长)`，整数插值取四舍五入（`Interpolation.cs:316-317`）
  if (m.roll !== null) {
    const { fromValue, toValue, startMs, durationMs } = m.roll
    const t = Math.min(Math.max((now - startMs) / durationMs, 0), 1)
    const value = Math.round(fromValue + (toValue - fromValue) * t)
    // 倒数中间的每个整数都过一遍 setter，免得漏掉「数到 0」那一下（时间戳取这个整数应当出现的时刻）
    const direction = Math.sign(toValue - m.displayedCount)
    for (let v = m.displayedCount + direction; direction !== 0 && (direction > 0 ? v <= value : v >= value); v += direction) {
      const at = startMs + (Math.abs(v - fromValue) / Math.abs(toValue - fromValue)) * durationMs
      setDisplayed(m, Math.min(Math.max(at, startMs), now), v)
    }
    if (t >= 1) m.roll = null
  }
}

/** 取当前画面（会先推进预约与倒数）。 */
export function sampleComboModel(m: ComboModel, nowMs: number): ComboView {
  advance(m, nowMs)
  return {
    displayedText: m.displayedText,
    displayedAlpha: m.displayedAlpha.sample(nowMs),
    displayedScale: { x: m.displayedScaleX.sample(nowMs), y: m.displayedScaleY.sample(nowMs) },
    popText: m.popText,
    popAlpha: m.popAlpha.sample(nowMs),
    popScale: m.popScale.sample(nowMs),
  }
}
