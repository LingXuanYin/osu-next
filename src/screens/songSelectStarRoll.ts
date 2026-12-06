import { outQuint } from '../design/officialEasing.ts'

// 票 340 第 3 项：星级胶囊的滚动。官方 `osu.Game/Beatmaps/Drawables/StarRatingDisplay.cs:147-165`：
// 目标变了就 `TransformBindableTo(displayedStars, 新值, 100 + 80×|新 − 旧|, OutQuint)`；
// 文字、底色、字色都读滚动中的值（`:158-165`）。挂载时直接落值（`:156`）。

/** 滚动时长上限（毫秒）：官方 `Math.Min(1000, …)`（ppy/osu PR 38635，`StarRatingDisplay.cs:158`）。 */
export const STAR_ROLL_MAX_MS = 1000

/** 滚动时长（毫秒）：`min(1000, 100 + 80 × |新 − 旧|)`（官方 `StarRatingDisplay.cs:158`）。 */
export function starRollDurationMs(previous: number, next: number): number {
  return Math.min(STAR_ROLL_MAX_MS, 100 + 80 * Math.abs(next - previous))
}

interface StarRoll {
  readonly from: number
  readonly to: number
  readonly startMs: number
  readonly durationMs: number
}

/** 每个胶囊（以 key 区分）的滚动状态。纯数据：时间由调用方给，与 `performance.now()` 同一参照系（毫秒）。 */
export class StarRollTable {
  readonly #rolls = new Map<string, StarRoll>()

  /**
   * 目标从 `previous` 变到 `next` 时开始滚动：起点是 `nowMs` 此刻的显示值（中途换目标就从显示值接着走），
   * 时长只看新旧目标之差。旧或新任一为未知（null）、或两者相等，都不滚，直接落值。
   */
  roll(key: string, previous: number | null, next: number | null, nowMs: number): void {
    if (previous === null || next === null || previous === next) {
      this.#rolls.delete(key)
      return
    }
    const from = this.valueAt(key, nowMs, previous)
    this.#rolls.set(key, { from, to: next, startMs: nowMs, durationMs: starRollDurationMs(previous, next) })
  }

  /** `key` 在 `nowMs` 时应显示的值：滚动中是 OutQuint 插值，否则就是 `target`。 */
  valueAt(key: string, nowMs: number, target: number): number {
    const roll = this.#rolls.get(key)
    if (roll === undefined) return target
    const progress = (nowMs - roll.startMs) / roll.durationMs
    if (progress >= 1) {
      this.#rolls.delete(key)
      return target
    }
    return roll.from + (roll.to - roll.from) * outQuint(Math.max(0, progress))
  }

  /** 有没有还没滚完的：驱动逐帧刷新用。 */
  hasActive(nowMs: number): boolean {
    for (const roll of this.#rolls.values()) {
      if (nowMs < roll.startMs + roll.durationMs) return true
    }
    return false
  }
}
