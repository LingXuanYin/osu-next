// 185：taiko 字形贴图（鼓卷 tick 的 V 形、摇铃的星号）。墨迹框是 Pixi `GraphicsPath(path).bounds` 的值，渲染器按它适配方框，必须钉住；贴图是纯 ASCII 的白色 SVG。
import test from 'node:test'
import assert from 'node:assert/strict'
import { GraphicsPath } from 'pixi.js'
import { ICONS } from '../../shell/icons.ts'
import { TAIKO_GLYPHS, taikoGlyphAsterisk, taikoGlyphChevron } from './taikoTextures.ts'

test('字形墨迹框 = Pixi 对 icons.ts 里原 path 算出的包围盒', () => {
  for (const [name, g] of Object.entries(TAIKO_GLYPHS)) {
    const b = new GraphicsPath(ICONS[g.icon].path).bounds
    for (const [key, want] of [
      ['minX', b.minX],
      ['minY', b.minY],
      ['maxX', b.maxX],
      ['maxY', b.maxY],
    ] as const) {
      assert.ok(Math.abs(g[key] - want) < 1e-3, `${name}.${key}：常量 ${g[key]}，Pixi 算出 ${want}`)
    }
  }
})

test('字形贴图：白色、纯 ASCII、宽高比 = 墨迹框', () => {
  for (const [name, build] of [
    ['taiko-glyph-chevron', taikoGlyphChevron],
    ['taiko-glyph-asterisk', taikoGlyphAsterisk],
  ] as const) {
    const uri = build()
    const svg = Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64').toString('latin1')
    for (let i = 0; i < svg.length; i++) assert.ok(svg.charCodeAt(i) <= 0x7f, `${name} 必须是纯 ASCII`)
    assert.match(svg, /fill="hsl\(0, 0%, 100%\)"/, `${name} 是满白（会被 tint 相乘）`)
    const root = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)!
    const g = TAIKO_GLYPHS[name]
    const ratio = Number(root[1]) / Number(root[2])
    assert.ok(Math.abs(ratio - (g.maxX - g.minX) / (g.maxY - g.minY)) < 1e-6, `${name} 的 viewBox 宽高比应等于墨迹框`)
  }
})
