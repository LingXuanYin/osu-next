// #159 osu! 横屏触屏：触点 → 光标位置与左 / 右键。逐段移植官方 `OsuTouchInputMapper`（参照树 tag latest-20261126，
// `osu.Game.Rulesets.Osu/UI/OsuTouchInputMapper.cs`，只读核对）。纯状态机，不碰 DOM；`engine/InputCapture.ts` 把触摸指针喂进来、
// 把吐出的光标与按键交给和鼠标、键盘同一条点击管线。
//
// 规则（行号是上面那个文件的）：
//   - 新触点要按哪个键：已有触点按着左键就按右键，否则按左键（:65-67）。这个键已经被别的触点按着时不按，但触点照样跟踪（:69-70）。
//   - 落在一个还能判定的圆圈上的触点是「直接触点」（:73，`CheckScreenSpaceActionPressJudgeable`）。
//   - 谁来带光标（`updatePositionTracking`，:91-123）：直接触点总是接管；没人带光标时新触点接管；
//     当前带光标的不是直接触点、且累计移动不到 100 单位（:30 `distance_before_position_tracking_lock_in`）时新触点接管；
//     否则新触点不带光标，而且原来带光标的触点若还按着键，就把那个键松开、它此后不再算按键（:115-122），好让后面两根手指左右交替点。
//   - 先挪光标、再按键（:79-83「Important to update position before triggering the pressed action」）。
//   - 只有带光标的触点移动时挪光标（:135-137）；每个触点都累计自己的移动距离（:127-131）。
//   - 抬起：松开它的键；它带着光标的话，此后没人带光标（:145-157）。
// 本仓的门：Relax（`AllowGameplayInputs = false`）与 Autopilot（`AllowUserCursorMovement = false`）由游玩屏在点击管线的出口处理，
// 这里照常吐出按键与光标；官方的「触屏禁用游玩点击」设置本仓没有，按缺省（不禁用）处理。

export type OsuTouchAction = 'leftButton' | 'rightButton'

export type OsuTouchOutput =
  | { readonly kind: 'cursor'; readonly x: number; readonly y: number }
  | { readonly kind: 'press'; readonly action: OsuTouchAction }
  | { readonly kind: 'release'; readonly action: OsuTouchAction }

/** 官方 `distance_before_position_tracking_lock_in`（逻辑单位）。 */
export const OSU_TOUCH_LOCK_IN_DISTANCE_UNITS = 100

interface TrackedTouch {
  readonly id: number
  action: OsuTouchAction | null
  readonly directTouch: boolean
  distanceTravelled: number
  lastX: number
  lastY: number
}

export class OsuTouchInputMapper {
  /** 按按下先后排列（官方 `trackedTouches`，旧在前）。 */
  readonly #touches: TrackedTouch[] = []
  #positionTracking: TrackedTouch | null = null
  readonly #lockInDistance: () => number

  /** `lockInDistance`：100 个逻辑单位折合成坐标所用的单位（游玩屏传 CSS 像素）。每次移动现取，旋转屏幕后不陈旧。 */
  constructor(lockInDistance: () => number) {
    this.#lockInDistance = lockInDistance
  }

  /** 触点按下。`directCircleTouch`：落点上有还能判定的圆圈。同一 id 重复按下先按抬起处理旧的。 */
  down(id: number, x: number, y: number, directCircleTouch: boolean): OsuTouchOutput[] {
    const out = this.up(id)
    const action: OsuTouchAction = this.#touches.some((t) => t.action === 'leftButton') ? 'rightButton' : 'leftButton'
    const shouldResultInAction = this.#touches.every((t) => t.action !== action)
    const touch: TrackedTouch = { id, action: shouldResultInAction ? action : null, directTouch: directCircleTouch, distanceTravelled: 0, lastX: x, lastY: y }
    this.#updatePositionTracking(touch, out)
    this.#touches.push(touch)
    if (this.#positionTracking === touch) out.push({ kind: 'cursor', x, y })
    if (shouldResultInAction) out.push({ kind: 'press', action })
    return out
  }

  move(id: number, x: number, y: number): OsuTouchOutput[] {
    const touch = this.#touches.find((t) => t.id === id)
    if (touch === undefined) return []
    touch.distanceTravelled += Math.hypot(x - touch.lastX, y - touch.lastY)
    touch.lastX = x
    touch.lastY = y
    return this.#positionTracking === touch ? [{ kind: 'cursor', x, y }] : []
  }

  up(id: number): OsuTouchOutput[] {
    const index = this.#touches.findIndex((t) => t.id === id)
    if (index < 0) return []
    const touch = this.#touches[index]!
    const out: OsuTouchOutput[] = []
    if (touch.action !== null) out.push({ kind: 'release', action: touch.action })
    if (this.#positionTracking === touch) this.#positionTracking = null
    this.#touches.splice(index, 1)
    return out
  }

  /** 全部抬起（暂停、失焦）：每个还按着的键松开一次。 */
  releaseAll(): OsuTouchOutput[] {
    const out: OsuTouchOutput[] = []
    for (const t of this.#touches) if (t.action !== null) out.push({ kind: 'release', action: t.action })
    this.#touches.length = 0
    this.#positionTracking = null
    return out
  }

  /** 仍被跟踪的触点数。 */
  get activeTouchCount(): number {
    return this.#touches.length
  }

  #updatePositionTracking(touch: TrackedTouch, out: OsuTouchOutput[]): void {
    const current = this.#positionTracking
    if (touch.directTouch || current === null || (!current.directTouch && current.distanceTravelled < this.#lockInDistance())) {
      this.#positionTracking = touch
      return
    }
    if (current.action !== null) {
      out.push({ kind: 'release', action: current.action })
      current.action = null
    }
  }
}
