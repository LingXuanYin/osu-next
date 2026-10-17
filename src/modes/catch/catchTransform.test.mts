// 19h-b：`catchTransform.ts` 的垂直锚点与「Visible area」——手算字面量，出处 `CatchPlayfieldAdjustmentContainer.cs`（pinned-b11b274d）：
//   :55 `Y = base_game_height * ((1 - playfield_size_adjust) / 4 * 3)` = 768 · 0.15 = 115.2；
//   :40-48 「Visible area」：横向铺满（`RelativeSizeAxes = Axes.X`）、高 768 + 200、居中后下移 100（`Y = extra_bottom_space / 2`）、`Masking = true`。
// 所有期望值都是下面注释里的手算数，不调用被测函数的任何内部量。

import assert from 'node:assert/strict'
import test from 'node:test'

import { computeTransform, computeVisibleArea, toCanvas } from './catchTransform.ts'

const close = (a: number, b: number, msg?: string): void => assert.ok(Math.abs(a - b) < 1e-9, msg ?? `${a} 应为 ${b}`)

test('垂直锚点 115.2：接盘线（osu y = 340）与 playfield 原点在 16:9 / 4:3 / 5:4 画布上的手算坐标', () => {
  // 1280×720：gameScale = min(1.25, 0.9375) = 0.9375，scale = 1.5，gameOffsetY = 0；originY = 115.2·0.9375 = 108；接盘线 = 108 + 340·1.5 = 618（旧：72 / 582）。
  const a = computeTransform(1280, 720)
  close(a.originY, 108)
  close(toCanvas(a, 256, 340).y, 618)
  // 1024×768：gameScale = 1，scale = 1.6，gameOffsetY = 0；originY = 115.2；接盘线 = 115.2 + 544 = 659.2（官方 `ScalingContainer` 把接盘线放在 Playable area 底边 729.6 上移 70.4 处）。
  const b = computeTransform(1024, 768)
  close(b.originY, 115.2)
  close(toCanvas(b, 256, 340).y, 659.2)
  // 1280×1024（5:4）：gameScale = min(1.25, 1.3333) = 1.25，scale = 2，gameOffsetY = (1024 − 960)/2 = 32；originY = 32 + 115.2·1.25 = 176；接盘线 = 176 + 680 = 856。
  const c = computeTransform(1280, 1024)
  close(c.originY, 176)
  close(toCanvas(c, 256, 340).y, 856)
})

test('Visible area：4:3 及更宽的画布不裁（clips = false），顶边 = 画布顶边，底边在画布之外', () => {
  // 每个画布的顶边 = gameOffsetY = 0，底边 = 968·gameScale：1280×720 → 907.5；1024×768 → 968；1920×1080 → 1361.25；1600×600 → 968·0.78125 = 756.25；800×600 → 968·0.78125 = 756.25。
  for (const [w, h, bottom] of [
    [1280, 720, 907.5],
    [1024, 768, 968],
    [1920, 1080, 1361.25],
    [1600, 600, 756.25],
    [800, 600, 756.25],
  ] as const) {
    const v = computeVisibleArea(w, h)
    close(v.top, 0, `${w}×${h} 顶边`)
    close(v.bottom, bottom, `${w}×${h} 底边`)
    assert.ok(v.bottom > h, `${w}×${h} 底边应在画布之外`)
    assert.equal(v.clips, false, `${w}×${h}`)
  }
})

test('Visible area：比 4:3 更高的画布会裁（clips = true），顶边 = gameOffsetY，底边 = gameOffsetY + 968·gameScale', () => {
  // 1000×1000：gameScale = 0.9765625，gameOffsetY = (1000 − 750)/2 = 125，顶边 125，底边 = 125 + 945.3125 = 1070.3125（在画布之外，只裁顶）。
  const a = computeVisibleArea(1000, 1000)
  close(a.top, 125)
  close(a.bottom, 1070.3125)
  assert.equal(a.clips, true)
  // 1280×1024（5:4）：顶边 32，底边 = 32 + 968·1.25 = 1242。
  const b = computeVisibleArea(1280, 1024)
  close(b.top, 32)
  close(b.bottom, 1242)
  assert.equal(b.clips, true)
  // 600×1200（竖屏）：gameScale = 600/1024 = 0.5859375，gameOffsetY = (1200 − 450)/2 = 375，顶边 375，底边 = 375 + 567.1875 = 942.1875 < 1200：底边也裁。
  const c = computeVisibleArea(600, 1200)
  close(c.top, 375)
  close(c.bottom, 942.1875)
  assert.ok(c.bottom < 1200)
  assert.equal(c.clips, true)
})

test('Visible area：顶边对应的 playfield y = −72（4:3 及更宽的窗口里它就是画布顶边；更高的窗口里是被裁掉的上缘）', () => {
  // 顶边 = gameOffsetY，原点 = gameOffsetY + 115.2·gameScale，scale = 1.6·gameScale ⇒ (顶边 − 原点)/scale = −115.2/1.6 = −72，与画布尺寸无关。
  for (const [w, h] of [
    [1280, 720],
    [1000, 1000],
    [600, 1200],
    [1920, 1080],
  ] as const) {
    const t = computeTransform(w, h)
    const v = computeVisibleArea(w, h)
    close((v.top - t.originY) / t.scale, -72, `${w}×${h}`)
  }
})

test('Visible area：常见宽屏分辨率不挂遮罩；顶边小于 1e-3 px 的亚像素残边也不挂，大于它才挂', () => {
  for (const [w, h] of [
    [1366, 768],
    [1920, 1080],
    [1600, 900],
    [2560, 1440],
    [3440, 1440],
  ] as const) {
    assert.equal(computeVisibleArea(w, h).clips, false, `${w}×${h}`)
  }
  // 1024×768.0005：gameScale = 1，gameOffsetY = 0.00025 < 1e-3 ⇒ 不裁；1024×768.01：gameOffsetY = 0.005 > 1e-3 ⇒ 裁。（真实画布是整数尺寸，这两个是为钉住阈值的合成尺寸。）
  close(computeVisibleArea(1024, 768.0005).top, 0.00025)
  assert.equal(computeVisibleArea(1024, 768.0005).clips, false)
  close(computeVisibleArea(1024, 768.01).top, 0.005)
  assert.equal(computeVisibleArea(1024, 768.01).clips, true)
})
