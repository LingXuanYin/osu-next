// 16b S1 U1–U3 与静音判据：推进状态机的每一个边界、就绪判定的每一项、闲置计时。
// 全部用可注入的 `now` 断言，不真等。每条用例都是一条官方规则的「是 / 否」对照（见 playerLoaderRules.ts 文件头）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CARD_STEP_MS,
  IDLE_MS,
  MUTE_RESTORE_MIN_VOLUME,
  muteWarningText,
  PLAYER_PUSH_DELAY_MS,
  PUSH_DEBOUNCE_MS,
  QUICK_RESTART_BLACK_EXIT_FADE_MS,
  QUICK_RESTART_BLACK_FADE_MS,
  QUICK_RESTART_BLACK_HOLD_MS,
  QUICK_RESTART_BLACK_RELEASE_FADE_MS,
  QUICK_RESTART_CONTENT_FADE_MS,
  QUICK_RESTART_INITIAL_DELAY_MS,
  initialLoaderState,
  isIdle,
  noteInteraction,
  pushDelayMs,
  quickBackButtonVisibleAt,
  quickBlackAlphaAfterReleaseAt,
  quickBlackAlphaAt,
  quickContentAlphaAt,
  readyForGameplay,
  shouldShowMuteWarning,
  stepLoader,
  volumesAfterMuteWarning,
  windowActiveRequiredFor,
  type LoaderInput,
  type LoaderState,
} from './playerLoaderRules.ts'

/** 一组「什么都就绪」的基础输入；每条用例只改自己关心的那一项。 */
function baseInput(overrides: Partial<LoaderInput> = {}): LoaderInput {
  return {
    now: 0,
    enteredAt: 0,
    pushDelayMs: PLAYER_PUSH_DELAY_MS,
    assembled: true,
    windowActive: true,
    windowActiveRequired: true,
    hoveringPane: false,
    logoHovered: false,
    idle: false,
    dragging: false,
    overlayFocused: false,
    ...overrides,
  }
}

/** 在 `now` 这一刻推进一步。 */
function at(state: LoaderState, now: number, overrides: Partial<LoaderInput> = {}): LoaderState {
  return stepLoader(state, baseInput({ now, ...overrides }))
}

// ---- U1：停留时长 ----

test('U1 pushDelayMs：0/1/2 张卡分别是 1800 / 2300 / 2800', () => {
  assert.equal(pushDelayMs(0), 1800)
  assert.equal(pushDelayMs(1), 2300)
  assert.equal(pushDelayMs(2), 2800)
  assert.equal(PLAYER_PUSH_DELAY_MS, 1800)
  assert.equal(CARD_STEP_MS, 500)
})

test('U1 pushDelayMs：负数、NaN、无穷大都按 0 张卡处理，不抛异常', () => {
  assert.equal(pushDelayMs(-1), 1800)
  assert.equal(pushDelayMs(Number.NaN), 1800)
  assert.equal(pushDelayMs(Number.POSITIVE_INFINITY), 1800)
  assert.equal(pushDelayMs(Number.NEGATIVE_INFINITY), 1800)
})

// ---- U2：推进状态机的边界（可注入时钟） ----

test('U2 无卡：1799 仍在等待，1800 进入去抖，2299 仍在去抖，2300 放行', () => {
  let state = initialLoaderState()
  const delay = pushDelayMs(0)

  state = at(state, 1799, { pushDelayMs: delay })
  assert.equal(state.phase, 'waiting')

  state = at(state, 1800, { pushDelayMs: delay })
  assert.equal(state.phase, 'debouncing')
  assert.equal(state.debounceStart, 1800)

  state = at(state, 2299, { pushDelayMs: delay })
  assert.equal(state.phase, 'debouncing')

  state = at(state, 2300, { pushDelayMs: delay })
  assert.equal(state.phase, 'released')
})

test('U2 一卡：2299 仍在等待，2300 进入去抖，2799 仍在去抖，2800 放行', () => {
  let state = initialLoaderState()
  const delay = pushDelayMs(1)

  state = at(state, 2299, { pushDelayMs: delay })
  assert.equal(state.phase, 'waiting')

  state = at(state, 2300, { pushDelayMs: delay })
  assert.equal(state.phase, 'debouncing')
  assert.equal(state.debounceStart, 2300)

  state = at(state, 2799, { pushDelayMs: delay })
  assert.equal(state.phase, 'debouncing')

  state = at(state, 2800, { pushDelayMs: delay })
  assert.equal(state.phase, 'released')
})

test('U2 首次检查之前，即使已经就绪也保持等待（起点是进场时刻，不是就绪时刻）', () => {
  const state = at(initialLoaderState(), 1799, { enteredAt: 0, pushDelayMs: 1800 })
  assert.equal(state.phase, 'waiting')
  assert.equal(state.debounceStart, null)
})

test('U2 进场时刻平移：enteredAt 变了，首次检查的时刻跟着变', () => {
  const state = at(initialLoaderState(), 2800, { enteredAt: 1000, pushDelayMs: 1800 })
  assert.equal(state.phase, 'debouncing')
  assert.equal(state.debounceStart, 2800)
})

test('U2 去抖中变不就绪：回到等待、去抖起点清零；重新就绪后重新计满 500 ms', () => {
  const delay = pushDelayMs(0)
  let state = at(initialLoaderState(), 1800, { pushDelayMs: delay })
  assert.equal(state.phase, 'debouncing')

  // 去抖到一半，指针落在窗格上（不闲置）：取消去抖。
  state = at(state, 2000, { pushDelayMs: delay, hoveringPane: true, idle: false })
  assert.equal(state.phase, 'waiting')
  assert.equal(state.debounceStart, null)

  // 重新就绪：去抖从这一刻重新计时，不是接着原来的 1800 算。
  state = at(state, 2100, { pushDelayMs: delay })
  assert.equal(state.phase, 'debouncing')
  assert.equal(state.debounceStart, 2100)

  state = at(state, 2599, { pushDelayMs: delay })
  assert.equal(state.phase, 'debouncing')

  state = at(state, 2600, { pushDelayMs: delay })
  assert.equal(state.phase, 'released')
})

test('U2 未装配完成（assembled=false）时即使过了时点也不推进；装配完成那一刻才开始去抖', () => {
  const delay = pushDelayMs(0)
  let state = at(initialLoaderState(), 2000, { pushDelayMs: delay, assembled: false })
  assert.equal(state.phase, 'waiting')

  state = at(state, 2500, { pushDelayMs: delay, assembled: true })
  assert.equal(state.phase, 'debouncing')
  assert.equal(state.debounceStart, 2500)

  state = at(state, 3000, { pushDelayMs: delay, assembled: true })
  assert.equal(state.phase, 'released')
})

test('U2 released 之后不回退：之后即使不就绪也原样返回', () => {
  const delay = pushDelayMs(0)
  const released = at(at(initialLoaderState(), 1800, { pushDelayMs: delay }), 2300, { pushDelayMs: delay })
  assert.equal(released.phase, 'released')

  const after = at(released, 2400, { pushDelayMs: delay, hoveringPane: true, idle: false })
  assert.equal(after.phase, 'released')
  assert.equal(after.debounceStart, released.debounceStart)
})

test('U2 去抖时长常量是 500；快速重开且内容还没开始淡入（重开以来 < 500 ms）时为 0（官方 :734 `QuickRestart && content.Alpha == 0 ? 0 : 500`）', () => {
  assert.equal(PUSH_DEBOUNCE_MS, 500)
  const delay = pushDelayMs(0)
  const quick = { pushDelayMs: delay, restarted: true, quickRestart: true }
  // 内容还没开始淡入：进去抖（去抖时长 0），下一次检查就放行。
  const hidden = at(initialLoaderState(), 100, { ...quick, sinceRestartMs: 100 })
  assert.equal(hidden.phase, 'debouncing')
  assert.equal(hidden.debounceMs, 0)
  assert.equal(at(hidden, 100, { ...quick, sinceRestartMs: 100 }).phase, 'released')
})

test('U2 快速重开且内容已经开始淡入（重开以来 ≥ 500 ms）：去抖 500 ms，不因为是快速重开就放行', () => {
  const delay = pushDelayMs(0)
  const quick = { pushDelayMs: delay, restarted: true, quickRestart: true }
  const debouncing = at(initialLoaderState(), 600, { ...quick, sinceRestartMs: 600 })
  assert.equal(debouncing.debounceMs, 500)
  assert.equal(at(debouncing, 1099, { ...quick, sinceRestartMs: 1099 }).phase, 'debouncing')
  assert.equal(at(debouncing, 1100, { ...quick, sinceRestartMs: 1100 }).phase, 'released')
})

test('U2 重开：时间门已开，不等进场的 1800 ms（官方 :387 只排一次，之后每帧检查）；普通重开就绪后照常 500 ms 去抖', () => {
  const delay = pushDelayMs(0)
  const normal = { enteredAt: 1000, pushDelayMs: delay, restarted: true }
  const debouncing = at(initialLoaderState(), 1000, normal)
  assert.equal(debouncing.phase, 'debouncing')
  assert.equal(debouncing.debounceMs, 500)
  assert.equal(at(debouncing, 1499, normal).phase, 'debouncing')
  assert.equal(at(debouncing, 1500, normal).phase, 'released')
})

test('U2 去抖时长在进入去抖那一帧定下（官方 :702 排程时算一次），之后的帧不改它', () => {
  const delay = pushDelayMs(0)
  const entered = at(initialLoaderState(), 600, { pushDelayMs: delay, restarted: true, quickRestart: true, sinceRestartMs: 600 })
  assert.equal(entered.debounceMs, 500)
  // 之后的一帧即便快速重开的条件看起来变成「内容还没显示」（重开以来 100 ms），去抖仍是 500：从 600 起算。
  const later = at(entered, 700, { pushDelayMs: delay, restarted: true, quickRestart: true, sinceRestartMs: 100 })
  assert.equal(later.phase, 'debouncing')
  assert.equal(later.debounceMs, 500)
})

test('U2 去抖时长默认为 500：普通进场 1800 进去抖、2299 仍不放行、2300 放行', () => {
  const delay = pushDelayMs(0)
  const debouncing = at(initialLoaderState(), 1800, { pushDelayMs: delay })
  assert.equal(at(debouncing, 2299, { pushDelayMs: delay }).phase, 'debouncing')
  assert.equal(at(debouncing, 2300, { pushDelayMs: delay }).phase, 'released')
})

// ---- U3：就绪判定与闲置 ----

test('U3 就绪判定：默认全部满足时就绪', () => {
  assert.equal(readyForGameplay(baseInput()), true)
})

test('U3 悬停窗格、无 logo 悬停、未闲置：不就绪', () => {
  assert.equal(readyForGameplay(baseInput({ hoveringPane: true, logoHovered: false, idle: false })), false)
})

test('U3 悬停窗格时 logo 也被悬停：就绪（官方 `osuLogo?.IsHovered` 那一项）', () => {
  assert.equal(readyForGameplay(baseInput({ hoveringPane: true, logoHovered: true, idle: false })), true)
})

test('U3 悬停窗格但已闲置：就绪（官方「除非闲置」）', () => {
  assert.equal(readyForGameplay(baseInput({ hoveringPane: true, idle: true })), true)
})

test('U3 窗口不激活且要求激活：不就绪；回放入口（不要求激活）：照常就绪', () => {
  assert.equal(readyForGameplay(baseInput({ windowActive: false, windowActiveRequired: true })), false)
  assert.equal(readyForGameplay(baseInput({ windowActive: false, windowActiveRequired: false })), true)
})

// #134：漫游电台自动开的一局（开局输入归电台自动）同属官方「回放入口」那一类，不等窗口焦点（`ReplayPlayerLoader.cs:21`）；手打局照旧等。
test('U3 #134 要不要等窗口焦点：手打局要；回放、电台自动开局不要', () => {
  assert.equal(windowActiveRequiredFor({ replay: false, radioAutoAtStart: false }), true)
  assert.equal(windowActiveRequiredFor({ replay: true, radioAutoAtStart: false }), false)
  assert.equal(windowActiveRequiredFor({ replay: false, radioAutoAtStart: true }), false)
})

test('U3 #134 电台自动开局 + 窗口失焦：照常进去抖、放行', () => {
  const input = { windowActive: false, windowActiveRequired: windowActiveRequiredFor({ replay: false, radioAutoAtStart: true }) }
  let state = at(initialLoaderState(), 1800, input)
  assert.equal(state.phase, 'debouncing')
  state = at(state, 2300, input)
  assert.equal(state.phase, 'released')
})

test('U3 #134 手打开局 + 窗口失焦：一直等着（加载已暂停），回到焦点才去抖', () => {
  const input = { windowActive: false, windowActiveRequired: windowActiveRequiredFor({ replay: false, radioAutoAtStart: false }) }
  let state = initialLoaderState()
  for (const now of [1800, 2300, 10_000]) {
    state = at(state, now, input)
    assert.equal(state.phase, 'waiting', String(now))
  }
  state = at(state, 10_001, { ...input, windowActive: true })
  assert.equal(state.phase, 'debouncing')
})

test('U3 拖拽中不就绪', () => {
  assert.equal(readyForGameplay(baseInput({ dragging: true })), false)
})

test('U3 聚焦浮层（设置、点唱机）打开时永不就绪，即使其它条件全满足', () => {
  assert.equal(readyForGameplay(baseInput({ overlayFocused: true, idle: true, logoHovered: true })), false)
})

test('U3 闲置：严格大于 1500 ms；1500 不闲置，1501 闲置', () => {
  assert.equal(IDLE_MS, 1500)
  assert.equal(isIdle(0, 1500), false)
  assert.equal(isIdle(0, 1501), true)
})

test('U3 闲置的起点是进场：enteredAt=1000 时，2500 不闲置、2501 闲置', () => {
  const enteredAt = 1000
  assert.equal(isIdle(enteredAt, enteredAt + 1500), false)
  assert.equal(isIdle(enteredAt, enteredAt + 1501), true)
})

test('U3 窗口失焦时的输入不重置闲置计时（官方 IdleTracker.cs:71-77）', () => {
  const before = { lastInteraction: 100 }
  const after = noteInteraction(before, 2000, false)
  assert.equal(after.lastInteraction, 100)
  assert.equal(isIdle(after.lastInteraction, 2000), true)
})

test('U3 窗口激活时的输入重置闲置计时', () => {
  const after = noteInteraction({ lastInteraction: 100 }, 2000, true)
  assert.equal(after.lastInteraction, 2000)
  assert.equal(isIdle(after.lastInteraction, 2000), false)
})

test('U3 悬停窗格且仍有输入：不闲置，因此不就绪（输入一直在更新计时）', () => {
  let idle = { lastInteraction: 0 }
  // 指针停在窗格上，每 1000 ms 有一次鼠标移动。
  idle = noteInteraction(idle, 1000, true)
  idle = noteInteraction(idle, 2000, true)
  const now = 2100
  assert.equal(isIdle(idle.lastInteraction, now), false)
  assert.equal(readyForGameplay(baseInput({ hoveringPane: true, idle: isIdle(idle.lastInteraction, now) })), false)
})

test('U3 移开窗格后立即进入去抖，再 500 ms 放行', () => {
  const delay = pushDelayMs(0)
  let state = at(initialLoaderState(), 2000, { pushDelayMs: delay, hoveringPane: true, idle: false })
  assert.equal(state.phase, 'waiting')

  state = at(state, 2100, { pushDelayMs: delay, hoveringPane: false, idle: false })
  assert.equal(state.phase, 'debouncing')
  assert.equal(state.debounceStart, 2100)

  state = at(state, 2600, { pushDelayMs: delay, hoveringPane: false, idle: false })
  assert.equal(state.phase, 'released')
})

// ---- 静音判据（R7，`:775-784`） ----

test('静音判据：0.6 × 0.6 不警告；0.01 × 1 警告；0 × 0.6 警告', () => {
  assert.equal(shouldShowMuteWarning({ volumeMaster: 0.6, volumeMusic: 0.6 }), false)
  assert.equal(shouldShowMuteWarning({ volumeMaster: 0.01, volumeMusic: 1 }), true)
  assert.equal(shouldShowMuteWarning({ volumeMaster: 0, volumeMusic: 0.6 }), true)
})

test('静音判据：乘积恰好等于 0.01 时警告（官方 AlmostBigger 包含边界）；略高于 0.01 不警告', () => {
  assert.equal(shouldShowMuteWarning({ volumeMaster: 0.5, volumeMusic: 0.02 }), true)
  assert.equal(shouldShowMuteWarning({ volumeMaster: 0.5, volumeMusic: 0.0201 }), false)
})

test('静音判据：NaN 不警告，不抛异常', () => {
  assert.equal(shouldShowMuteWarning({ volumeMaster: Number.NaN, volumeMusic: 1 }), false)
})

test('静音恢复：两档各恢复到至少 0.5，已经更高的不压低（官方 :813-814）', () => {
  assert.equal(MUTE_RESTORE_MIN_VOLUME, 0.5)
  assert.deepEqual(volumesAfterMuteWarning({ volumeMaster: 0.1, volumeMusic: 0.8 }), { volumeMaster: 0.5, volumeMusic: 0.8 })
  assert.deepEqual(volumesAfterMuteWarning({ volumeMaster: 0, volumeMusic: 0 }), { volumeMaster: 0.5, volumeMusic: 0.5 })
  assert.deepEqual(volumesAfterMuteWarning({ volumeMaster: 0.9, volumeMusic: 0.2 }), { volumeMaster: 0.9, volumeMusic: 0.5 })
})

test('静音文案非空（原文 NotificationsStrings.cs:40 的中文译文）', () => {
  assert.ok(muteWarningText().length > 0)
})

// ---- 快速重开的画面（16d 段 2；官方 `PlayerLoader.cs:586-611`，常量 `:121`、`:598-600`、`:607`） ----
// 期望值照官方公式现算，不 import 被测模块的缓动：`Easing.OutQuint` 是 `(x − 1)^5 + 1`（`osu.Framework/Graphics/Transforms/DefaultEasingFunction.cs`
// `case Easing.OutQuint`）。黑层初始 alpha 1（`new Box`，`:591-596` 未设 Alpha）：`Delay(50).FadeOut(5000, OutQuint)` ⇒ alpha = 1 − OutQuint((t − 50) / 5000)。
// 内容：`Delay(500).FadeInFromZero(500, OutQuint)` ⇒ 500 前为 0，之后 OutQuint((t − 500) / 500)。

function near(actual: number, expected: number, message: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${message}：期望 ${expected}，实际 ${actual}`)
}

test('快速重开黑层：50 ms 前全黑（Delay(50)），之后 5000 ms OutQuint 淡出（:598-600）：t=1050 为 0.8^5 = 0.32768，t=2550 为 0.5^5，t=5050 起为 0', () => {
  assert.equal(QUICK_RESTART_BLACK_HOLD_MS, 50)
  assert.equal(QUICK_RESTART_BLACK_FADE_MS, 5000)
  near(quickBlackAlphaAt(0), 1, '0 ms')
  near(quickBlackAlphaAt(25), 1, '25 ms')
  near(quickBlackAlphaAt(50), 1, '50 ms（Delay 结束的那一刻，还没开始淡出）')
  near(quickBlackAlphaAt(1050), 0.32768, '1050 ms：p = 0.2，1 − OutQuint(0.2) = 0.8^5')
  near(quickBlackAlphaAt(2550), 0.03125, '2550 ms：p = 0.5，0.5^5')
  near(quickBlackAlphaAt(5050), 0, '5050 ms：淡出完')
  near(quickBlackAlphaAt(6000), 0, '6000 ms')
})

test('快速重开黑层放行后：从放行那一刻的 alpha 起 500 ms OutQuint 淡出（OnSuspending 的 FadeOut(500, OutQuint)）；Esc 退出档是 100 ms', () => {
  assert.equal(QUICK_RESTART_BLACK_RELEASE_FADE_MS, 500)
  assert.equal(QUICK_RESTART_BLACK_EXIT_FADE_MS, 100)
  // 放行在 1050 ms：此刻黑层 alpha 0.32768（0.8^5）。
  near(quickBlackAlphaAfterReleaseAt(1050, 0), 0.32768, '放行那一刻不跳变')
  near(quickBlackAlphaAfterReleaseAt(1050, 250), 0.32768 * 0.03125, '放行后 250 ms：p = 0.5，剩 0.5^5')
  near(quickBlackAlphaAfterReleaseAt(1050, 500), 0, '放行后 500 ms 淡完')
  near(quickBlackAlphaAfterReleaseAt(1050, 9999), 0, '之后恒为 0')
  // 放行在 20 ms（黑层全黑，alpha 1），Esc 的 100 ms 档：50 ms 时 p = 0.5。
  near(quickBlackAlphaAfterReleaseAt(20, 50, QUICK_RESTART_BLACK_EXIT_FADE_MS), 0.03125, 'Esc 档 50 ms')
  near(quickBlackAlphaAfterReleaseAt(20, 100, QUICK_RESTART_BLACK_EXIT_FADE_MS), 0, 'Esc 档 100 ms')
})

test('快速重开内容：500 ms 前不显示（Delay(500)），之后 500 ms OutQuint 淡入（:604-607）：t=750 为 1 − 0.5^5，t=1000 为 1', () => {
  assert.equal(QUICK_RESTART_INITIAL_DELAY_MS, 500)
  assert.equal(QUICK_RESTART_CONTENT_FADE_MS, 500)
  near(quickContentAlphaAt(0), 0, '0 ms')
  near(quickContentAlphaAt(499), 0, '499 ms')
  near(quickContentAlphaAt(500), 0, '500 ms：FadeInFromZero 在这一刻先写 0')
  near(quickContentAlphaAt(750), 1 - 0.5 ** 5, '750 ms：p = 0.5，OutQuint(0.5) = 1 − 0.5^5')
  near(quickContentAlphaAt(1000), 1, '1000 ms')
  near(quickContentAlphaAt(1500), 1, '1500 ms')
})

test('快速重开返回钮：500 ms 前隐藏，500 ms 起恢复（:588、:609-610）', () => {
  assert.equal(quickBackButtonVisibleAt(0), false)
  assert.equal(quickBackButtonVisibleAt(499), false)
  assert.equal(quickBackButtonVisibleAt(500), true)
  assert.equal(quickBackButtonVisibleAt(2000), true)
})

test('快速重开去抖边界（:734）：500 ms 那一帧内容 alpha 为 0，去抖为 0；501 ms 起内容已显示，去抖 500', () => {
  const delay = pushDelayMs(0)
  const quick = { pushDelayMs: delay, restarted: true, quickRestart: true }
  assert.equal(at(initialLoaderState(), 500, { ...quick, sinceRestartMs: 500 }).debounceMs, 0)
  assert.equal(at(initialLoaderState(), 501, { ...quick, sinceRestartMs: 501 }).debounceMs, 500)
})
