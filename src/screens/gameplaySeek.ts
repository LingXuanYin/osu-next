// 26b 号票（票面第 6 条）：`Gameplay.svelte` 的 `requestSeek()` 编排抽成可测的 TS 模块——原函数
// 逻辑原样照搬（步骤 1-6，见下方 `performSeek` 头注释对应关系），只是把 Svelte 组件的可变绑定
// （`clock`/`ruleset`/`replayPlayer`/`trackTimeMs`/`lastAppliedClockRate`/`scoreState`/
// `pendingSeekSuppressionRelease`）换成显式入参与返回值，好让"向回 seek"、"挂着回放/autoplay
// 前跳"（`replayPlayer.advanceTo` 那条分支，抽出前是零测试）、"暂停态 seek" 三条分支能被单测
// 覆盖到。`Gameplay.svelte` 改为调用 `performSeek()` 并把返回值写回自己的 `$state`。

import type { ModeRuleset } from '../modes/types.ts'
import type { ReplayPlayer } from '../replay/player.ts'
import type { AudioClock } from '../engine/AudioClock.ts'

/** `samplePlayer` 单例只用到这一个方法——用最小接口而不是导入 `SamplePlayer` 具体类，方便单测
 *  传入一个不需要真实音频上下文的假对象。 */
export interface SuppressibleSamplePlayer {
  setSuppressed(suppressed: boolean): void
}

export interface RequestSeekDeps {
  clock: AudioClock | null
  ruleset: ModeRuleset | null
  replayPlayer: ReplayPlayer | null
  samplePlayer: SuppressibleSamplePlayer
  /** seek 发生前的谱面时间——用来判断这次调用是前跳还是倒放（`targetMs > currentTrackMs`）。
   *  对应原 `Gameplay.svelte` 里裸读的组件级 `trackTimeMs`。 */
  currentTrackTimeMs: number
}

export interface RequestSeekResult {
  /** 调用方应该把自己的 `trackTimeMs` 立即置成这个值，不等下一帧 rAF（原函数步骤 5）。 */
  trackTimeMs: number
  /** 调用方应该把自己的 `scoreState` 立即置成这个值（原函数步骤 5）。 */
  scoreState: ReturnType<ModeRuleset['getScoreState']>
  /** 调用方应该把自己的 `lastAppliedClockRate` 置成这个值（原函数步骤 4 旁）。 */
  lastAppliedClockRate: number
  /** 调用方应该把自己的 `pendingSeekSuppressionRelease` 置成这个值——`performSeek` 自己不在
   *  成功路径解除静音（原函数步骤 6 的注释：解除点是下一次 `pixiApp.render()` 之后，防止这一帧
   *  因为 seek 批量产生的判定被渲染循环误当成"这一帧真实发生的判定"而放出打击音）。中途抛错时
   *  `performSeek` 会自己立即解除静音并把异常原样抛出，调用方不会拿到返回值。 */
  pendingSeekSuppressionRelease: boolean
}

/**
 * `Gameplay.svelte` 原 `requestSeek()` 的编排本体，逐步对应：
 *
 *   0. `clock`/`ruleset` 任一为 `null` 时 no-op，返回 `null`（原 `if (!clock || !ruleset) return`）。
 *   1. `samplePlayer.setSuppressed(true)`——防止 seek 内部批量产生的判定在下一帧渲染时被误当成
 *      "这一帧真实发生"而成串播放打击音（验收条第 3 条）。
 *   2/3. 按方向分支：
 *      - **前跳且 `replayPlayer` 非空**：`replayPlayer.advanceTo(ruleset, targetMs)`——喂真实
 *        回放/autoplay 帧,不走"单次 `ruleset.advance()` 把整段当空喂 miss"的路径（2026-09-13
 *        review 补的修复,详见原函数头注释)。
 *      - 其余情况（倒放，或没有挂 `replayPlayer`）：`ruleset.seekTo(targetMs)` 触发
 *        `JudgementStack` LIFO 回退,随后 `replayPlayer?.seekTo(targetMs)` 让回放自己的帧游标
 *        同步归位。
 *   4. `clock.seek(targetMs, rate)`——不是 `clock.play()`,见 `AudioClock.seek()` 头注释（暂停态
 *      拖动预览不应该静默开始出声）。
 *   5/6. 返回新的 `trackTimeMs`/`scoreState`/`lastAppliedClockRate`/
 *      `pendingSeekSuppressionRelease`,调用方立即同步写回,不等下一帧 rAF。
 *
 * 中途抛错：立即解除静音（没有下一次 render 可以兜底解除了）,异常原样重新抛出——调用方不会拿到
 * 返回值,应该保持自己原有的 `trackTimeMs`/`scoreState` 不变（与原函数行为一致）。
 */
export function performSeek(deps: RequestSeekDeps, targetMs: number): RequestSeekResult | null {
  const { clock, ruleset, replayPlayer, samplePlayer, currentTrackTimeMs } = deps
  if (!clock || !ruleset) return null
  samplePlayer.setSuppressed(true)
  try {
    if (replayPlayer && targetMs > currentTrackTimeMs) {
      replayPlayer.advanceTo(ruleset, targetMs)
    } else {
      ruleset.seekTo(targetMs)
      replayPlayer?.seekTo(targetMs)
    }
    const rate = ruleset.getGameplayRate()
    clock.seek(targetMs, rate)
    return {
      trackTimeMs: targetMs,
      scoreState: ruleset.getScoreState(),
      lastAppliedClockRate: rate,
      pendingSeekSuppressionRelease: true,
    }
  } catch (err) {
    samplePlayer.setSuppressed(false)
    throw err
  }
}
