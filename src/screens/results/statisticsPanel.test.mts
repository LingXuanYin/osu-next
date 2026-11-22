// 303：结算页统计面板的动效数值。出处见 `statisticsPanel.ts`。几何（内距、项目间距、标题与下划线）由 `tests/303-results-statistics.spec.ts` 的等值断言守着，这里不重复。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { outElasticQuarter, outQuint } from '../../design/officialEasing.ts'
import {
  BACKGROUND_DIM_ALPHA,
  BACKGROUND_DIM_CLOSE_MS,
  BACKGROUND_DIM_OPEN_MS,
  CARD_COLLAPSE_MS,
  CARD_EASE_CSS,
  CARD_EXPAND_MS,
  FADE_EASE_CSS,
  PANEL_FADE_IN_MS,
  PANEL_FADE_OUT_MS,
} from './statisticsPanel.ts'

test('时长：面板淡入 350、淡出 250；卡展开 400、收起 250；背景压暗 400、恢复 250', () => {
  assert.equal(PANEL_FADE_IN_MS, 350)
  assert.equal(PANEL_FADE_OUT_MS, 250)
  assert.equal(CARD_EXPAND_MS, 400)
  assert.equal(CARD_COLLAPSE_MS, 250)
  assert.equal(BACKGROUND_DIM_OPEN_MS, 400)
  assert.equal(BACKGROUND_DIM_CLOSE_MS, 250)
})

test('背景：压暗的终值是 0.2（Gray 0.5 → 0.4，即黑色遮罩 0.2）', () => {
  assert.equal(BACKGROUND_DIM_ALPHA, 0.2)
})

test('缓动：卡用 OutElasticQuarter，面板与压暗用 OutQuint，都是 40 段的 linear()；t = 0.5 的取样点对得上官方公式', () => {
  const samples = (css: string): number[] => {
    assert.ok(css.startsWith('linear(') && css.endsWith(', 1)'), `不是 linear() 写法：${css}`)
    const values = css.slice('linear('.length, -1).split(', ').map(Number)
    assert.equal(values.length, 41, '40 段 = 41 个取样点')
    return values
  }
  // 下标 20 是 t = 0.5 的取样点（`linearEasingCss` 按段均分，首尾固定 0 与 1）。
  assert.ok(Math.abs(samples(CARD_EASE_CSS)[20]! - outElasticQuarter(0.5)) < 1e-3, `卡 t=0.5 应为 OutElasticQuarter(0.5) = ${outElasticQuarter(0.5)}`)
  assert.ok(Math.abs(samples(FADE_EASE_CSS)[20]! - outQuint(0.5)) < 1e-3, `面板 t=0.5 应为 OutQuint(0.5) = ${outQuint(0.5)}`)
  assert.ok(Math.abs(outQuint(0.5) - 0.96875) < 1e-9, 'OutQuint(0.5) 的参照值')
})
