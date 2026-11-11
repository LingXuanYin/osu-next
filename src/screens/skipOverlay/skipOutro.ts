// 37c：尾声跳过按钮（官方 `skipOutroOverlay`）的出现条件与放行条件。纯函数，不碰 DOM、时钟与状态机；
// `Gameplay.svelte` 每帧在「物件全判完」之后调一次 `decideOutro`，按结果挂 / 摘按钮、决定要不要派 `complete`。
//
// ── 官方规则表（`pinned-b11b274d`）──────────────────────────────────────────────────────────
// 按钮本体与前奏跳过是同一个类（`Player.cs:510` 与 `:514` 都是 `SkipOverlay`），组件在 `SkipOverlay.svelte`（16c），形态、淡入淡出、
// 点击 / 按键两条触发路径、可用期的算法都不在这里重复。尾声独有的只有下面几条：
//
// | 规则 | 出处 |
// | --- | --- |
// | 构造：`new SkipOverlay(Storyboard.LatestEventTime ?? 0)`，`Alpha = 0`（不显示，直到被 `Show()`） | `Player.cs:514-518` |
// | `RequestSkip = () => progressToResults(false)`：不带 `RESULTS_DISPLAY_DELAY`（1000 ms），立即结算 | `Player.cs:516`、`:859-868` |
// | `displayTime` 取 `LoadComplete` 那一刻的谱面时钟（与前奏按钮同一时刻，本仓 = 本局起播值） | `SkipOverlay.cs:139` |
// | 可用期：`fadeOutBeginTime = startTime − 1000`；`fadeOutBeginTime ≤ displayTime` 则 `Expire()`（故事板太短，没有按钮） | `SkipOverlay.cs:121`、`:143-147` |
// | 出现：`checkScoreCompleted` 里 `ScoreProcessor.HasCompleted` 且未失败、`storyboardStillRunning` 时 `skipOutroOverlay.Show()` | `Player.cs:805-847` |
// | `storyboardStillRunning = DimmableStoryboard.ContentDisplayed && !HasStoryboardEnded` | `Player.cs:839` |
// | `ContentDisplayed` = 故事板整层在显示（总开关开着，且压暗不到 1 或故事板必须常驻） | `UserDimContainer.cs:103`、`DimmableStoryboard.cs:91` |
// | `HasStoryboardEnded` = 没有最晚事件，或 `Time.Current ≥ LatestEventTime`；未建出可画故事板时默认真 | `DrawableStoryboard.cs:34`、`:101`、`:119`（`Update`）、`DimmableStoryboard.cs:52` |
// | 仍在放：只 `Show()`、不进结算；故事板放完时 `HasStoryboardEnded` 变化再触发一次 `checkScoreCompleted` → `progressToResults(true)` | `Player.cs:412`、`:843-849` |
// | 隐藏：`!HasCompleted`（回放被倒回到通关点之前）时 `Hide()`；平常不会隐藏，靠可用期结束后按钮自己淡出 | `Player.cs:818-826` |
// | `AllowSkipping` 为假或 `AllowGameplayOverlays` 为假时前奏 / 尾声两个按钮都 `Expire()`（本仓恒真） | `Player.cs:530-534` |
//
// 本仓「`isComplete()`」对应官方 `ScoreProcessor.HasCompleted`；「放行」对应 `progressToResults`；失败的一局不会走到这里（`Gameplay.svelte` 先判 `hasFailed`）。
// 已知偏离：官方的 `ContentDisplayed` 在 `IsBreakTime` 变化时才更新（通关那一刻读到的是上一帧的值），本仓同一帧用 `isBreakTimeFor` 算的目标值；
// 只有「压暗 = 1、没有 Overlay 与采样、且开着间奏减弱」这一种组合下两者不同，且只差一帧。

import { shouldDelayResultsForStoryboard } from '../../storyboard/outro.ts'

export interface OutroInput {
  /** 官方 `ScoreProcessor.HasCompleted`：`ruleset.isComplete()`。 */
  readonly completed: boolean
  /** 官方 `DimmableStoryboard.ContentDisplayed`（`gameplayVisualTargets` 的 `storyboardShown`）。 */
  readonly storyboardDisplayed: boolean
  /** `Storyboard.latestEventTime`；没有故事板或没有任何元素时为 `null`。 */
  readonly latestEventTimeMs: number | null
  readonly trackTimeMs: number
  /** 玩家已经点了尾声跳过（按钮或键盘）。 */
  readonly skipRequested: boolean
}

export interface OutroDecision {
  /** 尾声跳过按钮该不该在场（官方 `Show()` 之后、没有 `Hide()`）。 */
  readonly overlay: boolean
  /** 现在放行进结算（派 `complete`）。 */
  readonly progress: boolean
  /** 放行时是否带 `RESULTS_DISPLAY_DELAY`（官方 `progressToResults(withDelay)`）；点了跳过为假。 */
  readonly withDelay: boolean
}

export function decideOutro(input: OutroInput): OutroDecision {
  const { completed, storyboardDisplayed, latestEventTimeMs, trackTimeMs, skipRequested } = input
  if (!completed) return { overlay: false, progress: false, withDelay: true }
  const stillRunning = storyboardDisplayed && shouldDelayResultsForStoryboard(latestEventTimeMs, trackTimeMs, false)
  return { overlay: stillRunning && !skipRequested, progress: !stillRunning || skipRequested, withDelay: !skipRequested }
}

/** 按钮构造参数（`Player.cs:514`、`SkipOverlay.cs:139`）：`startTime` 是故事板最晚事件（没有时官方取 0），`displayTime` 是创建那一刻的谱面时钟（本局起播值）。 */
export function outroSkipOverlayParams(latestEventTimeMs: number | null, runStartTimeMs: number): { startTimeMs: number; displayTimeMs: number } {
  return { startTimeMs: latestEventTimeMs ?? 0, displayTimeMs: runStartTimeMs }
}
