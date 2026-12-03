import assert from 'node:assert/strict'
import test from 'node:test'
import { t } from '../../i18n/index.ts'
import { ResultsStrings } from '../../i18n/strings/results.ts'
import { comboSummary } from './comboSummary.ts'

const base = { hasEvents: true, missCount: 0, breakCount: 0, missTimes: [], failTimeMs: null } as const

test('没有命中事件（存档成绩没有回放）：不给摘要，哪怕 miss 数是 0（不能说「全程无断连」）', () => {
  assert.equal(comboSummary({ ...base, hasEvents: false }), null)
  assert.equal(comboSummary({ ...base, hasEvents: false, missCount: 3 }), null)
})

test('有命中事件：没断连是 clean，有 miss 或失败是 breaks', () => {
  assert.deepEqual(comboSummary(base), { text: t(ResultsStrings.comboNoBreaks), kind: 'clean' })
  assert.equal(comboSummary({ ...base, missCount: 2, missTimes: [61_000, 90_000] })?.kind, 'breaks')
  assert.ok(comboSummary({ ...base, missCount: 2, missTimes: [61_000, 90_000] })?.text.includes('1:01, 1:30'))
  assert.equal(comboSummary({ ...base, failTimeMs: 5000 })?.kind, 'breaks')
})
