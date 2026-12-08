// 38f 第一阶段：volumeControl.ts 的单测。
//
// 官方常数在本文件里按行号再写一份（不从被测模块引用），这样被测模块的常数写错时测试会红，而不是跟着一起变绿。
// 期望的步长与乘子由这些官方常数算出，不手抄数值。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  INITIAL_ACCELERATION,
  VOLUME_METER_ORDER,
  adjustVolume,
  createVolumeController,
  decideWheelVolume,
  displayText,
  isGlobalAltScroll,
  BLOCK_ALT_SCROLL_VOLUME_ATTRIBUTE,
  quantizeVolume,
  roundHalfEven,
  observeVolumeSettings,
  settingsVolumeBus,
  wheelScrollDelta,
  type AccelerationState,
  type VolumeBusPort,
  type VolumeMeterId,
} from './volumeControl.ts'
import { getSetting, resetSettingsStoreForTest, setSetting } from '../settings/store.ts'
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

const START = { effect: 0.6, master: 0.6, music: 0.6, hitsound: 0.6 } as const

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

test('条的顺序：Master / Music / Effect / Hitsound（官方 latest `VolumeOverlay.cs:77-80`）', () => {
  assert.deepEqual([...VOLUME_METER_ORDER], ['master', 'music', 'effect', 'hitsound'])
})

test('条切换：浮层不可见时不做事（返回 false）；可见时循环 master → music → effect → hitsound', () => {
  const c = createVolumeController(fakeBus(START).port)
  assert.equal(c.handleAction('nextVolumeMeter', false, 0), false, '隐藏时切换不处理')
  assert.equal(c.overlay().selected, 'master')

  c.handleAction('increaseVolume', false, 0) // 出浮层
  assert.equal(c.handleAction('nextVolumeMeter', false, 10), true)
  assert.equal(c.overlay().selected, 'music')
  assert.equal(c.handleAction('nextVolumeMeter', false, 20), true)
  assert.equal(c.overlay().selected, 'effect')
  assert.equal(c.handleAction('nextVolumeMeter', false, 30), true)
  assert.equal(c.overlay().selected, 'hitsound')
  assert.equal(c.handleAction('nextVolumeMeter', false, 40), true)
  assert.equal(c.overlay().selected, 'master', '循环回到第一条')
  assert.equal(c.handleAction('previousVolumeMeter', false, 50), true)
  assert.equal(c.overlay().selected, 'hitsound', '向前从第一条绕到最后一条')
})

test('切到 hitsound 后音量键只改 hitsound 总线', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port)
  c.handleAction('increaseVolume', false, 0)
  c.handleAction('previousVolumeMeter', false, 10)
  c.handleAction('decreaseVolume', false, 20)
  assert.equal(bus.values.hitsound, 0.59)
  assert.equal(bus.values.master, 0.6)
  assert.equal(bus.values.effect, 0.6)
})

test('settingsVolumeBus：hitsound 读写 volumeHitsound 设置项（默认 0.6）', () => {
  resetSettingsStoreForTest()
  const port = settingsVolumeBus()
  assert.equal(port.read('hitsound'), 0.6)
  port.write('hitsound', 0.31)
  assert.equal(getSetting(SETTINGS_SCHEMA.volumeHitsound), 0.31)
  assert.equal(getSetting(SETTINGS_SCHEMA.volumeEffect), 0.6, '不串到 effect')
  resetSettingsStoreForTest()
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
  const bus = fakeBus({ effect: 0.6, master: 1, music: 0.6, hitsound: 0.6 })
  const c = createVolumeController(bus.port)
  c.handleAction('increaseVolume', false, 0) // 出浮层，收起计划在 1000 ms
  assert.equal(c.overlay().hideAtMs, OFFICIAL.hideDelayMs)
  assert.equal(c.handleAction('increaseVolume', false, 500), true) // 可见、已到顶：不变
  assert.equal(bus.values.master, 1)
  assert.equal(c.overlay().hideAtMs, OFFICIAL.hideDelayMs, '值没变，不重排收起')
})

// ---------------------------------------------------------------------------------------------
// 静音（38f 第二阶段，审查裁定 3：官方静音是输出端乘 0，存储的音量不变、不持久化，MasterVolumeMeter.cs:32-38）
// ---------------------------------------------------------------------------------------------

/** 假的静音输出端：记录每次被告知的静音态。 */
function fakeMuteOutput() {
  const calls: boolean[] = []
  return { calls, output: { setMuted: (muted: boolean) => calls.push(muted) } }
}

test('静音：只通知输出端，端口里的 master 一次都不写；取消静音再通知一次', () => {
  const bus = fakeBus(START)
  const mute = fakeMuteOutput()
  const c = createVolumeController(bus.port, mute.output)
  assert.equal(c.handleAction('toggleMute', false, 0), true)
  assert.equal(c.muted(), true)
  assert.deepEqual(mute.calls, [true])
  assert.equal(bus.writes.length, 0, '存储里的音量不动')
  assert.equal(c.volumeOf('master'), 0.6)
  assert.equal(c.overlay().visible, true, '静音先 Show（VolumeOverlay.cs:130-133）')

  assert.equal(c.handleAction('toggleMute', false, 10), true)
  assert.equal(c.muted(), false)
  assert.deepEqual(mute.calls, [true, false])
  assert.equal(bus.writes.length, 0)
})

test('静音期间的音量键照常改存储值，输出仍静音（官方 Volume 与静音调整互不相干）', () => {
  const bus = fakeBus(START)
  const mute = fakeMuteOutput()
  const c = createVolumeController(bus.port, mute.output)
  c.handleAction('toggleMute', false, 0)
  c.handleAction('increaseVolume', false, 10)
  assert.equal(bus.values.master, 0.61)
  assert.equal(c.muted(), true)
  assert.deepEqual(mute.calls, [true], '没有额外的静音通知')
})

test('静音期间端口被外部改动（设置滑条）：照样出浮层，但不结束静音', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port, fakeMuteOutput().output)
  c.handleAction('toggleMute', false, 0)
  c.tick(OFFICIAL.hideDelayMs)
  bus.values.master = 0.3
  c.observeBus('master', 0.3, 2000)
  assert.equal(c.muted(), true)
  assert.equal(c.overlay().visible, true)
  assert.equal(c.volumeOf('master'), 0.3)
})

test('settingsVolumeBus：经设置存储读写，不另存一份；静音不改 volumeMaster 设置项', () => {
  resetSettingsStoreForTest()
  const mute = fakeMuteOutput()
  const c = createVolumeController(settingsVolumeBus(), mute.output)
  assert.equal(getSetting(SETTINGS_SCHEMA.volumeMaster), 0.6)
  c.handleAction('toggleMute', false, 0)
  assert.equal(getSetting(SETTINGS_SCHEMA.volumeMaster), 0.6, '静音不写存储')
  c.handleAction('increaseVolume', false, 10)
  assert.equal(getSetting(SETTINGS_SCHEMA.volumeMaster), 0.61, '音量键写进设置项')
  resetSettingsStoreForTest()
})

// ---------------------------------------------------------------------------------------------
// 鼠标：悬停选中、条上滚轮、拖动（VolumeMeter.cs:345-355、:388-404）
// ---------------------------------------------------------------------------------------------

test('悬停到某条就选中它（VolumeMeter.OnHover / OnMouseMove 的 State = Selected）', () => {
  const c = createVolumeController(fakeBus(START).port)
  c.handleAction('increaseVolume', false, 0)
  c.selectMeter('music')
  assert.equal(c.overlay().selected, 'music')
  c.selectMeter('effect')
  assert.equal(c.overlay().selected, 'effect')
})

test('条上的滚轮调这一条（VolumeMeter.OnScroll :388-392），不管浮层原先选中哪条；也选中它', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port)
  c.handleAction('increaseVolume', false, 0)
  assert.equal(c.adjustMeterFromWheel('music', 1, false, 10), true)
  assert.equal(bus.values.music, 0.61)
  assert.equal(bus.values.master, 0.6)
  assert.equal(c.overlay().selected, 'music')
})

test('拖动：dragDelta 累加 delta/200，不到 0.01 不动；到了 Volume -= dragDelta 再清零（:345-355）', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port)
  c.handleAction('increaseVolume', false, 0)
  c.dragStart('master')
  c.dragBy('master', 1, 10) // 1/200 = 0.005，不到 0.01
  assert.equal(bus.values.master, 0.6)
  c.dragBy('master', 1, 20) // 累计 0.01：向下拖（delta.Y > 0）= 减
  assert.equal(bus.values.master, 0.59)
  c.dragBy('master', -20, 30) // -0.1：向上拖 = 加
  assert.equal(bus.values.master, 0.69)
})

test('拖动的单位是外层单位：向下 40 单位降 0.20，200 单位 = 满量程（mouse_drag_divisor = 200，VolumeMeter.cs:347；换算 CSS 像素由调用方做）', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port)
  c.handleAction('increaseVolume', false, 0)
  c.dragStart('master')
  c.dragBy('master', 40, 10)
  assert.equal(bus.values.master, 0.4, '0.6 − 40/200')
  c.dragStart('master')
  c.dragBy('master', -200, 20)
  assert.equal(bus.values.master, 1, '向上 200 单位：满量程（夹在 1）')
})

test('dragStart 清零累加：上一次拖动剩下的零头不带进下一次', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port)
  c.handleAction('increaseVolume', false, 0)
  c.dragStart('master')
  c.dragBy('master', 1, 10)
  c.dragStart('master')
  c.dragBy('master', 1, 20)
  assert.equal(bus.values.master, 0.6, '零头已在 dragStart 清掉，仍不到 0.01')
})

// ---------------------------------------------------------------------------------------------
// 订阅：界面用它在任何状态变化后重读
// ---------------------------------------------------------------------------------------------

test('subscribe：显示、选中、收起、观察到外部变化时通知；取消订阅后不再通知', () => {
  const bus = fakeBus(START)
  const c = createVolumeController(bus.port)
  let n = 0
  const unsubscribe = c.subscribe(() => n++)
  c.handleAction('increaseVolume', false, 0)
  assert.ok(n >= 1, '出浮层通知')
  const afterShow = n
  c.selectMeter('music')
  assert.ok(n > afterShow, '选中变化通知')
  const afterSelect = n
  c.tick(5000)
  assert.ok(n > afterSelect, '收起通知')
  const afterHide = n
  bus.values.effect = 0.9
  c.observeBus('effect', 0.9, 6000)
  assert.ok(n > afterHide, '外部变化通知')
  unsubscribe()
  const frozen = n
  c.handleAction('increaseVolume', false, 7000)
  assert.equal(n, frozen)
})

// ---------------------------------------------------------------------------------------------
// 浏览器滚轮 → 官方 ScrollDelta / IsPrecise
// ---------------------------------------------------------------------------------------------

test('wheelScrollDelta：一格鼠标滚轮（像素 ±100 / ±120，行模式 ±3）= ScrollDelta.Y ±1 级、非精确；向上滚（deltaY < 0）为正', () => {
  assert.deepEqual(wheelScrollDelta(-100, 0), { scrollDeltaY: 1, isPrecise: false })
  assert.deepEqual(wheelScrollDelta(100, 0), { scrollDeltaY: -1, isPrecise: false })
  assert.deepEqual(wheelScrollDelta(-120, 0), { scrollDeltaY: 1, isPrecise: false }, 'Playwright page.mouse.wheel(0, 120) 与 Windows 原生一格 120 也折成一格')
  assert.deepEqual(wheelScrollDelta(-250, 0), { scrollDeltaY: 3, isPrecise: false }, '一个事件里合并了好几格：按四舍五入的格数')
  assert.deepEqual(wheelScrollDelta(-3, 1), { scrollDeltaY: 1, isPrecise: false }, 'Firefox 行模式：一格 3 行')
  assert.deepEqual(wheelScrollDelta(1, 2), { scrollDeltaY: -1, isPrecise: false }, '页模式：一页按一格')
})

test('wheelScrollDelta：像素模式下不足一格的小量（触摸板）= 精确，按 deltaY / 100 折算', () => {
  assert.deepEqual(wheelScrollDelta(-30, 0), { scrollDeltaY: 0.3, isPrecise: true })
  assert.deepEqual(wheelScrollDelta(12, 0), { scrollDeltaY: -0.12, isPrecise: true })
})

test('wheelScrollDelta：0 与非有限值 = 0（GlobalScrollAdjustsVolume 的 ScrollDelta.Y == 0 不处理）', () => {
  assert.equal(wheelScrollDelta(0, 0).scrollDeltaY, 0)
  assert.equal(wheelScrollDelta(Number.NaN, 0).scrollDeltaY, 0)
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

// 75：结算页与选歌页同一条规则。官方 `ResultsScreen.OnScroll`（pinned `:524-531`）：非 Alt 的滚轮一律收下（`return true`，注释写明「照 stable，只有 Alt+滚轮调音量，同选歌页」）；
// 结算页里的 `ScorePanelList`（横向 `OsuScrollContainer`，有成绩面板就收滚轮）与 `VerticalScrollContainer.OnScroll`（`:540`）也都先于音量收下。
test('decideWheelVolume：选歌页、结算页纯滚轮不调、Alt+滚轮调（OsuScrollContainer.cs:60-67、ResultsScreen.cs:524-531）', () => {
  const base = { altKey: false, isPaused: false, locksVolume: true, scrollDeltaY: 1, isPrecise: false } as const
  for (const screen of ['select', 'results'] as const) {
    assert.deepEqual(decideWheelVolume({ ...base, screen }), { adjust: false }, screen)
    assert.deepEqual(decideWheelVolume({ ...base, screen, altKey: true }), { adjust: true, delta: 1, isPrecise: false }, screen)
  }
})

test('decideWheelVolume：挂载了全局滚轮的屏都调；ScrollDelta 为 0 不调', () => {
  const base = { altKey: false, isPaused: false, locksVolume: true, scrollDeltaY: -2, isPrecise: true } as const
  for (const screen of ['intro', 'menu', 'loader'] as const) {
    assert.deepEqual(decideWheelVolume({ ...base, screen }), { adjust: true, delta: -2, isPrecise: true }, screen)
  }
  assert.deepEqual(decideWheelVolume({ ...base, screen: 'menu', scrollDeltaY: 0 }), { adjust: false })
})

// ppy/osu PR 38956：全局 Alt+滚轮（`ScrollAdjustsVolume(requireAltPressed: true)`）：Alt 按着、Ctrl / Shift / Super 都没按才算。
test('isGlobalAltScroll：只有「Alt 单独按着」算；加 Ctrl、Shift、Meta 任何一个、或没按 Alt 都不算', () => {
  const none = { altKey: false, ctrlKey: false, shiftKey: false, metaKey: false }
  assert.equal(isGlobalAltScroll({ ...none, altKey: true }), true)
  assert.equal(isGlobalAltScroll(none), false)
  assert.equal(isGlobalAltScroll({ ...none, altKey: true, ctrlKey: true }), false)
  assert.equal(isGlobalAltScroll({ ...none, altKey: true, shiftKey: true }), false)
  assert.equal(isGlobalAltScroll({ ...none, altKey: true, metaKey: true }), false)
  assert.equal(isGlobalAltScroll({ ...none, ctrlKey: true }), false)
  assert.equal(BLOCK_ALT_SCROLL_VOLUME_ATTRIBUTE, 'data-block-alt-scroll-volume')
})

test('decideWheelVolume：游玩屏照 shouldAllowGameplayScroll（暂停放行；锁定且无 Alt 拦下；Alt 放行）', () => {
  const base = { screen: 'playing', scrollDeltaY: 1, isPrecise: false } as const
  assert.equal(decideWheelVolume({ ...base, altKey: false, isPaused: false, locksVolume: true }).adjust, false)
  assert.equal(decideWheelVolume({ ...base, altKey: true, isPaused: false, locksVolume: true }).adjust, true)
  assert.equal(decideWheelVolume({ ...base, altKey: false, isPaused: true, locksVolume: true }).adjust, true)
  assert.equal(decideWheelVolume({ ...base, altKey: false, isPaused: false, locksVolume: false }).adjust, true)
})

// ---------------------------------------------------------------------------------------------
// 设置里的音量变化 → 控制器（官方 VolumeOverlay.cs:86-92：任一音量变化都 Show，包括设置页的滑块）
// ---------------------------------------------------------------------------------------------

test('observeVolumeSettings：设置页改任一条音量（滑块、其它代码）都让浮层出现；同值重写不出；取消后不再响应', () => {
  resetSettingsStoreForTest()
  const c = createVolumeController(settingsVolumeBus(), { setMuted: () => {} })
  let clock = 100
  const stop = observeVolumeSettings(c, () => clock)
  assert.equal(c.overlay().visible, false)

  setSetting(SETTINGS_SCHEMA.volumeMusic, 0.6) // 与默认值相同
  assert.equal(c.overlay().visible, false, '同值不出')

  setSetting(SETTINGS_SCHEMA.volumeMusic, 0.4)
  assert.equal(c.overlay().visible, true)
  assert.equal(c.overlay().hideAtMs, 100 + OFFICIAL.hideDelayMs)

  clock = 5000
  c.tick(5000)
  assert.equal(c.overlay().visible, false)
  setSetting(SETTINGS_SCHEMA.volumeEffect, 0.9)
  assert.equal(c.overlay().visible, true, '每条都观察')

  clock = 9000
  c.tick(9000)
  assert.equal(c.overlay().visible, false)
  setSetting(SETTINGS_SCHEMA.volumeHitsound, 0.2)
  assert.equal(c.overlay().visible, true, '打击音那条也观察（官方 `VolumeOverlay.cs:86-92` 对每个 meter 订阅）')
  clock = 13000
  c.tick(13000)

  stop()
  c.tick(20000)
  setSetting(SETTINGS_SCHEMA.volumeMaster, 0.1)
  assert.equal(c.overlay().visible, false, '取消之后不再响应')
  resetSettingsStoreForTest()
})

test('observeVolumeSettings：键盘调音量写进设置后，回声不让已经收起的浮层重新出现', () => {
  resetSettingsStoreForTest()
  const c = createVolumeController(settingsVolumeBus(), { setMuted: () => {} })
  const stop = observeVolumeSettings(c, () => 100)
  c.handleAction('increaseVolume', false, 0) // 出浮层
  c.handleAction('increaseVolume', false, 10) // 改音量：写设置、设置通知回控制器
  c.tick(5000)
  assert.equal(c.overlay().visible, false)
  assert.equal(getSetting(SETTINGS_SCHEMA.volumeMaster), 0.61)
  stop()
  resetSettingsStoreForTest()
})
