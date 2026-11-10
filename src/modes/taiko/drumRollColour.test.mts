// 18b 块 B5 单测（drumRollColour.ts）：鼓卷颜色（按 tick 计数插值）、100 ms 过渡与判定后的淡出。
//
// **预期值纪律**：期望值由官方常数（OsuColour.cs:332-333 的 #eeaa00 / #cc6600）与框架的线性光插值公式手算。
// 中间值（线性光的 R、G、B）手算到 6 位，sRGB 换算后取整到 8 位；过程与独立核对的数值写在各用例注释里。
//   线性光端点：idle #eeaa00 → (0.854993, 0.401978, 0)；engaged #cc6600 → (0.603827, 0.132868, 0)。
//   f = 计数/5 时的线性光 = idle + f·(engaged − idle)；sRGB 换算 1.055·c^(1/2.4) − 0.055。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DRUM_ROLL_ENGAGED_COLOUR,
  DRUM_ROLL_ENGAGED_HITS,
  DRUM_ROLL_FADE_OUT_MS,
  DRUM_ROLL_IDLE_COLOUR,
  drumRollAlphaAt,
  drumRollColourAt,
  type DrumRollTickJudgement,
} from './drumRollColour.ts'

const EPS = 1e-6

function near(actual: number, expected: number, msg: string): void {
  assert.ok(Math.abs(actual - expected) < EPS, `${msg}：实际 ${actual}，期望 ${expected}`)
}

const hit = (t: number): DrumRollTickJudgement => ({ judgedAtMs: t, isHit: true })
const miss = (t: number): DrumRollTickJudgement => ({ judgedAtMs: t, isHit: false })

test('官方色值：YellowDark #eeaa00（idle），YellowDarker #cc6600（engaged），计数上限 5（OsuColour.cs:332-333；DrawableDrumRoll.cs:30）', () => {
  assert.equal(DRUM_ROLL_IDLE_COLOUR, 0xeeaa00)
  assert.equal(DRUM_ROLL_ENGAGED_COLOUR, 0xcc6600)
  assert.equal(DRUM_ROLL_ENGAGED_HITS, 5)
})

test('没有判定：颜色为 idle；5 个连续命中后为 #cc6600（DrawableDrumRoll.cs:145-150）', () => {
  assert.equal(drumRollColourAt([], 0), 0xeeaa00)
  const five = [hit(100), hit(200), hit(300), hit(400), hit(500)]
  assert.equal(drumRollColourAt(five, 1000), 0xcc6600)
})

test('漏 1 个后 = 4/5 的线性光插值：#d37800（4 个命中之后的稳定值）', () => {
  // 线性光：idle + 0.8 · (engaged − idle) = (0.854993 − 0.8·0.251166, 0.401978 − 0.8·0.269110, 0)
  //       = (0.654060, 0.186690, 0)；sRGB：211.38、119.66、0 → #d37800。
  // 对照：若按 sRGB 逐通道（设计 notes-05 B5 的写法）则是 #d37400，两者不同；官方是线性光（Interpolation.cs:258-279）。
  const seq = [hit(100), hit(200), hit(300), hit(400), hit(500), miss(600)]
  assert.equal(drumRollColourAt(seq, 1000), 0xd37800)
})

test('计数夹在 [0, 5]：空的鼓卷再漏不会变成负数，满了再命中不会超过 engaged', () => {
  assert.equal(drumRollColourAt([miss(100), miss(200)], 1000), 0xeeaa00, '0 以下夹住')
  const many = [1, 2, 3, 4, 5, 6, 7].map((i) => hit(i * 100))
  assert.equal(drumRollColourAt(many, 2000), 0xcc6600, '超过 5 夹住')
})

test('过渡：每次变化后 100 ms 线性过渡；中途（τ = 50）为两端的线性光中点，之后到达新目标', () => {
  // 第 4 个命中于 400，目标 f = 0.8；第 5 个命中于 500，起点是 500 时的显示值（即 f = 0.8 的目标），目标 f = 1。
  // t = 550：线性光中点 = (lin(0.8) + lin(1.0)) / 2 → sRGB #d06f00。
  const seq = [hit(100), hit(200), hit(300), hit(400), hit(500)]
  assert.equal(drumRollColourAt(seq, 550), 0xd06f00)
  assert.equal(drumRollColourAt(seq, 600), 0xcc6600, '500 + 100 之后到达目标')
})

test('中途再次变化：新过渡从冻结的显示值出发（TargetGroupingTransformTracker.cs:128-143）', () => {
  // 第 1 个命中于 100 → 目标 f = 0.2；第 2 个命中于 150，此时显示值是 f = 0.1（过渡的一半，线性光仍是仿射的）。
  // 第 2 个的目标 f = 0.4，从 f = 0.1 出发：t = 200（τ = 50）是 f = 0.25 的线性光 → #e69c00。
  const seq = [hit(100), hit(150)]
  assert.equal(drumRollColourAt(seq, 200), 0xe69c00)
  assert.equal(drumRollColourAt(seq, 250), 0xe19400, '150 + 100 之后到达 f = 0.4 的目标（线性光 → sRGB #e19400）')
})

test('输入顺序与判定时刻不同时，按判定时刻排序（同一时刻保持输入顺序）', () => {
  const ordered = [hit(100), hit(200), hit(300), hit(400), hit(500), miss(600)]
  const shuffled = [miss(600), hit(300), hit(500), hit(100), hit(400), hit(200)]
  assert.equal(drumRollColourAt(shuffled, 1000), drumRollColourAt(ordered, 1000))
})

test('判定时刻之后的 tick 不影响当前颜色', () => {
  assert.equal(drumRollColourAt([hit(100), hit(200), hit(900)], 500), drumRollColourAt([hit(100), hit(200)], 500))
})

test('鼓卷 alpha：判定前为 1；容器判定后从判定时刻起 100 ms 线性淡出（DrawableDrumRoll.cs:166-175，HitStateUpdateTime = Result.TimeAbsolute）', () => {
  assert.equal(DRUM_ROLL_FADE_OUT_MS, 100)
  near(drumRollAlphaAt(null, 1050), 1, '未判定')
  near(drumRollAlphaAt(1020, 1010), 1, '判定前')
  near(drumRollAlphaAt(1000, 1050), 0.5, '判定后 τ = 50')
  near(drumRollAlphaAt(1060, 1062), 0.98, '判定时刻晚于 endTime 时，起点是判定时刻，不在判定那一帧跳变')
  near(drumRollAlphaAt(1060, 1110), 0.5, '判定后 τ = 50（判定晚于 endTime）')
  near(drumRollAlphaAt(1000, 1100), 0, 'τ = 100')
})
