// 应用级菜单光标的运动模型（17e 段 A）：官方 `MenuCursorContainer` 里光标本体（`activeCursor`）的透明度、缩放、旋转，
// 加上叠层（`AdditiveLayer`）的透明度，以及按下 / 松开 / 拖动旋转 / PopIn / PopOut 怎么驱动它们。
// 出处：osu `pinned-b11b274d` 的 `osu.Game/Graphics/Cursor/MenuCursorContainer.cs`（行号写在各方法上）；
// 缓动与插值参照 `pinned-framework-2026.629.0`（`Easing.cs`、`Interpolation.cs`、`TransformableExtensions.cs`）。
// 不碰 DOM、不读时钟：时间全由调用方传入（毫秒，同一时基）。显隐的判据、提供者的切换、DOM 事件的翻译在 `cursorDisplay.ts`。
import { applyEasing } from '../storyboard/easing.ts'

// 官方 Easing 序号（osu.Framework/Graphics/Easing.cs:11-44，从 0 起数；同 `src/modes/osu/cursorVisuals.ts` 的写法）。
const EASING_IN = 2
const EASING_OUT_QUINT = 13
const EASING_OUT_ELASTIC = 25
const EASING_OUT_ELASTIC_QUARTER = 27

/** 一个可动属性。官方的变换语义（`Transform` / `TransformableExtensions`）：新变换以「此刻的值」为起点，同一属性上后发的变换覆盖先发的；瞬时赋值取消进行中的变换。 */
class Property {
  private base: number
  private from = 0
  private target = 0
  private startMs = 0
  private durationMs = 0
  private easing = 0
  private animating = false

  constructor(initial: number) {
    this.base = initial
  }

  get(nowMs: number): number {
    if (!this.animating) return this.base
    const elapsed = nowMs - this.startMs
    if (elapsed < 0) return this.from
    if (elapsed >= this.durationMs) return this.target
    return this.from + (this.target - this.from) * applyEasing(this.easing, elapsed / this.durationMs)
  }

  /** 瞬时赋值（官方直接给属性赋值、或 `FadeTo(x)` 不带时长）。 */
  set(value: number): void {
    this.animating = false
    this.base = value
  }

  /** 变换到 `target`：起点是此刻的值。 */
  to(target: number, durationMs: number, easing: number, nowMs: number): void {
    this.from = this.get(nowMs)
    this.target = target
    this.startMs = nowMs
    this.durationMs = durationMs
    this.easing = easing
    this.animating = true
  }
}

/** 光标的一帧姿态：本体透明度、缩放（不含用户尺寸）、旋转（度，顺时针为正）、叠层透明度。 */
export interface MenuCursorPose {
  readonly alpha: number
  readonly scale: number
  readonly rotation: number
  readonly additiveAlpha: number
}

/** `MenuCursorContainer.cs:287-292`：拖动旋转的三态。 */
type DragRotationState = 'notDragging' | 'dragStarted' | 'rotating'

/** 官方 `Update` 里漂移与旋转用的两个距离（`MenuCursorContainer.cs:136`、`:153`）。 */
const FLOAT_PIVOT_DISTANCE = 60
const ROTATE_START_DISTANCE = 80
/** `Interpolation.ValueAt(0.04f, …)` 的 time 参数（`MenuCursorContainer.cs:139`）。 */
const PIVOT_DRIFT_TIME = 0.04
/** `MenuCursorContainer.cs:160`：旋转角的固定偏移（度）。 */
const ROTATION_OFFSET_DEGREES = 24.3

export class MenuCursorMotion {
  // 初始是「已收起」的姿态：官方的光标一开始被 `GlobalCursorDisplay` 置为 Hidden，第一次可见时 PopIn 从这里出发。
  private readonly alpha = new Property(0)
  private readonly scale = new Property(0.6)
  private readonly rotation = new Property(0)
  private readonly additiveAlpha = new Property(0)

  private dragState: DragRotationState = 'notDragging'
  private pivotX = 0
  private pivotY = 0
  private lastMoveX = 0
  private lastMoveY = 0

  pose(nowMs: number): MenuCursorPose {
    return {
      alpha: this.alpha.get(nowMs),
      scale: this.scale.get(nowMs),
      rotation: this.rotation.get(nowMs),
      additiveAlpha: this.additiveAlpha.get(nowMs),
    }
  }

  /** `PopIn`（`:219-226`）：250 ms OutQuint 淡到 1，400 ms OutQuint 缩放回 1；没在拖动时旋转 400 ms OutQuint 回 0。 */
  popIn(nowMs: number): void {
    this.alpha.to(1, 250, EASING_OUT_QUINT, nowMs)
    this.scale.to(1, 400, EASING_OUT_QUINT, nowMs)
    if (this.dragState === 'notDragging') this.rotation.to(0, 400, EASING_OUT_QUINT, nowMs)
  }

  /** `PopOut`（`:228-235`）：250 ms OutQuint 淡到 0，250 ms In 缩到 0.6；没在拖动时旋转同 PopIn。 */
  popOut(nowMs: number): void {
    this.alpha.to(0, 250, EASING_OUT_QUINT, nowMs)
    this.scale.to(0.6, 250, EASING_IN, nowMs)
    if (this.dragState === 'notDragging') this.rotation.to(0, 400, EASING_OUT_QUINT, nowMs)
  }

  /**
   * 鼠标按下（`:175-196`）。调用方只在菜单光标是当前提供者时调用（官方 `:177` 的 `State.Value == Visible`）；`rotateEnabled` 是此刻的设置 `CursorRotation`（`:185`）。
   * 缩放先瞬时回 1 再 800 ms OutQuint 到 0.90；叠层先瞬时归 0 再 800 ms OutQuint 到 1。
   * 开着旋转且还没在旋转时，记下按下点、进入 DragStarted；已经在旋转就不重设圆心（`:187` 注释）。
   */
  mouseDown(x: number, y: number, nowMs: number, rotateEnabled: boolean): void {
    this.scale.set(1)
    this.scale.to(0.9, 800, EASING_OUT_QUINT, nowMs)
    this.additiveAlpha.set(0)
    this.additiveAlpha.to(1, 800, EASING_OUT_QUINT, nowMs)
    if (rotateEnabled && this.dragState !== 'rotating') {
      this.dragState = 'dragStarted'
      this.pivotX = x
      this.pivotY = y
      // 与官方的一处差别：官方 `lastMovePosition` 只在移动事件里更新，按下到第一次移动之间它还是上一次拖动留下的旧值（首次是 (0, 0)），
      // 圆心会朝旧值漂几帧。这里把「当前位置」置为按下点，和票面写的「向当前位置漂移」一致。
      this.lastMoveX = x
      this.lastMoveY = y
    }
  }

  /**
   * 鼠标移动（`:143-172`）。只有按下后（DragStarted / Rotating）才有事：离按下点超过 80 进入旋转；旋转中且距离非零时，
   * 目标角 = atan2(−dx, dy) 换成度加 24.3，沿最短方向 120 ms OutQuint 转过去（`:162-168`，当前角取此刻的值）。
   */
  mouseMove(x: number, y: number, nowMs: number): void {
    if (this.dragState === 'notDragging') return
    this.lastMoveX = x
    this.lastMoveY = y
    const dx = x - this.pivotX
    const dy = y - this.pivotY
    const distance = Math.hypot(dx, dy)
    if (this.dragState === 'dragStarted' && distance > ROTATE_START_DISTANCE) this.dragState = 'rotating'
    if (this.dragState === 'rotating' && distance > 0) {
      let degrees = (Math.atan2(-dx, dy) * 180) / Math.PI + ROTATION_OFFSET_DEGREES
      const current = this.rotation.get(nowMs)
      let diff = (degrees - current) % 360
      if (diff < -180) diff += 360
      if (diff > 180) diff -= 360
      degrees = current + diff
      this.rotation.to(degrees, 120, EASING_OUT_QUINT, nowMs)
    }
  }

  /**
   * 鼠标松开（`:199-216`）。`anyButtonStillPressed` 为真时什么都不做（`:201` 的 `HasAnyButtonPressed`）；否则叠层先瞬时到 1 再 500 ms OutQuint 淡出，
   * 缩放从此刻的值 500 ms OutElastic 回 1；拖动过的话旋转用 400 × (0.5 + |当前角| / 960) ms OutElasticQuarter 回 0、拖动结束。
   */
  mouseUp(anyButtonStillPressed: boolean, nowMs: number): void {
    if (anyButtonStillPressed) return
    this.additiveAlpha.set(1)
    this.additiveAlpha.to(0, 500, EASING_OUT_QUINT, nowMs)
    this.scale.to(1, 500, EASING_OUT_ELASTIC, nowMs)
    if (this.dragState !== 'notDragging') {
      this.rotation.to(0, 400 * (0.5 + Math.abs(this.rotation.get(nowMs) / 960)), EASING_OUT_ELASTIC_QUARTER, nowMs)
      this.dragState = 'notDragging'
    }
  }

  /**
   * 每帧一次（`Update`，`:131-141`）：拖动中、离按下点超过 60 时，按下点向当前位置漂移一小步。
   * 官方写的是 `Interpolation.ValueAt(0.04f, 按下点, 当前位置, 0, Clock.ElapsedFrameTime)`：插值系数 = 0.04 / 帧时长（毫秒），
   * 帧时长为 0 时返回起点（`Interpolation.cs:356-357`）。没有夹取：官方就是这样写的，帧时长越短漂得越多。
   */
  update(elapsedFrameMs: number): void {
    if (this.dragState === 'notDragging') return
    if (Math.hypot(this.lastMoveX - this.pivotX, this.lastMoveY - this.pivotY) <= FLOAT_PIVOT_DISTANCE) return
    if (elapsedFrameMs === 0) return
    const t = PIVOT_DRIFT_TIME / elapsedFrameMs
    this.pivotX += t * (this.lastMoveX - this.pivotX)
    this.pivotY += t * (this.lastMoveY - this.pivotY)
  }
}
