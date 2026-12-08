// 17b S1：osu 游玩反馈视觉的纯曲线（不 import Pixi、不碰 DOM；渲染层 S2 只做映射）。
//
// 每个导出旁的 `出处` 是官方 `pinned-b11b274d`（osu.Game.Rulesets.Osu 等）或 `pinned-framework-2026.629.0`
// 的 file:line，`git show` 回源核过（副本在 .tmp/17b/evidence/seg1/src-*.cs.txt、fw-*.cs.txt，行号即原文行号）。
// 缓动一律经 `applyEasing`（src/storyboard/easing.ts，序号对齐 framework `Easing` 枚举，本文件的 EASE_* 常量照抄序号）。
//
// 单位：时间毫秒（谱面时间）；位置 osu!pixel（512x384 playfield）；透明度 0..1；缩放为倍数。
// 「过渡」语义照 framework：`tweenValue` 早于起点取 from、到终点及以后取 to；多条同属性过渡按
// `TargetGroupingTransformTracker` 的替换规则处理（新过渡到来时，旧过渡在那一刻冻结，新过渡从冻结值读起点）。

import type { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import { Easing, applyEasing } from '../../storyboard/easing.ts'
import { HitResult, isHit, isMiss, isTick } from '../../scoring/hitResult.ts'
import { latestTriggeredBeat } from '../../shell/beatSync.ts'

/** `Precision.DOUBLE_EPSILON`（osu.Framework/Utils/Precision.cs:23，= 1e-7），`Precision.AlmostEquals` 的默认容差。 */
const PRECISION_EPS = 1e-7

/**
 * 一条过渡在 `tMs` 的值：早于起点取 `from`，到终点及以后取 `to`，中间按缓动插值。`durationMs <= 0` 即瞬时。
 * framework 的 `Transform.Apply` 语义（`Transform.cs` 的 `Apply` 与 `DefaultEasingFunction`）。
 */
export function tweenValue(from: number, to: number, startMs: number, durationMs: number, easing: Easing, tMs: number): number {
  if (tMs < startMs) return from
  if (!(durationMs > 0) || tMs >= startMs + durationMs) return to
  return from + (to - from) * applyEasing(easing, (tMs - startMs) / durationMs)
}

// ---------------------------------------------------------------------------------------------
// 摇晃（miss / 被挡住的按下）
// ---------------------------------------------------------------------------------------------

/** `DrawableHitCircle.cs:72-74` 的摇晃容器 `ShakeDuration = 30`。 */
export const SHAKE_DURATION_MS = 30
/** `DrawableExtensions.cs:19` 的 `shakeMagnitude = 8`（osu!px，容器局部坐标，只动 X 轴）。 */
export const SHAKE_MAGNITUDE_PX = 8

/**
 * 一条摇晃链在 `dtMs`（相对链开始）处的 X 位移。`startX` 是链开始时的位移（替掉旧链时为旧链冻结的值）。
 * 出处 `DrawableExtensions.cs:25-36`（`dur` = 30）：
 *   :25 MoveToX(+m, dur/2, OutSine)   [0, 15]
 *   :26 MoveToX(-m, dur, InOutSine)   [15, 45]
 *   :32 MoveToX(+m, dur, InOutSine)   [45, 75]
 *   :33 MoveToX(-m, dur, InOutSine)   [75, 105]
 *   :36 MoveToX(0, dur/2, InSine)     [105, 120]
 * 总长 4·dur = 120 ms。`:29` 的 maximumLength 为 null 时走满四段（`DrawableHitCircle` 的调用不传上限）。
 */
function shakeChainValue(startX: number, dtMs: number, duration: number, magnitude: number): number {
  const half = duration / 2
  const segments = [
    { offsetMs: 0, durationMs: half, easing: Easing.OutSine, target: magnitude },
    { offsetMs: half, durationMs: duration, easing: Easing.InOutSine, target: -magnitude },
    { offsetMs: half + duration, durationMs: duration, easing: Easing.InOutSine, target: magnitude },
    { offsetMs: half + 2 * duration, durationMs: duration, easing: Easing.InOutSine, target: -magnitude },
    { offsetMs: half + 3 * duration, durationMs: half, easing: Easing.InSine, target: 0 },
  ]
  let from = startX
  for (const s of segments) {
    if (dtMs < s.offsetMs) return from
    if (dtMs < s.offsetMs + s.durationMs) return tweenValue(from, s.target, s.offsetMs, s.durationMs, s.easing, dtMs)
    from = s.target
  }
  return from
}

/**
 * 摇晃位移（X，osu!px）在 `nowMs`：`pressesMs` 是这个圆圈上每一次被挡住/太早的按下时刻。
 *
 * 连着两次摇晃时，新的这次替掉旧的（`osu.Framework/Graphics/Transforms/TargetGroupingTransformTracker.cs`）：
 *   - `:225-256` AddTransform：新过渡插入后，把排在它之后、同属性的过渡全部移除（排序键 `Transform.cs:72-82`：
 *     先 StartTime、再 TransformID）；此时还没开始的旧段在这里就被丢掉。
 *   - `:121-151` 新过渡第一次 apply 时（`:128-150`），排在前面、还没走完的同属性旧过渡被 `Apply(新起点)` 冻结到
 *     新起点的值，然后移除（`RemoveCompletedTransforms` 默认 true，`Transformable.cs:86`，所以 tCanRewind 为假）。
 *   - `:153-157` 新过渡 `ReadIntoStartValue` 读到的正是那个冻结值。
 * 所以新链从旧链在按下时刻的位移接着走，旧链不再继续；新链完整走 120 ms。第一次按下的起点是 0。
 */
export function shakeOffsetAt(pressesMs: readonly number[], nowMs: number, duration = SHAKE_DURATION_MS, magnitude = SHAKE_MAGNITUDE_PX): number {
  const presses = [...pressesMs].sort((a, b) => a - b)
  let activeStart = 0 // 最近一次按下的链的起始位移
  let activePress = -Infinity
  for (const p of presses) {
    if (p > nowMs) break
    // 新链的起点 = 旧链在 p 时刻的值（旧链不存在时为 0）
    const frozen = activePress === -Infinity ? 0 : shakeChainValue(activeStart, p - activePress, duration, magnitude)
    activeStart = frozen
    activePress = p
  }
  if (activePress === -Infinity) return 0
  return shakeChainValue(activeStart, nowMs - activePress, duration, magnitude)
}

// ---------------------------------------------------------------------------------------------
// 跟随点（滑条之间的 follow point）
// ---------------------------------------------------------------------------------------------

/** `FollowPointConnection.cs:20` SPACING = 32。 */
export const FOLLOW_POINT_SPACING_PX = 32
/** `FollowPointConnection.cs:21` PREEMPT = 800。 */
export const FOLLOW_POINT_PREEMPT_MS = 800
/** `OsuHitObject.cs:37` PREEMPT_MIN = 450（AR 上限对应的 preempt）。 */
const PREEMPT_MIN_MS = 450

export type FollowPointKind = 'circle' | 'slider' | 'spinner'

/** 连线的起点。时间取 `GetEndTime()`，位置取 `StackedEndPosition`（`FollowPointConnection.cs:58-61`）；`timePreemptMs` 即 `OsuHitObject.TimePreempt`。 */
export interface FollowPointStart {
  readonly kind: FollowPointKind
  readonly endTimeMs: number
  readonly endX: number
  readonly endY: number
  readonly timePreemptMs: number
}

/**
 * 跟随点淡入 / 缩放 / 位移 / 淡出的固定时长（ms）：官方 `FollowPointConnection.cs:95`（`const float duration = 400`，ppy/osu PR 38820）。
 * 注释写明它是 stable 的 `HitObjectManager.TimeFadeIn` 常数 400，不用 `OsuHitObject.TimeFadeIn`（`OsuModHidden` 会改它；AR 高于 10.3 时它也低于 400）。
 */
export const FOLLOW_POINT_DURATION_MS = 400

/** 连线的终点。时间取 `StartTime`，位置取 `StackedPosition`（`FollowPointConnection.cs:60`）；`scale` 即 `HitObject.Scale`。 */
export interface FollowPointEnd {
  readonly kind: FollowPointKind
  readonly startTimeMs: number
  readonly x: number
  readonly y: number
  readonly scale: number
  readonly newCombo: boolean
}

/** 一个跟随点的静态参数（几何与时间）；动画用 `followPointStateAt`。 */
export interface FollowPoint {
  readonly startX: number
  readonly startY: number
  readonly endX: number
  readonly endY: number
  readonly rotationDeg: number
  /** 出现时刻 = fadeOutTime − preempt（`FollowPointConnection.cs:122`）。 */
  readonly fadeInMs: number
  /** 开始消失的时刻 = startTime + fraction × duration（`:121`）。 */
  readonly fadeOutMs: number
  readonly endScale: number
}

/**
 * 跳过判定（`FollowPointLifetimeEntry.cs:82`）：没有终点、终点是新连击、两端任一是转盘，都不画。
 * 滑条两端都照画（官方只跳过转盘，不跳过滑条）。
 */
export function followPointLinkSkipped(start: FollowPointStart, end: FollowPointEnd | null): boolean {
  return end === null || end.newCombo || start.kind === 'spinner' || end.kind === 'spinner'
}

/**
 * 一条连线上的全部跟随点（`FollowPointConnection.cs`）：
 *   :63-65 `distance = (int)length`（截断成整数），`rotation = atan2(dy, dx)` 转成度；
 *   :69   `for (d = (int)(SPACING*1.5) = 48; d < distance - SPACING; d += SPACING)`：首点距起点 48 px，之后每 32 px，
 *         末点距终点仍大于 32 px；
 *   :71-73 `fraction = d / distance`，点从 `start + (fraction-0.1)·vec` 滑到 `start + fraction·vec`；
 *   :114-122 `duration = end.StartTime - startTime`，`preempt = 800 · min(1, start.TimePreempt / 450)`，
 *         `fadeOut = startTime + fraction·duration`，`fadeIn = fadeOut - preempt`。
 */
export function followPointsBetween(start: FollowPointStart, end: FollowPointEnd | null): FollowPoint[] {
  if (end === null || followPointLinkSkipped(start, end)) return []
  const dx = end.x - start.endX
  const dy = end.y - start.endY
  const distance = Math.trunc(Math.hypot(dx, dy))
  const rotationDeg = Math.atan2(dy, dx) * (180 / Math.PI)
  const startTime = start.endTimeMs
  const duration = end.startTimeMs - startTime
  const preempt = FOLLOW_POINT_PREEMPT_MS * Math.min(1, start.timePreemptMs / PREEMPT_MIN_MS)
  const points: FollowPoint[] = []
  for (let d = Math.trunc(FOLLOW_POINT_SPACING_PX * 1.5); d < distance - FOLLOW_POINT_SPACING_PX; d += FOLLOW_POINT_SPACING_PX) {
    const fraction = d / distance
    const fadeOutMs = startTime + fraction * duration
    points.push({
      startX: start.endX + (fraction - 0.1) * dx,
      startY: start.endY + (fraction - 0.1) * dy,
      endX: start.endX + fraction * dx,
      endY: start.endY + fraction * dy,
      rotationDeg,
      fadeInMs: fadeOutMs - preempt,
      fadeOutMs,
      endScale: end.scale,
    })
  }
  return points
}

/**
 * 单个跟随点在 `tMs` 的状态；还没出生、或已经消失（`fadeOut + TimeFadeIn` 之后 `Expire`）时为 null。
 *   :82-93 `fp.Position = start`，`fp.Scale = 1.5·S`，`fp.Alpha = 0`，之后在 fadeIn 起：
 *          FadeIn(duration)（线性，`:97`）、ScaleTo(S, duration, Out)、MoveTo(end, duration, Out)，`duration` 是固定 400（`:95`，`FOLLOW_POINT_DURATION_MS`）；
 *   `:100` 在 fadeOut 起 FadeOut(duration)（线性），然后 Expire。
 */
export function followPointStateAt(p: FollowPoint, tMs: number): { x: number; y: number; alpha: number; scale: number } | null {
  const d = FOLLOW_POINT_DURATION_MS
  if (tMs < p.fadeInMs || tMs >= p.fadeOutMs + d) return null
  const x = tweenValue(p.startX, p.endX, p.fadeInMs, d, Easing.Out, tMs)
  const y = tweenValue(p.startY, p.endY, p.fadeInMs, d, Easing.Out, tMs)
  const scale = tweenValue(1.5 * p.endScale, p.endScale, p.fadeInMs, d, Easing.Out, tMs)
  const alpha =
    tMs < p.fadeOutMs
      ? tweenValue(0, 1, p.fadeInMs, d, Easing.None, tMs)
      : tweenValue(1, 0, p.fadeOutMs, d, Easing.None, tMs)
  return { x, y, alpha, scale }
}

// ---------------------------------------------------------------------------------------------
// kiai 闪光（KiaiFlash）
// ---------------------------------------------------------------------------------------------

/** `KiaiFlash.cs:22` EarlyActivationMilliseconds = 80：拍前 80 ms 就开始淡入，使峰值落在拍点上。 */
export const KIAI_EARLY_MS = 80
/** `KiaiFlash.cs:16` fade_length = 80。 */
export const KIAI_FADE_MS = 80
/** `KiaiFlash.cs:18` flash_opacity = 0.25f。 */
export const KIAI_FLASH_OPACITY = 0.25

/** 一拍的时刻、拍长与 kiai（`beatSync.ts` 的 `TriggeredBeat` 同形，这里只要这三项）。 */
export interface KiaiBeat {
  readonly timeMs: number
  readonly beatLengthMs: number
  readonly kiai: boolean
}

/** 一拍的淡出段：`KiaiFlash.cs:41` FadeOut(max(80, BL − 80), OutSine)，即 0.25 → 0。早于拍点时为 0。 */
function kiaiFallOpacity(beat: KiaiBeat, tMs: number): number {
  if (tMs < beat.timeMs) return 0
  const span = Math.max(KIAI_FADE_MS, beat.beatLengthMs - KIAI_FADE_MS)
  return tweenValue(KIAI_FLASH_OPACITY, 0, beat.timeMs, span, Easing.OutSine, tMs)
}

/**
 * kiai 闪光的透明度（`KiaiFlash.cs:33-41`）：每个 kiai 拍开一条 `FadeTo(0.25, 80, OutQuint).Then().FadeOut(D, OutSine)`，
 * 其中淡入起点是 `拍点 − 80`（`:39`，经 `BeatSyncedContainer.cs:110` 提前量），拍点到峰值，`D = max(80, BL − 80)`（`:41`）。
 *
 * 前一拍的淡出可能还没走完（BL < 160 时会重叠）：新一拍的淡入开始时，旧的淡出被切断、冻结在那一刻的值，新淡入从那里读起点
 * （`TargetGroupingTransformTracker.cs:121-151` + `:153-157`，与 `shakeOffsetAt` 同一条替换规则）。
 * 只有 `latest` 与 `previous` 两拍能在 `tMs` 处有值（BL ≥ 80 时成立）。非 kiai 的拍不触发淡入（`:33-35`），
 * 所以 `latest` 不是 kiai 时，前一拍的淡出照常走完，不被切断。
 *
 * @param latest 最近一次触发的那一拍（拍点不晚于 `tMs + KIAI_EARLY_MS`）
 * @param previous 它之前的那一拍，没有则为 null
 */
export function kiaiFlashAlpha(tMs: number, latest: KiaiBeat, previous: KiaiBeat | null): number {
  const previousAt = (t: number): number => (previous !== null && previous.kiai ? kiaiFallOpacity(previous, t) : 0)
  const riseStart = latest.timeMs - KIAI_EARLY_MS
  if (latest.kiai && tMs >= riseStart && tMs < latest.timeMs) {
    return tweenValue(previousAt(riseStart), KIAI_FLASH_OPACITY, riseStart, KIAI_EARLY_MS, Easing.OutQuint, tMs)
  }
  if (latest.kiai && tMs >= latest.timeMs) return kiaiFallOpacity(latest, tMs)
  return previousAt(tMs)
}

/**
 * 按谱面在 `tMs` 的拍算 kiai 闪光透明度（`beatSync.ts` 的 `latestTriggeredBeat` 给出最近一拍，再取它之前一拍）。
 * 暂停时调用方不要用这个值（官方暂停时用 `EffectControlPoint.DEFAULT`，不闪，`BeatSyncedContainer.cs:119-122`）。
 */
export function kiaiFlashAlphaAt(controlPoints: ControlPointInfo, tMs: number): number {
  const latest = latestTriggeredBeat(controlPoints, tMs, KIAI_EARLY_MS)
  // 拍点之前一点点的时刻触发的那一拍，就是 latest 的前一拍
  const before = latestTriggeredBeat(controlPoints, latest.beatTimeMs - KIAI_EARLY_MS - 1e-6, KIAI_EARLY_MS)
  return kiaiFlashAlpha(
    tMs,
    { timeMs: latest.beatTimeMs, beatLengthMs: latest.beatLengthMs, kiai: latest.kiai },
    { timeMs: before.beatTimeMs, beatLengthMs: before.beatLengthMs, kiai: before.kiai },
  )
}

// ---------------------------------------------------------------------------------------------
// 跟随圈（滑条球上的 follow circle）：未抓取 / 追踪 / 脱手 / 结束 + tick 脉冲
// ---------------------------------------------------------------------------------------------

/** `DrawableSliderBall.cs:19` FOLLOW_AREA = 2.4。 */
export const FOLLOW_CIRCLE_AREA = 2.4

export type FollowCircleEventKind = 'press' | 'release' | 'end' | 'tick'

/**
 * 跟随圈的事件：`press`/`release` 是追踪状态的切换（`FollowCircle.cs:34-46`，时刻取 `max(Time.Current, StartTime)`），
 * `tick` 是滑条 tick / 折返点命中（`FollowCircle.cs:91-95`，取该物件的 `HitStateUpdateTime`），
 * `end` 是滑条尾命中（`FollowCircle.cs:83-88`，取 `DrawableObject.HitStateUpdateTime`，见该处注释）。
 */
export interface FollowCircleEvent {
  readonly kind: FollowCircleEventKind
  readonly timeMs: number
}

export interface FollowCircleState {
  readonly scale: number
  readonly alpha: number
}

/** 逐帧写进去的可复用读数（`followCircleInto` 的输出）。 */
export interface FollowCircleStateOut {
  scale: number
  alpha: number
}

export interface TweenSegment {
  readonly startMs: number
  readonly durationMs: number
  readonly easing: Easing
  readonly to: number
}

/** 一组过渡在 `tMs` 的值：从 `from`（组开始时冻结的值）起，依次执行各段；早于某段起点时停在它之前的值。 */
export function evalSegments(from: number, segments: readonly TweenSegment[], tMs: number): number {
  let value = from
  for (const s of segments) {
    if (tMs < s.startMs) return value
    if (tMs < s.startMs + s.durationMs) return tweenValue(value, s.to, s.startMs, s.durationMs, s.easing, tMs)
    value = s.to
  }
  return value
}

/** 编译好的时间线的一步：这个事件处理完之后，scale、alpha 各自「从哪个值起、还剩哪些过渡」。 */
export interface FollowCircleStep {
  readonly atMs: number
  readonly scaleFrom: number
  readonly scaleSegments: readonly TweenSegment[]
  readonly alphaFrom: number
  readonly alphaSegments: readonly TweenSegment[]
}

/**
 * 跟随圈的编译结果：事件按时间排好序、逐个折叠，每个事件处理完的状态存一份快照。事件不变就不用重编，逐帧用 `followCircleInto` 只读（没有排序、没有 map、没有新数组）。
 * `kinds` / `times` 是编译时的输入（调用方给的顺序），`followCircleTimelineMatches` 用它们判断事件有没有变。
 */
export interface FollowCircleTimeline {
  readonly kinds: readonly FollowCircleEventKind[]
  readonly times: readonly number[]
  readonly steps: readonly FollowCircleStep[]
}

/**
 * 跟随圈事件折叠成时间线（只在事件变了的时候调用，会分配；逐帧读用 `followCircleInto`）。无事件时为「未抓取」：scale 1、alpha 0（`FollowCircle.cs:64-71`，`onHitObjectApplied` 的 ScaleTo(1).FadeOut()）。
 * 事件按时间逐个折叠：每个事件只冻结并替换它实际改动的属性（替换规则同 `shakeOffsetAt`，framework 按属性分组：`TargetGroupingTransformTracker.cs:121-151`）。
 *   press / release / end 同时改 scale 与 alpha，各自先冻结两条属性的当前值；tick 只在脉冲时改 scale（`DefaultFollowCircle.cs:62` 的 `if` 不成立时不调用 ScaleTo，
 *   所以不脉冲的 tick 不切断在途的 scale，也不动 alpha）。
 *   press   `DefaultFollowCircle.cs:33-41` / `ArgonFollowCircle.cs:62-70`：若 alpha≈0 先瞬时 ScaleTo(1)（`Precision.AlmostEquals`），
 *           再 ScaleTo(2.4, 300, OutQuint) 与 FadeIn(300, OutQuint)。
 *   release `DefaultFollowCircle.cs:44-50` / `ArgonFollowCircle.cs:73-79`：ScaleTo(2.4·1.2, 150, OutQuint) 与 FadeTo(0, 150, OutQuint)。
 *   end     `DefaultFollowCircle.cs:52-58` / `ArgonFollowCircle.cs:81-87`：ScaleTo(1, 300, OutQuint) 与 FadeOut(150, OutQuint)。
 *           结束之后不再响应追踪切换（`FollowCircle.cs:36-37` 的 `DrawableObject.Judged` 早退）。
 *   tick    `DefaultFollowCircle.cs:60-68` / `ArgonFollowCircle.cs:89-97`：只有当前 Scale.X ≥ 2.4·0.98 才脉冲：
 *           ScaleTo(2.4·1.08, 40, OutQuint).Then().ScaleTo(2.4, 200, OutQuint)。
 */
export function compileFollowCircle(events: readonly FollowCircleEvent[]): FollowCircleTimeline {
  const kinds = events.map((e) => e.kind)
  const times = events.map((e) => e.timeMs)
  const ordered = events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => a.event.timeMs - b.event.timeMs || a.index - b.index)
    .map((x) => x.event)
  const steps: FollowCircleStep[] = []
  let scaleFrom = 1
  let alphaFrom = 0
  let scaleSegments: TweenSegment[] = []
  let alphaSegments: TweenSegment[] = []
  let ended = false
  for (const ev of ordered) {
    if (ended) continue
    const t = ev.timeMs
    const scaleNow = evalSegments(scaleFrom, scaleSegments, t)
    const alphaNow = evalSegments(alphaFrom, alphaSegments, t)
    // 只切断本事件真正要改的属性（官方 ScaleTo 只替换 Scale，FadeIn/FadeOut 只替换 Alpha；framework 的替换按属性分组）。
    // tick 只在脉冲时才动 Scale，不脉冲时什么都不切。
    const pulses = ev.kind === 'tick' && scaleNow >= FOLLOW_CIRCLE_AREA * 0.98
    const touchesScale = ev.kind !== 'tick' || pulses
    const touchesAlpha = ev.kind === 'press' || ev.kind === 'release' || ev.kind === 'end'
    if (touchesScale) {
      scaleFrom = scaleNow
      scaleSegments = []
    }
    if (touchesAlpha) {
      alphaFrom = alphaNow
      alphaSegments = []
    }
    switch (ev.kind) {
      case 'press':
        if (Math.abs(alphaNow) <= PRECISION_EPS) scaleSegments.push({ startMs: t, durationMs: 0, easing: Easing.None, to: 1 })
        scaleSegments.push({ startMs: t, durationMs: 300, easing: Easing.OutQuint, to: FOLLOW_CIRCLE_AREA })
        alphaSegments.push({ startMs: t, durationMs: 300, easing: Easing.OutQuint, to: 1 })
        break
      case 'release':
        scaleSegments.push({ startMs: t, durationMs: 150, easing: Easing.OutQuint, to: FOLLOW_CIRCLE_AREA * 1.2 })
        alphaSegments.push({ startMs: t, durationMs: 150, easing: Easing.OutQuint, to: 0 })
        break
      case 'end':
        scaleSegments.push({ startMs: t, durationMs: 300, easing: Easing.OutQuint, to: 1 })
        alphaSegments.push({ startMs: t, durationMs: 150, easing: Easing.OutQuint, to: 0 })
        ended = true
        break
      case 'tick':
        if (pulses) {
          scaleSegments.push({ startMs: t, durationMs: 40, easing: Easing.OutQuint, to: FOLLOW_CIRCLE_AREA * 1.08 })
          scaleSegments.push({ startMs: t + 40, durationMs: 200, easing: Easing.OutQuint, to: FOLLOW_CIRCLE_AREA })
        }
        break
    }
    steps.push({ atMs: t, scaleFrom, scaleSegments: scaleSegments.slice(), alphaFrom, alphaSegments: alphaSegments.slice() })
  }
  return { kinds, times, steps }
}

/** 事件列表（按调用方给的顺序）和编译时的输入逐项相同吗：相同就不用重编。不分配。 */
export function followCircleTimelineMatches(timeline: FollowCircleTimeline, events: readonly FollowCircleEvent[]): boolean {
  if (timeline.kinds.length !== events.length) return false
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!
    if (timeline.kinds[i] !== e.kind || timeline.times[i] !== e.timeMs) return false
  }
  return true
}

/** 跟随圈在 `tMs` 的缩放与透明度，写进 `out`：取最后一个时刻不晚于 `tMs` 的快照，从它的起点值与剩余过渡读出。不分配。 */
export function followCircleInto(timeline: { readonly steps: readonly FollowCircleStep[] }, tMs: number, out: FollowCircleStateOut): void {
  const steps = timeline.steps
  let i = steps.length - 1
  while (i >= 0 && steps[i]!.atMs > tMs) i--
  if (i < 0) {
    out.scale = 1
    out.alpha = 0
    return
  }
  const step = steps[i]!
  out.scale = evalSegments(step.scaleFrom, step.scaleSegments, tMs)
  out.alpha = evalSegments(step.alphaFrom, step.alphaSegments, tMs)
}

export function followCircleAt(events: readonly FollowCircleEvent[], tMs: number): FollowCircleState {
  const out: FollowCircleStateOut = { scale: 1, alpha: 0 }
  followCircleInto(compileFollowCircle(events), tMs, out)
  return out
}

// ---------------------------------------------------------------------------------------------
// 判定文字
// ---------------------------------------------------------------------------------------------

export type JudgementVariant = 'default' | 'argon'

/**
 * 这个判定出什么字；`null` = 不出字。
 *   default：`DrawableOsuJudgement.cs:92-94`，`IsHit && IsTick` 不出字（`IsTick` 包含滑条尾，`HitResult.cs:248-258`）。
 *            LargeTickMiss / IgnoreMiss 在默认（Triangles）皮肤下走 `OsuTrianglesSkinTransformer.cs:26-29` 的圆点
 *            `DefaultJudgementPieceSliderTickMiss`，不是文字。
 *   argon：`OsuArgonSkinTransformer.cs:32-34` LargeTickHit / SliderTailHit 不出字；`:36-38` IgnoreMiss / LargeTickMiss
 *          换成 `ArgonJudgementPieceSliderTickMiss`，那是一个圆点（`ArgonJudgementPieceSliderTickMiss.cs:31-38`），不是文字。
 * 池：osu 只给 8 种判定建了池（`osu.Game.Rulesets.Osu/UI/OsuPlayfield.cs:78-87`：Great、Ok、Meh、Miss、LargeTickHit、
 *     SliderTailHit、LargeTickMiss、IgnoreMiss）。判定文字只在 `OsuPlayfield.cs:197` 经池取得；池里没有的判定
 *     `JudgementPooler.Get` 返回 null（`osu.Game/Rulesets/UI/JudgementPooler.cs:33-38`），不出东西。
 *     所以 8 种以外的判定（Good、Perfect、SmallTickHit、SmallBonus、LargeBonus 等）一律返回 null。
 * 文字内容：`TextJudgementPiece.cs:32-33`，`Result.GetDescription().ToUpperInvariant()`，描述见 `HitResult.cs` 的 `[Description]`。
 */
export function judgementTextFor(variant: JudgementVariant, result: HitResult): string | null {
  if (variant === 'default') {
    if (isHit(result) && isTick(result)) return null
  } else {
    if (result === HitResult.LargeTickHit || result === HitResult.SliderTailHit) return null
    if (result === HitResult.IgnoreMiss || result === HitResult.LargeTickMiss) return null
  }
  switch (result) {
    case HitResult.Miss:
      return 'MISS'
    case HitResult.Meh:
      return 'MEH'
    case HitResult.Ok:
      return 'OK'
    case HitResult.Great:
      return 'GREAT'
    default:
      return null
  }
}

/** 去掉 readonly：`writeJudgementText` 逐帧写进同一个对象。 */
export type MutableJudgementTextState = { -readonly [K in keyof JudgementTextState]: JudgementTextState[K] }

export interface JudgementTextState {
  readonly text: string
  /** 判定组件本体（文字 + 背景）的透明度、缩放、纵向偏移（osu!px）与旋转（度）。 */
  readonly pieceAlpha: number
  readonly pieceScale: number
  readonly pieceOffsetY: number
  readonly pieceRotationDeg: number
  /** 文字自身的透明度与缩放。默认皮肤命中只动 X 轴，Argon 两轴一起动。 */
  readonly textAlpha: number
  readonly textScaleX: number
  readonly textScaleY: number
}

/**
 * 判定文字在 `tMs` 的状态；没有文字或 `tMs < hitMs` 时为 null。`hitMs` 是判定时刻（`DrawableJudgement.cs:123`
 * `BeginAbsoluteSequence(Result.TimeAbsolute)`）。
 *   本体 alpha（两个皮肤都一样）：FadeOutFromOne(800) 线性（`DefaultJudgementPiece.cs:53`、`ArgonJudgementPiece.cs:75,88`）。
 *   default 命中：`DrawableOsuJudgement.cs:105-109` 文字 X 瞬时 0.8，再 ScaleTo(1.2, 1800, OutQuint)。
 *   default miss：`DefaultJudgementPiece.cs:41-50`：ScaleTo(1.6) 瞬时，ScaleTo(1, 100, In)，MoveTo(0)，MoveToOffset((0,100), 800, InQuint)，
 *                 RotateTo(0)，RotateTo(40, 800, InQuint)。文字 X 保持基础缩放 0.85（`DefaultJudgementPiece.cs:29`）。
 *   argon 命中：`ArgonJudgementPiece.cs:88-93` 文字 FadeInFromZero(300, OutQuint)，ScaleTo(1) 瞬时，ScaleTo(1.2, 1800, OutQuint)。
 *   argon miss：`ArgonJudgementPiece.cs:73-85`，动作同 default miss，但 Argon 的 miss 直接在本体上做（不改文字透明度）。
 */
export function writeJudgementText(out: MutableJudgementTextState, variant: JudgementVariant, result: HitResult, hitMs: number, tMs: number): boolean {
  const text = judgementTextFor(variant, result)
  if (text === null || tMs < hitMs) return false
  out.text = text
  out.pieceAlpha = tweenValue(1, 0, hitMs, 800, Easing.None, tMs)
  if (isMiss(result)) {
    out.pieceScale = tweenValue(1.6, 1, hitMs, 100, Easing.In, tMs)
    out.pieceOffsetY = tweenValue(0, 100, hitMs, 800, Easing.InQuint, tMs)
    out.pieceRotationDeg = tweenValue(0, 40, hitMs, 800, Easing.InQuint, tMs)
    out.textAlpha = 1
    out.textScaleX = variant === 'argon' ? 1 : 0.85
    out.textScaleY = 1
    return true
  }
  out.pieceScale = 1
  out.pieceOffsetY = 0
  out.pieceRotationDeg = 0
  if (variant === 'argon') {
    const textScale = tweenValue(1, 1.2, hitMs, 1800, Easing.OutQuint, tMs)
    out.textAlpha = tweenValue(0, 1, hitMs, 300, Easing.OutQuint, tMs)
    out.textScaleX = textScale
    out.textScaleY = textScale
    return true
  }
  out.textAlpha = 1
  out.textScaleX = tweenValue(0.8, 1.2, hitMs, 1800, Easing.OutQuint, tMs)
  out.textScaleY = 1
  return true
}

/** 分配新对象的版本（测试与一次性读数用）；渲染层逐帧用 `writeJudgementText`，不分配。 */
export function judgementTextAt(variant: JudgementVariant, result: HitResult, hitMs: number, tMs: number): JudgementTextState | null {
  const out: MutableJudgementTextState = { text: '', pieceAlpha: 0, pieceScale: 1, pieceOffsetY: 0, pieceRotationDeg: 0, textAlpha: 1, textScaleX: 1, textScaleY: 1 }
  return writeJudgementText(out, variant, result, hitMs, tMs) ? out : null
}

// ---------------------------------------------------------------------------------------------
// miss：物件本体的淡出（没有旋转、没有缩放）
// ---------------------------------------------------------------------------------------------

export type MissPart = 'circle' | 'sliderBody' | 'sliderTail' | 'sliderRepeat' | 'sliderTick'

/**
 * 物件 miss 时的透明度（1 → 0）。官方物件本体没有旋转、没有位移、没有缩放（逐条核过，见报告）：
 *   circle      `DrawableHitCircle.cs:220-222` FadeOut(100)，线性
 *   sliderBody  `DrawableSlider.cs:351-355` FadeOut(240)，线性
 *   sliderTail  `DrawableSliderTail.cs:104-106` FadeOut(100)，线性
 *   sliderRepeat `DrawableSliderRepeat.cs:96,106-108` FadeOut(min(300, SpanDuration))，线性
 *   sliderTick  `DrawableSliderTick.cs:19,90-91` FadeOut(150, OutQuint)
 * 「旋转 250 ms」只在判定文字上（`DefaultJudgementPiece.cs:49-50`，见 `judgementTextAt`），不在物件上。
 */
export function missAlphaAt(part: MissPart, missMs: number, tMs: number, spanDurationMs = Infinity): number {
  switch (part) {
    case 'circle':
      return tweenValue(1, 0, missMs, 100, Easing.None, tMs)
    case 'sliderBody':
      return tweenValue(1, 0, missMs, 240, Easing.None, tMs)
    case 'sliderTail':
      return tweenValue(1, 0, missMs, 100, Easing.None, tMs)
    case 'sliderRepeat':
      return tweenValue(1, 0, missMs, Math.min(300, spanDurationMs), Easing.None, tMs)
    case 'sliderTick':
      return tweenValue(1, 0, missMs, 150, Easing.OutQuint, tMs)
  }
}

// ---------------------------------------------------------------------------------------------
// Argon 滑条 tick miss 圆点（LargeTickMiss / IgnoreMiss）：缩放与淡出。圆点颜色由渲染层按判定结果取。
// ---------------------------------------------------------------------------------------------

/** `ArgonSliderScorePoint.cs:19` 的 `SIZE = 12`；`ArgonJudgementPieceSliderTickMiss.cs:37` 用它作圆点直径（osu!px）。 */
export const ARGON_TICK_MISS_DIAMETER_PX = 12
/** `ArgonJudgementPieceSliderTickMiss.cs:35` `Blending = BlendingParameters.Additive`：圆点用加法混合，渲染层据此设混合模式。 */
export const ARGON_TICK_MISS_BLENDING = 'additive' as const

export interface ArgonTickMissState {
  /** 圆点缩放倍数：判定瞬间 1.4，之后 150 ms 内 Out 缓动回 1。 */
  readonly scale: number
  /** 圆点透明度：600 ms 线性淡出。 */
  readonly alpha: number
}

/**
 * Argon 的 tick miss 圆点在 `tMs` 的状态（`ArgonJudgementPieceSliderTickMiss.cs:41-47` 的 `PlayAnimation`）。
 *   - `ScaleTo(1.4f)` 瞬时，`ScaleTo(1f, 150, Easing.Out)`：`tweenValue(1.4, 1, missMs, 150, Easing.Out, tMs)`。
 *   - `FadeOutFromOne(600)`：默认缓动 `Easing.None`（`TransformableExtensions.cs:315`），线性。
 *   - 圆点颜色是 `colours.ForHitResult(result)`（`:36`），由渲染层按判定结果取色，这里不写色值；混合方式见 `ARGON_TICK_MISS_BLENDING`。
 *   - 只对 LargeTickMiss、IgnoreMiss 成立（`OsuArgonSkinTransformer.cs:36-38` 的路由），其他判定返回 null。
 *   - `tMs < missMs`（判定时刻之前）返回 null。
 */
export function writeArgonTickMiss(out: { scale: number; alpha: number }, result: HitResult, missMs: number, tMs: number): boolean {
  if (result !== HitResult.LargeTickMiss && result !== HitResult.IgnoreMiss) return false
  if (tMs < missMs) return false
  out.scale = tweenValue(1.4, 1, missMs, 150, Easing.Out, tMs)
  out.alpha = tweenValue(1, 0, missMs, 600, Easing.None, tMs)
  return true
}

/** 分配新对象的版本（测试与一次性读数用）；渲染层逐帧用 `writeArgonTickMiss`，不分配。 */
export function argonTickMissAt(result: HitResult, missMs: number, tMs: number): ArgonTickMissState | null {
  const out = { scale: 1, alpha: 1 }
  return writeArgonTickMiss(out, result, missMs, tMs) ? out : null
}

// ---------------------------------------------------------------------------------------------
// Argon 命中圈命中后的变换
// ---------------------------------------------------------------------------------------------

/** 设置「打击动画」关掉时圆圈被打后整体淡出的时长（`DrawableHitCircle.cs:221-222` 的 `this.FadeOut(60, Easing.Out)`，e643ee3；#10 A4）。 */
export const HIT_ANIMATIONS_OFF_FADE_MS = 60

/**
 * 设置「打击动画」关时圆圈（含滑条头）整体的淡出系数（0..1）：从 `HitStateUpdateTime` 起 60 ms、`Easing.Out`。
 * 它作用在 `DrawableHitCircle` 自己，所以与圈内各层（Argon 的 800 / 640 ms、旧版的 240 ms）的淡出沿树相乘，渲染层乘到各层上。
 */
export function hitAnimationsOffFadeAlpha(hitMs: number, tMs: number): number {
  return tweenValue(1, 0, hitMs, HIT_ANIMATIONS_OFF_FADE_MS, Easing.Out, tMs)
}

/** 去掉 readonly：`writeArgonHitCircle` 逐帧写进同一个对象。 */
export type MutableArgonHitCircleState = { -readonly [K in keyof ArgonHitCircleState]: ArgonHitCircleState[K] }

export interface ArgonHitCircleState {
  /** 圈内数字（`:174` FadeOut(75)）。 */
  readonly numberAlpha: number
  /** 外层填充、内层填充与内层渐变（`:178-183` FadeOut(150, OutQuint)）。 */
  readonly fillAlpha: number
  /** 边框尺寸比例（`:195` ResizeTo(Size·0.8 + 边框厚度, 400, OutElasticHalf)；边框厚度部分由渲染层补）。 */
  readonly borderSizeRatio: number
  /** kiai 圆（`:199-200`）的尺寸比例与透明度。 */
  readonly kiaiSizeRatio: number
  readonly kiaiAlpha: number
  /** 外层渐变（`:204-211`，延迟 150/12 ms）：尺寸比例、白化程度（FadeColour(White, 80)）与透明度（之后 FadeOut(150)）。 */
  readonly outerGradientSizeRatio: number
  readonly outerGradientWhite: number
  readonly outerGradientAlpha: number
  /** 闪光层（`:214-229`）：开启击中光效时 FadeTo(1, 150, OutQuint)；关闭时再 FadeOut(150, OutQuint)。 */
  readonly flashAlpha: number
  /** 整个圈（`:219` FadeOut(800, OutQuad) 或 `:228` FadeOut(640, OutQuad)）。 */
  readonly wholeAlpha: number
}

/** `ArgonMainCirclePiece.cs:158-233` 的击中分支（`BeginAbsoluteSequence(HitStateUpdateTime)` 起算，`:160`）。 */
export function writeArgonHitCircle(out: MutableArgonHitCircleState, hitMs: number, hitLighting: boolean, tMs: number): void {
  const shrink = 0.8 // :170 shrink_size
  const outerDelay = 150 / 12 // :204 BeginDelayedSequence(flash_in_duration / 12)
  out.flashAlpha = hitLighting
    ? tweenValue(0, 1, hitMs, 150, Easing.OutQuint, tMs) // :216-217
    : tMs < hitMs + 150
      ? tweenValue(0, 1, hitMs, 150, Easing.OutQuint, tMs) // :224
      : tweenValue(1, 0, hitMs + 150, 150, Easing.OutQuint, tMs) // :225-226
  out.numberAlpha = tweenValue(1, 0, hitMs, 75, Easing.None, tMs)
  out.fillAlpha = tweenValue(1, 0, hitMs, 150, Easing.OutQuint, tMs)
  out.borderSizeRatio = tweenValue(1, shrink, hitMs, 400, Easing.OutElasticHalf, tMs)
  out.kiaiSizeRatio = tweenValue(1, shrink, hitMs, 400, Easing.OutElasticHalf, tMs)
  out.kiaiAlpha = tweenValue(1, 0, hitMs, 150, Easing.OutQuint, tMs)
  out.outerGradientSizeRatio = tweenValue(1, shrink, hitMs + outerDelay, 400, Easing.OutElasticHalf, tMs)
  out.outerGradientWhite = tweenValue(0, 1, hitMs + outerDelay, 80, Easing.None, tMs)
  out.outerGradientAlpha = tweenValue(1, 0, hitMs + outerDelay + 80, 150, Easing.None, tMs)
  out.wholeAlpha = tweenValue(1, 0, hitMs, hitLighting ? 800 : 640, Easing.OutQuad, tMs)
}

/** 分配新对象的版本（测试与一次性读数用）；渲染层逐帧用 `writeArgonHitCircle`，不分配。 */
export function argonHitCircleAt(hitMs: number, hitLighting: boolean, tMs: number): ArgonHitCircleState {
  const out: MutableArgonHitCircleState = {
    numberAlpha: 1,
    fillAlpha: 1,
    borderSizeRatio: 1,
    kiaiSizeRatio: 1,
    kiaiAlpha: 1,
    outerGradientSizeRatio: 1,
    outerGradientWhite: 0,
    outerGradientAlpha: 1,
    flashAlpha: 0,
    wholeAlpha: 1,
  }
  writeArgonHitCircle(out, hitMs, hitLighting, tMs)
  return out
}

// ---------------------------------------------------------------------------------------------
// 17b S2b：Argon 命中圈的几何常数、边框颜色变换、颜色在线性空间的插值
// ---------------------------------------------------------------------------------------------

/** `ArgonMainCirclePiece.cs:51` circle_size = `OsuHitObject.OBJECT_DIMENSIONS`（128 × 128，osu!px）。 */
export const ARGON_CIRCLE_SIZE = 128
/** `ArgonMainCirclePiece.cs:27` BORDER_THICKNESS = (OBJECT_RADIUS × 2) × (2 / 58)。 */
export const ARGON_BORDER_THICKNESS = ARGON_CIRCLE_SIZE * (2 / 58)

/** `ArgonMainCirclePiece.cs:166` fade_out_time：边框颜色变换的时长（`:188-191` 的 `TransformTo(BorderColour, …, fade_out_time)`，缓动缺省 None）。 */
export const ARGON_BORDER_FADE_MS = 800

export interface ArgonBorderColourState {
  /** 0 = 白（`RingPiece.cs:23` 的 `BorderColour = Color4.White`，命中前的样子），1 = 强调色。线性 RGB 里的插值比例（见 `lerpColourViaLinearRgb`）。 */
  readonly colourMix: number
  /** 竖向渐变上端、下端的透明度（`ColourInfo.GradientVertical(c1 上, c2 下)`）。 */
  readonly topAlpha: number
  readonly bottomAlpha: number
}

/**
 * 命中后边框的颜色（`ArgonMainCirclePiece.cs:185-191`）：从纯白过渡到 `GradientVertical(accent.Opacity(0.5), accent.Opacity(0))`，800 ms 线性。
 * framework 的 `ColourInfo` 过渡按四个角各自插值（`Interpolation.cs:224-235`，起点是单色、终点不是单色，走四角分支）：
 *   - 上端：白（RGB 1,1,1、alpha 1）→ 强调色（alpha 0.5），即 alpha = 1 − 0.5·p；
 *   - 下端：白（alpha 1）→ 强调色（alpha 0），即 alpha = 1 − p；
 *   - RGB 在线性空间里插值（`Interpolation.cs:249-281`），上下两端相同，所以边框只有一个混合比例 p，竖向只有 alpha 在变。
 * `tMs < hitMs` 时 p = 0（纯白、alpha 1）。
 */
export function writeArgonBorderColour(out: { colourMix: number; topAlpha: number; bottomAlpha: number }, hitMs: number, tMs: number): void {
  const p = tweenValue(0, 1, hitMs, ARGON_BORDER_FADE_MS, Easing.None, tMs)
  out.colourMix = p
  out.topAlpha = 1 - 0.5 * p
  out.bottomAlpha = 1 - p
}

/** 分配新对象的版本（测试与一次性读数用）；渲染层逐帧用 `writeArgonBorderColour`，不分配。 */
export function argonBorderColourAt(hitMs: number, tMs: number): ArgonBorderColourState {
  const out = { colourMix: 0, topAlpha: 1, bottomAlpha: 1 }
  writeArgonBorderColour(out, hitMs, tMs)
  return out
}

/**
 * 把「上端 alpha、下端 alpha」的竖向渐变拆成两层同色、normal 混合的精灵：一层 alpha 均匀的（flat），一层纹理自带 alpha 1（上）→ 0（下）线性竖向渐变的（gradient）。
 * 两层叠在一起的结果是 `1 − (1 − flat)·(1 − gradient·(1 − y))`（y 上 0 下 1），在 y 上线性，端点正好是 `topAlpha` 与 `bottomAlpha`：
 *   y = 1：flat = bottomAlpha；y = 0：1 − (1 − bottom)·(1 − g) = top，解得 g = (top − bottom) / (1 − bottom)。
 * 要求 `topAlpha >= bottomAlpha`；`bottomAlpha = 1`（整条都是 1）时 gradient 取 0。
 */
export function splitVerticalAlphaInto(out: { flat: number; gradient: number }, topAlpha: number, bottomAlpha: number): void {
  if (bottomAlpha >= 1) {
    out.flat = 1
    out.gradient = 0
    return
  }
  out.flat = bottomAlpha
  out.gradient = (topAlpha - bottomAlpha) / (1 - bottomAlpha)
}

/** 分配新对象的版本（测试与一次性读数用）；渲染层逐帧用 `splitVerticalAlphaInto`，不分配。 */
export function splitVerticalAlpha(topAlpha: number, bottomAlpha: number): { flat: number; gradient: number } {
  const out = { flat: 1, gradient: 0 }
  splitVerticalAlphaInto(out, topAlpha, bottomAlpha)
  return out
}

/**
 * 命中后边框的外径（osu!px，`ArgonMainCirclePiece.cs:195`）：`ResizeTo(Size × 0.8 + BorderThickness, 400, OutElasticHalf)`，起点是 `Size`（128）。
 * 注意终点 = 128 × 0.8 + 4.4138 = 106.8138，不是 102.4：边框的厚度补在尺寸里，这样缩小后边框外缘不压到内层渐变（`:193-194` 注释）。
 * `argonHitCircleAt().borderSizeRatio` 是同一条缓动、终点 0.8 的比例，不含厚度，渲染层用这个函数。
 */
export function argonBorderSizeAt(hitMs: number, tMs: number): number {
  return tweenValue(ARGON_CIRCLE_SIZE, ARGON_CIRCLE_SIZE * 0.8 + ARGON_BORDER_THICKNESS, hitMs, 400, Easing.OutElasticHalf, tMs)
}

/** `Color4Extensions.cs:18-24`：sRGB 编码 → 线性（GAMMA = 2.4）。 */
function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}
/** `Color4Extensions.cs:34-40`：线性 → sRGB 编码。 */
function linearToSrgb(c: number): number {
  return c < 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
}

/**
 * 两个 0xRRGGBB 颜色在线性 RGB 里按 `t`（0..1）插值，结果取回 sRGB 并四舍五入到 8 位。
 * framework 的 `Color4` 过渡就是这样做的（`Interpolation.cs:249-281`：`ToLinear` 两端、逐通道线性插值、`ToSRGB`）。
 * 官方 `FadeColour` / `TransformTo(Colour…)` 的颜色变化都走这条；Pixi 的 `tint` 是 sRGB 编码的数，这里给出的就是该写进 `tint` 的数。
 */
export function lerpColourViaLinearRgb(from: number, to: number, t: number): number {
  const k = Math.max(0, Math.min(1, t))
  let out = 0
  for (let shift = 16; shift >= 0; shift -= 8) {
    const a = srgbToLinear(((from >> shift) & 0xff) / 255)
    const b = srgbToLinear(((to >> shift) & 0xff) / 255)
    const c = Math.round(linearToSrgb(a + k * (b - a)) * 255)
    out |= Math.max(0, Math.min(255, c)) << shift
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Argon 判定的环爆（RingExplosion，`ArgonJudgementPiece.cs:101-169`）
// ---------------------------------------------------------------------------------------------

/** `:107` thickness = 4（环的边宽，osu!px）。 */
export const ARGON_RING_THICKNESS = 4
/** `:109-110` small_size = 9、large_size = 14（环的外径，osu!px）。 */
export const ARGON_RING_SMALL_SIZE = 9
export const ARGON_RING_LARGE_SIZE = 14

export interface ArgonRingExplosionSpec {
  readonly smallCount: number
  readonly largeCount: number
  /** `:103` travel = 52，Meh 乘 0.3、Ok / Good 乘 0.6（`:124`、`:130`）。 */
  readonly travel: number
}

/**
 * 这个判定的环爆有几个环、飞多远（`:117-138`）。官方只在 `Result.IsHit()` 时建环爆（`:37-43`），其它命中类判定（滑条 tick 等）`switch` 里没有分支，环数为 0。
 * 非命中判定返回 `null`（不建环爆）。
 */
export function argonRingExplosionSpec(result: HitResult): ArgonRingExplosionSpec | null {
  if (!isHit(result)) return null
  switch (result) {
    case HitResult.Meh:
      return { smallCount: 3, largeCount: 0, travel: 52 * 0.3 }
    case HitResult.Ok:
    case HitResult.Good:
      return { smallCount: 4, largeCount: 0, travel: 52 * 0.6 }
    case HitResult.Great:
    case HitResult.Perfect:
      return { smallCount: 4, largeCount: 4, travel: 52 }
    default:
      return { smallCount: 0, largeCount: 0, travel: 52 }
  }
}

export interface ArgonRingDraw {
  /** 方向角，**弧度制直接取 `RNG.NextSingle(0, 360)`**（官方 `:153` 把 [0,360) 的数当弧度送进 `MathF.Cos/Sin`，`:157-158`，分布仍是均匀随机，照搬）。 */
  directionRad: number
  /** 飞行距离，`RNG.NextSingle(travel / 2, travel)`（`:154`）。 */
  distance: number
}

/**
 * 给一次环爆抽每个环的方向与距离（`PlayAnimation`，`:147-168`，`InternalChildren` 的顺序：先全部小环，再全部大环；每个环先抽方向、再抽距离）。
 * `random` 返回 [0,1)（`RNG.NextSingle(min, max)` = `min + (max − min) · u`）。结果写进 `out`（长度被改成环数，数组与其元素对象复用，不新分配）。
 */
export function drawArgonRingExplosion(spec: ArgonRingExplosionSpec, random: () => number, out: ArgonRingDraw[]): void {
  const count = spec.smallCount + spec.largeCount
  while (out.length < count) out.push({ directionRad: 0, distance: 0 })
  out.length = count
  for (let i = 0; i < count; i++) {
    const draw = out[i]!
    draw.directionRad = 360 * random()
    draw.distance = spec.travel / 2 + (spec.travel / 2) * random()
  }
}

/** `:151` start_position_ratio = 0.3。 */
const ARGON_RING_START_RATIO = 0.3

/** 一个环在 `tMs` 相对判定中心的位置（osu!px）：`:156-159` 瞬时放到 0.3 倍距离处，`:161-164` 再 600 ms OutQuint 飞到完整距离。 */
export function writeArgonRingPosition(out: { x: number; y: number }, directionRad: number, distance: number, hitMs: number, tMs: number): void {
  const endX = Math.cos(directionRad) * distance
  const endY = Math.sin(directionRad) * distance
  out.x = tweenValue(endX * ARGON_RING_START_RATIO, endX, hitMs, 600, Easing.OutQuint, tMs)
  out.y = tweenValue(endY * ARGON_RING_START_RATIO, endY, hitMs, 600, Easing.OutQuint, tMs)
}

/** 分配新对象的版本（测试与一次性读数用）；渲染层逐帧用 `writeArgonRingPosition`，不分配。 */
export function argonRingPositionAt(directionRad: number, distance: number, hitMs: number, tMs: number): { x: number; y: number } {
  const out = { x: 0, y: 0 }
  writeArgonRingPosition(out, directionRad, distance, hitMs, tMs)
  return out
}

/** 环爆整体的透明度（`:167` `FadeOutFromOne(1000, OutQuint)`）；还要乘判定本体的淡出（`judgementTextAt().pieceAlpha`，`:88`）。 */
export function argonRingExplosionAlphaAt(hitMs: number, tMs: number): number {
  return tweenValue(1, 0, hitMs, 1000, Easing.OutQuint, tMs)
}

// ---------------------------------------------------------------------------------------------
// 转盘：RPM 读数、淡入、完成态
// ---------------------------------------------------------------------------------------------

/** `DefaultSpinner.cs:117`、`ArgonSpinner.cs:111`：`Math.Truncate(spm).ToString("#0")`，取整（向零截断）。 */
export function spinnerRpmText(rpm: number): string {
  if (!Number.isFinite(rpm)) return '0'
  return String(Math.trunc(rpm) + 0) // + 0 把 -0 归成 0
}

/**
 * RPM 数字的淡入（`DefaultSpinner.cs:121-134`、`ArgonSpinner.cs:122-128`）：`Result.TimeStarted` 之后按
 * `HitObject.TimeFadeIn` 线性淡入（`Clamp`，不超过 1）；还没开始转时为 0。
 */
export function spinnerRpmAlpha(timeStartedMs: number | null, tMs: number, timeFadeInMs: number): number {
  if (timeStartedMs === null) return 0
  if (!(timeFadeInMs > 0)) return tMs >= timeStartedMs ? 1 : 0
  return Math.min(1, Math.max(0, (tMs - timeStartedMs) / timeFadeInMs))
}

export interface ArgonSpinnerGeometry {
  readonly ringFill: number
  readonly ringInnerRadius: number
  readonly progressBackgroundAlpha: number
}

/**
 * Argon 转盘的完成态几何（`ArgonSpinnerRingArc.cs:17-20` 的常数，`:47-48` 的目标值；`ArgonSpinnerProgressArc.cs:71` 的背景透明度）。
 * 目标值由 `Interpolation.DampContinuously(…, 40)` 逐帧逼近（`ArgonSpinnerRingArc.cs:47-48`），那一步由渲染层做。
 * 官方没有「还没转够 / 已转够」文字（b11b274d 全库无此文案），完成态只用几何与颜色。
 */
export function argonSpinnerGeometry(complete: boolean): ArgonSpinnerGeometry {
  return {
    ringFill: complete ? 0.5 : 0.31, // arc_fill_complete / arc_fill（:17-18）
    ringInnerRadius: complete ? 0.02 * 2.2 : 0.02, // arc_radius（:20）与 :48 的 * 2.2
    progressBackgroundAlpha: complete ? 0 : 1, // ArgonSpinnerProgressArc.cs:71
  }
}

/** `DefaultSpinnerDisc.cs:92`：完成时盘的颜色在这么多毫秒内过渡。 */
export const DEFAULT_SPINNER_COMPLETE_FADE_MS = 200

/** `DefaultSpinnerDisc.cs:54-55` 的 normalColour = BlueDark、completeColour = YellowLight（`:188-196` 取值）。 */
export function defaultSpinnerDiscColourKey(complete: boolean): 'yellowLight' | 'blueDark' {
  return complete ? 'yellowLight' : 'blueDark'
}

// ---------------------------------------------------------------------------------------------
// #123：出场压暗（`DrawableOsuHitObject.cs:116-120` 的 `applyDim`）
// ---------------------------------------------------------------------------------------------

/** `applyDim` 的出场颜色 `new Color4(195, 195, 195, 255)`。 */
export const OSU_DIM_TINT = 0xc3c3c3
/** `OsuHitWindows.MISS_WINDOW = 400`（`OsuHitWindows.cs:19`）。 */
const OSU_MISS_WINDOW_MS = 400
/** `applyDim` 里 `FadeColour(Color4.White, 100)` 的时长。 */
const OSU_DIM_RELEASE_MS = 100

/**
 * 压暗这一刻的颜色（0xRRGGBB 灰，写进 tint 与部件自己的颜色相乘；`Drawable.Colour` 沿树相乘）。
 * 官方：`FadeColour(195)` 立即生效，`BeginDelayedSequence(InitialLifetimeOffset − MISS_WINDOW)` 之后 100 ms 变白（Easing.None，颜色在线性 RGB 里插值，`lerpColourViaLinearRgb`）。
 * `sequenceStartMs` 是这组 transform 的起点：物件自己的 `UpdateInitialTransforms` 在 `StartTime − InitialLifetimeOffset`（`DrawableHitObject.cs:472-477`），
 * `InitialLifetimeOffset = TimePreempt`（`DrawableOsuHitObject.cs:124`）⇒ 出场时刻；滑条的尾与折返判定时重新压暗，起点是判定时刻（`osuNestedDimStartMs`）。
 */
export function osuDimTintAt(tMs: number, sequenceStartMs: number, preemptMs: number): number {
  const releaseAt = sequenceStartMs + preemptMs - OSU_MISS_WINDOW_MS
  if (tMs <= releaseAt) return OSU_DIM_TINT
  if (tMs >= releaseAt + OSU_DIM_RELEASE_MS) return 0xffffff
  return lerpColourViaLinearRgb(OSU_DIM_TINT, 0xffffff, (tMs - releaseAt) / OSU_DIM_RELEASE_MS)
}

/**
 * 滑条的尾与折返（`DrawableSlider.cs:44-50` 的 `DimmablePieces` 里的 DHO）这一刻的压暗起点。
 * 它们的压暗挂在自己的 `ApplyCustomUpdateState` 上（`DrawableOsuHitObject.cs:86-90`），而 `DrawableHitObject.UpdateState` 在绝对序列之外调用它（`DrawableHitObject.cs:491`），
 * 所以：出场时（滑条被取用，`StartTime − TimePreempt`）压暗一次；自己判定的那一刻再压暗一次，从判定时刻起算。
 * 滑条自己判定（`DrawableSlider.CheckForResult`：尾已判且到了 `EndTime`）时重跑 `UpdateInitialTransforms`，对它们 `applyDim` 一次（起点在出场时刻），
 * 加在更早时刻的颜色 transform 把之后的同属性 transform 删掉（framework `TargetGroupingTransformTracker.cs:242-253`），于是回到出场那一组（此时早已变白）。
 * `sliderJudgedAtMs`：滑条判定时刻（尾未判时传 `Infinity`）。
 */
export function osuNestedDimStartMs(tMs: number, sliderStartMs: number, sliderPreemptMs: number, judgedAtMs: number | null, sliderJudgedAtMs: number): number {
  if (judgedAtMs !== null && tMs >= judgedAtMs && tMs < sliderJudgedAtMs) return judgedAtMs
  return sliderStartMs - sliderPreemptMs
}

/** 两个 0xRRGGBB 逐通道相乘（`Drawable.Colour` 沿树相乘的结果，取回 8 位）。 */
export function multiplyRgb(a: number, b: number): number {
  let out = 0
  for (let shift = 16; shift >= 0; shift -= 8) out |= Math.round((((a >> shift) & 0xff) * ((b >> shift) & 0xff)) / 255) << shift
  return out
}
