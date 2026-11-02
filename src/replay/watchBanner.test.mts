// 27-3a-1：watchBanner.ts 的单测。端点、速率、回绕点。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bannerFadeInAlpha, bannerScrollStep } from './watchBanner.ts'

test('bannerFadeInAlpha：淡入端点（ScrollingMessage.cs:25，2000 ms OutQuint）', () => {
  assert.equal(bannerFadeInAlpha(0), 0)
  assert.equal(bannerFadeInAlpha(2000), 1)
  assert.equal(bannerFadeInAlpha(3000), 1) // 超过时长保持 1
})

test('bannerFadeInAlpha：中间值。OutQuint 在 t = 0.5 为 1 − 0.5^5 = 0.96875；在 t = 0.25 为 1 − 0.75^5 = 0.7626953125', () => {
  assert.ok(Math.abs(bannerFadeInAlpha(1000) - 0.96875) < 1e-12)
  assert.ok(Math.abs(bannerFadeInAlpha(500) - 0.7626953125) < 1e-12)
})

test('bannerScrollStep：速率 50 px/s（1000 ms 移动 50；ScrollingMessage.cs:34）', () => {
  assert.equal(bannerScrollStep(100, 1000, 640, 300), 50)
})

test('bannerScrollStep：回绕点。x + textWidth 不大于 0 时回到 drawWidth + 10（:36、:41）', () => {
  assert.equal(bannerScrollStep(-300, 16, 640, 300), 650) // 恰为 0：不再移动，回绕
  assert.equal(bannerScrollStep(-500, 16, 640, 300), 650)
})

test('bannerScrollStep：判断在前。x + textWidth > 0 时先移动，越过左缘后的下一帧才回绕', () => {
  // 手算：fround(16 × fround(0.05)) = 0.800000011920928955078125；-299.5 − 0.8000000119… = -300.3000000119…，float 舍入为 -300.29998779296875
  const x1 = bannerScrollStep(-299.5, 16, 640, 300)
  assert.ok(Math.abs(x1 - -300.29998779296875) < 1e-9)
  assert.equal(bannerScrollStep(x1, 16, 640, 300), 650)
})
