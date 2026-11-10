// 39e 段 2：皮肤字体的装配（src/skin/legacyFontKit.ts）——门、前缀与字距、字形表、排版。
// 皮肤用假实现（只回答 getTextureUrl / getTextureScale / getFontsConfig / providesLegacyFont），贴图加载用假实现按 URL 给原生尺寸；裁切走真的 cropTextureToMaxDisplaySize。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Texture, TextureSource } from 'pixi.js'
import type { LegacySkinFontsConfig } from './ini/legacySkinDecoder.ts'
import { layoutLegacyKitText, loadLegacyFontKit, type LegacyFontSkin } from './legacyFontKit.ts'

type Glyph = { w: number; h: number; scale?: 1 | 2 }

function fakeSkin(opts: { glyphs: Record<string, Glyph>; provides: boolean; fonts?: Partial<LegacySkinFontsConfig> }): LegacyFontSkin & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    getTextureUrl: (name) => {
      asked.push(name)
      return opts.glyphs[name] ? `url:${name}` : null
    },
    getTextureScale: (name) => opts.glyphs[name]?.scale,
    getFontsConfig: () => opts.fonts ?? {},
    providesLegacyFont: () => opts.provides,
  }
}

function loaderFor(glyphs: Record<string, Glyph>) {
  return {
    loadTexture: async (url: string): Promise<Texture> => {
      const g = glyphs[url.slice('url:'.length)]!
      return new Texture({ source: new TextureSource({ width: g.w, height: g.h, resolution: 1 }) })
    },
  }
}

const digits = (prefix: string, w: number, h: number): Record<string, Glyph> =>
  Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`${prefix}-${i}`, { w: w + i, h }]))

test('没有哪一层提供这个字体（providesLegacyFont 为假）：返回 null，一张图都不加载', async () => {
  const glyphs = digits('score', 20, 30)
  const skin = fakeSkin({ glyphs, provides: false })
  assert.equal(await loadLegacyFontKit(skin, 'combo', loaderFor(glyphs)), null)
  assert.deepEqual(skin.asked, [])
})

test('提供时：前缀与字距照皮肤链（声明了取声明、没声明取官方缺省），字形表含 0-9、符号与回落字符', async () => {
  const glyphs = { ...digits('hc', 40, 50), 'hc-?': { w: 10, h: 10 } }
  const skin = fakeSkin({ glyphs, provides: true, fonts: { hitCirclePrefix: 'hc', hitCircleOverlap: 5 } })
  const kit = await loadLegacyFontKit(skin, 'hitCircle', loaderFor(glyphs))
  assert.ok(kit)
  assert.equal(kit.prefix, 'hc')
  assert.equal(kit.overlap, 5)
  assert.equal(kit.glyphs.get('hc-3')?.width, 43)
  assert.equal(kit.glyphs.get('hc-comma'), null, '皮肤没有逗号：表里记 null')
  assert.equal(kit.glyphs.get('hc-?')?.width, 10)
})

test('没声明时用官方缺省：命中圈 default / -2，分数 score / 0，连击 score / 0', async () => {
  const hit = await loadLegacyFontKit(fakeSkin({ glyphs: digits('default', 40, 50), provides: true }), 'hitCircle', loaderFor(digits('default', 40, 50)))
  assert.equal(hit?.prefix, 'default')
  assert.equal(hit?.overlap, -2)
  const combo = await loadLegacyFontKit(fakeSkin({ glyphs: digits('score', 40, 50), provides: true }), 'combo', loaderFor(digits('score', 40, 50)))
  assert.equal(combo?.prefix, 'score')
  assert.equal(combo?.overlap, 0)
})

test('命中圈字形按字体上限 320 裁切（显示尺寸，@2x 先折算）；连击字体不设上限', async () => {
  const big = { 'default-0': { w: 400, h: 100 } }
  const hit = await loadLegacyFontKit(fakeSkin({ glyphs: big, provides: true }), 'hitCircle', loaderFor(big))
  assert.equal(hit?.glyphs.get('default-0')?.width, 320)
  const comboBig = { 'score-0': { w: 400, h: 100 } }
  const combo = await loadLegacyFontKit(fakeSkin({ glyphs: comboBig, provides: true }), 'combo', loaderFor(comboBig))
  assert.equal(combo?.glyphs.get('score-0')?.width, 400)
})

test('@2x 字形：显示宽 = 原生像素 / 2', async () => {
  const g = { 'score-0': { w: 80, h: 100, scale: 2 as const }, 'score-5': { w: 60, h: 100, scale: 2 as const } }
  const kit = await loadLegacyFontKit(fakeSkin({ glyphs: g, provides: true }), 'score', loaderFor(g))
  assert.equal(kit?.glyphs.get('score-0')?.width, 40)
  assert.equal(kit?.glyphs.get('score-0')?.height, 50)
})

test('layoutLegacyKitText：照字体层排版——字距不加在行首，行宽 = 各字形宽 + 字距，缺字形回落 -? 、全缺跳过', async () => {
  // 字形宽 20+i：'1' 宽 21，'2' 宽 22；overlap 3 → 间距 -3
  const g = { ...digits('score', 20, 30), 'score-?': { w: 7, h: 9 } }
  const kit = (await loadLegacyFontKit(fakeSkin({ glyphs: g, provides: true, fonts: { scoreOverlap: 3 } }), 'score', loaderFor(g)))!
  const row = layoutLegacyKitText(kit, '12', false)
  assert.deepEqual(row.glyphs.map((x) => [x.textureName, x.x, x.width]), [['score-1', 0, 21], ['score-2', 18, 22]])
  assert.equal(row.width, 18 + 22) // 21 - 3 + 22 - 3 之后第二个字形右端 = 18 + 22 = 40
  assert.equal(row.height, 30)
  // 皮肤没有逗号：回落 score-?（宽 7）
  const withComma = layoutLegacyKitText(kit, '1,2', false)
  assert.equal(withComma.glyphs[1]!.textureName, 'score-?')
})

test('layoutLegacyKitText：定宽居中参数照传（连击 / 命中圈 false，分数 true）', async () => {
  const g = digits('score', 20, 30)
  const kit = (await loadLegacyFontKit(fakeSkin({ glyphs: g, provides: true }), 'score', loaderFor(g)))!
  const natural = layoutLegacyKitText(kit, '1', false)
  assert.equal(natural.glyphs[0]!.x, 0)
  // 定宽：格宽 = '5' 的显示宽 25，'1'（宽 21）在格内居中：偏移 (25 - 21) / 2 = 2
  const fixed = layoutLegacyKitText(kit, '1', true)
  assert.equal(fixed.glyphs[0]!.x, 2)
})
