// 39e 段 3：catch 接盘区连击数（官方 `LegacyCatchComboCounter`）的变换时序，纯模型，不碰 Pixi。
//
// 官方的 UpdateCombo 是一串叠在 osu-framework 变换系统上的变换，连续涨连击（接水果每 100ms 左右一次）时它们互相覆盖，
// 结果取决于框架的覆盖规则，不是每次调用各自独立的动画。所以这里不写「每次事件一条公式」，而是照框架规则搭一个最小的变换引擎，
// 再把 UpdateCombo 逐句翻过来。逐点对应（pinned-b11b274d / pinned-framework-2026.629.0）：
//   - LegacyCatchComboCounter.cs:51-86 UpdateCombo；RollingCounter.cs:90-105；LegacyRollingCounter.cs:25-28（滚动时长 |Δ|×75ms）；
//   - TargetGroupingTransformTracker.cs：AddTransform 挤掉同成员排在它后面的变换（被挤掉的序列「终止」，不触发 OnComplete）；
//     UpdateTransforms 里一个变换第一次生效时终止同成员更早还没结束的变换；FinishTransforms 立刻把变换做到终点；
//   - Transformable.cs:414 AddTransform 之后只有「起点已过去或终点已到」的变换才立刻生效；
//   - TransformSequence.cs：同一序列里相邻的变换并行（同起点），`Then` 才接在后面；序列里任何一个变换被终止，整条序列的 OnComplete 作废；
//   - Interpolation.cs:314 int 插值取 Math.Round（银行家舍入）；Easing.Out = OutQuad。
// 范围：官方变换系统里本组件用到的那一部分（成员各自一条变换表、无回放倒带、无循环）。
// 时钟：调用方传入毫秒时间（本仓是曲目时间；官方是游玩时钟）。`update(t)` 之间时间只增不减，跳转用 `reset`。

import { applyEasing } from '../../storyboard/easing.ts'

// osu-framework Easing 枚举的序号（storyboard/easing.ts 的数组下标）：None = 0，Out（= OutQuad）= 1，OutQuint = 13。
const EASING_NONE = 0
const EASING_OUT = 1
const EASING_OUT_QUINT = 13

/** HUDOverlay.FADE_DURATION / FADE_EASING（CatchComboDisplay.cs:43 用它们淡入淡出整个连击显示）。 */
const HUD_FADE_MS = 300

interface Transform {
  readonly prop: Prop
  readonly start: number
  readonly end: number
  readonly target: number
  readonly easing: number
  id: number
  startValue: number
  hasStartValue: boolean
  applied: boolean
  appliedToEnd: boolean
  abortSequence: Sequence | null
  completeSequence: Sequence | null
}

/** 一个被变换的成员（Alpha / Scale / DisplayedCount）。 */
class Prop {
  readonly transforms: Transform[] = []
  readonly owner: Target
  readonly initial: number
  readonly integer: boolean
  value: number

  constructor(owner: Target, initial: number, integer: boolean) {
    this.owner = owner
    this.initial = initial
    this.integer = integer
    this.value = initial
    owner.props.push(this)
  }
}

/** 一个 Drawable：`AddTransform` 立刻生效时只更新它自己的成员。 */
class Target {
  readonly props: Prop[] = []
}

function roundHalfEven(x: number): number {
  const floor = Math.floor(x)
  const diff = x - floor
  if (diff < 0.5) return floor
  if (diff > 0.5) return floor + 1
  return floor % 2 === 0 ? floor : floor + 1
}

function valueAt(t: Transform, time: number): number {
  if (time < t.start) return t.startValue
  if (time >= t.end) return t.target
  // Interpolation.ValueAt：起止值相等直接返回起值；进度 0 返回起值
  if (t.startValue === t.target) return t.startValue
  const current = time - t.start
  if (current === 0) return t.startValue
  const eased = applyEasing(t.easing, current / (t.end - t.start))
  const value = t.startValue + eased * (t.target - t.startValue)
  return t.prop.integer ? roundHalfEven(value) : value
}

class Engine {
  time = 0
  #nextId = 0
  readonly #pending: (() => void)[] = []

  add(t: Transform): void {
    const list = t.prop.transforms
    t.id = ++this.#nextId
    let index = list.length
    while (index > 0 && compare(list[index - 1]!, t) > 0) index--
    list.splice(index, 0, t)
    // 同成员排在后面的变换一律挤掉；它们所在的序列整条作废
    for (const dropped of list.splice(index + 1)) this.#abort(dropped)
    this.#flush()
    // Transformable.cs:414
    if (t.start < this.time || t.end <= this.time) this.updateTarget(t.prop.owner)
  }

  updateAll(targets: readonly Target[]): void {
    for (const target of targets) this.updateTarget(target)
  }

  updateTarget(target: Target): void {
    for (const prop of target.props) this.#updateProp(prop)
  }

  /** FinishTransforms(targetMember)：把该成员所有变换立刻做到终点。 */
  finish(prop: Prop): void {
    for (const t of prop.transforms.splice(0)) {
      if (!t.hasStartValue) {
        t.startValue = prop.value
        t.hasStartValue = true
      }
      this.#apply(t, t.end)
      t.completeSequence?.completed()
    }
  }

  clear(prop: Prop): void {
    prop.transforms.length = 0
    prop.value = prop.initial
  }

  removeTransform(t: Transform): void {
    const list = t.prop.transforms
    const index = list.indexOf(t)
    if (index >= 0) list.splice(index, 1)
  }

  #updateProp(prop: Prop): void {
    const list = prop.transforms
    const time = this.time
    for (let i = 0; i < list.length; i++) {
      const t = list[i]!
      if (time < t.start) break
      if (!t.applied) {
        // 第一次生效：同成员更早还没结束的变换到此为止（先按新变换的起点算到那一刻，新变换的起始值读的是它）
        for (let j = 0; j < i; j++) {
          const u = list[j]!
          if (!u.appliedToEnd && u.hasStartValue) this.#apply(u, t.start)
          list.splice(j--, 1)
          i--
          this.#abort(u)
        }
      }
      if (!t.hasStartValue) {
        t.startValue = prop.value
        t.hasStartValue = true
      }
      if (!t.appliedToEnd) {
        this.#apply(t, time)
        t.appliedToEnd = time >= t.end
        if (t.appliedToEnd) {
          list.splice(i--, 1)
          const sequence = t.completeSequence
          if (sequence) this.#pending.push(() => sequence.completed())
        }
      }
    }
    this.#flush()
  }

  #apply(t: Transform, time: number): void {
    t.applied = true
    t.prop.value = valueAt(t, time)
  }

  #abort(t: Transform): void {
    const sequence = t.abortSequence
    if (sequence) this.#pending.push(() => sequence.aborted())
  }

  #flush(): void {
    let action: (() => void) | undefined
    while ((action = this.#pending.shift())) action()
  }
}

function compare(a: Transform, b: Transform): number {
  return a.start !== b.start ? a.start - b.start : a.id - b.id
}

/** TransformSequence：同一条链上的变换，`to` 与上一个并行，`andThen`（官方 `Then`）接在已有变换的末尾之后，`delay` 平移起点。 */
class Sequence {
  readonly #engine: Engine
  #transforms: Transform[] = []
  #last: Transform | null = null
  #lastEndTime: number
  #currentTime: number
  #hasCompleted = true
  #onComplete: (() => void) | null = null

  constructor(engine: Engine) {
    this.#engine = engine
    this.#currentTime = this.#lastEndTime = engine.time
  }

  to(prop: Prop, target: number, duration: number, easing: number): this {
    const start = this.#currentTime
    const t: Transform = {
      prop,
      start,
      end: start + duration,
      target,
      easing,
      id: 0,
      startValue: 0,
      hasStartValue: false,
      applied: false,
      appliedToEnd: false,
      abortSequence: this,
      completeSequence: null,
    }
    this.#transforms.push(t)
    if (this.#last === null || t.end > this.#lastEndTime) {
      if (this.#last) this.#last.completeSequence = null
      this.#last = t
      t.completeSequence = this
      this.#lastEndTime = t.end
      this.#hasCompleted = false
    }
    this.#engine.add(t)
    return this
  }

  /** 框架的 `Then`：起点接在已有变换的末尾之后。不叫 `then`——有 `then` 方法的对象会被当成 thenable，悬空 Promise 检查会把每条链当成漏 await。 */
  andThen(delay = 0): this {
    this.#currentTime = Math.max(this.#currentTime, this.#lastEndTime) + delay
    return this
  }

  delay(duration: number): this {
    this.#currentTime += duration
    return this
  }

  onComplete(fn: () => void): this {
    this.#onComplete = fn
    if (this.#hasCompleted) fn()
    return this
  }

  completed(): void {
    this.#hasCompleted = true
    this.#onComplete?.()
  }

  /** TransformAborted：整条序列脱钩，还没开始的变换从成员里摘掉。 */
  aborted(): void {
    if (this.#transforms.length === 0) return
    for (const t of this.#transforms) {
      t.abortSequence = null
      t.completeSequence = null
      if (!t.hasStartValue) this.#engine.removeTransform(t)
    }
    this.#transforms = []
    this.#last = null
  }
}

/** 官方 LegacyRollingCounter：显示值 DisplayedCount 沿着 Current 滚动，时长 |Δ|×75ms，OutQuad。 */
class RollingCounter {
  current = 0
  readonly #engine: Engine
  readonly displayed: Prop

  constructor(engine: Engine, owner: Target) {
    this.#engine = engine
    this.displayed = new Prop(owner, 0, true)
  }

  /** `Current.Value = x`：值变了才触发 TransformCount（RollingCounter.cs:79）。 */
  setCurrent(value: number): void {
    if (value === this.current) return
    this.current = value
    const duration = Math.abs(value - this.displayed.value) * 75
    new Sequence(this.#engine).to(this.displayed, value, duration, EASING_OUT)
  }

  setCountWithoutRolling(count: number): void {
    this.setCurrent(count)
    this.#engine.finish(this.displayed)
    this.displayed.value = this.current
  }

  reset(count: number): void {
    this.#engine.clear(this.displayed)
    this.current = count
    this.displayed.value = count
  }
}

export class LegacyCatchComboCounterModel {
  readonly #engine = new Engine()
  readonly #root = new Target()
  readonly #counterTarget = new Target()
  readonly #explosionTarget = new Target()
  readonly #rootAlpha = new Prop(this.#root, 0, false)
  readonly #counterScale = new Prop(this.#counterTarget, 1, false)
  readonly #explosionScale = new Prop(this.#explosionTarget, 1.5, false)
  readonly #explosionAlpha = new Prop(this.#explosionTarget, 0.65, false)
  readonly #counter = new RollingCounter(this.#engine, this.#counterTarget)
  readonly #explosion = new RollingCounter(this.#engine, this.#explosionTarget)
  /** CatchComboDisplay 自己（连击数的父级）：只有 HUD 淡入淡出的 Alpha。 */
  readonly #display = new Target()
  readonly #hudAlpha = new Prop(this.#display, 1, false)
  readonly #targets = [this.#root, this.#counterTarget, this.#explosionTarget, this.#display]
  #hudVisible = true
  #explosionColour: number | null = null
  #lastDisplayedCombo = 0

  /** HUD 淡入淡出的 alpha（CatchComboDisplay 的 Alpha），与根容器的 alpha 相乘得到最终透明度。 */
  get hudAlpha(): number {
    return this.#hudAlpha.value
  }
  /** 根容器的 alpha（官方 Alpha = 0f 起步；不含 HUD 淡出）。 */
  get rootAlpha(): number {
    return this.#rootAlpha.value
  }
  get counterScale(): number {
    return this.#counterScale.value
  }
  get counterCount(): number {
    return this.#counter.displayed.value
  }
  get explosionScale(): number {
    return this.#explosionScale.value
  }
  get explosionAlpha(): number {
    return this.#explosionAlpha.value
  }
  get explosionCount(): number {
    return this.#explosion.displayed.value
  }
  /** 爆开副本的着色（0xRRGGBB）；null = 白色（`hitObjectColour ?? Color4.White`）。 */
  get explosionColour(): number | null {
    return this.#explosionColour
  }

  /** 推进到 `timeMs`，把所有到期的变换做完。 */
  update(timeMs: number): void {
    this.#engine.time = timeMs
    this.#engine.updateAll(this.#targets)
  }

  /** 官方 `UpdateCombo(combo, hitObjectColour)`。`rewinding`：官方 `IGameplayClock.IsRewinding`。 */
  updateCombo(timeMs: number, combo: number, hitColour: number | null, rewinding = false): void {
    this.update(timeMs)
    if (combo === this.#lastDisplayedCombo) return

    // 先把可能还挂着的计数变换立刻做完
    this.#counter.setCountWithoutRolling(this.#lastDisplayedCombo)
    this.#lastDisplayedCombo = combo

    const engine = this.#engine
    if (rewinding) {
      // Hide() = FadeOut()
      new Sequence(engine).to(this.#rootAlpha, 0, 0, EASING_NONE)
      return
    }

    if (combo === 0) {
      this.#counter.setCurrent(0)
      this.#explosion.setCurrent(0)
      new Sequence(engine).to(this.#rootAlpha, 0, 400, EASING_OUT)
      return
    }

    // this.FadeInFromZero().Then().Delay(1000).FadeOut(300)
    new Sequence(engine)
      .to(this.#rootAlpha, 0, 0, EASING_NONE)
      .to(this.#rootAlpha, 1, 0, EASING_NONE)
      .andThen()
      .delay(1000)
      .to(this.#rootAlpha, 0, 300, EASING_NONE)

    // counter.ScaleTo(1.5f).ScaleTo(0.8f, 250, Easing.Out).OnComplete(c => c.SetCountWithoutRolling(combo))
    new Sequence(engine)
      .to(this.#counterScale, 1.5, 0, EASING_NONE)
      .to(this.#counterScale, 0.8, 250, EASING_OUT)
      .onComplete(() => this.#counter.setCountWithoutRolling(combo))

    // counter.Delay(250).ScaleTo(1f).ScaleTo(1.1f, 60).Then().ScaleTo(1f, 30)
    new Sequence(engine)
      .delay(250)
      .to(this.#counterScale, 1, 0, EASING_NONE)
      .to(this.#counterScale, 1.1, 60, EASING_NONE)
      .andThen()
      .to(this.#counterScale, 1, 30, EASING_NONE)

    this.#explosionColour = hitColour
    this.#explosion.setCountWithoutRolling(combo)
    // explosion.ScaleTo(1.5f).ScaleTo(1.9f, 400, Easing.Out).FadeOutFromOne(400)
    new Sequence(engine)
      .to(this.#explosionScale, 1.5, 0, EASING_NONE)
      .to(this.#explosionScale, 1.9, 400, EASING_OUT)
      .to(this.#explosionAlpha, 1, 0, EASING_NONE)
      .to(this.#explosionAlpha, 0, 400, EASING_NONE)
  }

  /** 官方 `showCombo.BindValueChanged`：HUD 显示状态变了才从当前 alpha 起 300ms OutQuint 淡向 1 / 0。 */
  setHudVisible(timeMs: number, visible: boolean): void {
    if (visible === this.#hudVisible) return
    this.#hudVisible = visible
    this.update(timeMs)
    new Sequence(this.#engine).to(this.#hudAlpha, visible ? 1 : 0, HUD_FADE_MS, EASING_OUT_QUINT)
  }

  /** 跳转之后重新对齐：隐藏、清掉全部变换，计数定到 `combo`（本仓的需要，官方没有对应物）。 */
  reset(combo: number): void {
    for (const target of [this.#root, this.#counterTarget, this.#explosionTarget]) for (const prop of target.props) this.#engine.clear(prop)
    this.#counter.reset(combo)
    this.#explosion.reset(combo)
    this.#explosionColour = null
    this.#lastDisplayedCombo = combo
  }
}
