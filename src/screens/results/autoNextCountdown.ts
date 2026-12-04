// #87 D4：漫游结算页的自动下一张。电台自动在手时结束的一局（以及调谐抽屉里「手打结算后自动下一首」开着时手打结束的一局，决定 Q10），
// 结算页「下一张漫游谱面」上走一条 2.5 s 的倒数条，走完自动开下一张。任意键立即开（已有含义的键照旧，见 `autoNextKeyEffect`），
// 在页面任何地方按一下指针就取消、留在结算页。标签页隐藏时不走、不开（决定 Q12：等回到前台），回到前台从头走。
// 官方没有漫游，有意偏离官方，见 #87（官方结算页从不自动离开，`ResultsScreen.cs`）。纯状态，时钟由调用方给（结算页用可注入的 `resultsNow()`）。

/** 倒数时长（决定 Q10）。 */
export const AUTO_NEXT_COUNTDOWN_MS = 2500

export type AutoNextState =
  /** 这一局没有自动下一张。 */
  | { readonly phase: 'off' }
  /** 在走；`startedAtMs` 为 `null` = 还没开始走（等第一帧，或标签页隐藏中）。 */
  | { readonly phase: 'running'; readonly startedAtMs: number | null }
  /** 玩家按了一下指针：留在结算页。 */
  | { readonly phase: 'cancelled' }
  /** 已经开了下一张（走完，或按了键）。 */
  | { readonly phase: 'fired' }

export function startAutoNext(eligible: boolean): AutoNextState {
  return eligible ? { phase: 'running', startedAtMs: null } : { phase: 'off' }
}

export interface AutoNextStep {
  readonly state: AutoNextState
  /** 倒数条的进度 0..1；没在走时 `null`（不画条）。 */
  readonly progress: number | null
  /** 这一步该开下一张了（只在走完的那一步为真一次）。 */
  readonly fire: boolean
}

/** 每帧一步。隐藏时停在 0、回到前台从头走（不把隐藏期间的时间算进去，也不在隐藏时开局）。 */
export function stepAutoNext(state: AutoNextState, nowMs: number, hidden: boolean): AutoNextStep {
  if (state.phase !== 'running') return { state, progress: null, fire: false }
  if (hidden) return { state: { phase: 'running', startedAtMs: null }, progress: 0, fire: false }
  const startedAtMs = state.startedAtMs ?? nowMs
  const elapsed = nowMs - startedAtMs
  if (elapsed >= AUTO_NEXT_COUNTDOWN_MS) return { state: { phase: 'fired' }, progress: 1, fire: true }
  return { state: { phase: 'running', startedAtMs }, progress: Math.max(0, elapsed / AUTO_NEXT_COUNTDOWN_MS), fire: false }
}

/** 指针按下：取消，留在结算页。 */
export function cancelAutoNext(state: AutoNextState): AutoNextState {
  return state.phase === 'running' ? { phase: 'cancelled' } : state
}

/** 按键之后倒数怎么办：`advance` 立即开下一张；`cancel` 停掉倒数，这个键照它原来的意思走；`ignore` 不理（倒数照走）。 */
export type AutoNextKeyEffect = 'advance' | 'cancel' | 'ignore'

/**
 * 倒数在走时按了一个键。按住的自动重复与单按修饰键不算；已有含义的键（返回、QuickExit、按住重试、回放）停掉倒数、照它原来的意思走；
 * 其余任意键立即开下一张（Enter 本来就是「下一张」）。
 */
export function autoNextKeyEffect(state: AutoNextState, key: { readonly code: string; readonly repeat: boolean; readonly bound: boolean }): AutoNextKeyEffect {
  if (state.phase !== 'running' || key.repeat) return 'ignore'
  if (MODIFIER_CODES.has(key.code)) return 'ignore'
  return key.bound ? 'cancel' : 'advance'
}

const MODIFIER_CODES = new Set(['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'CapsLock', 'Fn', 'FnLock'])
