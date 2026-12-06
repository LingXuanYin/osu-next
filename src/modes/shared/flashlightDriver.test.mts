// 22h-2 单测：`FlashlightSizeDriver`——尺寸过渡「谁在什么时候重起」。
// 官方（`ModFlashlight.cs:143-160`）：`Combo` 或 `isBreakTime` 变化时才 `UpdateFlashlightSize`；过渡时长 osu!/taiko/catch 恒速、mania 固定 800 ms（ppy/osu 44f9665，#10 A8）；
// 出休息的重算延后 `BREAK_FADE_DURATION`（325 ms）。
// 本仓补的两条（标推断）：首次直接落在目标；谱面时间倒退 `< −1 ms` 或一帧前跳 `> 500 ms` 直接落到目标。
// 数值全部手算：osu! 默认 125，连击缩放 100 → 0.8125（=101.5625）、200 → 0.625（=78.125），休息 ×2.5（=312.5）；
// osu! 速度 1.875/1000（相对默认尺寸每 ms）：125 → 101.5625 相对 0.1875 → 100 ms；101.5625 → 312.5 相对 1.6875 → 900 ms。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FLASHLIGHT_SNAP_FORWARD_MS, FlashlightSizeDriver } from './flashlightDriver.ts'

const OSU = { sizeMultiplier: 1, comboBasedSize: true, followDelayMs: 120 }

test('首次 update 直接落在目标值上（没有从零长出的过渡）', () => {
  const d = new FlashlightSizeDriver('osu', OSU)
  assert.equal(d.update(5000, 0, false), 125)
  assert.equal(d.target, 125)
})

test('首次 update 在连击已高时也直接落在该连击的目标（seek 进来、从中途开始）', () => {
  const d = new FlashlightSizeDriver('osu', OSU)
  assert.equal(d.update(5000, 250, false), 78.125)
})

test('连击没变、时间推进：尺寸不动', () => {
  const d = new FlashlightSizeDriver('osu', OSU)
  d.update(1000, 5, false)
  assert.equal(d.update(1016, 5, false), 125)
  assert.equal(d.update(1400, 5, false), 125)
})

test('连击跨档（0 → 100）：从此刻的 125 起恒速、100 ms 线性到 101.5625（不是固定 800 ms）', () => {
  const d = new FlashlightSizeDriver('osu', OSU)
  d.update(1000, 99, false)
  assert.equal(d.update(1100, 100, false), 125) // 起点：此刻的值
  assert.equal(d.target, 101.5625)
  assert.equal(d.update(1150, 100, false), 113.28125) // 50/100：中点
  assert.equal(d.update(1200, 100, false), 101.5625) // 100/100
  assert.equal(d.update(2300, 100, false), 101.5625) // 不会越过目标
})

test('过渡中途又跨档：从当时的当前值重起，时长按当时的差重算，不跳回上一段起点', () => {
  const d = new FlashlightSizeDriver('osu', OSU)
  d.update(0, 99, false)
  d.update(100, 100, false) // 目标 101.5625，从 125 起，100 ms
  assert.equal(d.update(150, 100, false), 113.28125) // 50/100
  assert.equal(d.update(150, 200, false), 113.28125) // 同一刻改目标 78.125：起点是 113.28125，不是 125
  // 差 113.28125 − 78.125 = 35.15625，相对 0.28125，÷ 0.001875 = 150 ms；走到 75/150 = 一半。
  assert.equal(d.update(225, 200, false), 95.703125) // 113.28125 + (78.125 − 113.28125)·0.5
  assert.equal(d.update(300, 200, false), 78.125)
})

test('休息起止：休息放大 2.5 倍（休息优先于连击），进休息当帧就开始放大，出休息延后 325 ms 才开始缩小', () => {
  const d = new FlashlightSizeDriver('osu', OSU)
  d.update(0, 100, false) // 101.5625
  assert.equal(d.update(100, 100, true), 101.5625)
  assert.equal(d.target, 312.5) // 125 × 2.5，不再乘连击档
  // 101.5625 → 312.5：Δ 210.9375，相对 1.6875，÷ 0.001875 = 900 ms；走到 450 ms 是一半。
  assert.equal(d.update(550, 100, true), 101.5625 + (312.5 - 101.5625) * 0.5)
  assert.equal(d.update(1000, 100, true), 312.5)
  // 出休息：目标立刻变回 101.5625（`GetSize()`），但缩小动画排在 325 ms 之后。
  assert.equal(d.update(1100, 100, false), 312.5)
  assert.equal(d.target, 101.5625)
  assert.equal(d.update(1424, 100, false), 312.5, '324 ms：还没开始缩小')
  assert.equal(d.update(1425, 100, false), 312.5, '恰好 325 ms：这一帧才起步，值还是起点')
  assert.equal(d.update(1425 + 450, 100, false), 312.5 + (101.5625 - 312.5) * 0.5, '缩小 450 / 900')
  assert.equal(d.update(1425 + 900, 100, false), 101.5625)
})

test('出休息的延后：延后期间连击变了仍立即重算（`Combo.ValueChanged` 不经延后），延后到点不再重起', () => {
  const d = new FlashlightSizeDriver('osu', OSU)
  d.update(0, 0, false)
  d.update(100, 0, true) // 目标 312.5，从 125 起，800 ms
  d.update(1000, 0, true)
  assert.equal(d.update(1100, 0, false), 312.5) // 出休息，延后到 1425
  assert.equal(d.update(1200, 100, false), 312.5) // 连击到 100：立即以 312.5 起步，目标 101.5625，相对 1.6875 → 900 ms
  assert.equal(d.update(1425, 100, false), 312.5 + (101.5625 - 312.5) * (225 / 900), '延后到点：目标没变，不重起，仍按 1200 起的那一段走')
  assert.equal(d.update(1200 + 450, 100, false), 312.5 + (101.5625 - 312.5) * 0.5)
})

test('出休息延后期间又进休息：作废延后，不会在 325 ms 后补一次缩小', () => {
  const d = new FlashlightSizeDriver('osu', OSU)
  d.update(0, 0, false)
  d.update(100, 0, true)
  d.update(1000, 0, true)
  d.update(1100, 0, false) // 延后到 1425
  assert.equal(d.update(1200, 0, true), 312.5)
  assert.equal(d.update(1500, 0, true), 312.5)
  assert.equal(d.update(1900, 0, true), 312.5, '一直在休息，没有因为旧的延后缩小')
})

test('seek 会作废排着的出休息重算', () => {
  const d = new FlashlightSizeDriver('osu', OSU)
  d.update(0, 0, false)
  d.update(100, 0, true)
  d.update(1000, 0, true)
  d.update(1100, 0, false) // 延后到 1425
  assert.equal(d.update(50, 0, false), 125, '倒退：直接落到目标')
  assert.equal(d.update(66, 0, false), 125)
  assert.equal(d.update(2000, 0, false), 125)
})

test('catch：休息倍率 1.538；过渡恒速 1.154/1000（相对默认 203.125）', () => {
  const d = new FlashlightSizeDriver('catch', { sizeMultiplier: 1, comboBasedSize: true, followDelayMs: 120 })
  assert.equal(d.update(0, 0, false), 203.125)
  d.update(100, 0, true)
  assert.equal(d.target, 203.125 * 1.538)
  // 相对差 0.538，÷ 0.001154 = 466.1698… ms；走一半时间落在中点。
  const duration = 0.538 / 0.001154
  const half = d.update(100 + duration / 2, 0, true)
  assert.ok(Math.abs(half - (203.125 + (203.125 * 1.538 - 203.125) * 0.5)) < 1e-9, `中点 ${half}`)
  assert.equal(d.update(100 + duration + 1, 0, true), 203.125 * 1.538)
})

test('mania：过渡仍是固定 800 ms（不论差多少）', () => {
  const d = new FlashlightSizeDriver('mania', { sizeMultiplier: 1, comboBasedSize: true, followDelayMs: 120 })
  d.update(0, 0, false) // 50
  d.update(100, 100, false) // 目标 50 × 0.8125 = 40.625，从 50 起
  assert.equal(d.update(500, 100, false), 50 + (40.625 - 50) * 0.5) // 400 / 800
  assert.equal(d.update(900, 100, false), 40.625)
})

test('seek 倒退（< −1 ms）：直接落到目标，不做 800 ms 过渡', () => {
  const d = new FlashlightSizeDriver('osu', OSU)
  d.update(10_000, 0, false)
  d.update(10_016, 100, false) // 过渡刚开始
  assert.equal(d.update(9_000, 100, false), 101.5625)
  assert.equal(d.update(9_000, 100, false), 101.5625)
})

test('倒退 −1 ms 以内（含 −1）不算 seek；−2 算', () => {
  const a = new FlashlightSizeDriver('osu', OSU)
  a.update(1000, 0, false)
  a.update(1010, 100, false) // 过渡起点在 1010
  assert.equal(a.update(1009, 100, false), 125, '−1 ms：时间钳在起点，值仍是起点')
  const b = new FlashlightSizeDriver('osu', OSU)
  b.update(1000, 0, false)
  b.update(1010, 100, false)
  assert.equal(b.update(1008, 100, false), 101.5625, '−2 ms：直接落到目标')
})

test('前跳恰为 500 ms 不算 seek（仍走过渡），超过 500 ms 直接落到目标', () => {
  const a = new FlashlightSizeDriver('osu', OSU)
  a.update(1000, 0, false)
  assert.equal(a.update(1000 + FLASHLIGHT_SNAP_FORWARD_MS, 100, false), 125)
  const b = new FlashlightSizeDriver('osu', OSU)
  b.update(1000, 0, false)
  assert.equal(b.update(1000 + FLASHLIGHT_SNAP_FORWARD_MS + 1, 100, false), 101.5625)
})

test('暂停（时间不动、连击不变）：值冻结', () => {
  const d = new FlashlightSizeDriver('osu', OSU)
  d.update(0, 0, false)
  d.update(100, 100, false)
  const v = d.update(300, 100, false)
  assert.equal(d.update(300, 100, false), v)
  assert.equal(d.update(300, 100, false), v)
})

test('mania：comboBasedSize=false 时连击不改目标；休息仍放大 2.5 倍', () => {
  const d = new FlashlightSizeDriver('mania', { sizeMultiplier: 1, comboBasedSize: false, followDelayMs: 120 })
  assert.equal(d.update(0, 0, false), 50)
  assert.equal(d.update(100, 500, false), 50)
  assert.equal(d.target, 50)
  d.update(200, 500, true)
  assert.equal(d.target, 125) // 50 × 2.5
})

test('sizeMultiplier 乘进目标（osu! ×2 → 250）', () => {
  const d = new FlashlightSizeDriver('osu', { sizeMultiplier: 2, comboBasedSize: true, followDelayMs: 120 })
  assert.equal(d.update(0, 0, false), 250)
})

test('catch 的连击档与 osu! 不同（100 → 0.885，200 → 0.77）', () => {
  const d = new FlashlightSizeDriver('catch', { sizeMultiplier: 1, comboBasedSize: true, followDelayMs: 120 })
  d.update(0, 0, false)
  d.update(10, 100, false)
  assert.equal(d.target, 203.125 * 0.885)
  d.update(20, 200, false)
  assert.equal(d.target, 203.125 * 0.77)
})
