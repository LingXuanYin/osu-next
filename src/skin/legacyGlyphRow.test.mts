// 39e 段 2：一行皮肤字形的场景图（src/skin/legacyGlyphRow.ts）。不读像素，断言读 Pixi 场景图：每个精灵用的是哪张字形纹理、显示宽高、位置。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Texture, TextureSource } from 'pixi.js'
import type { LegacyFontKit } from './legacyFontKit.ts'
import type { LegacyGlyphTexture } from './legacyGlyphTexture.ts'
import { LegacyGlyphRow } from './legacyGlyphRow.ts'

function glyph(name: string, w: number, h: number): LegacyGlyphTexture {
  const texture = new Texture({ source: new TextureSource({ width: w, height: h, resolution: 1 }) })
  return { textureName: name, url: `url:${name}`, scale: 1, texture, width: w, height: h }
}

// 字形宽 = 20 + 数字，高 30。
function kit(overlap: number): LegacyFontKit {
  const glyphs = new Map<string, LegacyGlyphTexture | null>()
  for (let i = 0; i < 10; i++) glyphs.set(`score-${i}`, glyph(`score-${i}`, 20 + i, 30))
  return { kind: 'combo', prefix: 'score', overlap, glyphs }
}

test('每个字符一个精灵，纹理是皮肤字形本身（同一个对象），显示宽高 = 字形的显示尺寸', () => {
  const k = kit(0)
  const row = new LegacyGlyphRow(k, false)
  row.setText('12')
  const sprites = row.container.children.filter((c) => c.visible)
  assert.equal(sprites.length, 2)
  assert.equal((sprites[0] as unknown as { texture: Texture }).texture, k.glyphs.get('score-1')!.texture)
  assert.equal((sprites[1] as unknown as { texture: Texture }).texture, k.glyphs.get('score-2')!.texture)
  assert.equal(sprites[0]!.width, 21)
  assert.equal(sprites[1]!.height, 30)
})

test('整行以原点为中心：行宽 43（21 + 22），第一个字形左边在 -21.5，上边在 -15', () => {
  const row = new LegacyGlyphRow(kit(0), false)
  const layout = row.setText('12')
  assert.equal(layout.width, 43)
  const [a, b] = row.container.children
  assert.equal(a!.x, -21.5)
  assert.equal(a!.y, -15)
  assert.equal(b!.x, -21.5 + 21)
})

test('字距照 Overlap：正数拉近（-overlap 的间距），不加在行首', () => {
  const row = new LegacyGlyphRow(kit(4), false)
  const layout = row.setText('12')
  assert.equal(layout.width, 21 + (-4) + 22)
  const [a, b] = row.container.children
  assert.equal(b!.x - a!.x, 21 - 4)
})

test('改文字复用精灵：字符变少时多出来的精灵隐藏，不销毁；变多时再用', () => {
  const row = new LegacyGlyphRow(kit(0), false)
  row.setText('123')
  const before = [...row.container.children]
  row.setText('1')
  assert.deepEqual([...row.container.children], before, '精灵对象没有被销毁或重建')
  assert.deepEqual(before.map((c) => c.visible), [true, false, false])
  row.setText('123')
  assert.deepEqual(before.map((c) => c.visible), [true, true, true])
})

test('同样的文字再设一次不重排（返回同一份排版）', () => {
  const row = new LegacyGlyphRow(kit(0), false)
  const first = row.setText('12')
  assert.equal(row.setText('12'), first)
})

test('read：测试钩子的读数来自真实精灵——可见字形的贴图名与世界包围盒、整行包围盒、容器 alpha / 缩放', () => {
  const row = new LegacyGlyphRow(kit(0), false)
  row.container.position.set(100, 50)
  row.container.scale.set(2)
  row.container.alpha = 0.5
  row.setText('12')
  const reading = row.read()
  assert.equal(reading.text, '12')
  assert.equal(reading.alpha, 0.5)
  assert.equal(reading.scale, 2)
  assert.deepEqual(reading.glyphs.map((g) => g.textureName), ['score-1', 'score-2'])
  // 整行 43 × 30，缩放 2 → 86 × 60，以 (100, 50) 为中心
  assert.deepEqual(reading.bounds, { x: 100 - 43, y: 50 - 30, width: 86, height: 60 })
  assert.deepEqual(reading.glyphs[0]!.bounds, { x: 100 - 43, y: 50 - 30, width: 42, height: 60 })
  row.setText('')
  assert.equal(row.read().bounds, null, '没有可见字形：包围盒为 null')
})

test('皮肤全缺的字符被跳过：不占位、不出精灵', () => {
  const k = kit(0)
  const row = new LegacyGlyphRow(k, false)
  const layout = row.setText('1x2') // 皮肤没有 x、也没有 -?
  assert.equal(layout.glyphs.length, 2)
  assert.equal(row.container.children.filter((c) => c.visible).length, 2)
})
