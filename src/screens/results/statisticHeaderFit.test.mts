// 17q（Refs #17，方案 1.6）：统计网格的判定标题小牌放得下长名字（`SPINNER BONUS`）。
// 官方标题 12 号、不截断，靠 Torus 够窄放得下（`StatisticDisplay.cs:60-65`）；本仓不能用 Torus，字形更宽，
// 所以收紧字距，仍放不下就按比例缩小字号，最小 10 号（有意偏离，见 `statisticHeaderFit.ts`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fitHeaderFontUnits, refineHeaderFontUnits, HEADER_BASE_UNITS, HEADER_LETTER_SPACING_EM, HEADER_MIN_UNITS } from './statisticHeaderFit.ts'

test('常量：基础 12、最小 10、字距 -0.02em', () => {
  assert.equal(HEADER_BASE_UNITS, 12)
  assert.equal(HEADER_MIN_UNITS, 10)
  assert.equal(HEADER_LETTER_SPACING_EM, -0.02)
})

test('放得下就保持 12：不为短名字动字号', () => {
  assert.equal(fitHeaderFontUnits({ measuredWidth: 50, measuredUnits: 12, availableWidth: 80 }), 12)
  assert.equal(fitHeaderFontUnits({ measuredWidth: 80, measuredUnits: 12, availableWidth: 80 }), 12, '刚好等宽不缩')
})

test('SPINNER BONUS：84 放进 80，按比例缩到 12 × 80 / 84', () => {
  const units = fitHeaderFontUnits({ measuredWidth: 84, measuredUnits: 12, availableWidth: 80 })
  assert.ok(Math.abs(units - (12 * 80) / 84) < 1e-9, `实际 ${units}`)
  assert.ok(units < 12 && units > 10)
  // 缩完以后文字宽 = 84 × units / 12，正好贴满 80，不再溢出。
  assert.ok((84 * units) / 12 <= 80 + 1e-9)
})

test('再长也不低于 10：到了下限就停，不截断（宽度由调用方让它溢出可见，不换行）', () => {
  assert.equal(fitHeaderFontUnits({ measuredWidth: 200, measuredUnits: 12, availableWidth: 80 }), HEADER_MIN_UNITS)
  assert.equal(fitHeaderFontUnits({ measuredWidth: 96, measuredUnits: 12, availableWidth: 80 }), HEADER_MIN_UNITS, '96/80 = 1.2 正好是 12/10')
})

test('量宽发生在缩过的字号上：先折回 12 号的宽度再算，重复量不抖动', () => {
  // 第一次在 12 号量得 84；缩到 11.4286 后再量，宽度按比例是 80。折回 12 号仍是 84，结果不变。
  const first = fitHeaderFontUnits({ measuredWidth: 84, measuredUnits: 12, availableWidth: 80 })
  const second = fitHeaderFontUnits({ measuredWidth: 80, measuredUnits: first, availableWidth: 80 })
  assert.ok(Math.abs(first - second) < 1e-9, `${first} vs ${second}`)
  // 小牌变宽（窗口放大、格子变宽）后能回到 12。
  assert.equal(fitHeaderFontUnits({ measuredWidth: 80, measuredUnits: first, availableWidth: 100 }), 12)
})

test('量不到宽度（隐藏、未排版、非有限数）就保持 12，不产生 NaN 或 0', () => {
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(fitHeaderFontUnits({ measuredWidth: bad, measuredUnits: 12, availableWidth: 80 }), 12, `measuredWidth ${bad}`)
    assert.equal(fitHeaderFontUnits({ measuredWidth: 84, measuredUnits: 12, availableWidth: bad }), 12, `availableWidth ${bad}`)
  }
  assert.equal(fitHeaderFontUnits({ measuredWidth: 84, measuredUnits: 0, availableWidth: 80 }), 12)
})

test('复核：装上字号后实测宽仍超出可用宽就再收一点；放得下、已到下限、读数坏了都原样返回；只往小收', () => {
  // 线性折算给出 11.43 号，但实测宽度因为字形前进宽取整比折算的宽 2 px（Linux 无亚像素排版的情形）
  const refined = refineHeaderFontUnits({ units: 11.43, measuredWidth: 82, availableWidth: 80 })
  assert.ok(refined < 11.43 && refined > 11.43 * (80 / 82) * 0.99, `读到 ${refined}`)
  assert.equal(refineHeaderFontUnits({ units: 11.43, measuredWidth: 80, availableWidth: 80 }), 11.43, '刚好放下不动')
  assert.equal(refineHeaderFontUnits({ units: 11.43, measuredWidth: 70, availableWidth: 80 }), 11.43, '有富余也不放大（只往小收，不来回抖）')
  assert.equal(refineHeaderFontUnits({ units: HEADER_MIN_UNITS, measuredWidth: 90, availableWidth: 80 }), HEADER_MIN_UNITS, '到下限不再收')
  assert.equal(refineHeaderFontUnits({ units: 11, measuredWidth: 0, availableWidth: 80 }), 11)
  assert.equal(refineHeaderFontUnits({ units: 11, measuredWidth: Number.NaN, availableWidth: 80 }), 11)
  // 再收一轮的结果比折算更小一点，下一次读数落进容差
  assert.ok(refineHeaderFontUnits({ units: 10.2, measuredWidth: 100, availableWidth: 80 }) >= HEADER_MIN_UNITS)
})
