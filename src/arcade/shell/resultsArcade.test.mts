import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gaugeLabelText, gaugeWindowText } from './resultsArcade.ts'

test('#160: the timing gauge names the window after the arcade Great judgement; official modes keep the official text', () => {
  assert.equal(gaugeWindowText('trace', 50), 'Great 判定窗 ±50ms')
  assert.equal(gaugeWindowText('dash', 42), 'Great 判定窗 ±42ms')
  for (const mode of ['osu', 'taiko', 'catch', 'mania', undefined] as const) assert.equal(gaugeWindowText(mode, 50), '300 判定窗 ±50ms')
  assert.equal(gaugeLabelText('trace', { ur: '0.00', mean: '0.0ms', window: 50 }), '命中时序：UR 0.00，平均 0.0ms，Great 判定窗 ±50ms')
  assert.equal(gaugeLabelText('osu', { ur: '0.00', mean: '0.0ms', window: 50 }), '命中时序：UR 0.00，平均 0.0ms，300 判定窗 ±50ms')
})
