// #159 mania 触屏输入：触摸区里的多指按下 / 抬起 → 列的 press / release → `ManiaRuleset.applyInput()`。
//
// 与键盘（`input.ts` 的 `attachManiaInput`）走同一条判定输入路径：同样的 `{ column, action, timeMs }` 形状、同样直接调 `ruleset.applyInput()`
// （录制补丁与 `playState` 闸门都补在它上面）、时间戳同样用 `correctedTrackTimeMs(event.timeStamp, clock)` 回推排队延迟，不另加延迟。
//
// 多指语义照官方 `ManiaTouchInputArea.ColumnInputReceptor`（参照树 latest-20261126，`:160-187`）：
//   - 每根手指按 `pointerId` 跟踪，同一列被几根手指按着只在第一根按下时 press、最后一根抬起时 release（官方 `updateButton` 的 `press == isPressed` 早退）；
//   - 手指按下后一直算在按下时那一列：osu-framework 把 `TouchUp` 发给收到 `TouchDown` 的那个 drawable，官方没有列间滑动换列，
//     所以这里 `slideBetweenZones` 关着。
// 多指按区的状态机是共用的 `PointerZoneTracker`（`src/platform/pointerZones.ts`），这里只做「区 = 全局列号」的命中与转发。

import { PointerZoneTracker, attachPointerZones, type PointerZoneEvent } from '../../platform/pointerZones.ts'
import { touchColumnAt } from './touchLayout.ts'
import type { ManiaInputEvent } from './ManiaRuleset.ts'

/** 触摸区此刻的几何：宽高（CSS 像素）、总列数（跨舞台）、格间空隙（CSS 像素）。每次按下现取，旋转屏幕或换谱之后不陈旧。 */
export interface ManiaTouchGeometry {
  readonly width: number
  readonly height: number
  readonly columns: number
  readonly spacingPx: number
}

export interface ManiaTouchInputDeps {
  readonly geometry: () => ManiaTouchGeometry
  /** 事件时间戳（`event.timeStamp`，墙钟毫秒）→ 谱面时间。游玩屏传 `correctedTrackTimeMs(ts, clock)`，与键盘同一个换算。 */
  readonly toTrackTimeMs: (timeStampMs: number) => number
  /** 判定输入的唯一出口：游玩屏传 `(e) => ruleset.applyInput(e)`。 */
  readonly apply: (event: ManiaInputEvent) => void
  /** 按下的列变了（显示按下高光用）。只在确有 press / release 时调。 */
  readonly onPressedChange?: (pressed: ReadonlySet<number>) => void
}

export interface ManiaTouchInput {
  readonly tracker: PointerZoneTracker<number>
  /** 跟踪器吐出的事件 → 判定输入。`attachPointerZones` 的回调就是它。 */
  handle(events: readonly PointerZoneEvent<number>[]): void
  /** 全部松开（暂停、失焦、离开游玩屏）：每个仍按着的列补发一次 release。 */
  releaseAll(timeStampMs: number): void
  pressedColumns(): ReadonlySet<number>
}

export function createManiaTouchInput(deps: ManiaTouchInputDeps): ManiaTouchInput {
  const tracker = new PointerZoneTracker<number>((x, y) => {
    const g = deps.geometry()
    return touchColumnAt(x, y, g.width, g.height, g.columns, g.spacingPx)
  })
  let pressed: ReadonlySet<number> = new Set()

  function handle(events: readonly PointerZoneEvent<number>[]): void {
    if (events.length === 0) return
    for (const e of events) deps.apply({ column: e.zone, action: e.kind, timeMs: deps.toTrackTimeMs(e.time) })
    pressed = new Set(tracker.pressedZones())
    deps.onPressedChange?.(pressed)
  }

  return {
    tracker,
    handle,
    releaseAll(timeStampMs: number): void {
      handle(tracker.releaseAll(timeStampMs))
    },
    pressedColumns: () => pressed,
  }
}

export interface AttachedManiaTouchInput {
  releaseAll(): void
  /** 先补发松开（送进判定），再摘监听。 */
  detach(): void
}

/** 把触屏输入挂到触摸区元素上（元素自己要设 `touch-action: none`）。 */
export function attachManiaTouchInput(el: HTMLElement, input: ManiaTouchInput): AttachedManiaTouchInput {
  const attached = attachPointerZones(el, input.tracker, (events) => input.handle(events))
  return {
    releaseAll(): void {
      input.releaseAll(performance.now())
    },
    detach(): void {
      input.releaseAll(performance.now())
      attached.detach()
    },
  }
}
