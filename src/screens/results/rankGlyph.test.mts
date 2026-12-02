// #17 PR-2：自绘评级字形（运行期生成的纯 ASCII SVG，不用任何 osu-resources 贴图或字体）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ScoreRank } from '../../scoring/rank.ts'
import { glyphPalette, parseHsl, rankGlyphSvg } from './rankGlyph.ts'

const RANKS = [ScoreRank.F, ScoreRank.D, ScoreRank.C, ScoreRank.B, ScoreRank.A, ScoreRank.S, ScoreRank.SH, ScoreRank.X, ScoreRank.XH]

test('parseHsl 读令牌里的 `hsl(H S% L%)`（空格写法与逗号写法），读不了返回 null', () => {
  assert.deepEqual(parseHsl('hsl(280 75% 62%)'), { h: 280, s: 75, l: 62 })
  assert.deepEqual(parseHsl(' hsl(18, 85%, 60%) '), { h: 18, s: 85, l: 60 })
  assert.equal(parseHsl('#ff0000'), null)
})

test('调色：顶端比本色亮、底端比本色暗、描边最暗；读不了的颜色原样用作本色', () => {
  const p = glyphPalette('hsl(215 80% 58%)')
  assert.equal(p.base, 'hsl(215 80% 58%)')
  const l = (s: string): number => parseHsl(s)!.l
  assert.ok(l(p.top) > 58 && l(p.bottom) < 58 && l(p.edge) < l(p.bottom))
  assert.equal(glyphPalette('red').base, 'red')
})

test('每一级都生成纯 ASCII、带渐变与高光的 SVG；SS 是两个错位叠放的 S，比单个 S 宽', () => {
  for (const rank of RANKS) {
    const g = rankGlyphSvg(rank, glyphPalette('hsl(280 75% 62%)'))
    assert.match(g.body, /^[\x20-\x7e]*$/, `评级 ${rank} 的 SVG 不是纯 ASCII`)
    assert.ok(g.body.includes('linearGradient'), '字身有渐变')
    assert.ok(g.body.includes('data-layer="highlight"'), '有高光层')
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
