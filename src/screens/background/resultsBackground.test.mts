import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  RESULTS_BACKGROUND_BLUR_FADE_MS,
  consumeResultsBackgroundHandoff,
  publishResultsBackgroundHandoff,
  resultsBackgroundAt,
  resultsBackgroundBlurAt,
  resultsBackgroundBrightnessAt,
  resultsBackgroundDone,
} from './resultsBackground.ts'

// 154：结算页背景进场——从游玩屏结束那一刻的实际状态走到 99 钉下的目标（模糊 10、亮度 0.5）。
// 官方（`pinned-b11b274d`）：`ResultsScreen.cs:399-402` `BlurAmount = 10`（→ `BackgroundScreenBeatmap.cs:202` `BlurTo(…, 800, OutQuint)`）、`FadeColour(Gray(0.5), 250)`（缓动缺省 None，
// 颜色在线性光里插值，`Interpolation.cs:258-278`）。期望值是手算的字面值：线性光插值 sRGB 0.3 → 0.5 的中点 = linearToSrgb((0.0732390 + 0.2140411) / 2) = 0.41502；
// OutQuint(0.5) = 1 − 0.5^5 = 0.96875。

test('亮度：起点取游玩结束时的亮度（0.3），t = 0 原样，250 ms 到 0.5，之间在线性光里线性插值（中点 0.41502，不是 sRGB 直接取平均的 0.4）', () => {
  assert.equal(resultsBackgroundBrightnessAt(0.3, 0), 0.3)
  assert.ok(Math.abs(resultsBackgroundBrightnessAt(0.3, 125) - 0.41502) < 1e-4, `${resultsBackgroundBrightnessAt(0.3, 125)}`)
  assert.equal(resultsBackgroundBrightnessAt(0.3, 250), 0.5)
  assert.equal(resultsBackgroundBrightnessAt(0.3, 1000), 0.5)
})

test('亮度：起点比目标亮（用户压暗 0.2 ⇒ 0.8，或选歌页 0.9）时向下走，中点是 0.8 → 0.5 的线性光中点 0.67184', () => {
  // 0.8 → 线性 0.603827；0.5 → 0.214041；中点 0.408934 → sRGB 0.67184（对 s2l 二分反求）。
  assert.ok(Math.abs(resultsBackgroundBrightnessAt(0.8, 125) - 0.67184) < 2e-4, `${resultsBackgroundBrightnessAt(0.8, 125)}`)
  assert.ok(resultsBackgroundBrightnessAt(0.8, 60) < 0.8 && resultsBackgroundBrightnessAt(0.8, 60) > 0.5)
})

test('亮度：起点已经是 0.5 就一直是 0.5；起点越界按 [0, 1] 夹', () => {
  for (const t of [0, 100, 250]) assert.equal(resultsBackgroundBrightnessAt(0.5, t), 0.5)
  assert.equal(resultsBackgroundBrightnessAt(1.4, 0), 1)
  assert.equal(resultsBackgroundBrightnessAt(-1, 0), 0)
})

test('模糊：起点取游玩结束时的模糊；800 ms OutQuint 到 10（0 → 10 在 400 ms 是 9.6875，25 → 10 在 400 ms 是 10.46875）', () => {
  assert.equal(resultsBackgroundBlurAt(0, 0), 0)
  assert.ok(Math.abs(resultsBackgroundBlurAt(0, 400) - 9.6875) < 1e-9)
  assert.ok(Math.abs(resultsBackgroundBlurAt(25, 400) - 10.46875) < 1e-9)
  assert.ok(Math.abs(resultsBackgroundBlurAt(0, 200) - 7.626953125) < 1e-9, 'OutQuint(0.25) = 0.7626953125')
  assert.equal(resultsBackgroundBlurAt(0, RESULTS_BACKGROUND_BLUR_FADE_MS), 10)
  assert.equal(resultsBackgroundBlurAt(0, 5000), 10)
  assert.equal(resultsBackgroundBlurAt(10, 123), 10)
})

test('整体：两条轨各走各的时间（250 ms 时亮度已到、模糊还没到），过渡到 800 ms 才算走完', () => {
  const at250 = resultsBackgroundAt({ brightness: 0.3, blurPx: 0 }, 250)
  assert.equal(at250.brightness, 0.5)
  assert.ok(at250.blurPx < 10)
  assert.equal(resultsBackgroundDone(249), false)
  assert.equal(resultsBackgroundDone(799), false)
  assert.equal(resultsBackgroundDone(800), true)
})

test('交接：游玩结束时发布、结算页挂载时取走一次；过期（超过 3 s）或没发布过取到 null', () => {
  publishResultsBackgroundHandoff({ brightness: 0.55, blurPx: 7 }, 1_000)
  assert.deepEqual(consumeResultsBackgroundHandoff(2_000), { brightness: 0.55, blurPx: 7 })
  assert.equal(consumeResultsBackgroundHandoff(2_001), null, '取走之后没有第二份')
  publishResultsBackgroundHandoff({ brightness: 0.2, blurPx: 0 }, 1_000)
  assert.equal(consumeResultsBackgroundHandoff(4_500), null, '超过 3 s 的旧值不能漏给后来从选歌页点开的成绩详情页')
})
