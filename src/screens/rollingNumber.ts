// 43u：滚动计数器（官方 `RollingCounter<T>`：数值变化时在 `RollingDuration` 内按 `RollingEasing`（默认 OutQuint）滚到新值）。
// 用在 Mods 浮层的页脚内容里：BPM（`BeatmapAttributesDisplay.cs:184-196`，250 ms）、难度属性（`VerticalAttributeDisplay.cs:107-117`，250 ms）、
// 分数倍率（`RankingInformationDisplay.cs:166-176`，250 ms）。

import { outQuint } from '../design/officialEasing.ts'

export const ROLLING_DURATION_MS = 250

export function rollingValueAt(from: number, to: number, elapsedMs: number, durationMs: number = ROLLING_DURATION_MS): number {
  if (elapsedMs >= durationMs) return to
  if (elapsedMs <= 0) return from
  return from + (to - from) * outQuint(elapsedMs / durationMs)
}

export interface RollingParams {
  readonly value: number
  readonly format: (value: number) => string
}

/**
 * Svelte action：节点的文字随 `value` 滚动。首次挂载直接显示当前值（官方 `SetCountWithoutRolling`，不从 0 滚起）。
 * 滚动中途又有新值：从此刻显示的值起滚向新值。节点上的 `data-value` 写最终目标值，方便端到端读「滚完之后」的数。
 */
export function rolling(node: HTMLElement, initial: RollingParams): { update: (next: RollingParams) => void; destroy: () => void } {
  let params = initial
  let shown = initial.value
  let frame = 0
  node.textContent = params.format(shown)
  node.dataset.value = String(params.value)

  function stop(): void {
    if (frame !== 0) cancelAnimationFrame(frame)
    frame = 0
  }

  function start(next: RollingParams): void {
    stop()
    params = next
    node.dataset.value = String(next.value)
    const from = shown
    const to = next.value
    if (from === to) {
      node.textContent = next.format(to)
      return
    }
    const t0 = performance.now()
    const step = (now: number): void => {
      shown = rollingValueAt(from, to, now - t0)
      node.textContent = params.format(shown)
      frame = shown === to ? 0 : requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
  }

  return {
    update(next) {
      if (next.value === params.value && next.format === params.format) return
      start(next)
    },
    destroy: stop,
  }
}
