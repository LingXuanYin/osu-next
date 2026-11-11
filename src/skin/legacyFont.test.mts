// 39e 段 1：字体层的纯函数（src/skin/legacyFont.ts）。
// 期望值全部是官方公式手算（出处见 .tmp/39e/evidence/seg1b/rules.txt 的 R 编号），不从本模块实现倒推。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  layoutLegacyText,
  legacyFontMaxDisplaySize,
  legacyFontOverlap,
  legacyFontPrefix,
  legacyGlyphLookupName,
  legacyGlyphTextureName,
  legacyGlyphTextureNames,
  type LegacyGlyphSizeLookup,
} from './legacyFont.ts'

// PP 后缀字符（U+EBD9，私用区）用码点构造，不直接写进源码（与 src/shell/fixedWidth.ts 同一做法）。
const PP = String.fromCharCode(0xebd9)

// 假字形表：表里没有的名字返回 null（＝ 皮肤没有这张贴图）。数字值表示方形字形。
function fakeLookup(table: Record<string, number | { width: number; height: number }>): LegacyGlyphSizeLookup {
  return (name) => {
    const v = table[name]
    if (v === undefined) return null
    return typeof v === 'number' ? { width: v, height: v } : v
  }
}

test('R2/R3 缺省前缀与字距照官方（LegacySkinExtensions.cs:147-154、:173-180）', () => {
  const none = {}
  assert.equal(legacyFontPrefix('hitCircle', none), 'default')
  assert.equal(legacyFontPrefix('score', none), 'score')
  // 官方字面：连击缺省前缀也是 score（LegacySkinExtensions.cs:151）
  assert.equal(legacyFontPrefix('combo', none), 'score')
  assert.equal(legacyFontOverlap('hitCircle', none), -2)
  assert.equal(legacyFontOverlap('score', none), 0)
  assert.equal(legacyFontOverlap('combo', none), 0)
})

test('R2/R3 [Fonts] 给了值时用给的值', () => {
  const fonts = {
    scorePrefix: 'num',
    scoreOverlap: 3,
    comboPrefix: 'cmb',
    comboOverlap: -1,
    hitCirclePrefix: 'hc',
    hitCircleOverlap: 4,
  }
  assert.equal(legacyFontPrefix('hitCircle', fonts), 'hc')
  assert.equal(legacyFontPrefix('score', fonts), 'num')
  assert.equal(legacyFontPrefix('combo', fonts), 'cmb')
  assert.equal(legacyFontOverlap('hitCircle', fonts), 4)
  assert.equal(legacyFontOverlap('score', fonts), 3)
  assert.equal(legacyFontOverlap('combo', fonts), -1)
})

test('R2 前缀给成空串时照官方 ?? 保留空串（只有缺席才回落）', () => {
  assert.equal(legacyFontPrefix('score', { scorePrefix: '' }), '')
})

test('R4 字符到贴图名：逗号、句点、百分号、pp 有名字，其余原样（LegacySpriteText.cs:111-130）', () => {
  assert.equal(legacyGlyphLookupName(','), 'comma')
  assert.equal(legacyGlyphLookupName('.'), 'dot')
  assert.equal(legacyGlyphLookupName('%'), 'percent')
  assert.equal(legacyGlyphLookupName(PP), 'pp')
  assert.equal(legacyGlyphLookupName('7'), '7')
  assert.equal(legacyGlyphLookupName('x'), 'x')
  assert.equal(legacyGlyphLookupName('?'), '?')
  assert.equal(legacyGlyphTextureName('score', '7'), 'score-7')
  assert.equal(legacyGlyphTextureName('default', ','), 'default-comma')
})

test('预加载名单覆盖数字文字会查的全部名字（0-9、comma、dot、percent、x、pp、?）', () => {
  const names = legacyGlyphTextureNames('score')
  for (let d = 0; d <= 9; d++) assert.ok(names.includes(`score-${d}`), `缺 score-${d}`)
  for (const n of ['comma', 'dot', 'percent', 'x', 'pp', '?']) assert.ok(names.includes(`score-${n}`), `缺 score-${n}`)
  assert.equal(names.length, 16)
})

test('R10 字距：第一个字形前不加，之后每个加 -overlap；宽 10、字距 -2 → x = 0, 12, 24', () => {
  const lookup = fakeLookup({ 'score-1': 10, 'score-2': 10, 'score-3': 10 })
  const out = layoutLegacyText('123', { prefix: 'score', overlap: -2, fixedWidth: false, lookup })
  assert.deepEqual(
    out.glyphs.map((g) => g.x),
    [0, 12, 24],
  )
  // 整行宽 = 最后一个字形推进后的位置：24 + 10
  assert.equal(out.width, 34)
  assert.equal(out.height, 10)
})

test('R10 字距为 0 与为正（拉近）', () => {
  const lookup = fakeLookup({ 'score-1': 10, 'score-2': 10, 'score-3': 10 })
  const zero = layoutLegacyText('123', { prefix: 'score', overlap: 0, fixedWidth: false, lookup })
  assert.deepEqual(
    zero.glyphs.map((g) => g.x),
    [0, 10, 20],
  )
  const pos = layoutLegacyText('123', { prefix: 'score', overlap: 3, fixedWidth: false, lookup })
  assert.deepEqual(
    pos.glyphs.map((g) => g.x),
    [0, 7, 14],
  )
})

test('R22 整行宽取各字形推进后的最大值（TextBuilder.cs:197-200）：字距很大为负时不等于最后一个字形的终点', () => {
  const lookup = fakeLookup({ 'score-1': 10, 'score-2': 10 })
  const out = layoutLegacyText('12', { prefix: 'score', overlap: 20, fixedWidth: false, lookup })
  assert.deepEqual(
    out.glyphs.map((g) => g.x),
    [0, -10],
  )
  assert.equal(out.width, 10)
})

test('R22 行高取各字形显示高的最大值（UseFullGlyphHeight=false，TextBuilder.cs:191）', () => {
  const lookup = fakeLookup({ 'score-1': { width: 10, height: 14 }, 'score-2': { width: 10, height: 20 } })
  const out = layoutLegacyText('12', { prefix: 'score', overlap: 0, fixedWidth: false, lookup })
  assert.equal(out.height, 20)
})

test('R7 缺字形回落到 {prefix}-?（逐字符）', () => {
  const lookup = fakeLookup({ 'score-?': 6, 'score-1': 10 })
  const out = layoutLegacyText('17', { prefix: 'score', overlap: 0, fixedWidth: false, lookup })
  assert.deepEqual(
    out.glyphs.map((g) => [g.ch, g.textureName, g.x, g.width]),
    [
      ['1', 'score-1', 0, 10],
      ['7', 'score-?', 10, 6],
    ],
  )
})

test('R8 回落也缺时跳过：不占位、不推进、不加字距（TextBuilder.cs:133-134）', () => {
  const lookup = fakeLookup({ 'score-1': 10, 'score-2': 10 })
  // a 没有贴图，也没有 score-?，整个跳过。'2' 只加一次字距：x = 10 + 2 = 12。
  // 若 a 占了位，会是 14（只占字距）或 24（占了一个宽 10 的格）。
  const out = layoutLegacyText('1a2', { prefix: 'score', overlap: -2, fixedWidth: false, lookup })
  assert.deepEqual(
    out.glyphs.map((g) => [g.ch, g.x]),
    [
      ['1', 0],
      ['2', 12],
    ],
  )
})

test('R8 跳过的字符出现在最前面时，第一个真正放下的字形前仍不加字距', () => {
  const lookup = fakeLookup({ 'score-1': 10 })
  const out = layoutLegacyText('a1', { prefix: 'score', overlap: -2, fixedWidth: false, lookup })
  assert.deepEqual(
    out.glyphs.map((g) => [g.ch, g.x]),
    [['1', 0]],
  )
})

test('R8 全部缺失时没有字形，宽高为 0', () => {
  const out = layoutLegacyText('abc', { prefix: 'score', overlap: 0, fixedWidth: true, lookup: fakeLookup({}) })
  assert.deepEqual(out.glyphs, [])
  assert.equal(out.width, 0)
  assert.equal(out.height, 0)
})

test('R12/R15 定宽：参考字形 5 宽 12，字形宽 10 → 偏移 1；字距 0 → x = 1, 13, 25；字距 -2 → x = 1, 15, 29', () => {
  const lookup = fakeLookup({ 'score-5': 12, 'score-1': 10 })
  const zero = layoutLegacyText('111', { prefix: 'score', overlap: 0, fixedWidth: true, lookup })
  assert.deepEqual(
    zero.glyphs.map((g) => g.x),
    [1, 13, 25],
  )
  const neg = layoutLegacyText('111', { prefix: 'score', overlap: -2, fixedWidth: true, lookup })
  assert.deepEqual(
    neg.glyphs.map((g) => g.x),
    [1, 15, 29],
  )
})

test('R12 fixedWidth 为 false 时不定宽：字形按自身宽步进', () => {
  const lookup = fakeLookup({ 'score-5': 12, 'score-1': 10 })
  const out = layoutLegacyText('11', { prefix: 'score', overlap: 0, fixedWidth: false, lookup })
  assert.deepEqual(
    out.glyphs.map((g) => g.x),
    [0, 10],
  )
})

test('R12/R16 排除表 , 保持自然宽（LegacySpriteText.cs:31）', () => {
  const lookup = fakeLookup({
    'score-5': 12,
    'score-1': 10,
    'score-comma': 4,
  })
  // 1 → 格宽 12，偏移 1；逗号 → 自然宽 4，偏移 0；1 → 格宽 12，偏移 1
  const out = layoutLegacyText('1,1', { prefix: 'score', overlap: 0, fixedWidth: true, lookup })
  assert.deepEqual(
    out.glyphs.map((g) => g.x),
    [1, 12, 17],
  )
})

test('R12 排除表里的 x 与 PP 也保持自然宽', () => {
  const lookup = fakeLookup({
    'score-5': 12,
    'score-1': 10,
    'score-x': 6,
    'score-pp': 7,
  })
  const out = layoutLegacyText(`1x1${PP}`, { prefix: 'score', overlap: 0, fixedWidth: true, lookup })
  // 1 → x 1（格宽 12，偏移 1），推进 12；x → 12（自然宽 6），推进到 18；1 → 19（格宽），推进到 30；pp → 30（自然宽 7）
  assert.deepEqual(
    out.glyphs.map((g) => g.x),
    [1, 12, 19, 30],
  )
})

test('R14 参考字形 5 缺失时用 ? 的宽作格宽（同一条回落链）', () => {
  const lookup = fakeLookup({ 'score-?': 8, 'score-1': 10 })
  // 格宽 8；字形宽 10 → 偏移 (8-10)/2 = -1；第二个字形 x = 8 - 1 = 7
  const out = layoutLegacyText('11', { prefix: 'score', overlap: 0, fixedWidth: true, lookup })
  assert.deepEqual(
    out.glyphs.map((g) => g.x),
    [-1, 7],
  )
})

test('R14 参考字形 5 与回落 ? 都缺时格宽为 0，字形向左偏半宽并叠在一起（TextBuilder.cs:333）', () => {
  const lookup = fakeLookup({ 'score-1': 10 })
  const out = layoutLegacyText('11', { prefix: 'score', overlap: 0, fixedWidth: true, lookup })
  assert.deepEqual(
    out.glyphs.map((g) => g.x),
    [-5, -5],
  )
})

test('R22 legacyFontMaxDisplaySize：命中圈 320 = OBJECT_DIMENSIONS×2/0.8；分数与连击不限', () => {
  assert.equal(legacyFontMaxDisplaySize('hitCircle'), 320)
  assert.equal(legacyFontMaxDisplaySize('score'), undefined)
  assert.equal(legacyFontMaxDisplaySize('combo'), undefined)
})

test('39i：ScoreEntry（按键计数的数字，LegacyKeyCounter.cs:77）前缀恒为 scoreentry、字距恒为 1，不读 [Fonts]（LegacySkinExtensions.cs:144-145、:170-171）；不设上限', () => {
  assert.equal(legacyFontPrefix('scoreEntry', {}), 'scoreentry')
  assert.equal(legacyFontPrefix('scoreEntry', { scorePrefix: 'num', comboPrefix: 'cmb' }), 'scoreentry')
  assert.equal(legacyFontOverlap('scoreEntry', {}), 1)
  assert.equal(legacyFontOverlap('scoreEntry', { scoreOverlap: 5 }), 1)
  assert.equal(legacyFontMaxDisplaySize('scoreEntry'), undefined)
})
