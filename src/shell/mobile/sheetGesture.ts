// #192 Bottom Sheet 的下滑手势（纯函数，`BottomSheet.svelte` 只接指针与触摸事件、把读数喂进来）。
//
// 一次手势从按下开始，走这几种状态：
//   · pending  ：按下了，还没移出死区，不知道是拖抽屉、滚内容还是横划；
//   · dragging ：认定是拖抽屉，抽屉跟手往下（往上不超过原位）；
//   · ignored  ：认定不是拖抽屉（内容区已经滚下去了、往上滑、横划），这次手势到松手都不再管。
// 两种起点：
//   · grip    ：拖动指示条与顶栏，任何方向都由抽屉接（往上只是停在原位）；
//   · content ：内容区。只有内容区已经在顶（scrollTop 为 0）、并且第一下明确往下时才拖抽屉，否则让给原生滚动。
// 松手时按下滑距离与松手前的速度判定：关闭，还是回弹。

/** 死区：移动不超过这么多 CSS px 之前不判方向（点按按钮不会被当成拖动）。 */
export const SHEET_DRAG_SLOP_PX = 8
/** 下滑超过这个距离松手即关闭（抽屉很矮时改用下面的比例，取两者中较小的）。 */
export const SHEET_CLOSE_DISTANCE_PX = 120
/** 下滑超过抽屉高度的这个比例松手即关闭。 */
export const SHEET_CLOSE_FRACTION = 0.3
/** 快速下甩：松手前的速度不低于它（CSS px / ms）也关闭，哪怕距离没到。 */
export const SHEET_FLICK_VELOCITY = 0.5
/** 下甩至少要拖出这么远才算，避免手指抖一下就关掉。 */
export const SHEET_FLICK_MIN_DISTANCE_PX = 24
/** 速度取松手前这么长时间内的位移。 */
export const SHEET_VELOCITY_WINDOW_MS = 100

export type SheetGestureOrigin = 'grip' | 'content'

/** 一个读数：视口坐标（CSS px）与时刻（ms，`event.timeStamp` 或 `performance.now()`）。 */
export interface SheetPoint {
  readonly x: number
  readonly y: number
  readonly t: number
}

interface Sample {
  readonly y: number
  readonly t: number
}

export type SheetGesture =
  | { readonly kind: 'idle' }
  | { readonly kind: 'pending'; readonly origin: SheetGestureOrigin; readonly start: SheetPoint }
  | { readonly kind: 'dragging'; readonly startY: number; readonly offset: number; readonly samples: readonly Sample[] }
  | { readonly kind: 'ignored' }

export const SHEET_GESTURE_IDLE: SheetGesture = { kind: 'idle' }

export type SheetRelease = 'close' | 'snap-back' | 'none'

/** 按下。内容区已经滚下去了（`contentScrollTop > 0`）就直接让给滚动。 */
export function startSheetGesture(origin: SheetGestureOrigin, p: SheetPoint, contentScrollTop = 0): SheetGesture {
  if (origin === 'content' && contentScrollTop > 0) return { kind: 'ignored' }
  return { kind: 'pending', origin, start: p }
}

function trimSamples(samples: readonly Sample[], now: number): Sample[] {
  // 留窗口内的读数，再加窗口外最近的一个，速度总有一个起点可比。
  const kept: Sample[] = []
  for (let i = samples.length - 1; i >= 0; i--) {
    const s = samples[i]!
    kept.unshift(s)
    if (now - s.t > SHEET_VELOCITY_WINDOW_MS) break
  }
  return kept
}

/** 移动。返回新状态；调用方在结果是 `dragging` 时阻止原生滚动（触摸事件 `preventDefault`）。 */
export function moveSheetGesture(g: SheetGesture, p: SheetPoint): SheetGesture {
  if (g.kind === 'pending') {
    const dx = p.x - g.start.x
    const dy = p.y - g.start.y
    if (Math.max(Math.abs(dx), Math.abs(dy)) <= SHEET_DRAG_SLOP_PX) return g
    if (Math.abs(dx) > Math.abs(dy)) return { kind: 'ignored' }
    if (dy < 0 && g.origin === 'content') return { kind: 'ignored' }
    return {
      kind: 'dragging',
      startY: g.start.y,
      offset: Math.max(0, dy),
      samples: [
        { y: g.start.y, t: g.start.t },
        { y: p.y, t: p.t },
      ],
    }
  }
  if (g.kind === 'dragging') {
    return {
      kind: 'dragging',
      startY: g.startY,
      offset: Math.max(0, p.y - g.startY),
      samples: trimSamples([...g.samples, { y: p.y, t: p.t }], p.t),
    }
  }
  return g
}

/** 此刻抽屉该往下让出的距离（CSS px）；不在拖动时为 0。 */
export function sheetGestureOffset(g: SheetGesture): number {
  return g.kind === 'dragging' ? g.offset : 0
}

/**
 * 松手前的竖直速度（CSS px / ms，向下为正）。只看窗口内、最后一段同向的移动：先往下甩、最后又往回推，算的是往回推的那一段（负值）。
 * 读数不足两个或时间差为 0 时为 0。
 */
export function releaseVelocity(samples: readonly Sample[], now: number): number {
  const kept = trimSamples(samples, now)
  if (kept.length < 2) return 0
  let i = kept.length - 1
  let dir = 0
  while (i > 0) {
    const d = Math.sign(kept[i]!.y - kept[i - 1]!.y)
    if (dir === 0) dir = d
    else if (d === -dir) break
    i--
  }
  const first = kept[i]!
  const last = kept[kept.length - 1]!
  const dt = last.t - first.t
  return dt > 0 ? (last.y - first.y) / dt : 0
}

/** 关闭所需的下滑距离：120 px 与抽屉高度的 30% 取较小者（矮抽屉不必拖过半屏）。高度读不到（0 或负）时用 120 px。 */
export function closeDistanceFor(sheetHeight: number): number {
  if (!(sheetHeight > 0)) return SHEET_CLOSE_DISTANCE_PX
  return Math.min(SHEET_CLOSE_DISTANCE_PX, sheetHeight * SHEET_CLOSE_FRACTION)
}

/** 松手的判定。不在拖动（只是点按、在滚内容、横划）时为 `none`。 */
export function releaseSheetGesture(g: SheetGesture, sheetHeight: number, now: number): SheetRelease {
  if (g.kind !== 'dragging') return 'none'
  if (g.offset >= closeDistanceFor(sheetHeight)) return 'close'
  const v = releaseVelocity(g.samples, now)
  if (v >= SHEET_FLICK_VELOCITY && g.offset >= SHEET_FLICK_MIN_DISTANCE_PX) return 'close'
  return 'snap-back'
}
