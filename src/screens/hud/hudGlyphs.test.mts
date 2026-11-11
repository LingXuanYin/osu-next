// 07b：HUD 数字字形的模型。官方 Argon 的数字是位图（`ArgonCounterTextComponent.cs:154` 的 `argon-counter`，不可抄），这里自绘七段数码管；
// 版式规则（线框模板、右对齐、哪些位置有线框）照官方 `.cs`：
//   - 线框层恒用同一张全亮贴图（`wireframesLookup`：非 '.' 一律 "wireframes"，'.' 用 "dot"，`ArgonCounterTextComponent.cs:98-103`），模板里「除点以外的任何字符」都是一个全亮格（`:36-38`）。
//   - 分数线框 = max(RequiredDisplayDigits, 当前显示值的位数) 个 '#'（`ArgonScoreCounter.cs:61-64`；标准化计分 RequiredDisplayDigits = 6，`GameplayScoreCounter.cs:36-37`）。
//   - 连击线框：基数 2（一位数 + 一个 'x'；没有 'x' 时 1），每多一位加 1（`ArgonComboCounter.cs:81-86`）。
//   - 准确率：整数部分 `###`、小数部分 `.##`、百分号 `#`（`ArgonAccuracyCounter.cs:79`、`:86`、`:92`）；文本按 '%' 去掉后在 '.' 处拆开（`:56-58`）。
// 七段真值表是数码管的通用表，期望值是独立写下的字面值。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cellsFor, comboTemplate, glyphFor, scoreTemplate, segmentsOf, splitAccuracy } from './hudGlyphs.ts'

test('七段真值表：0–9 点亮的笔画', () => {
  const want: Record<string, string> = { '0': 'abcdef', '1': 'bc', '2': 'abdeg', '3': 'abcdg', '4': 'bcfg', '5': 'acdfg', '6': 'acdefg', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg' }
  for (const [ch, segs] of Object.entries(want)) assert.equal([...segmentsOf(ch)].sort().join(''), segs, `数字 ${ch}`)
  assert.equal(segmentsOf('x'), '')
  assert.equal(segmentsOf('.'), '')
})

test('线框模板：分数 max(6, 位数)、连击 2 + 多出的位数（无 x 时 1 + …）、准确率三段固定', () => {
  assert.equal(scoreTemplate(0), '######')
  assert.equal(scoreTemplate(999999), '######')
  assert.equal(scoreTemplate(1234567), '#######')
  assert.equal(scoreTemplate(5, 8), '########')
  assert.equal(scoreTemplate(123456789, 8), '#########')
  assert.equal(comboTemplate(0, true), '##')
  assert.equal(comboTemplate(9, true), '##')
  assert.equal(comboTemplate(10, true), '###')
  assert.equal(comboTemplate(1234, true), '#####')
  assert.equal(comboTemplate(5, false), '#')
  assert.equal(comboTemplate(100, false), '###')
})

test('单元格：右对齐；模板比文字长则左边是只有线框的空格；文字比模板长则多出来的格没有线框', () => {
  const six = cellsFor('123', '######')
  assert.equal(six.length, 6)
  assert.deepEqual(six.map((c) => c.char), [null, null, null, '1', '2', '3'])
  assert.ok(six.every((c) => c.wire === 'full'))

  const seven = cellsFor('1234567', '######')
  assert.equal(seven.length, 7)
  assert.deepEqual(seven.map((c) => c.wire), [null, 'full', 'full', 'full', 'full', 'full', 'full'])
  assert.deepEqual(seven.map((c) => c.char).join(''), '1234567')

  const fraction = cellsFor('.50', '.##')
  assert.deepEqual(fraction, [
    { char: '.', wire: 'dot' },
    { char: '5', wire: 'full' },
    { char: '0', wire: 'full' },
  ])

  const combo = cellsFor('7x', '##')
  assert.deepEqual(combo, [
    { char: '7', wire: 'full' },
    { char: 'x', wire: 'full' },
  ])
})

test('准确率文本拆成整数与小数（去掉 %，在 . 处拆开）', () => {
  assert.deepEqual(splitAccuracy('98.50%'), { whole: '98', fraction: '.50' })
  assert.deepEqual(splitAccuracy('100.00%'), { whole: '100', fraction: '.00' })
  assert.deepEqual(splitAccuracy('0.00%'), { whole: '0', fraction: '.00' })
})

test('字形：数字是填充的笔画（8 有 7 段、1 有 2 段）；x、% 是描边；未知字符是空格', () => {
  const subpaths = (d: string): number => (d.match(/M/g) ?? []).length
  assert.equal(subpaths(glyphFor('8').fill), 7)
  assert.equal(subpaths(glyphFor('1').fill), 2)
  assert.equal(glyphFor('x').fill, '')
  assert.notEqual(glyphFor('x').stroke, '')
  assert.notEqual(glyphFor('%').stroke, '')
  assert.deepEqual(glyphFor('?'), { fill: '', stroke: '', width: 16 })
  assert.equal(glyphFor('.').width, 8)
  assert.equal(glyphFor('5').width, 16)
})
