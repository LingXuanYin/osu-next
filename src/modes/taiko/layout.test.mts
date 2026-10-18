// 18c（DEBTS D219）票面第 3 条：`computeTaikoLayout.timeRangeMs` 是否按真实宽高比、照官方 `ComputeTimeRange` 计算。
//
// 官方（`TaikoPlayfieldAdjustmentContainer.cs:62-90`，`pinned-b11b274d`）：
//   aspect = clamp(父级宽 / 父级高, 5/4, 16/9)；inLength = aspect × 480 − 160；inMsLength = inLength / 100 × 1000；返回 inMsLength / 1.4。
// 期望值手算（不 import 被测函数里的常量）：
//   16:9 → (853.333… − 160) × 10 / 1.4 = 4952.38…；4:3 → (640 − 160) × 10 / 1.4 = 3428.57…；5:4 → (600 − 160) × 10 / 1.4 = 3142.86…（保留两位小数，容差 0.01 ms）。
// 除数是 `Math.fround(1.4)`：官方 `VELOCITY_MULTIPLIER` 是 float，与 double 相除时提升成 1.39999997615814…（`convert.ts` 头注释，22c / D113），所以精确值比 1.4 的手算大 8.4e-5 ms。
// 宽高比越界时夹紧：比 16:9 更宽的窗口与 16:9 同值，比 5:4 更窄的与 5:4 同值。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeTaikoLayout, computeTaikoTimeRangeMs } from './layout.ts'

const close = (a: number, b: number, msg: string, tol = 1e-9): void => assert.ok(Math.abs(a - b) < tol, `${msg}：${a} ≠ ${b}`)
const F = Math.fround(1.4)

test('timeRange：三个锚点宽高比的手算值', () => {
  close(computeTaikoTimeRangeMs(1280, 720), ((16 / 9) * 480 - 160) * 10 / F, '16:9')
  close(computeTaikoTimeRangeMs(1024, 768), (4 / 3 * 480 - 160) * 10 / F, '4:3')
  close(computeTaikoTimeRangeMs(1000, 800), (5 / 4 * 480 - 160) * 10 / F, '5:4')
  close(computeTaikoTimeRangeMs(1280, 720), 4952.38, '16:9（手算常数）', 0.01)
  close(computeTaikoTimeRangeMs(1024, 768), 3428.57, '4:3（手算常数）', 0.01)
  close(computeTaikoTimeRangeMs(1000, 800), 3142.86, '5:4（手算常数）', 0.01)
})

test('timeRange 只看宽高比：同比例的不同分辨率值相同；宽高比越界时夹紧', () => {
  close(computeTaikoTimeRangeMs(1920, 1080), computeTaikoTimeRangeMs(1280, 720), '1920×1080 与 1280×720 同为 16:9')
  close(computeTaikoTimeRangeMs(2560, 1080), computeTaikoTimeRangeMs(1280, 720), '21:9 夹紧到 16:9')
  close(computeTaikoTimeRangeMs(600, 1200), computeTaikoTimeRangeMs(1000, 800), '1:2 夹紧到 5:4')
})

test('timeRange 真的随宽高比变：窗口变宽（4:3 → 16:9）时间范围变长', () => {
  assert.ok(computeTaikoTimeRangeMs(1280, 720) > computeTaikoTimeRangeMs(1024, 768))
  assert.ok(computeTaikoTimeRangeMs(1024, 768) > computeTaikoTimeRangeMs(1000, 800))
})

test('computeTaikoLayout.timeRangeMs 与 computeTaikoTimeRangeMs 同值', () => {
  for (const [w, h] of [
    [1280, 720],
    [1024, 768],
    [2560, 1080],
    [640, 1280],
  ] as const) {
    close(computeTaikoLayout(w, h).timeRangeMs, computeTaikoTimeRangeMs(w, h), `${w}×${h}`)
  }
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 18c：判定线（hitTargetX）照官方 `TaikoPlayfield.cs` 放在 256 个局部单位处（`:32,95` 鼓面 180 + `:57-58,138` 物件容器左缘 200/2 − 24 = 76）。
// 一个局部单位 = barHeight / 200 像素；barHeight 按官方 `TaikoPlayfieldAdjustmentContainer.Update`（:36-56）手写，不 import `layout.ts` 的常量。
// ---------------------------------------------------------------------------------------------------------------------------------

/** 官方 `TaikoPlayfieldAdjustmentContainer.Update`（`:36-56`）：相对高度 200/768，宽高比越界按越界比例放大，再封顶 1/3，乘画布高。 */
function officialBarHeight(width: number, height: number): number {
  let relative = 200 / 768
  const aspect = width / height
  if (aspect > 16 / 9) relative *= aspect / (16 / 9)
  else if (aspect < 5 / 4) relative *= aspect / (5 / 4)
  return height * Math.min(relative, 1 / 3)
}

test('hitTargetX：三种画布的手算值 240 / 360 / 256（= barHeight × 256 / 200）', () => {
  // 1280×720：barHeight = 720 × 200/768 = 187.5 → 187.5 × 1.28 = 240；1920×1080：281.25 → 360；1024×768（4:3 在 [5:4, 16:9] 内）：200 → 256。
  close(computeTaikoLayout(1280, 720).hitTargetX, 240, '1280×720')
  close(computeTaikoLayout(1920, 1080).hitTargetX, 360, '1920×1080')
  close(computeTaikoLayout(1024, 768).hitTargetX, 256, '1024×768')
})

test('hitTargetX：与官方 barHeight（宽高比夹紧、1/3 封顶）× 256/200 在各种宽高比下一致', () => {
  for (const [w, h] of [
    [1280, 720],
    [1920, 1080],
    [1024, 768],
    [1000, 800], // 5:4 边界
    [2560, 1080], // 比 16:9 更宽：relativeHeight 放大后撞上 1/3 封顶
    [1000, 1000], // 比 5:4 更窄：缩小
    [600, 1200], // 竖屏
    [640, 480],
  ] as const) {
    const bar = officialBarHeight(w, h)
    close(computeTaikoLayout(w, h).barHeight, bar, `${w}×${h} barHeight`)
    close(computeTaikoLayout(w, h).hitTargetX, (bar * 256) / 200, `${w}×${h} hitTargetX`, 1e-9)
  }
})

test('hitTargetX 是官方 256 单位，不是旧值 210 单位（鼓面 180 + 0.15·barHeight）：1280×720 下 240 px 而非 196.875 px', () => {
  const l = computeTaikoLayout(1280, 720)
  assert.ok(Math.abs(l.hitTargetX - 196.875) > 40, `hitTargetX=${l.hitTargetX} 不应再是旧值 196.875`)
})

test('鼓面宽 drumWidth = 180 个局部单位（`INPUT_DRUM_WIDTH`）= 0.9 × barHeight，随 18c 保持不变；判定线在鼓面右侧', () => {
  for (const [w, h] of [
    [1280, 720],
    [1920, 1080],
    [1024, 768],
  ] as const) {
    const l = computeTaikoLayout(w, h)
    close(l.drumWidth, (l.barHeight * 180) / 200, `${w}×${h} drumWidth`)
    assert.ok(l.hitTargetX > l.drumWidth, `${w}×${h}：判定线 ${l.hitTargetX} 应在鼓面右缘 ${l.drumWidth} 之右`)
  }
})
