// 22h-2 单测：osu! HD 滑条 tick 的 preempt 与进场（官方 `SliderTick.cs:18-32`、`DrawableSliderTick.cs:74-78`，`pinned-b11b274d`）。
// 手算：滑条起点 1000、单段 500 ms、两段（折返一次）、滑条 P = 1200。
//   首段 tick（T=1250）：(1250−1000)/2 + 1200·0.66f = 125 + 792 = 917
//   折返段 tick（T=1750，该段起点 1500）：(1750−1500)/2 + 200 = 325
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OSU_TICK_REPEAT_SPAN_OFFSET_MS, osuSliderTickEntranceAlpha, osuSliderTickPreemptMs } from './osuHdTick.ts'

function near(actual: number, expected: number, tol = 1e-3): void {
  assert.ok(Math.abs(actual - expected) <= tol, `${actual} ≉ ${expected}`)
}

test('首段 tick：preempt = (T − 段起点)/2 + P·0.66（0.66f 提升为 double，差 3e-5 量级）', () => {
  near(osuSliderTickPreemptMs(1250, 1000, 500, 2, 1200), 917)
  near(osuSliderTickPreemptMs(1100, 1000, 500, 2, 1200), 50 + 792)
})

test('折返段 tick：offset 固定 200，不随 P 变', () => {
  assert.equal(osuSliderTickPreemptMs(1750, 1000, 500, 2, 1200), 325)
  assert.equal(osuSliderTickPreemptMs(1750, 1000, 500, 2, 600), 325)
  assert.equal(OSU_TICK_REPEAT_SPAN_OFFSET_MS, 200)
})

test('段号向下取整并钳在 [0, 段数−1]：三段滑条的第三段', () => {
  // 起点 0、每段 400：第三段 [800, 1200)，tick 在 1000 → (1000−800)/2 + 200 = 300
  assert.equal(osuSliderTickPreemptMs(1000, 0, 400, 3, 1200), 300)
})

test('单段滑条（spanCount = 1）恒按首段算', () => {
  near(osuSliderTickPreemptMs(1250, 1000, 500, 1, 1200), 917)
})

test('spanDuration 非正：退化为首段（不除零）', () => {
  near(osuSliderTickPreemptMs(1250, 1000, 0, 2, 1200), 917)
})

test('进场 alpha：自 T − preempt 起线性 150 ms 淡入，之前为 0，之后为 1', () => {
  // T = 1250，preempt = 917 → 进场起点 333
  assert.equal(osuSliderTickEntranceAlpha(300, 1250, 917), 0)
  assert.equal(osuSliderTickEntranceAlpha(333, 1250, 917), 0)
  assert.equal(osuSliderTickEntranceAlpha(333 + 75, 1250, 917), 0.5)
  assert.equal(osuSliderTickEntranceAlpha(333 + 150, 1250, 917), 1)
  assert.equal(osuSliderTickEntranceAlpha(900, 1250, 917), 1)
})
