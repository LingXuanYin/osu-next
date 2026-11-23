// 帧统计（Ctrl+F11）的运行时状态：模式（off / minimal / full）、单例记录器、浮层的按键状态，以及只读测试钩子 `window.__owFrameStats`。
//
// 模式不进设置（官方 `FrameStatistics` 也是运行时的，启动时关闭，不写配置）。记录器只在模式不是 off 时开着：关闭时游玩屏的
// 检查点第一行就返回，不读时钟。
//
// 测试钩子（同 `window.__owGameplayRuleset` 的惯例，无条件暴露）：
//   `window.__owFrameStats({ frames?: number })` → 模式、周期、帧率、窗口统计（含掉帧占比与脚本超周期占比）、
//   叠层自身的脚本侧成本，以及最近 `frames` 帧（旧到新）。

import {
  FrameStatisticsRecorder,
  WindowSummarizer,
  nextFrameStatisticsMode,
  type FrameRecord,
  type FrameStatisticsClock,
  type FrameStatisticsMode,
  type FrameSummary,
} from './frameStatistics.ts'
import { PERCENTILE_WINDOW_MS } from './frameStatisticsChart.ts'

function browserClock(): FrameStatisticsClock {
  return {
    now: () => performance.now(),
    heapBytes: () => {
      // 每次都重新取：`performance.memory` 的读数会变，不能缓存引用。
      const memory = (performance as Performance & { memory?: { readonly usedJSHeapSize: number } }).memory
      return memory ? memory.usedJSHeapSize : null
    },
  }
}

/** 全局唯一的记录器：游玩屏的帧循环写它，浮层与测试钩子读它。 */
export const frameStatistics = new FrameStatisticsRecorder(browserClock())

const summarizer = new WindowSummarizer(1024)

let mode: FrameStatisticsMode = 'off'
const listeners = new Set<(mode: FrameStatisticsMode) => void>()

/** 浮层的交互状态（官方 `PerformanceOverlay` 的按键：按住左 Ctrl 展开、按住左 Shift 冻结）。只在按键时写，不在每帧写。 */
const overlayFlags = { expanded: false, paused: false }

export function frameStatisticsMode(): FrameStatisticsMode {
  return mode
}

export function setFrameStatisticsMode(next: FrameStatisticsMode): void {
  if (next === mode) return
  mode = next
  frameStatistics.enabled = next !== 'off'
  for (const listener of listeners) listener(next)
}

/** Ctrl+F11：off → minimal → full → off。 */
export function cycleFrameStatisticsMode(): void {
  setFrameStatisticsMode(nextFrameStatisticsMode(mode))
}

export function subscribeFrameStatisticsMode(listener: (mode: FrameStatisticsMode) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 写浮层的按键状态（只在按键事件里调用，不进每帧路径）。 */
export function setOverlayFlags(flags: { readonly expanded?: boolean; readonly paused?: boolean }): void {
  if (flags.expanded !== undefined) overlayFlags.expanded = flags.expanded
  if (flags.paused !== undefined) overlayFlags.paused = flags.paused
}

export interface FrameStatisticsSnapshot {
  readonly mode: FrameStatisticsMode
  readonly enabled: boolean
  readonly periodMs: number | null
  readonly fps: number | null
  readonly jitterMs: number | null
  readonly gcAvailable: boolean
  readonly written: number
  readonly window: FrameSummary
  readonly expanded: boolean
  readonly paused: boolean
  /** 叠层每次回调的脚本侧平均耗时（ms），含记录器各入口与收尾的堆读数；不含合成与光栅化。 */
  readonly overlayCostMs: number
  readonly frames: readonly FrameRecord[]
}

/** 钩子读出的快照。`frames` 是最近 `frames` 帧，旧到新。 */
export function frameStatisticsSnapshot(options: { readonly frames?: number } = {}): FrameStatisticsSnapshot {
  const ring = frameStatistics.ring
  const period = frameStatistics.refresh.periodMs()
  const n = Math.min(options.frames ?? 0, ring.length)
  const frames: FrameRecord[] = []
  for (let age = n - 1; age >= 0; age--) frames.push(ring.at(age))
  return {
    mode,
    enabled: frameStatistics.enabled,
    periodMs: period,
    fps: frameStatistics.refresh.fps(),
    jitterMs: frameStatistics.refresh.jitterMs(),
    gcAvailable: frameStatistics.gcAvailable,
    written: ring.written,
    window: summarizer.summarize(ring, PERCENTILE_WINDOW_MS, period),
    expanded: overlayFlags.expanded,
    paused: overlayFlags.paused,
    overlayCostMs: frameStatistics.overlayCostMs(),
    frames,
  }
}

/** 挂上测试钩子，返回卸载函数。 */
export function installFrameStatisticsHook(): () => void {
  const host = window as unknown as Record<string, unknown>
  host.__owFrameStats = frameStatisticsSnapshot
  return () => {
    delete host.__owFrameStats
  }
}
