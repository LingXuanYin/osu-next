import { test } from 'node:test'
import assert from 'node:assert/strict'
import { panelBlocks, rightPanelLayout } from './panelBlocks.ts'

const base = { statsUnavailable: false, countsShown: true, hasCircleSize: true } as const

test('osu：判定、刻度条、热力图、连击条都有，热力图占左列', () => {
  const b = panelBlocks({ ...base, mode: 'osu' })
  assert.deepEqual(b, { judgements: true, gauge: true, heatmap: true, catchPositions: false, comboStrip: true, unavailableNote: false })
  assert.equal(rightPanelLayout(b), 'with-heatmap')
})

test('taiko 与 mania：有刻度条，没有热力图与接盘分布，单列', () => {
  for (const mode of ['taiko', 'mania'] as const) {
    const b = panelBlocks({ ...base, mode })
    assert.equal(b.gauge, true)
    assert.equal(b.heatmap, false)
    assert.equal(b.catchPositions, false)
    assert.equal(rightPanelLayout(b), 'single')
  }
})

test('catch：没有刻度条与热力图，只有接盘位置分布（恰好一张图）', () => {
  const b = panelBlocks({ ...base, mode: 'catch' })
  assert.equal(b.gauge, false)
  assert.equal(b.heatmap, false)
  assert.equal(b.catchPositions, true)
  assert.equal(rightPanelLayout(b), 'single')
})

test('osu 没有 CS 时不画热力图（换算不了物件半径）', () => {
  const b = panelBlocks({ ...base, mode: 'osu', hasCircleSize: false })
  assert.equal(b.heatmap, false)
  assert.equal(rightPanelLayout(b), 'single')
})

test('重新模拟不了：靠命中事件的块一律不出，只留一句说明；判定计数看存档', () => {
  const noCounts = panelBlocks({ ...base, mode: 'osu', statsUnavailable: true, countsShown: false })
  assert.deepEqual(noCounts, { judgements: false, gauge: false, heatmap: false, catchPositions: false, comboStrip: false, unavailableNote: true })
  const stored = panelBlocks({ ...base, mode: 'osu', statsUnavailable: true, countsShown: true })
  assert.equal(stored.judgements, true)
  assert.equal(stored.gauge, false)
  assert.equal(stored.unavailableNote, true)
})

test('没有模式时不渲染判定计数', () => {
  assert.equal(panelBlocks({ ...base, mode: undefined }).judgements, false)
})

test('#160: arcade runs have the gauge (timed judgements) but no heatmap and no catch distribution', () => {
  const b = panelBlocks({ ...base, mode: 'trace' })
  assert.equal(b.judgements, true)
  assert.equal(b.gauge, true)
  assert.equal(b.heatmap, false)
  assert.equal(b.catchPositions, false)
})
