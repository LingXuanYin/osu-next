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
//     对应 `failing --failAnimationComplete--> finished` 才产出 `pauseClock` 效果。
//   - `PauseCooldownDuration = 1000`：`playing` 状态下若距上次暂停不足 1000ms 谱面时间，
//     `requestPause` 被拒绝（`pauseCooldownActive` 由调用方算好传入，本模块不认识时钟）。

export type GameplayPlayState = 'loading' | 'playing' | 'paused' | 'resumeGate' | 'failing' | 'finished'

export type GameplayPlayEvent =
  /** 初始装配完成，时钟已经 `play()`。 */
  | { type: 'ready' }
  /** `ModeRuleset.getScoreState().hasFailed` 本帧从 false 翻到 true。 */
  | { type: 'fail' }
  /** `ModeRuleset.isComplete()` 本帧为 true（且未处于失败流程）。 */
  | { type: 'complete' }
  /** Esc / 窗口失焦 / 文档不可见——三者共用同一个事件，`Gameplay.svelte` 里对应三个触发源。 */
  | { type: 'requestPause' }
  /** 暂停菜单「继续」被点击。 */
  | { type: 'requestResume' }
  /** 恢复门放行：osu! 是点中了橙色光标，taiko/catch/mania 是 2 秒倒计时走完。
   *  四个模式都会经过 `resumeGate` 状态，只是放行方式不同。 */
  | { type: 'gateResumeClicked' }
  /** 失败演出（2500ms 三重叠加）播放完毕。 */
  | { type: 'failAnimationComplete' }

export type PlayStateEffect =
  | 'pauseClock'
  | 'resumeClock'
  | 'showPauseMenu'
  | 'hidePauseMenu'
  | 'showResumeGate'
  | 'hideResumeGate'
  | 'startFailSequence'
  | 'finishRun'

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
}

export interface PlayStateTransitionResult {
  readonly state: GameplayPlayState
  /** 从旧状态进入新状态时应该执行的副作用，顺序即建议的执行顺序。状态不变时恒为空数组。 */
  readonly effects: readonly PlayStateEffect[]
}

const NO_OP = (state: GameplayPlayState): PlayStateTransitionResult => ({ state, effects: [] })

/** 唯一的状态转移函数——`Gameplay.svelte` 与本文件的测试都只应该调这一个入口。 */
export function transitionPlayState(input: PlayStateTransitionInput): PlayStateTransitionResult {
  const { state, event, usesResumeGate, pauseCooldownActive } = input

  switch (event.type) {
    case 'ready':
      if (state !== 'loading') return NO_OP(state)
      return { state: 'playing', effects: [] }

    case 'fail':
      if (state !== 'playing') return NO_OP(state)
      return { state: 'failing', effects: ['startFailSequence'] }

    case 'complete':
      if (state !== 'playing') return NO_OP(state)
      return { state: 'finished', effects: ['finishRun'] }

    case 'failAnimationComplete':
      if (state !== 'failing') return NO_OP(state)
      return { state: 'finished', effects: ['pauseClock', 'finishRun'] }

    case 'requestPause':
      if (state === 'playing') {
        if (pauseCooldownActive) return NO_OP(state)
        return { state: 'paused', effects: ['pauseClock', 'showPauseMenu'] }
      }
      if (state === 'resumeGate') {
        // 官方 Pause()：IsResuming → CancelResume() → 回到"暂停中"，时钟本就还没重新启动，
        // 不需要再停一次；只需要收起确认门、重新亮出暂停菜单。
        return { state: 'paused', effects: ['hideResumeGate', 'showPauseMenu'] }
      }
      return NO_OP(state) // loading/paused/failing/finished：不响应

    case 'requestResume':
      if (state !== 'paused') return NO_OP(state)
      if (usesResumeGate) return { state: 'resumeGate', effects: ['hidePauseMenu', 'showResumeGate'] }
      return { state: 'playing', effects: ['hidePauseMenu', 'resumeClock'] }

    case 'gateResumeClicked':
      if (state !== 'resumeGate') return NO_OP(state)
      return { state: 'playing', effects: ['hideResumeGate', 'resumeClock'] }

    default: {
      const _exhaustive: never = event
      return _exhaustive
    }
  }
}
