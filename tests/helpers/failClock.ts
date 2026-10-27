// 27-2 / 21d-2 共用：失败演出期间的游戏时钟采样（只读，不碰 `AudioClock.getCurrentTimeMs()`——那个调用有插值副作用）。
//
// 数据来源（都是只读钩子）：
//   - `__owGameplayTrackTimeMs`：渲染循环每帧写入的游戏时刻（`Gameplay.svelte`，21d-2 新增）；
//   - `__owReplayFailState`：回放失败指示器的状态（`Gameplay.svelte`，27-2）；实况没有这个钩子，`visible` 恒为 false；
//   - `[data-testid="gameplay"]` 的 `data-play-state`。
// 采样用 rAF 逐帧进行，墙钟 `w` 是相对采样开始的毫秒数（`performance.now()`）。

import type { Page } from '@playwright/test'

export interface ClockSample {
  /** 墙钟，相对采样开始（ms）。 */
  readonly w: number
  /** 游戏时刻（ms）；钩子不存在（页面已卸载）时为 NaN。 */
  readonly t: number
  /** `data-play-state`；元素不存在时为 null。 */
  readonly state: string | null
  /** 回放失败指示器是否可见（27-2）；实况为 false。 */
  readonly visible: boolean
  /** 血量（`__owGameplayRuleset()` 的 `getScoreState().health`）；没有玩法对象时为 NaN。 */
  readonly health: number
  /** 总分（`getScoreState().totalScore`）；没有玩法对象时为 NaN。 */
  readonly score: number
}

/** 在页面里采样 `durationMs` 毫秒（rAF 逐帧）。 */
export async function sampleFailClock(page: Page, durationMs: number): Promise<ClockSample[]> {
  return page.evaluate(
    (limit: number) =>
      new Promise<Array<{ w: number; t: number; state: string | null; visible: boolean; health: number; score: number }>>((resolve) => {
        const hooks = window as unknown as {
          __owGameplayTrackTimeMs?: () => number
          __owReplayFailState?: () => { visible?: boolean } | undefined
          __owGameplayRuleset?: () => { getScoreState: () => { health: number; totalScore: number } } | null
        }
        const out: Array<{ w: number; t: number; state: string | null; visible: boolean; health: number; score: number }> = []
        const t0 = performance.now()
        const tick = (): void => {
          const w = performance.now() - t0
          out.push({
            w,
            t: hooks.__owGameplayTrackTimeMs?.() ?? Number.NaN,
            state: document.querySelector('[data-testid="gameplay"]')?.getAttribute('data-play-state') ?? null,
            visible: hooks.__owReplayFailState?.()?.visible === true,
            health: hooks.__owGameplayRuleset?.()?.getScoreState().health ?? Number.NaN,
            score: hooks.__owGameplayRuleset?.()?.getScoreState().totalScore ?? Number.NaN,
          })
          if (w < limit) requestAnimationFrame(tick)
          else resolve(out)
        }
        requestAnimationFrame(tick)
      }),
    durationMs,
  )
}

/**
 * 墙钟 `w` 处的游戏时刻：相邻两个有限采样之间线性插值。
 * `w` 超出采样范围时抛错（不在末端静默取末值——那会把「采样不够长」误读成「时钟停住」）。
 */
export function trackAt(samples: readonly ClockSample[], w: number): number {
  const finite = samples.filter((s) => Number.isFinite(s.t))
  for (let i = 1; i < finite.length; i++) {
    const a = finite[i - 1]!
    const b = finite[i]!
    if (b.w >= w) return a.t + ((b.t - a.t) * (w - a.w)) / (b.w - a.w)
  }
  throw new Error(`采样没有覆盖墙钟 ${w.toFixed(0)} ms（有限采样止于 ${finite.at(-1)?.w.toFixed(0) ?? '—'} ms）`)
}

/** 第一个满足条件的采样的墙钟；没有则抛错。 */
export function firstWallWhere(samples: readonly ClockSample[], pred: (s: ClockSample) => boolean): number {
  const hit = samples.find(pred)
  if (!hit) throw new Error('采样里没有出现预期的状态')
  return hit.w
}
