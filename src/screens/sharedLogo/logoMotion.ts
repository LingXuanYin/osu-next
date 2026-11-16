// 117（A-02、A-09、A-14）：logo 自身的几层容器变换（纯逻辑，时钟由调用方传入，不碰 DOM）。
//
// 官方 OsuLogo（pinned-b11b274d，osu.Game/Screens/Menu/OsuLogo.cs）把 logo 套在几层容器里（:117-248），每层各管一件事：
//   - logoHoverContainer：悬停 ScaleTo(1.1, 500, OutElastic)，离开 ScaleTo(1, 500, OutElastic)（:416-427；只有设了 Action 才放大，:418）。
//   - logoBounceContainer：左键按下 ScaleTo(0.9, 1000, Out)，松开 ScaleTo(1, 500, OutElastic)（:385-398）；
//     拖动时位移 = 偏移 × len^0.6 / len（「橡皮筋」，:440-448），松开 MoveTo(0, 800, OutElastic)（:450-454）。
//   - logoAmplitudeContainer：曲目在走时每帧 Damp 到 1 − max(0, 最大振幅 − 0.4) × 0.04，底数 0.9、指数是帧间隔（:368-373）。
//   - logoBeatContainer（包着频谱环、球与 Impact 环，:154-240）：每拍 ScaleTo(1 − 0.02·adj, 60, Out).Then().ScaleTo(1, 2·拍长, OutQuint)（:321-323）。
//   - 三角纹的 Velocity：每拍在 60 ms 之后 += adj × (kiai ? 6 : 3)（:344-347）；曲目在走时每帧 Damp 到 0.5 × (kiai ? 4 : 2)、底数 0.995，
//     不在走时 Damp 到 0.5、底数 0.9（:375-379）。
// 「从当前值起」：同一属性上新加的变换从它开始那一刻的值走（框架 Transformable 的语义），这里每次都先把通道停在当前值再接新段。
// Damp 是 osu-framework `Interpolation.Damp(start, final, base, exponent) = Lerp(start, final, 1 − base^exponent)`（Interpolation.cs:27-33）。

import { Easing, applyEasing } from '../../storyboard/easing.ts'

/** OsuLogo.cs:419。 */
export const LOGO_HOVER_SCALE = 1.1
/** OsuLogo.cs:419、:426。 */
const HOVER_MS = 500
/** OsuLogo.cs:389。 */
export const LOGO_PRESS_SCALE = 0.9
const PRESS_MS = 1000
/** OsuLogo.cs:397。 */
const RELEASE_MS = 500
/** OsuLogo.cs:445：drag 距离的指数。 */
const DRAG_EXPONENT = 0.6
/** OsuLogo.cs:452。 */
const DRAG_RETURN_MS = 800
/** OsuLogo.cs:103、:322：early_activation，拍上压缩的时长。 */
const BEAT_ATTACK_MS = 60
/** OsuLogo.cs:322：压缩幅度系数。 */
const BEAT_DEPTH = 0.02
/** OsuLogo.cs:368、:373。 */
const AMPLITUDE_CUTOFF = 0.4
const AMPLITUDE_DEPTH = 0.04
const AMPLITUDE_DAMP_BASE = 0.9
/** OsuLogo.cs:105、:375、:379。 */
export const TRIANGLES_PAUSED_VELOCITY = 0.5
const TRIANGLES_RUNNING_DAMP_BASE = 0.995
const TRIANGLES_PAUSED_DAMP_BASE = 0.9
/** OsuLogo.cs:344-346：三角纹提速在 early_activation 之后。 */
const TRIANGLES_BUMP_DELAY_MS = 60

interface Seg {
  readonly t0: number
  readonly t1: number
  readonly from: number
  readonly to: number
  readonly ease: Easing
}

/** 一条可动属性：没有活动段时是 base；段按开始时刻排，`[t0, t1)` 内按缓动走。 */
class Channel {
  base: number
  segs: Seg[] = []
  constructor(value: number) {
    this.base = value
  }
  at(now: number): number {
    let value = this.base
    for (const s of this.segs) {
      if (now < s.t0) break
      if (now < s.t1) return s.from + (s.to - s.from) * applyEasing(s.ease, (now - s.t0) / (s.t1 - s.t0))
      value = s.to
    }
    return value
  }
  /** 停在当前值（官方新变换从当前值起），之后的段从这里接。 */
  settle(now: number): void {
    this.base = this.at(now)
    this.segs = []
  }
  set(now: number, value: number): void {
    this.settle(now)
    this.base = value
  }
  tween(now: number, to: number, ms: number, ease: Easing): void {
    this.settle(now)
    this.segs.push({ t0: now, t1: now + ms, from: this.base, to, ease })
  }
}

export interface LogoMotionValues {
  /** logoHoverContainer 的缩放。 */
  readonly hoverScale: number
  /** logoBounceContainer 的缩放。 */
  readonly bounceScale: number
  /** logoBounceContainer 的位移（logo 本地单位，即「logo 贴图边长 = 460」那一套，换成 px 由调用方乘）。 */
  readonly dragX: number
  readonly dragY: number
  /** logoAmplitudeContainer 的缩放。 */
  readonly amplitudeScale: number
  /** logoBeatContainer 的缩放。 */
  readonly beatScale: number
  /** 三角纹的 Velocity（1 = 基准速度）。 */
  readonly trianglesVelocity: number
}

export interface LogoMotionFrame {
  /** 曲目时钟在走（官方 `musicController.CurrentTrack.IsRunning`）。 */
  readonly running: boolean
  /** 此刻是不是 kiai（官方 `IsKiaiTime`）。 */
  readonly kiai: boolean
  /** 这一帧的最大声道振幅（官方 `CurrentAmplitudes.Maximum`）；只在 running 时读。 */
  readonly maxAmplitude: number
}

export interface LogoMotion {
  /** 指针进入 / 离开（进入时只有 `enlarge` 为真才放大，官方「有 Action 才放大」）。 */
  hover(now: number, inside: boolean, enlarge: boolean): void
  press(now: number): void
  release(now: number): void
  /** 拖动中：从按下点起的原始偏移（logo 本地单位）。 */
  drag(now: number, dx: number, dy: number): void
  dragEnd(now: number): void
  /** 新拍（OnNewBeat）：拍长、amplitudeAdjust、此拍是否 kiai。 */
  beat(now: number, beatLengthMs: number, amplitude: number, kiai: boolean): void
  /** 每帧推进 Damp（帧间隔由本对象自己记）。 */
  update(now: number, frame: LogoMotionFrame): void
  values(now: number): LogoMotionValues
}

/** 官方 OsuLogo.cs:442-447：拖动偏移按长度的 0.6 次方收缩。 */
export function rubberBand(dx: number, dy: number): { x: number; y: number } {
  const len = Math.hypot(dx, dy)
  if (len <= 0) return { x: 0, y: 0 }
  const k = Math.pow(len, DRAG_EXPONENT) / len
  return { x: dx * k, y: dy * k }
}

/** osu-framework Interpolation.Damp。 */
export function damp(start: number, final: number, base: number, exponent: number): number {
  return start + (final - start) * (1 - Math.pow(base, exponent))
}

export function createLogoMotion(): LogoMotion {
  const hover = new Channel(1)
  const bounce = new Channel(1)
  const dragX = new Channel(0)
  const dragY = new Channel(0)
  const beatScale = new Channel(1)
  let amplitudeScale = 1
  let velocity = TRIANGLES_PAUSED_VELOCITY
  let lastUpdate: number | null = null
  const pendingBumps: { at: number; amount: number }[] = []

  function applyBumps(now: number): void {
    for (let i = 0; i < pendingBumps.length; ) {
      if (pendingBumps[i]!.at <= now) {
        velocity += pendingBumps[i]!.amount
        pendingBumps.splice(i, 1)
      } else i++
    }
  }

  return {
    hover(now, inside, enlarge) {
      if (inside) {
        if (enlarge) hover.tween(now, LOGO_HOVER_SCALE, HOVER_MS, Easing.OutElastic)
      } else hover.tween(now, 1, HOVER_MS, Easing.OutElastic)
    },
    press(now) {
      bounce.tween(now, LOGO_PRESS_SCALE, PRESS_MS, Easing.Out)
    },
    release(now) {
      bounce.tween(now, 1, RELEASE_MS, Easing.OutElastic)
    },
    drag(now, dx, dy) {
      const p = rubberBand(dx, dy)
      dragX.set(now, p.x)
      dragY.set(now, p.y)
    },
    dragEnd(now) {
      dragX.tween(now, 0, DRAG_RETURN_MS, Easing.OutElastic)
      dragY.tween(now, 0, DRAG_RETURN_MS, Easing.OutElastic)
    },
    beat(now, beatLengthMs, amplitude, kiai) {
      const low = 1 - BEAT_DEPTH * amplitude
      beatScale.settle(now)
      beatScale.segs.push({ t0: now, t1: now + BEAT_ATTACK_MS, from: beatScale.base, to: low, ease: Easing.Out })
      beatScale.segs.push({ t0: now + BEAT_ATTACK_MS, t1: now + BEAT_ATTACK_MS + 2 * beatLengthMs, from: low, to: 1, ease: Easing.OutQuint })
      pendingBumps.push({ at: now + TRIANGLES_BUMP_DELAY_MS, amount: amplitude * (kiai ? 6 : 3) })
    },
    update(now, frame) {
      const elapsed = lastUpdate === null ? 0 : Math.max(0, now - lastUpdate)
      lastUpdate = now
      applyBumps(now)
      if (frame.running) {
        const target = 1 - Math.max(0, frame.maxAmplitude - AMPLITUDE_CUTOFF) * AMPLITUDE_DEPTH
        amplitudeScale = damp(amplitudeScale, target, AMPLITUDE_DAMP_BASE, elapsed)
        velocity = damp(velocity, TRIANGLES_PAUSED_VELOCITY * (frame.kiai ? 4 : 2), TRIANGLES_RUNNING_DAMP_BASE, elapsed)
      } else {
        velocity = damp(velocity, TRIANGLES_PAUSED_VELOCITY, TRIANGLES_PAUSED_DAMP_BASE, elapsed)
      }
    },
    values(now) {
      return {
        hoverScale: hover.at(now),
        bounceScale: bounce.at(now),
        dragX: dragX.at(now),
        dragY: dragY.at(now),
        amplitudeScale,
        beatScale: beatScale.at(now),
        trianglesVelocity: velocity,
      }
    },
  }
}
