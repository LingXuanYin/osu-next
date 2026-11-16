import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PULSE_PEAK,
  PULSE_FLOOR,
  PULSE_RISE_MS,
  PULSE_EARLY_MS,
  PULSE_MIN_FALL_MS,
  panelDepthLayer,
  pulseFlashes,
  pulseFallMs,
  pulseOpacityAt,
  PANEL_LAYER_TIMING,
  PANEL_EDGE_EFFECT,
} from './songSelectPanelLayers.ts'

// 43n：选中层随节拍脉动（官方 `Panel.PulsatingBox`，`Panel.cs:171-206`）与面板各层的时长常数（`Panel.cs:136-162,225-237,277-318,338-348,391-394`）。
// 期望值是官方源码里的字面值：flash 的提前量 40 ms（`:177`）、提到 0.8 用 40 ms Out、降到 0.4 用 beatLength（不足 250 就翻倍到不小于 250）；`FlashOffset = −DepthLayer`（`:246`），
// 深度层出自 `BeatmapCarouselFilterGrouping.cs:85`（分组标题 −2）、`:114`（集合 −1）、难度面板 0。

test('43n 深度层：分组标题 −2、集合 −1、难度面板（集内与单独）0', () => {
  assert.equal(panelDepthLayer('group'), -2)
  assert.equal(panelDepthLayer('set'), -1)
  assert.equal(panelDepthLayer('beatmap'), 0)
  assert.equal(panelDepthLayer('standalone'), 0)
})

test('43n 脉动：分组标题每 4 拍闪一次、集合面板每 2 拍、难度面板每拍', () => {
  const flashes = (layer: number) => Array.from({ length: 8 }, (_, beat) => pulseFlashes(beat, layer))
  assert.deepEqual(flashes(-2), [true, false, false, false, true, false, false, false])
  assert.deepEqual(flashes(-1), [true, false, true, false, true, false, true, false])
  assert.deepEqual(flashes(0), [true, true, true, true, true, true, true, true])
})

test('43n 脉动：负的拍序号（计时点之前的拍）按同一个整除规则（C# 的 beatIndex % 2^n 对负数余数 ≠ 0 才不闪）', () => {
  // C#：-4 % 4 == 0（闪）、-2 % 4 == -2（不闪）、-1 % 2 == -1（不闪）
  assert.equal(pulseFlashes(-4, -2), true)
  assert.equal(pulseFlashes(-2, -2), false)
  assert.equal(pulseFlashes(-1, -1), false)
  assert.equal(pulseFlashes(-2, -1), true)
})

test('43n 脉动：降落时长 = 拍长，不足 250 ms 就翻倍到不小于 250 ms', () => {
  assert.equal(PULSE_MIN_FALL_MS, 250)
  assert.equal(pulseFallMs(1000), 1000)
  assert.equal(pulseFallMs(250), 250)
  assert.equal(pulseFallMs(249), 498)
  assert.equal(pulseFallMs(200), 400)
  assert.equal(pulseFallMs(125), 250)
  assert.equal(pulseFallMs(100), 400)
  assert.equal(pulseFallMs(60), 480)
})

test('43n 脉动：40 ms Out 提到 0.8，再降到 0.4（常数）', () => {
  assert.equal(PULSE_PEAK, 0.8)
  assert.equal(PULSE_FLOOR, 0.4)
  assert.equal(PULSE_RISE_MS, 40)
  assert.equal(PULSE_EARLY_MS, 40)
})

test('43n 面板各层的时长（官方字面值）', () => {
  assert.deepEqual({ ...PANEL_LAYER_TIMING }, {
    moveXMs: 400, // Panel.cs:35 DURATION，:335 MoveToX
    hoverInMs: 100, // :339
    hoverOutMs: 1000, // :346
    selectionInMs: 100, // :316
    selectionOutMs: 200, // :318
    edgeColourMs: 400, // :312
    keyboardInMs: 80, // :226
    keyboardSettleMs: 2000, // :228
    keyboardSettleAlpha: 0.5, // :228
    keyboardOutMs: 1000, // :234
    activationMs: 1000, // :391-394 FadeOutFromOne(1000, OutQuint)
    activationAlpha: 0.4, // :159 Color4.White.Opacity(0.4f)
    footerFlashMs: 800, // ScreenFooterButton.cs:215
    footerFlashAlpha: 0.9, // ScreenFooterButton.cs:177-181
  })
})

test('43n 边缘阴影（官方 `Panel.updateSelectedState`，`Panel.cs:286-318`）：选中或展开 半径 2、无偏移、强调色 0.8；其余 半径 4、下移 1、黑 0.2', () => {
  assert.deepEqual({ ...PANEL_EDGE_EFFECT.lit }, { radiusUnits: 2, offsetYUnits: 0, alpha: 0.8 })
  assert.deepEqual({ ...PANEL_EDGE_EFFECT.idle }, { radiusUnits: 4, offsetYUnits: 1, alpha: 0.2 })
})

// 124 / F-04：新一拍的起点不再用 getComputedStyle 读（每个点亮面板一次强制样式重算），改由包络自己算出此刻的值。
test('pulseOpacityAt：没闪过是初始 1；闪过之后 40 ms 二次缓出升到 0.8，再按降落时长缓出降到 0.4，之后停在 0.4', () => {
  assert.equal(pulseOpacityAt(null, 1234), 1)
  const p = { startMs: 1000, from: 0.4, fallMs: 500 }
  assert.equal(pulseOpacityAt(p, 1000), 0.4)
  // 升段一半：Out = 1 - (1 - 0.5)^2 = 0.75 => 0.4 + 0.4 * 0.75 = 0.7
  assert.ok(Math.abs(pulseOpacityAt(p, 1020) - 0.7) < 1e-9)
  assert.ok(Math.abs(pulseOpacityAt(p, 1040) - 0.8) < 1e-9)
  // 降段一半：0.8 - 0.4 * 0.75 = 0.5
  assert.ok(Math.abs(pulseOpacityAt(p, 1290) - 0.5) < 1e-9)
  assert.equal(pulseOpacityAt(p, 1540), 0.4)
  assert.equal(pulseOpacityAt(p, 99_999), 0.4)
})
