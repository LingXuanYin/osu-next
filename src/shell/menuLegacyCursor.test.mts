// #198「对齐 stable」：菜单光标换成导入皮肤的 `cursor` / `cursormiddle` / `cursortrail`。接缝：`menuLegacyCursor.ts` 的纯函数与模型。
// 行为照游玩里的旧版光标（官方 `LegacyCursor.cs`、`LegacyCursorTrail.cs`，tag 2026.1117.0-lazer）：按下 100 ms 放大到 1.3 倍，每 10 秒顺时针转一圈，
// 分离拖尾每 1000/60 ms 落一片、寿命 150 ms，沿路径插片的拖尾寿命 500 ms。期望值是从这些官方常量手算的字面量。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LegacySkinLayer } from '../skin/import/LegacySkinLayer.ts'
import { parseSkinIni } from '../skin/ini/legacySkinDecoder.ts'
import { MenuLegacyCursorMotion, MenuLegacyTrail, menuLegacyCursorParts, menuLegacyDisplayPx } from './menuLegacyCursor.ts'

/** 只有 PNG 头（签名 + IHDR）的最小图：`LegacySkinLayer` 只把字节编成 data URI，不解码。 */
function fakePng(width = 8, height = 8): Uint8Array {
  const out = new Uint8Array(33)
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  const view = new DataView(out.buffer)
  view.setUint32(8, 13)
  out.set([0x49, 0x48, 0x44, 0x52], 12)
  view.setUint32(16, width)
  view.setUint32(20, height)
  out[24] = 8
  out[25] = 6
  return out
}

function layer(files: Record<string, Uint8Array>, ini: string | null): LegacySkinLayer {
  return new LegacySkinLayer({ files: new Map(Object.entries(files)), ini: ini === null ? null : parseSkinIni(ini), comboColours: null })
}

test('皮肤没有 cursor：返回 null（菜单光标保持本仓原生的）', () => {
  assert.equal(menuLegacyCursorParts(layer({ 'cursortrail.png': fakePng() }, null)), null)
})

test('skin.ini 没声明：四个开关都是 true；没有 cursormiddle 时拖尾是分离的', () => {
  const parts = menuLegacyCursorParts(layer({ 'cursor.png': fakePng(), 'cursortrail.png': fakePng() }, null))!
  assert.ok(parts !== null)
  assert.equal(parts.middle, null)
  assert.deepEqual([parts.centre, parts.spin, parts.expand, parts.trailRotate, parts.disjointTrail], [true, true, true, true, true])
  assert.equal(parts.cursor.scale, 1)
  assert.ok(parts.cursor.url.startsWith('data:image/png;base64,'))
  assert.ok(parts.trail !== null)
})

test('skin.ini 关掉四个开关；有 cursormiddle 时拖尾沿路径插片；@2x 的图记倍率 2', () => {
  const ini = '[General]\nCursorCentre: 0\nCursorRotate: 0\nCursorExpand: 0\nCursorTrailRotate: 0\n'
  const parts = menuLegacyCursorParts(layer({ 'cursor@2x.png': fakePng(), 'cursormiddle.png': fakePng(), 'cursortrail.png': fakePng() }, ini))!
  assert.deepEqual([parts.centre, parts.spin, parts.expand, parts.trailRotate, parts.disjointTrail], [false, false, false, false, false])
  assert.equal(parts.cursor.scale, 2)
  assert.equal(parts.middle?.scale, 1)
})

test('没有 cursortrail：trail 为 null（不画拖尾）', () => {
  const parts = menuLegacyCursorParts(layer({ 'cursor.png': fakePng() }, null))!
  assert.equal(parts.trail, null)
})

test('显示尺寸：像素 / @2x 倍率 × 单位（1024×768 的短边缩放）× 菜单光标大小', () => {
  // 128 px 的 @1x 图，1280×720 视口（单位 = min(1280/1024, 720/768) = 0.9375），大小 1 → 120 px。
  assert.equal(menuLegacyDisplayPx(128, 1, 0.9375, 1), 120)
  // 同一张图的 @2x 版本（256 px）显示一样大；大小 1.5 时再乘 1.5。
  assert.equal(menuLegacyDisplayPx(256, 2, 0.9375, 1.5), 180)
})

test('转动：每 10 秒顺时针一圈（度）；CursorRotate 关时恒为 0', () => {
  const spin = new MenuLegacyCursorMotion({ spin: true, expand: true }, 1000)
  assert.equal(spin.rotationDeg(1000), 0)
  assert.equal(spin.rotationDeg(3500), 90)
  assert.equal(spin.rotationDeg(11000), 360)
  const still = new MenuLegacyCursorMotion({ spin: false, expand: true }, 1000)
  assert.equal(still.rotationDeg(3500), 0)
})

test('按下放大：100 ms 到 1.3；松开 100 ms 回到 1（Easing.Out）；CursorExpand 关时恒为 1', () => {
  const m = new MenuLegacyCursorMotion({ spin: false, expand: true }, 0)
  assert.equal(m.scale(0), 1)
  m.press(1000)
  assert.equal(m.scale(1000), 1)
  assert.ok(m.scale(1050) > 1.15 && m.scale(1050) < 1.3, 'Easing.Out：一半时间已过一半以上')
  assert.equal(m.scale(1100), 1.3)
  assert.equal(m.scale(5000), 1.3, '按住不放一直是 1.3')
  m.release(6000)
  assert.equal(m.scale(6000), 1.3)
  assert.equal(m.scale(6100), 1)
  const flat = new MenuLegacyCursorMotion({ spin: false, expand: false }, 0)
  flat.press(0)
  assert.equal(flat.scale(50), 1)
  assert.equal(flat.scale(500), 1)
})

test('分离拖尾：每 1000/60 ms 在当前位置落一片，寿命 150 ms，透明度线性减', () => {
  const trail = new MenuLegacyTrail({ disjoint: true, displayWidthPx: 32 })
  // 帧时刻 0、10、17、20、34：0 落一片，10 不够间隔，17 落，20 不够，34 落。
  for (const t of [0, 10, 17, 20, 34]) trail.update(t, 100 + t, 50, true, 1, 1)
  const parts: Array<[number, number, number]> = []
  trail.forEachPart(34, (x, y, alpha) => parts.push([x, y, alpha]))
  assert.deepEqual(
    parts.map(([x]) => x),
    [100, 117, 134],
  )
  assert.equal(parts[0]![2], 1 - 34 / 150)
  assert.equal(parts[2]![2], 1)
  const later: number[] = []
  trail.forEachPart(34 + 150, (x) => later.push(x))
  assert.deepEqual(later, [], '150 ms 之后全部消失（最后一片出生在 34）')
})

test('沿路径插片的拖尾：间距 = 显示宽 × 1 / 2.5 × 1 / max(大小, 1)，寿命 500 ms', () => {
  const trail = new MenuLegacyTrail({ disjoint: false, displayWidthPx: 25 })
  trail.update(0, 0, 0, true, 1, 1)
  trail.update(16, 100, 0, true, 1, 1)
  const xs: number[] = []
  trail.forEachPart(16, (x) => xs.push(Math.round(x)))
  // 间距 25 / 2.5 = 10；AvoidDrawingNearCursor 让插片停在离新点一个间距之外：10、20 … 80。（输入经重采样，取整后比较。）
  assert.deepEqual(xs, [10, 20, 30, 40, 50, 60, 70, 80])
  const alive: number[] = []
  trail.forEachPart(16 + 499, (x) => alive.push(x))
  assert.equal(alive.length, 8)
  const gone: number[] = []
  trail.forEachPart(16 + 500, (x) => gone.push(x))
  assert.equal(gone.length, 0)
})

test('光标不可见（触屏、窗口失焦）时不落新片', () => {
  const trail = new MenuLegacyTrail({ disjoint: true, displayWidthPx: 32 })
  for (const t of [0, 17, 34]) trail.update(t, t, 0, false, 1, 1)
  let n = 0
  trail.forEachPart(34, () => n++)
  assert.equal(n, 0)
})
