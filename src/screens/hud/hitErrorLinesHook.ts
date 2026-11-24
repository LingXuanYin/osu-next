// 342：误差条线的只读测试钩子 `window.__owHitErrorLines()`。每份在屏的误差条注册一个读数函数（它的 `side` 与当前的线），钩子把它们汇总成数组。
// 同一个 `side` 可能有几份（布局 JSON 的 `playfield` 角色），所以按份汇总，不按 side 覆盖。
// 线画在画布上、不再是 DOM 元素，测试读的是模型状态。沿用 `registerHook` 的惯例：最后一份摘掉时钩子一起删掉。
import { registerHook } from '../../engine/backdrop/hooks.ts'

export const HIT_ERROR_LINES_HOOK = '__owHitErrorLines'

export interface HitErrorLineReading {
  readonly id: number
  /** `HitResult` 的值。 */
  readonly result: number
  /** 0–1，从上（早）到下（晚）。 */
  readonly y: number
  /** 快淡中的线（被挤掉的、`endMs − startMs` 短于完整寿命的）。 */
  readonly quick: boolean
  /** 创建与结束的时刻（`performance.now()`，同 `HitErrorFeed` 的 `nowMs`）。 */
  readonly startMs: number
  readonly endMs: number
}

export interface HitErrorMeterReading {
  readonly side: string
  readonly lines: readonly HitErrorLineReading[]
}

interface Reader {
  readonly side: string
  readonly read: () => readonly HitErrorLineReading[]
}

const readers = new Set<Reader>()
let uninstall: (() => void) | null = null

/** 注册一份误差条的读数；返回的函数在这份误差条卸载时调用。 */
export function registerHitErrorLinesReader(side: string, read: () => readonly HitErrorLineReading[]): () => void {
  const reader: Reader = { side, read }
  readers.add(reader)
  uninstall ??= registerHook(HIT_ERROR_LINES_HOOK, (): HitErrorMeterReading[] => [...readers].map((r) => ({ side: r.side, lines: r.read() })))
  return () => {
    readers.delete(reader)
    if (readers.size === 0) {
      uninstall?.()
      uninstall = null
    }
  }
}
