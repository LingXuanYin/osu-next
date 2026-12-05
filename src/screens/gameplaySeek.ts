// 26b 号票（票面第 6 条）：`Gameplay.svelte` 的 `requestSeek()` 编排抽成可测的 TS 模块——原函数
// 逻辑原样照搬（步骤 1-6，见下方 `performSeek` 头注释对应关系），只是把 Svelte 组件的可变绑定
// （`clock`/`ruleset`/`replayPlayer`/`trackTimeMs`/`lastAppliedClockRate`/`scoreState`/
// `pendingSeekSuppressionRelease`）换成显式入参与返回值，好让"向回 seek"、"挂着回放/autoplay
// 前跳"（`replayPlayer.advanceTo` 那条分支，抽出前是零测试）、"暂停态 seek" 三条分支能被单测
// 覆盖到。`Gameplay.svelte` 改为调用 `performSeek()` 并把返回值写回自己的 `$state`。

import type { ModeRuleset } from '../modes/types.ts'
import type { ReplayPlayer } from '../replay/player.ts'
import type { AudioClock } from '../engine/AudioClock.ts'

// ---- 27-3d：seek 之后的追帧摊到每帧（官方 `FrameStabilityContainer.cs`，`pinned-b11b274d`）----
//
// 官方的回放时钟分两层：`GameplayClock`（音轨）seek 时立即跳到目标；playfield 用的 `FrameStableClock` 每次 `Update` 至多走
// 一个 `sixty_frame_time` 去追它，同一帧里反复走，直到追上或本帧已用掉 10 ms（`UpdateSubTree`，`:113-131`）。本仓的对应：
// 音轨照旧由 `clock.seek()` 立即跳；`ruleset` 的推进（playfield 时刻）由 `Gameplay.svelte` 的帧循环每帧调 `catchUp` 去追。

/** `max_catchup_milliseconds`（`:34`）：一帧里追帧至多用的 CPU 毫秒数。 */
export const MAX_CATCH_UP_MS = 10
/** `sixty_frame_time`（`:245`）：追帧时一步至多走的谱面毫秒数。 */
export const FRAME_STABLE_STEP_MS = 1000 / 60
/** `isCatchingUp = timeBehind > 200`（`:186`）：落后超过这个值才算「追帧中」。 */
export const CATCHING_UP_THRESHOLD_MS = 200
/** `sixty_frame_time * 1.2f`（`:255`）：`1.2f` 是 float 字面量，乘在 double 上。 */
const FRAME_STABILITY_SLACK_MS = FRAME_STABLE_STEP_MS * Math.fround(1.2)

/** `applyFrameStability`（`:243-262`）：离目标超过 1000/60 × 1.2f 时，向目标至多走一个 1000/60；否则直接到目标。 */
export function nextFrameStableTimeMs(currentMs: number, proposedMs: number): number {
  if (Math.abs(currentMs - proposedMs) <= FRAME_STABILITY_SLACK_MS) return proposedMs
  return proposedMs > currentMs ? Math.min(proposedMs, currentMs + FRAME_STABLE_STEP_MS) : Math.max(proposedMs, currentMs - FRAME_STABLE_STEP_MS)
}

export interface CatchUpResult {
  /** 追到的 playfield 时刻。 */
  reachedMs: number
  /** 走了几步（每步一次 `advance`）。 */
  steps: number
  /** 这一次追帧用掉的时间（`now()` 的读数差）。 */
  elapsedMs: number
}

/**
 * `UpdateSubTree`（`:113-131`）：从 `fromMs` 向 `targetMs` 一步一步走（`nextFrameStableTimeMs`），每步调一次 `advance(到达时刻)`；
 * 走完一步才看预算（do-while），追上目标或已用掉 `budgetMs` 就停。只向前追：`targetMs <= fromMs` 时什么都不做（倒放由
 * `performSeek` 同步回退判定栈，见下）。`budgetMs` 给 `Infinity` 即一次追完。
 */
export function catchUp(advance: (toMs: number) => void, fromMs: number, targetMs: number, budgetMs: number, now: () => number): CatchUpResult {
  if (targetMs <= fromMs) return { reachedMs: fromMs, steps: 0, elapsedMs: 0 }
  const start = now()
  let at = fromMs
  let steps = 0
  let elapsed = 0
  do {
    at = nextFrameStableTimeMs(at, targetMs)
    advance(at)
    steps++
    elapsed = now() - start
  } while (at < targetMs && elapsed < budgetMs)
  return { reachedMs: at, steps, elapsedMs: elapsed }
}

/** `samplePlayer` 单例只用到这一个方法——用最小接口而不是导入 `SamplePlayer` 具体类，方便单测
 *  传入一个不需要真实音频上下文的假对象。 */
export interface SuppressibleSamplePlayer {
  setSuppressed(suppressed: boolean): void
}

export interface RequestSeekDeps {
  clock: AudioClock | null
  ruleset: ModeRuleset | null
  replayPlayer: ReplayPlayer | null
  /** #121：前跳时 playfield 有帧可追（漫游实况局电台自动在手，`RadioArbiter.driving()`）：同挂着回放，只跳音轨，由帧循环经裁决按各帧时刻追。缺省为假。 */
  feedsForward?: boolean
  samplePlayer: SuppressibleSamplePlayer
  /** seek 发生前 playfield 所在的谱面时刻（`ruleset` 已推进到哪）——用来判断这次调用是前跳还是倒放。
   *  27-3d 起它与音轨时刻（`trackTimeMs`）可以不同：前跳之后、追帧追上之前，playfield 落在音轨后面。 */
  currentPlayfieldTimeMs: number
  /** 48l：按键计数器。挂着回放往回 seek 时退回落点（`KeyCounterStore.rewindTo`），见 `performSeek` 步骤 2/3。缺省不碰计数器。 */
  keyCounter?: { rewindTo(timeMs: number): void } | null
}

export interface RequestSeekResult {
  /** 调用方应该把自己的 `trackTimeMs` 立即置成这个值，不等下一帧 rAF（原函数步骤 5）。 */
  trackTimeMs: number
  /** 调用方应该把自己的 `playfieldTimeMs` 置成这个值：挂着回放前跳时是前跳前的时刻（由帧循环追），其余情况是目标。 */
  playfieldTimeMs: number
  /** 调用方应该把自己的 `scoreState` 立即置成这个值（原函数步骤 5）。 */
  scoreState: ReturnType<ModeRuleset['getScoreState']>
  /** 调用方应该把自己的 `lastAppliedClockRate` 置成这个值（原函数步骤 4 旁）。 */
  lastAppliedClockRate: number
  /** 66：ruleset 的时间线是不是真的被搬到了落点（倒放，或没有挂回放的 seek；回放前跳靠追帧、不搬 ruleset 的那条路径为假）。
   *  为真时调用方应该把落点通知渲染器（`ModeRenderer.onSeek`），让光标层这类靠输入通知驱动的视觉当场重置。 */
  rulesetMoved: boolean
  /** #121：`ruleset.seekTo` 撤销的判定条目数（没搬 ruleset 时为 0）。漫游电台的手打段统计据此截掉撤销的判定（`tagJudgement` 与判定栈一一对应）。 */
  revertedJudgements: number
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
 *   2/3. 按方向分支（方向按 playfield 时刻 `currentPlayfieldTimeMs` 判）：
 *      - **前跳且 `replayPlayer` 非空**（27-3d；#121 起电台自动在手的 `feedsForward` 同此）：这里不推进 `ruleset`，只跳音轨；帧循环每帧用 `catchUp`
 *        喂真实回放/autoplay 帧去追，每帧至多 10 ms（官方 `FrameStabilityContainer`），不走"单次
 *        `ruleset.advance()` 把整段当空喂 miss"的路径。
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
  const { clock, ruleset, replayPlayer, samplePlayer, currentPlayfieldTimeMs } = deps
  if (!clock || !ruleset) return null
  samplePlayer.setSuppressed(true)
  try {
    const catchesUpLater = (replayPlayer !== null || deps.feedsForward === true) && targetMs > currentPlayfieldTimeMs
    let revertedJudgements = 0
    if (!catchesUpLater) {
      revertedJudgements = ruleset.seekTo(targetMs)
      replayPlayer?.seekTo(targetMs)
      // 48l：回放游标退回落点，计数器同步退回（官方 `InputTrigger.cs:52-68`：倒着经过的按下 −1）；落点之后的帧接着会被重新喂，按下照常 +1。
      // 往前 seek 的追帧逐帧喂真实帧，每个按下 +1 一次，不在这里动。没挂回放（实况）不碰：计数器只记真实按键。
      if (replayPlayer) deps.keyCounter?.rewindTo(targetMs)
    }
    const rate = ruleset.getGameplayRate()
    clock.seek(targetMs, rate)
    return {
      trackTimeMs: targetMs,
      playfieldTimeMs: catchesUpLater ? currentPlayfieldTimeMs : targetMs,
      scoreState: ruleset.getScoreState(),
      lastAppliedClockRate: rate,
      rulesetMoved: !catchesUpLater,
      revertedJudgements,
      pendingSeekSuppressionRelease: true,
    }
  } catch (err) {
    samplePlayer.setSuppressed(false)
    throw err
  }
}
