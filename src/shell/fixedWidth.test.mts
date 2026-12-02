// 46d 2b：定宽文本的切分规则（`fixedWidth.ts`）。断言的是官方的数，不是实现路径：
//   - 排除表缺省逐项等于 `SpriteText.cs:34` 的 `default_never_fixed_width_characters`（含 U+00A0、U+202F）；
//   - 结算等级字母（`resultsRank.ts` 给出的 `SS`、`XH`、`S`、`A`）每个字母各占一格；
//   - 「111」与「888」切成的格数相同（字宽相等由 CSS 的参考字符量宽保证，这里只保证切分一致）。
// 不可见字符一律用码点构造（`String.fromCharCode`），断言里的期望值与输入同源，不会因为空格被换成别的字符而假绿。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_FIXED_WIDTH_REFERENCE, DEFAULT_NEVER_FIXED_WIDTH, NEVER_FIXED_WIDTH_X_SUFFIX, fixedWidthSegments, reservedSegments, type FixedWidthSegment } from './fixedWidth.ts'

const SPACE = String.fromCharCode(0x20)
const NBSP = String.fromCharCode(0xa0)
const NNBSP = String.fromCharCode(0x202f)

const cell = (ch: string): FixedWidthSegment => ({ kind: 'cell', ch })
const text = (t: string): FixedWidthSegment => ({ kind: 'text', text: t })

test('缺省排除表与 SpriteText.cs:34 逐项一致：. , : 空格 U+00A0 U+202F', () => {
  assert.deepEqual([...DEFAULT_NEVER_FIXED_WIDTH], ['.', ',', ':', SPACE, NBSP, NNBSP])
  assert.equal(DEFAULT_NEVER_FIXED_WIDTH.length, 6)
})

test('缺省参考字符是 0（有意偏离官方 m，SpriteText.cs:542）；x 后缀排除表 = 缺省表 + x', () => {
  assert.equal(DEFAULT_FIXED_WIDTH_REFERENCE, '0')
  assert.notEqual(DEFAULT_FIXED_WIDTH_REFERENCE, 'm')
  assert.deepEqual([...NEVER_FIXED_WIDTH_X_SUFFIX], [...DEFAULT_NEVER_FIXED_WIDTH, 'x'])
})

test('纯数字：每个数字一格，三位数与三位数格数相同（111 与 888）', () => {
  assert.deepEqual(fixedWidthSegments('111'), [cell('1'), cell('1'), cell('1')])
  assert.deepEqual(fixedWidthSegments('888'), [cell('8'), cell('8'), cell('8')])
})

test('千分位逗号保持自然宽：110,743 = 六格 + 一段逗号', () => {
  assert.deepEqual(fixedWidthSegments('110,743'), [cell('1'), cell('1'), cell('0'), text(','), cell('7'), cell('4'), cell('3')])
})

test('小数点与百分号：90.47% 中小数点自然宽，% 按非排除字符成格（官方缺省排除表不含 %）', () => {
  assert.deepEqual(fixedWidthSegments('90.47%'), [cell('9'), cell('0'), text('.'), cell('4'), cell('7'), cell('%')])
})

test('结算等级字母：SS、XH 各两格，S、A 各一格', () => {
  assert.deepEqual(fixedWidthSegments('SS'), [cell('S'), cell('S')])
  assert.deepEqual(fixedWidthSegments('XH'), [cell('X'), cell('H')])
  assert.deepEqual(fixedWidthSegments('S'), [cell('S')])
  assert.deepEqual(fixedWidthSegments('A'), [cell('A')])
})

test('自定义排除表：Legacy 的 x 后缀不成格，合并进自然宽段', () => {
  const legacyExclude = [...DEFAULT_NEVER_FIXED_WIDTH, 'x']
  assert.deepEqual(fixedWidthSegments('12x', legacyExclude), [cell('1'), cell('2'), text('x')])
})

test('相邻的排除字符合并成一段：「1, 2」= 格 1 + 自然宽「, 」+ 格 2', () => {
  assert.deepEqual(fixedWidthSegments(`1,${SPACE}2`), [cell('1'), text(`,${SPACE}`), cell('2')])
})

test('U+00A0 与 U+202F 是排除字符，按自然宽处理', () => {
  assert.deepEqual(fixedWidthSegments(`1${NBSP}2${NNBSP}3`), [cell('1'), text(NBSP), cell('2'), text(NNBSP), cell('3')])
})

test('按码点切分：代理对（U+1D7D8 数学双线数字零）是一格，不会被拆成两格', () => {
  const s = '\u{1D7D8}1'
  assert.deepEqual(fixedWidthSegments(s), [cell('\u{1D7D8}'), cell('1')])
})

test('空串没有段；只有排除字符的串是一段自然宽文本', () => {
  assert.deepEqual(fixedWidthSegments(''), [])
  assert.deepEqual(fixedWidthSegments(`${SPACE},${SPACE}`), [text(`${SPACE},${SPACE}`)])
})

test('拼回全部段得到输入逐字相同（切分不丢字、不加字）', () => {
  const samples = ['110,743', '90.47%', '12x', 'SS', 'XH', `1,${SPACE}2`, 'osu! 1.0', `1${NBSP}2${NNBSP}3`, '\u{1D7D8} x']
  for (const s of samples) {
    const back = fixedWidthSegments(s)
      .map((seg) => (seg.kind === 'cell' ? seg.ch : seg.text))
      .join('')
    assert.equal(back, s)
  }
})

test('reservedSegments（#17 PR-1，滚动数字用）：不足的前导位补成空白格，格数与「终值」相同，文本从右对齐；补的格不带字符', () => {
  assert.deepEqual(reservedSegments('0', '1,000,000'), [
    { kind: 'blankCell' },
    { kind: 'blankText', text: ',' },
    { kind: 'blankCell' },
    { kind: 'blankCell' },
    { kind: 'blankCell' },
    { kind: 'blankText', text: ',' },
    { kind: 'blankCell' },
    { kind: 'blankCell' },
    cell('0'),
  ])
  assert.deepEqual(reservedSegments('12,345', '1,000,000').slice(0, 3), [{ kind: 'blankCell' }, { kind: 'blankText', text: ',' }, { kind: 'blankCell' }])
  // 长度相同或更长：不补
  assert.deepEqual(reservedSegments('1,000,000', '1,000,000'), fixedWidthSegments('1,000,000'))
  assert.deepEqual(reservedSegments('12', '5'), fixedWidthSegments('12'))
  // 没有终值：原样
  assert.deepEqual(reservedSegments('12'), fixedWidthSegments('12'))
  // 准确率：小数点算自然宽的文本段
  const acc = reservedSegments('5.00%', '100.00%')
  assert.equal(acc.length, fixedWidthSegments('100.00%').length)
  assert.deepEqual(acc.slice(0, 2), [{ kind: 'blankCell' }, { kind: 'blankCell' }])
})
