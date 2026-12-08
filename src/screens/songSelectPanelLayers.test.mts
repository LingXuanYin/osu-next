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
  pulseFlashInterval,
  pulseFallMs,
  pulseOpacityAt,
  PANEL_LAYER_TIMING,
  PANEL_EDGE_EFFECT,
  cubicBezier,
  keyboardLayerOpacityAt,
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

// ppy/osu PR 38827：闪烁间隔与小节对齐（latest-20261126 Panel.cs:222-251 getFlashInterval）。字面值手算：
//   4/4：层 1 取 4 的最小质因数 2（剩 2），层 2 取 2（剩 1）→ 间隔 1、2、4。
//   3/4：层 1 取 3（剩 1），层 2 质因数用完补 2 → 间隔 1、3、6。
//   6/8：层 1 取 2（剩 3），层 2 取 3（剩 1）→ 1、2、6。
//   5/4：1、5、10。 7/8：1、7、14。 1/4：层 1 取 value=1 → ≤1 补 2 → 1、2、4。
test('43n 脉动：闪烁间隔与小节对齐（拍号分子的最小质因数逐层相乘，用完补 2）', () => {
  const intervals = (bar: number) => [0, -1, -2].map((layer) => pulseFlashInterval(bar, layer))
  assert.deepEqual(intervals(4), [1, 2, 4])
  assert.deepEqual(intervals(3), [1, 3, 6])
  assert.deepEqual(intervals(6), [1, 2, 6])
  assert.deepEqual(intervals(5), [1, 5, 10])
  assert.deepEqual(intervals(7), [1, 7, 14])
  assert.deepEqual(intervals(1), [1, 2, 4])
  assert.deepEqual(intervals(8), [1, 2, 4])
})

test('43n 脉动：3/4 下集合面板每 3 拍、分组标题每 6 拍闪；缺省拍号分子 4', () => {
  const flashes = (layer: number, bar?: number) => Array.from({ length: 7 }, (_, beat) => pulseFlashes(beat, layer, bar))
  assert.deepEqual(flashes(-1, 3), [true, false, false, true, false, false, true])
  assert.deepEqual(flashes(-2, 3), [true, false, false, false, false, false, true])
  assert.deepEqual(flashes(0, 3), [true, true, true, true, true, true, true])
  assert.deepEqual(flashes(-2), flashes(-2, 4))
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

// 281：键盘选中层（面板 `::after`）淡入 / 淡出的起点不再用 `getComputedStyle(host, '::after')` 读（点击任务里强制整列面板的样式重算），改由自己记下的上一段算出此刻的值。
// 曲线与动画用的关键帧同一套：三次贝塞尔近似（`EASE_OUT_QUAD` / `EASE_OUT_QUINT`）。贝塞尔求值先对一个独立已知值核：CSS `ease` = cubic-bezier(0.25, 0.1, 0.25, 1) 在 x = 0.5 处 ≈ 0.8024。
test('cubicBezier：CSS ease 在 0.5 处 ≈ 0.8024；端点 0 / 1；(0,0,1,1) 是恒等', () => {
  const ease = cubicBezier(0.25, 0.1, 0.25, 1)
  assert.ok(Math.abs(ease(0.5) - 0.8024) < 1e-3, String(ease(0.5)))
  assert.equal(ease(0), 0)
  assert.equal(ease(1), 1)
  const linear = cubicBezier(0, 0, 1, 1)
  for (const x of [0.1, 0.37, 0.9]) assert.ok(Math.abs(linear(x) - x) < 1e-6)
})

test('keyboardLayerOpacityAt：没起过是样式基础值 0；成为键盘选中项 80 ms 升到 1、再 2000 ms 降到 0.5；不再是 1000 ms 降到 0；都从起点值起', () => {
  assert.equal(keyboardLayerOpacityAt(null, 5000), 0)
  const on = { startMs: 1000, on: true, from: 0.2 }
  assert.equal(keyboardLayerOpacityAt(on, 1000), 0.2)
  assert.equal(keyboardLayerOpacityAt(on, 900), 0.2)
  assert.ok(Math.abs(keyboardLayerOpacityAt(on, 1080) - 1) < 1e-6)
  assert.ok(Math.abs(keyboardLayerOpacityAt(on, 3080) - 0.5) < 1e-6)
  assert.equal(keyboardLayerOpacityAt(on, 99_999), 0.5)
  // 与官方真曲线（Out = 1 − (1 − t)²、OutQuint = 1 − (1 − t)⁵）的差在 43n 的容差 0.05 之内
  const mid = keyboardLayerOpacityAt(on, 1040)
  assert.ok(Math.abs(mid - (0.2 + 0.8 * (1 - 0.25))) < 0.05, String(mid))
  const settle = keyboardLayerOpacityAt(on, 1080 + 500)
  assert.ok(Math.abs(settle - (1 - 0.5 * (1 - 0.75 ** 5))) < 0.05, String(settle))
  const off = { startMs: 1000, on: false, from: 0.8 }
  assert.equal(keyboardLayerOpacityAt(off, 1000), 0.8)
  const half = keyboardLayerOpacityAt(off, 1100)
  assert.ok(Math.abs(half - 0.8 * (1 - (1 - 0.9 ** 5))) < 0.05, String(half))
  assert.ok(Math.abs(keyboardLayerOpacityAt(off, 2000)) < 1e-6)
  assert.equal(keyboardLayerOpacityAt(off, 99_999), 0)
})
