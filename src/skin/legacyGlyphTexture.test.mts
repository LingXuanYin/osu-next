// 39e 段 1：字形贴图的取法（src/skin/legacyGlyphTexture.ts）。
// 贴图加载经注入的 loadTexture；单测用假实现（按 URL 给原生尺寸），裁切走真的 cropTextureToMaxDisplaySize。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Texture, TextureSource } from 'pixi.js'
import { layoutLegacyText, legacyFontMaxDisplaySize } from './legacyFont.ts'
import { loadLegacyGlyphTable, loadLegacyGlyphTexture } from './legacyGlyphTexture.ts'

type Entry = { url: string; scale: 1 | 2 }

// 假皮肤：与 SkinSource 的语义一致——没有的元素 getTextureUrl 返回 null，getTextureScale 返回 undefined。
function fakeSkin(entries: Record<string, Entry>) {
  return {
    getTextureUrl: (name: string): string | null => entries[name]?.url ?? null,
    getTextureScale: (name: string): number | undefined => entries[name]?.scale,
  }
}

// 假加载：按 URL 给原生尺寸；记下每次被调用的 URL（断言调用参数）；保留造出来的纹理（断言同一对象 / 同一 source）。
function fakeLoader(sizes: Record<string, { w: number; h: number }>) {
  const loaded: string[] = []
  const made = new Map<string, Texture>()
  const loadTexture = async (url: string): Promise<Texture> => {
    loaded.push(url)
    const size = sizes[url]
    if (!size) throw new Error(`fakeLoader：没有 ${url} 的尺寸`)
    const texture = new Texture({ source: new TextureSource({ width: size.w, height: size.h, resolution: 1 }) })
    made.set(url, texture)
    return texture
  }
  return { loaded, made, loadTexture }
}

test('皮肤没有这个名字：返回 null，不加载（getTextureUrl 的 null 是正常结果）', async () => {
  const loader = fakeLoader({})
  const got = await loadLegacyGlyphTexture(fakeSkin({}), 'score-7', undefined, { loadTexture: loader.loadTexture })
  assert.equal(got, null)
  assert.deepEqual(loader.loaded, [])
})

test('1x 无上限：显示尺寸 = 原生，纹理原样返回', async () => {
  const loader = fakeLoader({ 'u/score-1': { w: 30, h: 40 } })
  const skin = fakeSkin({ 'score-1': { url: 'u/score-1', scale: 1 } })
  const got = await loadLegacyGlyphTexture(skin, 'score-1', undefined, { loadTexture: loader.loadTexture })
  assert.ok(got)
  assert.deepEqual(loader.loaded, ['u/score-1'])
  assert.equal(got.texture, loader.made.get('u/score-1'))
  assert.deepEqual([got.width, got.height, got.scale], [30, 40, 1])
})

test('@2x：getTextureScale 为 2，显示尺寸 = 原生 / 2（LegacySkin.cs:568-579；Texture.cs:39,44）', async () => {
  const loader = fakeLoader({ 'u/score-1@2x': { w: 60, h: 80 } })
  const skin = fakeSkin({ 'score-1': { url: 'u/score-1@2x', scale: 2 } })
  const got = await loadLegacyGlyphTexture(skin, 'score-1', undefined, { loadTexture: loader.loadTexture })
  assert.ok(got)
  assert.deepEqual(loader.loaded, ['u/score-1@2x'])
  assert.deepEqual([got.width, got.height, got.scale], [30, 40, 2])
})

test('getTextureScale 查不到时按 1 处理（types.ts:50 的约定）', async () => {
  const loader = fakeLoader({ 'u/score-1': { w: 30, h: 40 } })
  const skin = {
    getTextureUrl: (name: string): string | null => (name === 'score-1' ? 'u/score-1' : null),
    getTextureScale: (): number | undefined => undefined,
  }
  const got = await loadLegacyGlyphTexture(skin, 'score-1', undefined, { loadTexture: loader.loadTexture })
  assert.ok(got)
  assert.deepEqual([got.width, got.height, got.scale], [30, 40, 1])
})

test('命中圈上限（320）：超宽的那一向居中裁切（不缩放），显示宽 = 320，高不变', async () => {
  const loader = fakeLoader({ 'u/hc-0': { w: 700, h: 100 } })
  const skin = fakeSkin({ 'hc-0': { url: 'u/hc-0', scale: 1 } })
  const got = await loadLegacyGlyphTexture(skin, 'hc-0', legacyFontMaxDisplaySize('hitCircle'), { loadTexture: loader.loadTexture })
  assert.ok(got)
  assert.deepEqual([got.width, got.height], [320, 100])
  // 居中：x = 700/2 - 320/2 = 190
  assert.deepEqual([got.texture.frame.x, got.texture.frame.width], [190, 320])
  // 同一份 source，不重新解码
  assert.equal(got.texture.source, loader.made.get('u/hc-0')?.source)
})

test('命中圈上限与 @2x：上限按显示尺寸判断，换成原生像素是 320 × 2 = 640', async () => {
  // 原生 1000×200，@2x → 显示 500×100。显示宽 500 > 320，原生宽裁到 640，居中 x = 1000/2 - 640/2 = 180；高 200 ≤ 640 不裁。
  const loader = fakeLoader({ 'u/hc-1@2x': { w: 1000, h: 200 } })
  const skin = fakeSkin({ 'hc-1': { url: 'u/hc-1@2x', scale: 2 } })
  const got = await loadLegacyGlyphTexture(skin, 'hc-1', legacyFontMaxDisplaySize('hitCircle'), { loadTexture: loader.loadTexture })
  assert.ok(got)
  assert.deepEqual([got.width, got.height], [320, 100])
  assert.deepEqual([got.texture.frame.x, got.texture.frame.width], [180, 640])
})

test('显示尺寸没超上限：原样返回（同一对象）', async () => {
  // 原生 300×100 @1：显示 300 ≤ 320，不裁
  const loader = fakeLoader({ 'u/hc-2': { w: 300, h: 100 } })
  const skin = fakeSkin({ 'hc-2': { url: 'u/hc-2', scale: 1 } })
  const got = await loadLegacyGlyphTexture(skin, 'hc-2', legacyFontMaxDisplaySize('hitCircle'), { loadTexture: loader.loadTexture })
  assert.ok(got)
  assert.equal(got.texture, loader.made.get('u/hc-2'))
  assert.equal(got.width, 300)
})

test('分数与连击不限上限：超宽的字形整张保留', async () => {
  const loader = fakeLoader({ 'u/score-9': { w: 2000, h: 50 } })
  const skin = fakeSkin({ 'score-9': { url: 'u/score-9', scale: 1 } })
  const got = await loadLegacyGlyphTexture(skin, 'score-9', legacyFontMaxDisplaySize('score'), { loadTexture: loader.loadTexture })
  assert.ok(got)
  assert.equal(got.texture, loader.made.get('u/score-9'))
  assert.equal(got.width, 2000)
})

test('loadLegacyGlyphTable：每个名字查一次；皮肤没有的记 null 且不加载（渲染期只读这张表）', async () => {
  const loader = fakeLoader({ 'u/score-0': { w: 10, h: 12 }, 'u/score-q': { w: 6, h: 12 } })
  const skin = fakeSkin({
    'score-0': { url: 'u/score-0', scale: 1 },
    'score-?': { url: 'u/score-q', scale: 1 },
  })
  const table = await loadLegacyGlyphTable(skin, ['score-0', 'score-x', 'score-?'], undefined, { loadTexture: loader.loadTexture })
  assert.equal(table.size, 3)
  assert.equal(table.get('score-x'), null)
  assert.equal(table.get('score-0')?.width, 10)
  assert.equal(table.get('score-?')?.width, 6)
  assert.deepEqual(loader.loaded, ['u/score-0', 'u/score-q'])
})

test('与排版接上：@2x 字形按显示宽步进（字距 -2 → x = 0, 12）', async () => {
  // 原生 20 @2x → 显示 10；排版用显示宽 10 步进
  const loader = fakeLoader({ 'u/score-1@2x': { w: 20, h: 24 } })
  const skin = fakeSkin({ 'score-1': { url: 'u/score-1@2x', scale: 2 } })
  const table = await loadLegacyGlyphTable(skin, ['score-1', 'score-?'], undefined, { loadTexture: loader.loadTexture })
  const out = layoutLegacyText('11', {
    prefix: 'score',
    overlap: -2,
    fixedWidth: false,
    lookup: (name) => {
      const g = table.get(name)
      return g ? { width: g.width, height: g.height } : null
    },
  })
  assert.deepEqual(
    out.glyphs.map((g) => g.x),
    [0, 12],
  )
})
