// 118 A-15：工具栏时钟的纯函数（官方 `ToolbarClock.cs`、`DigitalClockDisplay.cs`、`AnalogClockDisplay.cs`）。期望值手算。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clockHandAngles, clockModeParts, formatClockTime, formatRuntime, nextClockMode, nextHandRotation } from './toolbarClock.ts'

test('点一下循环显示模式：Full → DigitalWithRuntime → Digital → Analog → Full（ToolbarClock.cs:148-168）', () => {
  assert.equal(nextClockMode('full'), 'digitalWithRuntime')
  assert.equal(nextClockMode('digitalWithRuntime'), 'digital')
  assert.equal(nextClockMode('digital'), 'analog')
  assert.equal(nextClockMode('analog'), 'full')
})

test('各模式显示哪几块（ToolbarClock.cs:110-117）', () => {
  assert.deepEqual(clockModeParts('full'), { analog: true, digital: true, runtime: true })
  assert.deepEqual(clockModeParts('digitalWithRuntime'), { analog: false, digital: true, runtime: true })
  assert.deepEqual(clockModeParts('digital'), { analog: false, digital: true, runtime: false })
  assert.deepEqual(clockModeParts('analog'), { analog: true, digital: false, runtime: false })
})

test('数字时间：24 小时制 HH:mm:ss，12 小时制 h:mm:ss AM/PM（DigitalClockDisplay.cs:97）', () => {
  const d = new Date(2026, 10, 16, 9, 5, 7)
  assert.equal(formatClockTime(d, true), '09:05:07')
  assert.equal(formatClockTime(d, false), '9:05:07 AM')
  const pm = new Date(2026, 10, 16, 21, 45, 0)
  assert.equal(formatClockTime(pm, true), '21:45:00')
  assert.equal(formatClockTime(pm, false), '9:45:00 PM')
  assert.equal(formatClockTime(new Date(2026, 10, 16, 0, 0, 3), false), '12:00:03 AM')
  assert.equal(formatClockTime(new Date(2026, 10, 16, 12, 0, 3), false), '12:00:03 PM')
})

test('运行时长：整秒截断，TimeSpan "c" 格式 hh:mm:ss，满一天前缀 d.（DigitalClockDisplay.cs:98）', () => {
  assert.equal(formatRuntime(0), '00:00:00')
  assert.equal(formatRuntime(65_999), '00:01:05')
  assert.equal(formatRuntime(3_723_000), '01:02:03')
  assert.equal(formatRuntime(90_061_000), '1.01:01:01')
})

test('指针角度：度数 = 比例 × 360 − 90（AnalogClockDisplay.cs:56-71）', () => {
  // 3:00:00 → 时针 0°（3 点钟方向），分针 −90°（12 点），秒针 −90°。
  assert.deepEqual(clockHandAngles(new Date(2026, 0, 1, 3, 0, 0)), { hour: 0, minute: -90, second: -90 })
  // 15:30:30 → 秒 0.5 → 90°；分 (30.5/60) → 93°；时 ((30.5/60/60... ) 见下式)。
  const a = clockHandAngles(new Date(2026, 0, 1, 15, 30, 30))
  assert.equal(a.second, 90)
  assert.ok(Math.abs(a.minute - 93) < 1e-9)
  assert.ok(Math.abs(a.hour - ((((30.5 / 60) + 15) % 12) / 12 * 360 - 90)) < 1e-9)
})

test('跨过一整圈时：先朝前转到「当前角 + 180 的整数倍」，再落回目标角（AnalogClockDisplay.cs:73-86）', () => {
  // 秒针 264°（59 秒）→ −90°（0 秒）：|264 − (−90)| > 180，动画目标往上加 180 直到不小于当前角：−90 → 90 → 270。
  assert.deepEqual(nextHandRotation(264, -90), { animateTo: 270, settleTo: -90 })
  // 普通的一秒：直接转过去，不用落回。
  assert.deepEqual(nextHandRotation(-90, -84), { animateTo: -84, settleTo: null })
})
