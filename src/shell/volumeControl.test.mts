// 38f 第一阶段：volumeControl.ts 的单测。
//
// 官方常数在本文件里按行号再写一份（不从被测模块引用），这样被测模块的常数写错时测试会红，而不是跟着一起变绿。
// 期望的步长与乘子由这些官方常数算出，不手抄数值。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  INITIAL_ACCELERATION,
  adjustVolume,
  createVolumeController,
  decideWheelVolume,
  displayText,
  quantizeVolume,
  roundHalfEven,
  settingsVolumeBus,
  type AccelerationState,
  type VolumeBusPort,
  type VolumeMeterId,
} from './volumeControl.ts'
import { getSetting, resetSettingsStoreForTest } from '../settings/store.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'

const OFFICIAL = {
  precision: 0.01, // VolumeMeter.cs:41 Precision = 0.01
  adjustStep: 0.01, // VolumeMeter.cs:311 adjust_step
  maxAcceleration: 5, // VolumeMeter.cs:321 max_acceleration
  accelerationMultiplier: 1.8, // VolumeMeter.cs:322 acceleration_multiplier
  resetMs: 150, // VolumeMeter.cs:355 AddDelayed(resetAcceleration, 150)
  hideDelayMs: 1000, // VolumeOverlay.cs:193 Delay(1000)
}

/** 假端口：记录每次写入，读写都走同一个对象（不经设置存储）。 */
function fakeBus(initial: Record<VolumeMeterId, number>) {
  const values: Record<VolumeMeterId, number> = { ...initial }
  const writes: Array<[VolumeMeterId, number]> = []
  const port: VolumeBusPort = {
    read: (meter) => values[meter],
    write: (meter, value) => {
      values[meter] = value
      writes.push([meter, value])
    },
  }
  return { values, writes, port }
}

const START = { effect: 0.6, master: 0.6, music: 0.6 } as const

// ---------------------------------------------------------------------------------------------
// 取整与显示
// ---------------------------------------------------------------------------------------------

test('roundHalfEven 与 C# Math.Round 的默认语义一致：中点取偶数', () => {
  assert.equal(roundHalfEven(2.5), 2)
  assert.equal(roundHalfEven(3.5), 4)
  assert.equal(roundHalfEven(-2.5), -2)
  assert.equal(roundHalfEven(-3.5), -4)
  assert.equal(roundHalfEven(2.4), 2)
  assert.equal(roundHalfEven(2.6), 3)
})

test('quantizeVolume：夹到 [0,1]，再取到 0.01 的整数倍（ToEven）', () => {
  assert.equal(quantizeVolume(-0.2), 0)
  assert.equal(quantizeVolume(1.7), 1)
  assert.equal(quantizeVolume(0.615), 0.62) // 61.5 → 62
  assert.equal(quantizeVolume(0.605), 0.6) // 60.5 → 60
  assert.equal(quantizeVolume(0.625), 0.62) // 62.5 → 62
  assert.equal(quantizeVolume(0.635), 0.64) // 63.5 → 64
  assert.equal(quantizeVolume(Number.NaN), 0)
})

test('displayText：≥0.995 显示 MAX，否则整数百分比（ToEven）', () => {
  assert.equal(displayText(1), 'MAX')
  assert.equal(displayText(0.995), 'MAX')
  assert.equal(displayText(0.9949), '99')
  assert.equal(displayText(0.6), '60')
  assert.equal(displayText(0.125), '12') // 12.5 → 12
  assert.equal(displayText(0), '0')
})

// ---------------------------------------------------------------------------------------------
// 步长与加速（adjustVolume）
// ---------------------------------------------------------------------------------------------

test('键盘连按：乘子序列由官方常数算出（1, 1.8, 3.24, 5, 5），步长 = max(精度, |乘子 × 步长|)', () => {
  const expectedMultipliers: number[] = []
  let m = 1
  for (let i = 0; i < 5; i++) {
    expectedMultipliers.push(m)
    m = Math.min(OFFICIAL.maxAcceleration, m * OFFICIAL.accelerationMultiplier)
  }

  let volume = 0.3
  let acc: AccelerationState = INITIAL_ACCELERATION
  let expectedVolume = 0.3
  for (let i = 0; i < 5; i++) {
    const t = i * 10 // 每次间隔 10 ms，都在复位时间之内
    const step = Math.max(OFFICIAL.precision, Math.abs(expectedMultipliers[i]! * OFFICIAL.adjustStep))
    const before = acc.modifier
    assert.equal(before, expectedMultipliers[i], `第 ${i + 1} 次调节前的乘子`)
    const result = adjustVolume(volume, acc, 1, false, t)
    expectedVolume = quantizeVolume(expectedVolume + step)
    assert.equal(result.volume, expectedVolume, `第 ${i + 1} 次调节后的音量`)
    volume = result.volume
    acc = result.acceleration
  }
})

test('上限 5：乘子到顶后不再增长', () => {
  let acc: AccelerationState = INITIAL_ACCELERATION
  let volume = 0.2
  for (let i = 0; i < 8; i++) {
    const result = adjustVolume(volume, acc, 1, false, i * 10)
    volume = result.volume
    acc = result.acceleration
  }
  assert.equal(acc.modifier, OFFICIAL.maxAcceleration)
})

test('复位：距上一次有效调节 149 ms 不复位，150 ms 复位为 1', () => {
  const first = adjustVolume(0.5, INITIAL_ACCELERATION, 1, false, 0)
  assert.equal(first.acceleration.modifier, OFFICIAL.accelerationMultiplier)

  const at149 = adjustVolume(0.5, first.acceleration, 1, false, OFFICIAL.resetMs - 1)
  assert.equal(
    at149.acceleration.modifier,
    Math.min(OFFICIAL.maxAcceleration, OFFICIAL.accelerationMultiplier * OFFICIAL.accelerationMultiplier),
    '149 ms 时乘子应接着增长',
  )

  const at150 = adjustVolume(0.5, at149.acceleration, 1, false, OFFICIAL.resetMs - 1 + OFFICIAL.resetMs)
  assert.equal(at150.acceleration.modifier, OFFICIAL.accelerationMultiplier, '间隔 ≥150 ms 时从 1 重来，本次乘子 1，之后变 1.8')
})

test('delta 为 0 直接返回，不重排复位计时（官方 :359-360 在重排之前返回）', () => {
  const first = adjustVolume(0.5, INITIAL_ACCELERATION, 1, false, 0)
  const zero = adjustVolume(0.5, first.acceleration, 0, false, 140)
  assert.equal(zero.acceleration, first.acceleration)
  const later = adjustVolume(0.5, zero.acceleration, 1, false, 160)
  assert.equal(later.acceleration.modifier, OFFICIAL.accelerationMultiplier, '最后一次有效调节在 0 ms 时，160 ms 后应已复位')
})

test('反向调节：负 delta 减少音量，步长同样受加速影响', () => {
  const result = adjustVolume(0.5, INITIAL_ACCELERATION, -1, false, 0)
  assert.equal(result.volume, 0.49)
})

test('精确步（触摸板）：累加到一个精度单位才走一步，剩余留在累加器里', () => {
  const half = adjustVolume(0.5, INITIAL_ACCELERATION, 0.5, true, 0)
  assert.equal(half.volume, 0.5, '0.5 × 0.01 = 0.005 不够一步')
  assert.equal(half.acceleration.scrollAccumulation, 0.005)

  const exact = adjustVolume(0.5, INITIAL_ACCELERATION, 1, true, 0)
  assert.equal(exact.volume, 0.51, '恰好一个精度单位走一步')
  assert.equal(exact.acceleration.scrollAccumulation, 0)

  // 第二次调节在 150 ms 之内：乘子 1.8，d = 0.9，acc = 0.005 + 0.009 = 0.014，走一步后剩 0.004
  const second = adjustVolume(half.volume, half.acceleration, 0.5, true, 10)
  assert.equal(second.volume, 0.51)
  assert.ok(Math.abs(second.acceleration.scrollAccumulation - 0.004) < 1e-9)
})

test('音量夹在 [0,1]：加到顶、减到底都停住', () => {
  assert.equal(adjustVolume(1, INITIAL_ACCELERATION, 1, false, 0).volume, 1)
  assert.equal(adjustVolume(0, INITIAL_ACCELERATION, -1, false, 0).volume, 0)
})

// ---------------------------------------------------------------------------------------------
// 浮层：首键、切换条、自动收起
// ---------------------------------------------------------------------------------------------

test('隐藏时的音量键：只出浮层、选中 Master、不改音量（官方 VolumeOverlay.cs:100-112）', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port)
  assert.equal(c.handleAction('increaseVolume', false, 1000), true)
  assert.equal(bus.values.master, 0.6, '首键不改音量')
  assert.equal(bus.writes.length, 0)
  const o = c.overlay()
  assert.equal(o.visible, true)
  assert.equal(o.selected, 'master')
  assert.equal(o.hideAtMs, 1000 + OFFICIAL.hideDelayMs)
})

test('浮层可见后音量键改选中的条，并重排收起；到点收起', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port)
  c.handleAction('increaseVolume', false, 0) // 出浮层
  assert.equal(c.handleAction('increaseVolume', false, 0), true)
  assert.equal(bus.values.master, 0.61)

  c.tick(OFFICIAL.hideDelayMs - 1)
  assert.equal(c.overlay().visible, true, '999 ms 时还在')
  c.tick(OFFICIAL.hideDelayMs)
  assert.equal(c.overlay().visible, false, '1000 ms 时收起')
})

test('悬停中到点不收起，离开后重排（官方 :193-197、:176-186）', () => {
  const c = createVolumeController(fakeBus(START).port)
  c.handleAction('increaseVolume', false, 0) // 收起计划 1000
  c.hoverEnter(500) // 重排到 1500
  c.tick(1500) // 到点时悬停中：不收起，计划清空
  assert.equal(c.overlay().visible, true, '悬停中不收起')
  assert.equal(c.overlay().hideAtMs, null)
  c.hoverLeave(2000) // 离开后重排到 3000
  c.tick(2999)
  assert.equal(c.overlay().visible, true)
  c.tick(2000 + OFFICIAL.hideDelayMs)
  assert.equal(c.overlay().visible, false)
})

test('鼠标移动无条件重排（官方 :169-173）', () => {
  const c = createVolumeController(fakeBus(START).port)
  c.handleAction('increaseVolume', false, 0)
  c.mouseMoved(900)
  c.tick(OFFICIAL.hideDelayMs)
  assert.equal(c.overlay().visible, true, '移动把到期推到 1900 ms')
  c.tick(900 + OFFICIAL.hideDelayMs)
  assert.equal(c.overlay().visible, false)
})

test('条切换：浮层不可见时不做事（返回 false）；可见时循环 effect → master → music', () => {
  const c = createVolumeController(fakeBus(START).port)
  assert.equal(c.handleAction('nextVolumeMeter', false, 0), false, '隐藏时切换不处理')
  assert.equal(c.overlay().selected, 'master')

  c.handleAction('increaseVolume', false, 0) // 出浮层
  assert.equal(c.handleAction('nextVolumeMeter', false, 10), true)
  assert.equal(c.overlay().selected, 'music')
  assert.equal(c.handleAction('nextVolumeMeter', false, 20), true)
  assert.equal(c.overlay().selected, 'effect', '循环回到第一条')
  assert.equal(c.handleAction('previousVolumeMeter', false, 30), true)
  assert.equal(c.overlay().selected, 'music')
})

test('切到 music 后音量键只改 music 总线', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port)
  c.handleAction('increaseVolume', false, 0)
  c.handleAction('nextVolumeMeter', false, 10)
  c.handleAction('decreaseVolume', false, 20)
  assert.equal(bus.values.music, 0.59)
  assert.equal(bus.values.master, 0.6)
})

test('隐藏后再次出现时选中的条回到 Master（官方 FocusMasterVolume）', () => {
  const c = createVolumeController(fakeBus(START).port)
  c.handleAction('increaseVolume', false, 0)
  c.handleAction('nextVolumeMeter', false, 10)
  c.tick(10 + OFFICIAL.hideDelayMs)
  assert.equal(c.overlay().visible, false)
  c.handleAction('increaseVolume', false, 2000)
  assert.equal(c.overlay().selected, 'master')
})

test('音量在上界停住；值没变时不重排收起（官方只在 ValueChanged 时 Show）', () => {
  const bus = fakeBus({ effect: 0.6, master: 1, music: 0.6 })
  const c = createVolumeController(bus.port)
  c.handleAction('increaseVolume', false, 0) // 出浮层，收起计划在 1000 ms
  assert.equal(c.overlay().hideAtMs, OFFICIAL.hideDelayMs)
  assert.equal(c.handleAction('increaseVolume', false, 500), true) // 可见、已到顶：不变
  assert.equal(bus.values.master, 1)
  assert.equal(c.overlay().hideAtMs, OFFICIAL.hideDelayMs, '值没变，不重排收起')
})

// ---------------------------------------------------------------------------------------------
// 静音
// ---------------------------------------------------------------------------------------------

test('静音：端口里的 master 写 0、记住前值；取消静音写回前值', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port)
  assert.equal(c.handleAction('toggleMute', false, 0), true)
  assert.equal(c.muted(), true)
  assert.equal(bus.values.master, 0)
  assert.equal(c.volumeOf('master'), 0.6, '显示与操作仍用记住的前值')

  assert.equal(c.handleAction('toggleMute', false, 10), true)
  assert.equal(c.muted(), false)
  assert.equal(bus.values.master, 0.6)
})

test('静音期间的音量键改的是记住的前值，端口仍是 0（官方存储值照变、输出仍静音）', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port)
  c.handleAction('toggleMute', false, 0)
  c.handleAction('increaseVolume', false, 10)
  assert.equal(bus.values.master, 0, '端口仍是 0')
  assert.equal(c.volumeOf('master'), 0.61)
  c.handleAction('toggleMute', false, 20)
  assert.equal(bus.values.master, 0.61, '取消静音后写回改过的前值')
})

test('静音期间端口被外部改成非零：结束静音，以外部值为准', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port)
  c.handleAction('toggleMute', false, 0)
  bus.values.master = 0.3 // 设置滑条之类的外部写入
  c.observeBus('master', 0.3, 100)
  assert.equal(c.muted(), false)
  assert.equal(c.volumeOf('master'), 0.3)
})

test('静音期间端口被外部写成 0：仍算静音', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port)
  c.handleAction('toggleMute', false, 0)
  c.observeBus('master', 0, 100)
  assert.equal(c.muted(), true)
})

test('自己写进端口的值被观察到时不重复弹出，也不结束静音', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port)
  c.handleAction('toggleMute', false, 0)
  c.tick(OFFICIAL.hideDelayMs)
  c.observeBus('master', bus.values.master, 2000) // 静音写的 0
  assert.equal(c.muted(), true)
  assert.equal(c.overlay().visible, false, '同一个值的回声不重新出浮层')
})

// ---------------------------------------------------------------------------------------------
// 端口观察（官方 ValueChanged → Show）
// ---------------------------------------------------------------------------------------------

test('端口里的音量被外部改动时出浮层；同值的重复通知不出浮层', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port)
  c.observeBus('music', 0.6, 0)
  assert.equal(c.overlay().visible, false, '同值不出')
  bus.values.music = 0.7
  c.observeBus('music', 0.7, 100)
  assert.equal(c.overlay().visible, true)
  assert.equal(c.overlay().hideAtMs, 100 + OFFICIAL.hideDelayMs)
})

// ---------------------------------------------------------------------------------------------
// 滚轮
// ---------------------------------------------------------------------------------------------

test('滚轮：ScrollDelta 为 0 不处理；隐藏时第一格只出浮层；可见时按 delta 调选中的条', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port)
  assert.equal(c.adjustFromWheel(0, false, 0), false)
  assert.equal(c.overlay().visible, false)

  assert.equal(c.adjustFromWheel(1, false, 0), true, '隐藏时的第一格')
  assert.equal(bus.values.master, 0.6)
  assert.equal(c.adjustFromWheel(-1, false, 10), true)
  assert.equal(bus.values.master, 0.59)
})

test('settingsVolumeBus：经设置存储读写，不另存一份（静音写 0 时设置项真的是 0）', () => {
  resetSettingsStoreForTest()
  const c = createVolumeController(settingsVolumeBus())
  assert.equal(getSetting(SETTINGS_SCHEMA.volumeMaster), 0.6)
  c.handleAction('toggleMute', false, 0)
  assert.equal(getSetting(SETTINGS_SCHEMA.volumeMaster), 0)
  c.handleAction('toggleMute', false, 10)
  assert.equal(getSetting(SETTINGS_SCHEMA.volumeMaster), 0.6)
  resetSettingsStoreForTest()
})

test('decideWheelVolume：选歌页纯滚轮不调、Alt+滚轮调（OsuScrollContainer.cs:60-67）', () => {
  const base = { altKey: false, isPaused: false, locksVolume: true, scrollDeltaY: 1, isPrecise: false } as const
  assert.deepEqual(decideWheelVolume({ ...base, screen: 'select' }), { adjust: false })
  assert.deepEqual(decideWheelVolume({ ...base, screen: 'select', altKey: true }), { adjust: true, delta: 1, isPrecise: false })
})

test('decideWheelVolume：挂载了全局滚轮的屏都调；ScrollDelta 为 0 不调', () => {
  const base = { altKey: false, isPaused: false, locksVolume: true, scrollDeltaY: -2, isPrecise: true } as const
  for (const screen of ['intro', 'menu', 'loader', 'results'] as const) {
    assert.deepEqual(decideWheelVolume({ ...base, screen }), { adjust: true, delta: -2, isPrecise: true }, screen)
  }
  assert.deepEqual(decideWheelVolume({ ...base, screen: 'menu', scrollDeltaY: 0 }), { adjust: false })
})

test('decideWheelVolume：游玩屏照 shouldAllowGameplayScroll（暂停放行；锁定且无 Alt 拦下；Alt 放行）', () => {
  const base = { screen: 'playing', scrollDeltaY: 1, isPrecise: false } as const
  assert.equal(decideWheelVolume({ ...base, altKey: false, isPaused: false, locksVolume: true }).adjust, false)
  assert.equal(decideWheelVolume({ ...base, altKey: true, isPaused: false, locksVolume: true }).adjust, true)
  assert.equal(decideWheelVolume({ ...base, altKey: false, isPaused: true, locksVolume: true }).adjust, true)
  assert.equal(decideWheelVolume({ ...base, altKey: false, isPaused: false, locksVolume: false }).adjust, true)
})
