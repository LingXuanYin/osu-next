// #159 触屏玩法共用的多指按区跟踪器，按 pointerId 记录每根手指落在哪个区，同一区被几根手指按住做引用计数，
// 只在 0→1 发 press、1→0 发 release（同一列两根手指不会重复按下）。
// `PointerZoneTracker` 是纯状态机，单测直接喂坐标；`attachPointerZones` 把它挂到元素的 pointer 事件上。

/** 一次区的按下或抬起。`time` 是触发它的那次调用传入的时间。 */
export interface PointerZoneEvent<Z> {
  readonly kind: 'press' | 'release'
  readonly zone: Z
  /** 引起这次事件的手指：同一区被几根手指按住时，是让计数从零开始（press）或归零（release）的那一根。 */
  readonly pointerId: number
  readonly time: number
}

export interface PointerZoneOptions {
  /** 手指按住后滑到别的区：true = 释放旧区、按下新区（mania 列间滑动）；false = 一直算在按下时的区。缺省 false。 */
  readonly slideBetweenZones?: boolean
}

/** 一根被跟踪的手指。`zone` 是它当前占着的区；滑出所有区时为 null，但手指仍被跟踪，滑回某个区时再按下。 */
interface TrackedPointer<Z> {
  zone: Z | null
}

export class PointerZoneTracker<Z> {
  readonly #hitTest: (x: number, y: number) => Z | null
  readonly #slide: boolean
  readonly #pointers = new Map<number, TrackedPointer<Z>>()
  /** 每个区被几根手指按住；只有计数大于 0 的区在表里。 */
  readonly #counts = new Map<Z, number>()

  constructor(hitTest: (x: number, y: number) => Z | null, options: PointerZoneOptions = {}) {
    this.#hitTest = hitTest
    this.#slide = options.slideBetweenZones ?? false
  }

  /** 按下。落点不在任何区时什么也不记录，之后这根手指滑进区也不会按下。同一 pointerId 重复按下时，先按抬起处理旧的。 */
  down(pointerId: number, x: number, y: number, time: number): PointerZoneEvent<Z>[] {
    const events = this.up(pointerId, time)
    const zone = this.#hitTest(x, y)
    if (zone === null) return events
    this.#pointers.set(pointerId, { zone })
    this.#press(zone, pointerId, time, events)
    return events
  }

  /** 移动。只在 `slideBetweenZones` 为 true 时可能产生事件：进入新区先释放旧区、再按下新区；滑到区外只释放旧区，手指继续被跟踪。 */
  move(pointerId: number, x: number, y: number, time: number): PointerZoneEvent<Z>[] {
    const pointer = this.#pointers.get(pointerId)
    if (!this.#slide || pointer === undefined) return []
    const next = this.#hitTest(x, y)
    if (next === pointer.zone) return []
    const events: PointerZoneEvent<Z>[] = []
    if (pointer.zone !== null) this.#release(pointer.zone, pointerId, time, events)
    if (next !== null) this.#press(next, pointerId, time, events)
    pointer.zone = next
    return events
  }

  /** 抬起。未被跟踪的手指（落点在区外，或已抬起）返回空。 */
  up(pointerId: number, time: number): PointerZoneEvent<Z>[] {
    const pointer = this.#pointers.get(pointerId)
    if (pointer === undefined) return []
    this.#pointers.delete(pointerId)
    const events: PointerZoneEvent<Z>[] = []
    if (pointer.zone !== null) this.#release(pointer.zone, pointerId, time, events)
    return events
  }

  /** 取消：与抬起相同。 */
  cancel(pointerId: number, time: number): PointerZoneEvent<Z>[] {
    return this.up(pointerId, time)
  }

  /** 全部释放（失焦、暂停时用）。每个仍在按的区返回且只返回一次 release；之后没有手指被跟踪。 */
  releaseAll(time: number): PointerZoneEvent<Z>[] {
    const events: PointerZoneEvent<Z>[] = []
    for (const [pointerId, pointer] of this.#pointers) {
      if (pointer.zone !== null) this.#release(pointer.zone, pointerId, time, events)
    }
    this.#pointers.clear()
    return events
  }

  isPressed(zone: Z): boolean {
    return this.#counts.has(zone)
  }

  pressedZones(): Z[] {
    return [...this.#counts.keys()]
  }

  /** 仍被跟踪的手指数：按下后、抬起或取消前，含已滑出所有区但还按着的；落在区外的按下不计。 */
  get activePointerCount(): number {
    return this.#pointers.size
  }

  #press(zone: Z, pointerId: number, time: number, out: PointerZoneEvent<Z>[]): void {
    const count = this.#counts.get(zone) ?? 0
    this.#counts.set(zone, count + 1)
    if (count === 0) out.push({ kind: 'press', zone, pointerId, time })
  }

  #release(zone: Z, pointerId: number, time: number, out: PointerZoneEvent<Z>[]): void {
    const count = this.#counts.get(zone) ?? 0
    if (count > 1) {
      this.#counts.set(zone, count - 1)
      return
    }
    this.#counts.delete(zone)
    out.push({ kind: 'release', zone, pointerId, time })
  }
}

/** `attachPointerZones` 的返回值。 */
export interface AttachedPointerZones {
  /** 移除全部监听，并释放仍在按的区（不回调）。 */
  detach(): void
}

/**
 * 把跟踪器挂到元素上。
 * - pointerdown / pointermove / pointerup / pointercancel 分别进 `down` / `move` / `up` / `cancel`。
 *   lostpointercapture 也进 `cancel`：手指还按着时捕获被夺走，之后收不到它在元素上的移动，按住的区不能悬空。
 * - 坐标换成相对 `el.getBoundingClientRect()` 的 CSS 像素，时间用 `event.timeStamp`。
 * - pointerdown 时 `setPointerCapture`（失败忽略）并 `preventDefault`。
 * - 只处理 pointerType 为 'touch' 或 'pen' 的事件；`includeMouse` 为 true 时鼠标也处理。
 * - 所属窗口（`el.ownerDocument.defaultView`）失焦（blur）时 `releaseAll`。
 * - 事件列表为空时不回调。
 * 本函数不设置任何 CSS：调用方自己给 `el` 设 `touch-action: none`，否则浏览器会把触摸拿去滚动或缩放。
 */
export function attachPointerZones<Z>(
  el: HTMLElement,
  tracker: PointerZoneTracker<Z>,
  onEvents: (events: PointerZoneEvent<Z>[]) => void,
  options: { readonly includeMouse?: boolean } = {},
): AttachedPointerZones {
  const accepts = (event: PointerEvent): boolean =>
    event.pointerType === 'touch' || event.pointerType === 'pen' || (options.includeMouse === true && event.pointerType === 'mouse')
  const emit = (events: PointerZoneEvent<Z>[]): void => {
    if (events.length > 0) onEvents(events)
  }
  const localPoint = (event: PointerEvent): { x: number; y: number } => {
    const rect = el.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }
  const onDown = (event: PointerEvent): void => {
    if (!accepts(event)) return
    try {
      el.setPointerCapture(event.pointerId)
    } catch {
      // 捕获失败（指针已不在元素上）就不捕获：手指照常被跟踪，只是出了元素就收不到它的移动。
    }
    event.preventDefault()
    const { x, y } = localPoint(event)
    emit(tracker.down(event.pointerId, x, y, event.timeStamp))
  }
  const onMove = (event: PointerEvent): void => {
    if (!accepts(event)) return
    const { x, y } = localPoint(event)
    emit(tracker.move(event.pointerId, x, y, event.timeStamp))
  }
  const onUp = (event: PointerEvent): void => {
    if (accepts(event)) emit(tracker.up(event.pointerId, event.timeStamp))
  }
  const onCancel = (event: PointerEvent): void => {
    if (accepts(event)) emit(tracker.cancel(event.pointerId, event.timeStamp))
  }
  const onBlur = (event: Event): void => {
    emit(tracker.releaseAll(event.timeStamp))
  }
  const win = el.ownerDocument.defaultView
  el.addEventListener('pointerdown', onDown)
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onCancel)
  el.addEventListener('lostpointercapture', onCancel)
  win?.addEventListener('blur', onBlur)
  return {
    detach(): void {
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onCancel)
      el.removeEventListener('lostpointercapture', onCancel)
      win?.removeEventListener('blur', onBlur)
      tracker.releaseAll(performance.now())
    },
  }
}
