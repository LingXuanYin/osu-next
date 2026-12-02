// #17 PR-3：自绘评级字形（运行期生成的纯 ASCII SVG，不用任何 osu-resources 贴图或字体）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ScoreRank } from '../../scoring/rank.ts'
import { PLATE_CONTRAST_MIN, PLATE_HSL, contrastRatio, glyphPalette, parseColour, parseHsl, rankGlyphSvg } from './rankGlyph.ts'

const RANKS = [ScoreRank.F, ScoreRank.D, ScoreRank.C, ScoreRank.B, ScoreRank.A, ScoreRank.S, ScoreRank.SH, ScoreRank.X, ScoreRank.XH]

/** `app.css` 的评级令牌（`--rank-*`）。 */
const TOKENS: Readonly<Record<string, string>> = {
  f: 'hsl(0 0% 24.7%)',
  d: 'hsl(18 85% 60%)',
  c: 'hsl(38 90% 58%)',
  b: 'hsl(80 55% 50%)',
  a: 'hsl(155 55% 45%)',
  s: 'hsl(215 80% 58%)',
  sh: 'hsl(215 25% 78%)',
  x: 'hsl(280 75% 62%)',
  xh: 'hsl(280 20% 82%)',
}

test('parseHsl 读令牌里的 `hsl(H S% L%)`（空格写法与逗号写法），读不了返回 null', () => {
  assert.deepEqual(parseHsl('hsl(280 75% 62%)'), { h: 280, s: 75, l: 62 })
  assert.deepEqual(parseHsl(' hsl(18, 85%, 60%) '), { h: 18, s: 85, l: 60 })
  assert.equal(parseHsl('#ff0000'), null)
})

test('parseColour 认 hsl、十六进制、rgb 三种写法（线上读到的是 `getComputedStyle` 给回来的十六进制）', () => {
  const near = (a: { h: number; s: number; l: number } | null, h: number, sat: number, l: number): void => {
    assert.ok(a, '读得出')
    assert.ok(Math.abs(a.h - h) < 1 && Math.abs(a.s - sat) < 1 && Math.abs(a.l - l) < 1, JSON.stringify(a))
  }
  near(parseColour('#3f3f3f'), 0, 0, 24.7)
  near(parseColour('#f07642'), 18, 85, 60)
  near(parseColour('#fff'), 0, 0, 100)
  near(parseColour('rgb(240, 118, 66)'), 18, 85, 60)
  near(parseColour('rgb(240 118 66 / 0.5)'), 18, 85, 60)
  assert.equal(parseColour('red'), null)
})

test('contrastRatio：黑白 21:1，同色 1:1（仪器先复现已知值）', () => {
  assert.ok(Math.abs(contrastRatio({ h: 0, s: 0, l: 0 }, { h: 0, s: 0, l: 100 }) - 21) < 0.01)
  assert.equal(contrastRatio({ h: 10, s: 40, l: 50 }, { h: 10, s: 40, l: 50 }), 1)
})

test('调色：顶端比本色亮、底端比本色暗；读不了的颜色原样用作本色', () => {
  const p = glyphPalette('hsl(18 85% 60%)')
  assert.deepEqual(parseHsl(p.base), { h: 18, s: 85, l: 60 }, '本色不被动')
  const l = (s: string): number => parseHsl(s)!.l
  assert.ok(l(p.top) > 60 && l(p.bottom) < 60 && l(p.bottom) <= l(p.mid) && l(p.mid) < 60)
  assert.ok(l(p.rim) > l(p.top), '亮边比字身顶端还亮')
  assert.equal(glyphPalette('red').base, 'red')
})

test('每一级的字身（顶、中线、底三个色标）对评级盘底板都不低于 3:1，F 也是', () => {
  for (const [name, token] of Object.entries(TOKENS)) {
    const p = glyphPalette(token)
    for (const [stop, colour] of [['top', p.top], ['base', p.base], ['mid', p.mid], ['bottom', p.bottom]] as const) {
      const c = parseHsl(colour)
      assert.ok(c, `${name}.${stop} 读得出`)
      assert.ok(contrastRatio(c, PLATE_HSL) >= PLATE_CONTRAST_MIN, `${name}.${stop} = ${colour} 对底板 ${contrastRatio(c, PLATE_HSL).toFixed(2)}:1`)
    }
  }
})

test('线上的十六进制令牌与 hsl 令牌配出同一套色（F 不再是一块 #3f3f3f）', () => {
  const viaHex = glyphPalette('#3f3f3f')
  const viaHsl = glyphPalette(TOKENS.f!)
  assert.ok(Math.abs(parseHsl(viaHex.bottom)!.l - parseHsl(viaHsl.bottom)!.l) < 1)
  assert.notEqual(viaHex.top, viaHex.bottom, '渐变生效')
  const d = glyphPalette('#f07642')
  assert.ok(parseHsl(d.top)!.l > parseHsl(d.bottom)!.l + 20)
})

test('F 被抬亮到读得出，但仍是低饱和的灰，且比高饱和的 D 暗（安静，不抢戏）', () => {
  const f = glyphPalette(TOKENS.f!)
  const d = glyphPalette(TOKENS.d!)
  const fb = parseHsl(f.bottom)!
  assert.ok(fb.s <= 20, `F 的字身仍是灰（饱和 ${fb.s}%）`)
  assert.ok(parseHsl(f.top)!.l < 85, 'F 顶端没有亮成银白')
  assert.ok(contrastRatio(parseHsl(f.top)!, PLATE_HSL) < contrastRatio(parseHsl(d.top)!, PLATE_HSL), 'F 的顶端对比度低于 D')
  // 高饱和的评级色不被动到：D 的底端本来就够，字身的本色明度不变。
  assert.deepEqual(parseHsl(d.base), { h: 18, s: 85, l: 60 })
})

test('每一级都生成纯 ASCII、带渐变与亮边的 SVG，没有黑描边与高光斑；SS 是两个错位叠放的 S，比单个 S 宽', () => {
  for (const rank of RANKS) {
    const g = rankGlyphSvg(rank, glyphPalette('hsl(280 75% 62%)'))
    assert.match(g.body, /^[\x20-\x7e]*$/, `评级 ${rank} 的 SVG 不是纯 ASCII`)
    assert.ok(g.body.includes('linearGradient'), '字身有渐变')
    assert.ok(g.body.includes('data-layer="edge"'), '有细亮边层')
    assert.ok(!g.body.includes('data-layer="highlight"'), '没有高光斑')
    assert.ok(!/stroke-linecap="round"|stroke-linejoin="round"/.test(g.body), '笔画是平头尖角，不是圆头')
    assert.ok(g.width > 0 && g.height > 0)
  }
  const ss = rankGlyphSvg(ScoreRank.X, glyphPalette('hsl(280 75% 62%)'))
  const s = rankGlyphSvg(ScoreRank.S, glyphPalette('hsl(215 80% 58%)'))
  assert.equal((ss.body.match(/data-letter="S"/g) ?? []).length, 2, 'SS 画两个 S')
  assert.ok(ss.width > s.width)
  // 两个 S 不在同一高度：错位是有意的。
  const offsets = [...ss.body.matchAll(/data-letter="S" transform="translate\(([\d.-]+) ([\d.-]+)\)"/g)].map((m) => Number(m[2]))
  assert.equal(offsets.length, 2)
  assert.notEqual(offsets[0], offsets[1])
})

test('不同评级画不同的字（字母路径不同）', () => {
  const pal = glyphPalette('hsl(0 0% 50%)')
  const bodies = new Set([ScoreRank.D, ScoreRank.C, ScoreRank.B, ScoreRank.A, ScoreRank.S, ScoreRank.F].map((r) => rankGlyphSvg(r, pal).body))
  assert.equal(bodies.size, 6)
})
