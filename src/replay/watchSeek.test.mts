// 27-3a-1：watchSeek.ts 的单测。只写在公开接口上；期望值从官方规则手算写死，出处见注释。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BASE_SEEK_AMOUNT_MS, buildStepFrameTimes, keyboardSeekAmount, seekTargetMs, stepTargetMs } from './watchSeek.ts'

test('BASE_SEEK_AMOUNT_MS 为 1000（ReplayPlayer.cs:33）', () => {
  assert.equal(BASE_SEEK_AMOUNT_MS, 1000)
})

test('keyboardSeekAmount：±5 × 倍速（ReplayPlayer.cs:182-188）', () => {
  assert.equal(keyboardSeekAmount(1, 1), 5)
  assert.equal(keyboardSeekAmount(-1, 1), -5)
  assert.equal(keyboardSeekAmount(1, 2), 10)
  // fround(0.05) = 0.0500000007450580…，×5 = 0.25000000372…，float 舍入后为 0.25
  assert.equal(keyboardSeekAmount(1, 0.05), 0.25)
})

test('keyboardSeekAmount：float 上算。userRate = 1.1 手算：fround(1.1) = 1.10000002384…，×5 = 5.50000011920…，float 舍入后 5.5', () => {
  assert.equal(keyboardSeekAmount(1, 1.1), 5.5)
  assert.equal(keyboardSeekAmount(-1, 1.1), -5.5)
})

test('keyboardSeekAmount：float 舍入可判别。userRate = 1/3 手算：fround(1/3) = 11184811/2^25，×5 = 1.66666671633…，按 2^-23 网格舍入到 13981014/2^23 = 1.6666667461395263671875；纯 double 运算会得 1.6666666666666665', () => {
  assert.equal(keyboardSeekAmount(1, 1 / 3), 13981014 / 2 ** 23)
  assert.equal(keyboardSeekAmount(1, 1 / 3), 1.6666667461395263671875)
  assert.notEqual(keyboardSeekAmount(1, 1 / 3), 5 * (1 / 3))
})

test('seekTargetMs：clamp(current + amount × 1000, 0, last)（ReplayPlayer.cs:223-228）', () => {
  assert.equal(seekTargetMs(10000, 5, 60000), 15000)
  assert.equal(seekTargetMs(3000, -5, 60000), 0) // 下界：3000 - 5000 < 0
  assert.equal(seekTargetMs(58000, 5, 60000), 60000) // 上界：63000 > 60000
  assert.equal(seekTargetMs(1234.5, 5.5, 60000), 6734.5) // 非整数不取整
  assert.equal(seekTargetMs(10000, keyboardSeekAmount(-1, 1.1), 60000), 4500) // 10000 - 5500
})

const noEvents: never[] = []

test('buildStepFrameTimes：只有网格（40 ms）。候选超过 endMs 就停，不补到 endMs', () => {
  assert.deepEqual(buildStepFrameTimes({ events: noEvents, startMs: 0, endMs: 100, spacingAtMs: () => 40 }), [0, 40, 80])
  // 恰好落在 endMs 上的候选保留
  assert.deepEqual(buildStepFrameTimes({ events: noEvents, startMs: 0, endMs: 80, spacingAtMs: () => 40 }), [0, 40, 80])
})

test('buildStepFrameTimes：重要事件打断网格，之后的网格从它重算', () => {
  // L=0，g=40，e=50 > g，取 40；L=40，g=80，e=50 <= 80，取 50；L=50，无事件，g=90；L=90，g=130 > 100 停
  const events = [{ timeMs: 50, important: true }]
  assert.deepEqual(buildStepFrameTimes({ events, startMs: 0, endMs: 100, spacingAtMs: () => 40 }), [0, 40, 50, 90])
})

test('buildStepFrameTimes：重要事件恰在网格上（e == g）只出一帧（ManiaReplayFrame.cs:52-53）', () => {
  const events = [{ timeMs: 40, important: true }]
  assert.deepEqual(buildStepFrameTimes({ events, startMs: 0, endMs: 100, spacingAtMs: () => 40 }), [0, 40, 80])
})

test('buildStepFrameTimes：非重要事件（鼠标移动）不出帧（ReplayRecorder.cs:57-61）', () => {
  const events = [
    { timeMs: 20, important: false },
    { timeMs: 60, important: false },
  ]
  assert.deepEqual(buildStepFrameTimes({ events, startMs: 0, endMs: 100, spacingAtMs: () => 40 }), [0, 40, 80])
})

test('buildStepFrameTimes：startMs 及以前的重要事件不另出帧；endMs 不另补帧', () => {
  // 从 100 起，50 与 100 都不晚于起点，不出帧；网格 140、180；220 > 190 停；190 不补
  const events = [
    { timeMs: 50, important: true },
    { timeMs: 100, important: true },
  ]
  assert.deepEqual(buildStepFrameTimes({ events, startMs: 100, endMs: 190, spacingAtMs: () => 40 }), [100, 140, 180])
})

test('buildStepFrameTimes：候选超过 endMs 就停（即使它是重要事件）', () => {
  // L=0，g=40，e=70 > 40，取 40；L=40，g=80，e=70 <= 80，取 70 > 60，停
  const events = [{ timeMs: 70, important: true }]
  assert.deepEqual(buildStepFrameTimes({ events, startMs: 0, endMs: 60, spacingAtMs: () => 40 }), [0, 40])
})

test('buildStepFrameTimes：变速。spacingAtMs 按当前帧时刻取（100 ms 以前为 40，之后为 20）', () => {
  // L=0 g=40 取 40；L=40 g=80 取 80；L=80 g=120 取 120；L=120 g=140 取 140；L=140 g=160 > 150 停
  const spacingAtMs = (t: number) => (t < 100 ? 40 : 20)
  assert.deepEqual(buildStepFrameTimes({ events: noEvents, startMs: 0, endMs: 150, spacingAtMs }), [0, 40, 80, 120, 140])
})

test('buildStepFrameTimes：间隔不为正数时报错，不死循环', () => {
  assert.throws(() => buildStepFrameTimes({ events: noEvents, startMs: 0, endMs: 100, spacingAtMs: () => 0 }), /must be positive/)
})

const F = [0, 40, 50, 90, 100]

test('stepTargetMs：空数组返回 null', () => {
  assert.equal(stepTargetMs([], 500, 1), null)
  assert.equal(stepTargetMs([], 500, -1), null)
})

test('stepTargetMs：中间。向后取严格更早的帧，向前取严格更晚的帧', () => {
  assert.equal(stepTargetMs(F, 45, 1), 50)
  assert.equal(stepTargetMs(F, 45, -1), 40)
})

test('stepTargetMs：恰在帧上。严格不等号：向后跳过当前帧，向前也跳过当前帧', () => {
  assert.equal(stepTargetMs(F, 40, 1), 50)
  assert.equal(stepTargetMs(F, 40, -1), 0)
})

test('stepTargetMs：端点。前面没帧取首帧，后面没帧取末帧（可能回退）', () => {
  assert.equal(stepTargetMs(F, 0, -1), 0)
  assert.equal(stepTargetMs(F, -5, -1), 0) // 当前在首帧之前：-1 跳到首帧，比当前晚
  assert.equal(stepTargetMs(F, 100, 1), 100)
  assert.equal(stepTargetMs(F, 120, 1), 100) // 当前在末帧之后：+1 回到末帧，比当前早
  assert.equal(stepTargetMs(F, 200, -1), 100)
})

test('stepTargetMs：互逆。恰在帧 i 上，+1 再 -1 回到帧 i；不在帧上，+1 再 -1 回到起点之前的那一帧', () => {
  const up = stepTargetMs(F, 40, 1)!
  assert.equal(stepTargetMs(F, up, -1), 40)
  const up2 = stepTargetMs(F, 45, 1)!
  assert.equal(stepTargetMs(F, up2, -1), 40) // 40 是起点 45 之前的那一帧
})
