import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildNonGameplayPeriods,
  createAlternateGate,
  createSingleTapGate,
  isInNonGameplayPeriod,
} from './inputBlockingGate.ts'

const MEH_MS = 25

// ---------------------------------------------------------------------------
// buildNonGameplayPeriods / isInNonGameplayPeriod
// ---------------------------------------------------------------------------

test('buildNonGameplayPeriods：空谱面没有任何门禁时段', () => {
  assert.deepEqual(buildNonGameplayPeriods([], [], MEH_MS), [])
})

test('buildNonGameplayPeriods：intro 覆盖从 -∞ 到「第一个物件时间 - meh - 1」', () => {
  const periods = buildNonGameplayPeriods([1000], [], MEH_MS)
  assert.deepEqual(periods, [{ startTime: -Infinity, endTime: 1000 - MEH_MS - 1 }])
  assert.equal(isInNonGameplayPeriod(periods, 0), true)
  assert.equal(isInNonGameplayPeriod(periods, 974), true)
  assert.equal(isInNonGameplayPeriod(periods, 975), false)
})

test('buildNonGameplayPeriods：break 之后追加一个周期，止于「break 后第一个物件时间 - meh - 1」', () => {
  const periods = buildNonGameplayPeriods([500, 2500, 3000], [{ startTime: 500, endTime: 2000 }], MEH_MS)
  assert.deepEqual(periods, [
    { startTime: -Infinity, endTime: 500 - MEH_MS - 1 },
    { startTime: 500, endTime: 2500 - MEH_MS - 1 },
  ])
})

test('buildNonGameplayPeriods：break 后面已经没有物件时跳过这段（没有"之后第一个物件"可算）', () => {
  const periods = buildNonGameplayPeriods([100], [{ startTime: 5000, endTime: 6000 }], MEH_MS)
  assert.deepEqual(periods, [{ startTime: -Infinity, endTime: 100 - MEH_MS - 1 }])
})

// ---------------------------------------------------------------------------
// Alternate —— 移植自 TestSceneOsuModAlternate 的场景意图
// ---------------------------------------------------------------------------

test('Alternate·TestInputAlternating：交替按键全部放行，连击不中断', () => {
  const gate = createAlternateGate([])
  assert.equal(gate.checkAction('primary', 500), true)
  assert.equal(gate.checkAction('secondary', 1000), true)
  assert.equal(gate.checkAction('primary', 1500), true)
  assert.equal(gate.checkAction('secondary', 2000), true)
})

test('Alternate·TestInputSingular：连续两次用同一个键，第二次被挡', () => {
  const gate = createAlternateGate([])
  assert.equal(gate.checkAction('primary', 500), true)
  assert.equal(gate.checkAction('primary', 1000), false)
})

test('Alternate·TestInputSingularAtIntro：intro 期间的按键不计入锁定，物件本体处仍然放行', () => {
  // 单个物件在 1000ms，meh=25 → 门禁豁免区间是 (-∞, 974]。
  const periods = buildNonGameplayPeriods([1000], [], MEH_MS)
  const gate = createAlternateGate(periods)
  // intro 期间按下同一个键：豁免，不更新锁定。
  assert.equal(gate.checkAction('primary', 500), true)
  assert.equal(gate.lastAcceptedAction, null)
  // 物件本体时刻再按一次同一个键：因为锁定从未被 intro 期间的按键设置过，视为"第一次真正按键"，放行。
  assert.equal(gate.checkAction('primary', 1000), true)
})

test('Alternate·TestInputSingularWithBreak（自建确定性时间线，还原"break 清空锁定"的意图）', () => {
  // 物件在 500 / 2500 / 3000，break 覆盖 [500,2000)。
  const periods = buildNonGameplayPeriods([500, 2500, 3000], [{ startTime: 500, endTime: 2000 }], MEH_MS)
  const gate = createAlternateGate(periods)
  // intro 期间按键：豁免。
  assert.equal(gate.checkAction('primary', 450), true)
  // break 期间按键：豁免，锁定仍未被设置。
  assert.equal(gate.checkAction('primary', 2450), true)
  assert.equal(gate.lastAcceptedAction, null)
  // 第二个物件本体处（已脱离豁免区间）：视为"第一次真正按键"，放行，锁定变成 primary。
  assert.equal(gate.checkAction('primary', 2500), true)
  assert.equal(gate.lastAcceptedAction, 'primary')
  // 第三个物件仍用同一个键：违反 Alternate，被挡——对应官方"combo 归零、highestCombo 停在 2"。
  assert.equal(gate.checkAction('primary', 3000), false)
})

test('Alternate·update：进入非游玩时段清空锁定', () => {
  // 单物件在 2000ms，meh=25 → 豁免区间是 (-∞, 1974]。
  const periods = buildNonGameplayPeriods([2000], [], MEH_MS)
  const gate = createAlternateGate(periods)
  assert.equal(gate.checkAction('primary', 2000), true) // 在豁免区间之外，真正设置锁定
  assert.equal(gate.lastAcceptedAction, 'primary')
  gate.update(0, false) // 时间回到豁免区间内（例如 seek 回退到 intro）
  assert.equal(gate.lastAcceptedAction, null)
})

test('Alternate·update：时钟回拨（isRewinding）清空锁定', () => {
  const gate = createAlternateGate([])
  gate.checkAction('primary', 1000)
  assert.equal(gate.lastAcceptedAction, 'primary')
  gate.update(1000, true)
  assert.equal(gate.lastAcceptedAction, null)
})

// ---------------------------------------------------------------------------
// Single Tap（osu!）—— 判定谓词与 Alternate 相反
// ---------------------------------------------------------------------------

test('SingleTap：第一次按键总是放行（lastAcceptedAction 为 null）', () => {
  const gate = createSingleTapGate([])
  assert.equal(gate.checkAction('primary', 500), true)
})

test('SingleTap：连续用同一个键放行', () => {
  const gate = createSingleTapGate([])
  assert.equal(gate.checkAction('primary', 500), true)
  assert.equal(gate.checkAction('primary', 1000), true)
  assert.equal(gate.checkAction('primary', 1500), true)
})

test('SingleTap：换键被挡', () => {
  const gate = createSingleTapGate([])
  assert.equal(gate.checkAction('primary', 500), true)
  assert.equal(gate.checkAction('secondary', 1000), false)
})

test('SingleTap：非游玩时段豁免，换键也放行且不更新锁定', () => {
  const periods = buildNonGameplayPeriods([1000], [], MEH_MS)
  const gate = createSingleTapGate(periods)
  assert.equal(gate.checkAction('primary', 200), true)
  assert.equal(gate.checkAction('secondary', 500), true)
  assert.equal(gate.lastAcceptedAction, null)
})
