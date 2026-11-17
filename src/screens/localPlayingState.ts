// 32b 号票：游玩状态信号——`Gameplay.svelte` 对外交出的"官方 `LocalUserPlayingState`
// （`osu.Game/Screens/Play/LocalUserPlayingState.cs`）等价物"，替换 `App.svelte` 此前用
// "读暂停菜单/失败画面 DOM" 的近似（`.scratch/DEBTS.md` P1）。纯函数，不碰 DOM/时钟，方便
// 在 `node --test` 里穷举断言。
//
// 官方出处（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`，逐行核对，修复轮 3 已重新用 `git show` 核实
// 真实行号，与修复轮 2 头注释里的数字有 1-2 行漂移，以本次为准）：
//   `osu.Game/Screens/Play/Player.cs:547-559`（`updateGameplayState()`；修复轮 4 重新核实，
//   修复轮 3 头注释的 `:548-560` 有 1 行漂移）：
//     `inGameplay = !DrawableRuleset.HasReplayLoaded.Value && !GameplayState.HasPassed && !GameplayState.HasFailed`
//     `inBreak = breakTracker.IsBreakTime.Value || DrawableRuleset.IsPaused.Value`
//     `playingState = inGameplay ? (inBreak ? Break : Playing) : NotPlaying`
//   `osu.Game/Screens/Play/LocalUserPlayingState.cs`：三值 `NotPlaying`/`Break`/`Playing`，
//     文档注释"若在看回放，恒为 NotPlaying"。
//   `osu.Game/Screens/Play/BreakTracker.cs:54-68`（`updateBreakTime()`；修复轮 4 重新核实，
//   修复轮 3 头注释的 `:53-67` 有 1 行漂移）：
//     `isBreakTime = breaks.IsInAny(time) || time < gameplayStartTime || scoreProcessor.HasCompleted`——
//     本仓的 isBreakTimeFor（本文件下方）建模了这三支，是背景压暗（dimLighten.ts 的 effectiveDim 的 isBreak 输入）、光标粒子、滚速热键、跳过尾声共用的 IsBreakTime；
//     deriveLocalPlayingState（57 号票起）也走它，再并上暂停（Player.cs:548-556 的 `IsBreakTime || IsPaused`），所以开场时刻（GameplayStartTime：首物件 − 2000 ms，
//     osu! 是 − max(2000, preempt)，`DrawableRuleset.cs:64`、`DrawableOsuRuleset.cs:82-91`）之前与计分完成之后都是 break，不是 playing。
//   `osu.Game/Beatmaps/Timing/BreakPeriod.cs:26,51`：`MIN_BREAK_DURATION = 650`、
//     `HasEffect => Duration >= MIN_BREAK_DURATION`——时长不足的 break 不算数。
//   `osu.Game/Screens/Play/BreakOverlay.cs:27`：`BREAK_FADE_DURATION = MIN_BREAK_DURATION / 2`——
//     `BreakTracker` 把每个 break 的可用区间收窄成 `[StartTime, EndTime - BREAK_FADE_DURATION]`
//     （闭区间——`osu.Game/Utils/PeriodTracker.cs` 的 `IsInAny` 两端都是 `>=`/`<=`，逐行核对）。
//
// 本仓与官方 `GameplayPlayState`（`gameplayPlayState.ts`）的映射：`playing`/`paused`/`resumeGate`
// 三态才算 `inGameplay`（`loading` 还没进局、`failing`/`failed`/`resultsPending`/`finished` 分别对应官方
// `HasFailed`/`HasPassed` 已经为真；`failed` 是 21b-1 的失败层，同样 HasFailed）；`paused`/`resumeGate` 视作官方 `DrawableRuleset.IsPaused`
// （恢复确认门期间 ruleset 尚未真正恢复运行，与暂停中同属"没有真的在玩"）。观看回放/autoplay
// （`isWatching`）恒为 `NotPlaying`，与官方文档注释一致。

import type { GameplayPlayState } from './gameplayPlayState.ts'

export type LocalUserPlayingState = 'notPlaying' | 'break' | 'playing'

export const MIN_BREAK_DURATION_MS = 650
export const BREAK_FADE_DURATION_MS = MIN_BREAK_DURATION_MS / 2

export interface BreakPeriodLike {
  readonly startTime: number
  readonly endTime: number
}

/** 当前谱面时间是否落在某个"有效"break 区间内——出处见文件头注释。 */
export function isBreakTimeAt(breaks: readonly BreakPeriodLike[], trackTimeMs: number): boolean {
  for (const b of breaks) {
    if (b.endTime - b.startTime < MIN_BREAK_DURATION_MS) continue // BreakPeriod.HasEffect
    // 修复轮 3（核实方 F6）：`PeriodTracker.IsInAny`（`osu.Game/Utils/PeriodTracker.cs`，逐行核对）
    // 是闭区间 `time >= nearest.Start && time <= nearest.End`——narrowed 区间的终点同样要算在内，
    // 原来的 `<` 把 `endTime - BREAK_FADE_DURATION_MS` 这一毫秒误判成已经退出 break。
    if (trackTimeMs >= b.startTime && trackTimeMs <= b.endTime - BREAK_FADE_DURATION_MS) return true
  }
  return false
}

/** 官方 `BreakTracker.updateBreakTime`（`BreakTracker.cs:54-68`）里除谱面间奏以外的两支。 */
export interface BreakTimeContext {
  /** 官方 `gameplayStartTime`（毫秒，谱面时间）：早于它的时刻算 break（`BreakTracker.cs:66`）。 */
  readonly gameplayStartMs: number
  /** 官方 `scoreProcessor.HasCompleted`：计分完成之后算 break（`BreakTracker.cs:66`）。 */
  readonly scoreCompleted: boolean
}

export interface DeriveLocalPlayingStateInput extends BreakTimeContext {
  readonly playState: GameplayPlayState
  readonly isWatching: boolean
  readonly breaks: readonly BreakPeriodLike[]
  readonly trackTimeMs: number
}

/**
 * 官方 `BreakTracker.IsBreakTime`（`BreakTracker.cs:54-68`）：
 *   `isBreakTime = breaks.IsInAny(time) || time < gameplayStartTime || scoreProcessor.HasCompleted`。
 * 与 `deriveLocalPlayingState` 的 break 不同：这里不含暂停（暂停在官方是 `DrawableRuleset.IsPaused`，由 `Player.cs:547-559` 另算）。
 * 背景压暗（`UserDimContainer.IsBreakTime`，`Player.cs:1134`、`:1144`）绑的是这一个。
 */
export function isBreakTimeFor(breaks: readonly BreakPeriodLike[], trackMs: number, context: BreakTimeContext): boolean {
  return isBreakTimeAt(breaks, trackMs) || trackMs < context.gameplayStartMs || context.scoreCompleted
}

export interface PauseCooldownInput {
  /** 本地游玩状态（`deriveLocalPlayingState` 的结果）。 */
  readonly localPlayingState: LocalUserPlayingState
  readonly trackTimeMs: number
  /** 上一次成功暂停时的谱面时间；没暂停过为 `-Infinity`（官方 `lastPauseActionTime` 没有值）。 */
  readonly lastPauseTrackTimeMs: number
  /** 官方 `PauseCooldownDuration`（1000 ms）。 */
  readonly cooldownMs: number
}

/**
 * 官方 `Player.PauseCooldownActive`（`Player.cs:1046-1047`）：
 *   `PlayingState.Value == Playing && lastPauseActionTime.HasValue && GameplayClockContainer.CurrentTime < lastPauseActionTime + PauseCooldownDuration`。
 * 只在本地游玩状态为 playing 时冷却：间奏、开场之前、计分完成、暂停 / 恢复确认门（都是 break）与不在游玩（观看、失败等）都可以立刻再暂停。
 */
export function isPauseCooldownActive(input: PauseCooldownInput): boolean {
  return input.localPlayingState === 'playing' && input.trackTimeMs < input.lastPauseTrackTimeMs + input.cooldownMs
}

export function deriveLocalPlayingState(input: DeriveLocalPlayingStateInput): LocalUserPlayingState {
  const { playState, isWatching, breaks, trackTimeMs, gameplayStartMs, scoreCompleted } = input
  if (isWatching) return 'notPlaying' // LocalUserPlayingState.cs 文档注释
  const inGameplay = playState === 'playing' || playState === 'paused' || playState === 'resumeGate'
  if (!inGameplay) return 'notPlaying'
  // `Player.cs:548-556`：inBreak = IsBreakTime（`BreakTracker.cs:54-68` 三支，`isBreakTimeFor`）|| IsPaused。
  const inBreak = playState === 'paused' || playState === 'resumeGate' || isBreakTimeFor(breaks, trackTimeMs, { gameplayStartMs, scoreCompleted })
  return inBreak ? 'break' : 'playing'
}
