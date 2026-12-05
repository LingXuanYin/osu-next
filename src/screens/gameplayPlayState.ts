// 21 号票：游玩屏的暂停/失败状态机——纯函数，不碰时钟/DOM/音频。`Gameplay.svelte` 把真实动作
// （`AudioClock.pause()/resume()`、显示/隐藏某个 overlay、调用 `onFinish`）收在一张
// `PlayStateEffect` 表里，本模块只决定"现在该进哪个状态、该触发哪些效果"，副作用本身由调用方执行
// ——这样状态机本身可以在 node 里穷举每一条转移，不需要真的起一个 AudioContext。
//
// 逐条对照官方 `osu.Game/Screens/Play/Player.cs`（pinned-b11b274d）：
//   - `Pause()`：`IsResuming` 时先 `DrawableRuleset.CancelResume()` 再停时钟——对应这里
//     `resumeGate --requestPause--> paused`（隐藏 resume gate、时钟已经是停的，不需要再停一次）。
//   - `Resume()`：`breakTracker.IsBreakTime` 才会跳过 `RequestResume`——本票没有 break 概念落地
//     （27/等后续票范围），这里退化成"只有 osu! 需要确认门"这一条已裁定的规则（见 PR 描述）。
//   - `PerformFail()`：`Debug.Assert(!HasFailed && !HasPassed)`——本模块用"非 playing 状态收到
//     fail/complete 事件时静默吃掉"代替断言崩溃（生产环境防御性写法，测试里穷举过两者不会同时
//     发生的所有可达路径）。
//   - `onFailComplete()`：`GameplayClockContainer.Stop()` 在动画结束后才发生，不是失败瞬间——
//     对应 `failing --failAnimationComplete--> failed` 才产出 `pauseClock` 效果（21b-1 起转到失败层，见下）。
//   - `PauseCooldownDuration = 1000`：`playing` 状态下若距上次暂停不足 1000ms 谱面时间，
//     `requestPause` 被拒绝（`pauseCooldownActive` 由调用方算好传入，本模块不认识时钟）。
//
// 21c 号票补（通关后延迟 1000ms 再进结算）：
//   - `RESULTS_DISPLAY_DELAY = 1000.0`（`Player.cs:51`）——新状态 `resultsPending` 对应官方
//     `GameplayState.HasPassed === true && resultsDisplayDelegate != null` 这段窗口。
//   - `checkScoreCompleted()`（`Player.cs:805-849`）：`HasFailed` 时直接 return——结算延迟只属于
//     通关路径，本模块里 `fail` 事件已经把 `playing` 切去 `failing`，`complete` 不会再命中；
//     否则 `HasPassed=true` 后调 `progressToResults(true)`（`:849`），带延迟。
//   - `progressToResults(withDelay)`（`:859-900`）排的是 `Player` 自己 real-time 的
//     `Scheduler.Add`，不挂在 `GameplayClockContainer` 上，`Gameplay.svelte` 用真实
//     `window.setTimeout` 对应，不按谱面时间/DT-HT 缩放。
//   - `!ScoreProcessor.HasCompleted.Value`（`:818-824`，例如回放被倒回）：取消已排队的
//     `resultsDisplayDelegate`、`HasPassed=false`、`ValidForResume=true`——对应这里
//     `resultsPending --incomplete--> playing` + `cancelScheduledResults`。
//   - 通关路径完全没有调用 `GameplayClockContainer.Stop()`（只有 `onFailComplete()` 在
//     `:1022` 停时钟）——`resultsPending` 不产出 `pauseClock`，时钟/HUD 在延迟期间照常推进。
//   - `pausingSupportedByCurrentState`（`:1055-1060`）要求 `ValidForResume`，而
//     `checkScoreCompleted()` 一开始就把它置 false——`resultsPending` 期间 `Pause()` 这条分支
//     走不通。但 `requestPause` 本身不是 NO_OP：Esc 的官方链路是
//     `InputKey.Escape → GlobalAction.Back`（`osu.Game/Input/Bindings/GlobalActionContainer.cs:96`）
//     → `HoldForMenuButton.OnPressed`（`HUD/HoldForMenuButton.cs:301-309`，`case
//     GlobalAction.Back`）→ `Confirm()` → `HUDOverlay.HoldToQuit.Action`，也就是 `Player.cs:488`
//     的 `() => PerformExitWithConfirmation()`（`PauseOverlay`/`FailOverlay` 的 `OnQuit` 也接到
//     同一函数，`:324`/`:525`）。`PerformExitWithConfirmation()`（`:642-666`）在
//     `pausingSupportedByCurrentState` 为假时落到 `PerformExit()`（`:668-700`），其 `:684-686`
//     对已通关的实例强制 `progressToResults(false)`（立即、不延迟）——
//     `resultsPending --requestPause(source:'key')--> finished`，效果
//     `['cancelScheduledResults','finishRun']`。
//   - **21c 核实修复**：上面这条「失焦/隐藏没有官方对应路径」的说法是错的——`Player.cs:91`
//     `gameActive`、`:215` `gameActive.BindValueChanged(_ => updatePauseOnFocusLostState(), true)`、
//     `:252` 绑定 `game.IsActive`、`:567-579` `updatePauseOnFocusLostState()`：其 `:569`
//     `if (!pausingSupportedByCurrentState) return;` 直接吃掉——`resultsPending` 期间
//     `ValidForResume===false` ⇒ `pausingSupportedByCurrentState` 为假 ⇒ 失焦/隐藏在延迟窗口内
//     什么也不做，1000ms 照常走完，不会被跳过。这与 Esc（走 `PerformExitWithConfirmation` →
//     `PerformExit` 的完全不同链路，`pausingSupportedByCurrentState` 对它不构成阻拦）行为不同，
//     所以 `requestPause` 事件现在带 `source: 'key' | 'focus'`——`resultsPending` 状态下
//     `source==='key'` 才立即结算，`source==='focus'` 是 NO_OP。其余状态两种来源行为一致
//     （沿用 21 号票原有的"三者共用一个暂停请求"决策，只在 resultsPending 这一格拆开）。
//   - 37c：尾声跳过按钮接入后，`complete` 事件带 `withDelay: false` 就是官方 `Player.cs:516` 的 skip 分支
//     `progressToResults(false)`（不排延迟，直接 `finished`）。
//   - 48a：通关之后、等故事板尾声的那段窗口（尾声按钮在场）状态仍是 `playing` / `replayPaused`，由输入 `awaitingOutro` 标出：官方此时已 `HasPassed`，
//     返回键与快速退出立即结算、失焦不响应（出处见 `PlayStateTransitionInput.awaitingOutro`）。

// 21b-1 号票（失败层与失败后的流程）：失败演出结束不再进结算，改进 `failed`——失败层（官方 `FailOverlay`，
// 与暂停层共用 `GameplayMenuOverlay`）露出，时钟停住（`onFailComplete`，`Player.cs:1020-1025`：`Stop()`、
// `FailOverlay.Retries = RestartCount`、`FailOverlay.Show()`）。失败的一局走 `failed`，不走 `finishRun`，
// 所以不进结算、也不入库（`App.svelte` 的 `handleFinish` 不会被调用）。
//   - `failing --failAnimationComplete--> failed`：`pauseClock` + `showFailMenu`，取代原来的 `finished` + `finishRun`。
//   - `failing --requestPause(key)--> failed`：演出中按返回键，演出直接跳到结束、弹出失败层，不退出
//     （官方 `PerformExitWithConfirmation()` 的 `if (ValidForResume && HasFailed) FinishTransforms(true)`，`Player.cs:650-653`）：
//     效果 `finishFailAnimation` + `pauseClock` + `showFailMenu`。`source: 'focus'` 仍是 NO_OP（官方
//     `updatePauseOnFocusLostState` 经 `pausingSupportedByCurrentState` 挡掉，`!HasFailed` 那一项，`Player.cs:1055-1060`）。
//   - `failed`：暂停与失焦都不响应（官方 `Player.cs:1055-1060` 的 `!GameplayState.HasFailed`；恢复同理，`:1062-1066`）。
//     失败层上的重试走 `Gameplay.svelte` 的 `requestRestart()`（守卫见 `canRestartFrom`），退出走 `onQuit`，都不改这里的状态。
//   - `fail` 的效果多一个 `playFailSound`，排在 `startFailSequence` 之前：失败样本与演出同时开始（`FailAnimationContainer.cs:80`、
//     `:127`，`Start()` 里播 `failSample`），频率补间开始的同时或之前。
// 失败层不算「游玩中」：`localPlayingState.ts` 的 `inGameplay` 只认 playing/paused/resumeGate，`failed` 自动落进 notPlaying。

// 27 号票（观看控制面）：观看（回放 / autoplay，`watching`）时照官方回放路径：
//   - `replayPaused`：回放专用暂停（官方 `TogglePauseReplay`，`ReplayPlayer.cs:190-195`，只 `Stop()` / `Start()` 游戏时钟）——不弹暂停菜单、
//     恢复不经恢复确认门。逐帧步进先停钟（`StepFrame` 的 `Stop()`，`:208-221`）走 `replayPause`。rAF 的时间推进块只认
//     playing / failing / resultsPending，所以这个状态下谱面时间与 ruleset 自然冻结。
//   - Esc：回放不支持暂停（`Player.cs:1054-1060` 的 `!DrawableRuleset.HasReplayLoaded`），`PerformExitWithConfirmation`（`:642-666`）落到
//     `PerformExit`（`:668-700`）：已通关（`resultsPending`）去结算，与实况同一条；否则直接退出（`quitRun`，与暂停菜单「退出」同一去向）。
//   - 失焦：`updatePauseOnFocusLostState`（`:567-569`）同样先查 `pausingSupportedByCurrentState`，所以观看时失焦不暂停。
//
// 22e-2b 号票（失败即重开，官方 `Player.cs:989-1004` 的 `restartOnFail`）：选中的 mod 里有 RestartOnFail 为真的（本票只有 PF 默认开，
// 见 `src/mods/failMods.ts` 的 `restartOnFail()`），失败的那一帧不走演出：
//   - `playing --fail(restartOnFail)--> restarting`：效果 `suppressLoops` + `restartRun`。不产出 `playFailSound`、`startFailSequence`
//     （官方 `:991` 的 `if (!restartOnFail) failAnimationContainer.Start()`：失败样本、频率补间、画面层、物件掉落都在那一支里）。
//     `suppressLoops` 即失败演出前半段里的"停循环音并拒绝重新起播"（`Gameplay.svelte` 的 `startFailSequence` 同一句）。
//   - 16d 改写：`restarting` 是终态，不是过渡态。重开不再原地重建：效果 `restartRun` / `quickRestartRun` 把声音停掉、交给 App 经过渡屏新建一局（官方 `Player.Restart`），
//     这个组件实例此后一直停在 `restarting`（输入、暂停、再次重开都被 `canRestartFrom` 挡掉），直到 App 把它卸载。所以它不会露出任何菜单（`menuKindFor` 返回 null），
//     也不是"游玩中"（`localPlayingState.ts` 的 `inGameplay` 不认它）。
//   - `canRestartFrom` 不放行 `restarting`（也不放行 `loading` / `finished`）：同一个实例只重开一次。
//   - 判定在失败那一刻停住：`restarting` 不在 `Gameplay.svelte` 的 `advance()` 分支里（只有 playing/failing 推进），与官方 `HasFailed` 闩锁一致。
//   - 失败收尾：本仓失败的一局默认不落库、不调 `onFinish`（见 `App.svelte` 的 `handleFinish`，`!state.hasFailed`），所以没有 `ConcludeFailedScore`
//     的对应物；只有玩家在失败层点「保存成绩」（或按 F1）才写库（21b-2，`App.svelte` 的 `handleSaveFailedScore`）。重试次数（官方 `restartCount`）16d 起由 App 在每次重开时加一，经 `restartCount` 传给新一局。

export type GameplayPlayState = 'loading' | 'playing' | 'paused' | 'resumeGate' | 'replayPaused' | 'failing' | 'failed' | 'restarting' | 'resultsPending' | 'finished'

/** `Player.cs:51`：`RESULTS_DISPLAY_DELAY`——通关后到结算画面出现前的固定延迟，真实时间。 */
export const RESULTS_DISPLAY_DELAY_MS = 1000

export type GameplayPlayEvent =
  /** 初始装配完成，时钟已经 `play()`。 */
  | { type: 'ready' }
  /** `ModeRuleset.getScoreState().hasFailed` 本帧从 false 翻到 true。 */
  | { type: 'fail' }
  /** `ModeRuleset.isComplete()` 本帧为 true（且未处于失败流程）。`withDelay`（37c）缺省为真，对应官方 `progressToResults(true)`（`Player.cs:849`）；
   *  为假是尾声跳过按钮的 `RequestSkip = () => progressToResults(false)`（`Player.cs:516`、`:868`）：不排 `RESULTS_DISPLAY_DELAY_MS`，直接结算。 */
  | { type: 'complete'; withDelay?: boolean }
  /** Esc / 窗口失焦 / 文档不可见——三者共用同一个事件，`Gameplay.svelte` 里对应三个触发源。
   *  `source`（21c 核实修复新增）：`'key'` 是 Esc；`'focus'` 是窗口失焦/文档不可见。两者在
   *  `resultsPending` 状态下行为不同，见文件头注释——其余状态行为相同。 */
  | { type: 'requestPause'; source: 'key' | 'focus' }
  /** 暂停菜单「继续」被点击。 */
  | {
      type: 'requestResume'
      /** 146：osu! 的恢复门出现时若暂停前最后一帧游玩光标是隐藏的、或光标不在游玩区内，官方直接 `Resume()`（`OsuResumeOverlay.cs:67-73`）：不出门，paused → playing。
       *  由调用方按 `resumeGateSkipped` 算出；缺省为假（照旧进门）。 */
      skipResumeGate?: boolean
    }
  /** 恢复门放行：osu! 是点中了橙色光标，taiko/catch/mania 是 2 秒倒计时走完。
   *  四个模式都会经过 `resumeGate` 状态，只是放行方式不同。 */
  | { type: 'gateResumeClicked' }
  /** 失败演出（2500ms 三重叠加）播放完毕。 */
  | { type: 'failAnimationComplete' }
  /** `RESULTS_DISPLAY_DELAY_MS` 计时到点（真实时间，`window.setTimeout`）。 */
  | { type: 'resultsDelayElapsed' }
  /** 27-2：回放失败指示器的「前往结算」按钮，照官方 `ReplayPlayer.cs:132-141` 的 `GoToResults`。回放失败不进实况的失败演出，
   *  状态仍是 `playing`；这个事件是失败之后结束这一局的入口（回放自己打完则走 `complete` → `resultsPending`）。 */
  | { type: 'replayGoToResults' }
  /** 27：观看中的暂停 / 继续（空格、鼠标中键、面板上的暂停钮），官方 `TogglePauseReplay`。只在 `watching` 时响应。 */
  | { type: 'replayTogglePause' }
  /** 27：逐帧步进之前停钟（官方 `StepFrame` 的 `Stop()`）；已经停着就不变。只在 `watching` 时响应。 */
  | { type: 'replayPause' }
  /** 镜像官方 `!ScoreProcessor.HasCompleted.Value`（`Player.cs:818`）：已排队等结算期间
   *  `ModeRuleset.isComplete()` 本帧翻回 false（回放被倒回/seek 到完成点之前）。 */
  | { type: 'incomplete' }
  /** 16d：重开（暂停与失败菜单的「重试」是普通，按住 `quickRetry` 是快速），官方 `Player.Restart(quickRestart)`（`Player.cs:769-784`）。
   *  任何能重开的状态（`canRestartFrom`）都进 `restarting`，由效果交给 App 经过渡屏新建一局。 */
  | { type: 'restart'; quick: boolean }
  /** 16d：按住 `quickExit` 满激活时长，官方 `HotkeyExitOverlay` → `PerformExit(skipTransition: true)`（`Player.cs:332-341`）。 */
  | { type: 'quickExit' }
  /** #121：漫游实况局按 Backspace 回退 10 秒继续（游玩中、失败演出中、失败层上）。能不能回退由调用方判（`radioAuto.ts` 的 `rewindKeyAction`）。
   *  有意偏离官方，见 #121：官方单人游玩没有回退，失败是终局（`Player.cs:989-1025` 的 `onFail` / `onFailComplete`，`FailAnimationContainer.cs`）。 */
  | { type: 'rewind' }

export type PlayStateEffect =
  | 'pauseClock'
  | 'resumeClock'
  | 'showPauseMenu'
  | 'hidePauseMenu'
  | 'showResumeGate'
  | 'hideResumeGate'
  | 'playFailSound'
  | 'startFailSequence'
  | 'suppressLoops'
  /** 16d：普通重开 / 快速重开（`Restart(quickRestart)`）：交给 App 经过渡屏新建一局。 */
  | 'restartRun'
  | 'quickRestartRun'
  | 'finishFailAnimation'
  | 'showFailMenu'
  | 'finishRun'
  /** 27：离开游玩屏回选歌页（与暂停菜单「退出」同一去向）。观看中按 Esc 用。 */
  | 'quitRun'
  | 'scheduleResults'
  | 'cancelScheduledResults'
  /** #121：撤掉失败演出（定时器、失败音效、画面三处、物件掉落、滤波与音量、循环音的封禁），回到失败之前的样子。 */
  | 'cancelFailSequence'
  /** #121：回退 10 秒（判定、血量经 `ruleset.seekTo` 退回，时钟跳到落点）。 */
  | 'rewindRun'

export interface PlayStateTransitionInput {
  readonly state: GameplayPlayState
  readonly event: GameplayPlayEvent
  /** 当前模式是否使用恢复确认门。
   *
   * ⚠️ **四个模式全都用**。本票初版把它裁定成 `mode === 'osu'`，依据是"taiko/catch/mania
   * 没有覆写 `DrawableRuleset.CreateResumeOverlay()`、恒为 null"——**那条依据是错的**：
   * 参照树里四个 ruleset 全部覆写了它（`DrawableOsuRuleset` → `OsuResumeOverlay`；
   * `DrawableTaikoRuleset` / `DrawableCatchRuleset` / `DrawableManiaRuleset` → `DelayedResumeOverlay`），
   * 基类那个 `=> null` 默认值从来没有被任何一个 ruleset 用到。
   * 真实的官方行为是「**四模式都有恢复门**，只是 osu! 要点橙色光标、其余三个是约 2 秒倒计时自动恢复」，
   * 不是「只有 osu! 有、其余三个瞬间恢复」。 */
  readonly usesResumeGate: boolean
  /** 仅在 `state==='playing'` 且 `event.type==='requestPause'` 时读取：距上次暂停不足 1000ms
   *  谱面时间则拒绝这次暂停请求（镜像官方 `PauseCooldownDuration`）。其余事件/状态组合忽略此参数。 */
  readonly pauseCooldownActive: boolean
  /** 27：这一局是观看（回放 / autoplay）。缺省为实况。观看时的差异见 `GameplayPlayState` 上方的注释。 */
  readonly watching?: boolean
  /** 22e-2b：本局选中的 mod 里有没有 RestartOnFail 为真的（官方 `Player.cs:989`）。由 `Gameplay.svelte` 调
   *  `src/mods/failMods.ts` 的 `restartOnFail()` 算出；只在 `state==='playing'` 且 `event.type==='fail'` 时读取。
   *  为真：失败不演出，直接进 `restarting`（见文件头 22e-2b 段）；为假：照旧进 `failing`。 */
  readonly restartOnFail: boolean
  /** 48a：已通关、在等故事板尾声放完（尾声跳过按钮在场，`Gameplay.svelte` 按 `decideOutro` 的 `overlay` 挂的那个按钮）。缺省为假。
   *  官方这时已经 `HasPassed = true`、`ValidForResume = false`（`Player.cs:833`、`:837`），只是还没排结算（`:839-847`），所以：
   *  返回键 / 暂停键与快速退出都落到 `PerformExit` 的 `HasPassed` 分支立即结算（`:642-666` → `:684-688`），失焦不响应（`:569`）。实况与观看相同。
   *  只在 `requestPause` 与 `quickExit` 时读取。 */
  readonly awaitingOutro?: boolean
}

export interface PlayStateTransitionResult {
  readonly state: GameplayPlayState
  /** 从旧状态进入新状态时应该执行的副作用，顺序即建议的执行顺序。状态不变时恒为空数组。 */
  readonly effects: readonly PlayStateEffect[]
}

const NO_OP = (state: GameplayPlayState): PlayStateTransitionResult => ({ state, effects: [] })

/**
 * 146：恢复门要不要跳过（官方 `OsuResumeOverlay.PopIn`，`OsuResumeOverlay.cs:67-73`）：`GameplayCursor.LastFrameState == Hidden`（暂停前最后一帧游玩光标的真实可见性，
 * `GameplayCursorContainer.cs:12-23`）或光标中心不在 `drawableRuleset` 内，直接 `Resume()`、不出门。
 * 只有 osu! 有这条分支：taiko / catch / mania 的 `DelayedResumeOverlay` 没有（照常倒数）。
 * 「光标不可见」包括从未动过鼠标（`GlobalCursorDisplay.cs:60-65` 的 `lastMouseSource == null`）与最近输入是触屏而「触屏时显示光标」关着。
 */
export function resumeGateSkipped(input: { readonly mode: string; readonly cursorVisibleLastFrame: boolean; readonly cursorInStage: boolean }): boolean {
  if (input.mode !== 'osu') return false
  return !input.cursorVisibleLastFrame || !input.cursorInStage
}

/** 唯一的状态转移函数——`Gameplay.svelte` 与本文件的测试都只应该调这一个入口。 */
export function transitionPlayState(input: PlayStateTransitionInput): PlayStateTransitionResult {
  const { state, event, usesResumeGate, pauseCooldownActive } = input
  const watching = input.watching === true

  switch (event.type) {
    case 'ready':
      if (state !== 'loading') return NO_OP(state)
      return { state: 'playing', effects: [] }

    case 'fail':
      if (state !== 'playing') return NO_OP(state)
      // 22e-2b：失败即重开（官方 `Player.cs:991` `if (!restartOnFail) failAnimationContainer.Start()`）：不演出、不放失败样本，
      // 只停循环音并交给重开（`requestRestart`，计数在里面加一）。判定已经在失败那一刻停住（见文件头）。
      // 16d：官方调的是 `Restart(true)`（`Player.cs:1004-1005`），快速支。
      if (input.restartOnFail) return { state: 'restarting', effects: ['suppressLoops', 'quickRestartRun'] }
      // 21b-1：失败样本与演出同时开始（`FailAnimationContainer.cs:80`、`:127`）：先播样本，再开频率补间。
      return { state: 'failing', effects: ['playFailSound', 'startFailSequence'] }

    case 'complete':
      // 21c 号票：不再直接进 `finished`——官方 `checkScoreCompleted` 把 `HasPassed=true` 后
      // 调 `progressToResults(true)`（`Player.cs:849`），带 `RESULTS_DISPLAY_DELAY_MS` 延迟；
      // 时钟不停（只有失败路径的 `onFailComplete` 才 `Stop()`），所以这里不产出 `pauseClock`。
      if (state !== 'playing') return NO_OP(state)
      // 37c：尾声跳过（`progressToResults(false)`，`Player.cs:516`）：延迟为 0，不经 `resultsPending`。
      if (event.withDelay === false) return { state: 'finished', effects: ['finishRun'] }
      return { state: 'resultsPending', effects: ['scheduleResults'] }

    case 'resultsDelayElapsed':
      if (state !== 'resultsPending') return NO_OP(state)
      return { state: 'finished', effects: ['finishRun'] }

    case 'incomplete':
      // `Player.cs:818-824`：`!ScoreProcessor.HasCompleted` 取消已排队的
      // `resultsDisplayDelegate`，`HasPassed` 回退——退回 `playing` 让游玩继续。
      if (state !== 'resultsPending') return NO_OP(state)
      return { state: 'playing', effects: ['cancelScheduledResults'] }

    case 'failAnimationComplete':
      if (state !== 'failing') return NO_OP(state)
      // 21b-1：`onFailComplete()`（`Player.cs:1020-1025`）：停钟、弹失败层。失败的一局不进结算（不走 `finishRun`）。
      return { state: 'failed', effects: ['pauseClock', 'showFailMenu'] }

    case 'requestPause':
      if (input.awaitingOutro === true && (state === 'playing' || state === 'replayPaused')) {
        // 48a：通关等尾声（见 `awaitingOutro`）：不能暂停；返回键立即结算（不经 `resultsPending`，`progressToResults(false)` 不带延迟），失焦什么都不做。
        if (event.source === 'focus') return NO_OP(state)
        return { state: 'finished', effects: ['finishRun'] }
      }
      if (watching && state !== 'resultsPending') {
        // 27：回放不支持暂停（`Player.cs:1054-1060`）。失焦什么都不做（`:567-569`）；Esc 直接退出（`:642-666` → `:668-700`）。
        // 已通关的那一格不在这里：与实况同一条（下面 `resultsPending` 分支）。
        if (event.source === 'focus') return NO_OP(state)
        if (state === 'playing' || state === 'replayPaused') return { state: 'finished', effects: ['quitRun'] }
        return NO_OP(state)
      }
      if (state === 'playing') {
        if (pauseCooldownActive) return NO_OP(state)
        return { state: 'paused', effects: ['pauseClock', 'showPauseMenu'] }
      }
      if (state === 'resumeGate') {
        // 官方 Pause()：IsResuming → CancelResume() → 回到"暂停中"，时钟本就还没重新启动，
        // 不需要再停一次；只需要收起确认门、重新亮出暂停菜单。
        return { state: 'paused', effects: ['hideResumeGate', 'showPauseMenu'] }
      }
      if (state === 'failing') {
        // 21b-1：演出中按返回键（`source: 'key'`）：演出直接跳到结束、停钟、弹失败层，不退出（见文件头注释）。
        // 失焦（`source: 'focus'`）：失败后 `pausingSupportedByCurrentState` 为假，直接吃掉，仍是 NO_OP。
        if (event.source === 'focus') return NO_OP(state)
        return { state: 'failed', effects: ['finishFailAnimation', 'pauseClock', 'showFailMenu'] }
      }
      if (state === 'resultsPending') {
        // 21c 号票补 + 核实修复：Esc（`source==='key'`）的官方链路（见文件头注释详细行号）最终
        // 落到 `HUDOverlay.HoldToQuit.Action`（`Player.cs:488`）即 `PerformExitWithConfirmation()`
        // ——`pausingSupportedByCurrentState` 因 `ValidForResume===false` 为假（`:1055-1060`），
        // `Pause()` 这条分支走不通，落到 `PerformExit()`；其开头 `:684-686`：
        // `if (GameplayState.HasPassed && !isRestarting) { progressToResults(false); return false; }`
        // ——已经通关时任何退出尝试都会强制立即（不带延迟）进结算，不是被吞掉。`:791-792` 的注释
        // 原话也是"即使用户请求退出，也会强制继续到结算画面"。所以 `source==='key'` 不是 NO_OP，
        // 是跳过剩余延迟直接结算。
        //
        // `source==='focus'`（失焦/隐藏）：`updatePauseOnFocusLostState()`（`Player.cs:567-579`）
        // 自己的 `:569` `if (!pausingSupportedByCurrentState) return;`——`resultsPending` 期间
        // `pausingSupportedByCurrentState` 为假，直接吃掉，延迟照常走完，是 NO_OP。
        if (event.source === 'focus') return NO_OP(state)
        return { state: 'finished', effects: ['cancelScheduledResults', 'finishRun'] }
      }
      return NO_OP(state) // loading/paused/failed/finished：不响应（failed 的暂停与失焦见 `Player.cs:1055-1060`）

    case 'requestResume':
      if (state !== 'paused') return NO_OP(state)
      if (usesResumeGate && event.skipResumeGate !== true) return { state: 'resumeGate', effects: ['hidePauseMenu', 'showResumeGate'] }
      return { state: 'playing', effects: ['hidePauseMenu', 'resumeClock'] }

    case 'gateResumeClicked':
      if (state !== 'resumeGate') return NO_OP(state)
      return { state: 'playing', effects: ['hideResumeGate', 'resumeClock'] }

    case 'replayGoToResults':
      // 按钮挂在游戏画面上：游玩中与暂停中（含 27 的回放暂停）可按；恢复确认门、失败演出、结算延迟期间不露出，不响应。
      if (state !== 'playing' && state !== 'paused' && state !== 'replayPaused') return NO_OP(state)
      return { state: 'finished', effects: ['finishRun'] }

    case 'replayTogglePause':
      // 27：官方 `TogglePauseReplay`（`ReplayPlayer.cs:190-195`）：`IsPaused` 时 `Start()`，否则 `Stop()`。只碰时钟。
      if (!watching) return NO_OP(state)
      if (state === 'playing') return { state: 'replayPaused', effects: ['pauseClock'] }
      if (state === 'replayPaused') return { state: 'playing', effects: ['resumeClock'] }
      return NO_OP(state)

    case 'replayPause':
      // 27：官方 `StepFrame` 先 `GameplayClockContainer.Stop()`（`ReplayPlayer.cs:210`），已经停着时 `Stop()` 不做事。
      if (!watching || state !== 'playing') return NO_OP(state)
      return { state: 'replayPaused', effects: ['pauseClock'] }

    case 'restart':
      if (!canRestartFrom(state)) return NO_OP(state)
      // 已通关等结算时重开：`Restart` 先置 `isRestarting`，`PerformExit` 的 HasPassed 分支（`Player.cs:681-685`）就不再强推结算；排好的结算要撤掉。
      return { state: 'restarting', effects: [...(state === 'resultsPending' ? (['cancelScheduledResults'] as const) : []), event.quick ? 'quickRestartRun' : 'restartRun'] }

    case 'quickExit':
      // 官方 `PerformExit(skipTransition: true)`：HasPassed 时与 Esc 同样强推结算（`:681-685`）；否则直接退出，不要求先过暂停层。
      if (state === 'resultsPending') return { state: 'finished', effects: ['cancelScheduledResults', 'finishRun'] }
      if (state === 'loading' || state === 'restarting' || state === 'finished') return NO_OP(state)
      // 48a：通关等尾声时同样是 `HasPassed` 分支（还没排结算，所以没有要撤的）。
      if (input.awaitingOutro === true && (state === 'playing' || state === 'replayPaused')) return { state: 'finished', effects: ['finishRun'] }
      return { state: 'finished', effects: ['quitRun'] }

    case 'rewind':
      // #121：游玩中只回退（时钟照走）；失败演出中时钟还在走（减速），撤掉演出再回退；失败层上时钟已停（`onFailComplete`），回退之后恢复。
      if (watching) return NO_OP(state)
      if (state === 'playing') return { state: 'playing', effects: ['rewindRun'] }
      if (state === 'failing') return { state: 'playing', effects: ['cancelFailSequence', 'rewindRun'] }
      if (state === 'failed') return { state: 'playing', effects: ['cancelFailSequence', 'rewindRun', 'resumeClock'] }
      return NO_OP(state)

    default: {
      const _exhaustive: never = event
      return _exhaustive
    }
  }
}

/** 21b-1：哪一层游戏内菜单露出来。暂停层（`paused`）与失败层（`failed`）共用 `GameplayMenu` 组件，两者互斥；
 *  恢复确认门（`resumeGate`）不是菜单，返回 null。 */
export type GameplayMenuKind = 'pause' | 'fail'

export function menuKindFor(state: GameplayPlayState): GameplayMenuKind | null {
  if (state === 'paused') return 'pause'
  if (state === 'failed') return 'fail'
  return null
}

/** 16d：`restart` 事件的守卫。官方 `Player.Restart` 只看 `Configuration.AllowRestart`（`Player.cs:769-784`），暂停只停游戏时钟、不挡快捷键，
 *  所以游玩中、暂停层、恢复门、回放暂停、失败演出、失败层、等结算都能重开；装配中（还没有一局）、已经在重开、已经离开不能。 */
export function canRestartFrom(state: GameplayPlayState): boolean {
  return state !== 'loading' && state !== 'restarting' && state !== 'finished'
}
