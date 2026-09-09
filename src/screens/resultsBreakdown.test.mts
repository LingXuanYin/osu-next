import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../scoring/hitResult.ts'
import { computeBreakdown, judgementLabel, judgementSlug, judgementColourVar } from './resultsBreakdown.ts'

test('只保留基础判定，按数值从大到小排序（Great 优先于 Ok/Meh/Miss）', () => {
  const counts = new Map<HitResult, number>([
    [HitResult.Great, 8],
    [HitResult.Miss, 1],
    [HitResult.Ok, 1],
    [HitResult.LargeTickHit, 40], // tick，不应出现
    [HitResult.SmallBonus, 3], // bonus，不应出现
  ])
  const rows = computeBreakdown(counts)
  assert.deepEqual(
    rows.map((r) => r.result),
    [HitResult.Great, HitResult.Ok, HitResult.Miss],
  )
})

test('百分比以基础判定次数之和为分母，四舍五入前保留精确浮点', () => {
  const counts = new Map<HitResult, number>([
    [HitResult.Great, 3],
    [HitResult.Miss, 1],
  ])
  const rows = computeBreakdown(counts)
  const great = rows.find((r) => r.result === HitResult.Great)!
  const miss = rows.find((r) => r.result === HitResult.Miss)!
  assert.equal(great.count, 3)
  assert.equal(miss.count, 1)
  assert.ok(Math.abs(great.percentage - 0.75) < 1e-12)
  assert.ok(Math.abs(miss.percentage - 0.25) < 1e-12)
})

test('全 0（尚未判定过任何物件）：不产生 NaN，百分比恒 0', () => {
  const rows = computeBreakdown(new Map())
  assert.deepEqual(rows, [])
})

test('传入 maximumResultCounts：即使实际次数为 0，该档次仍出现且记 0 次/0%', () => {
  const scoreCounts = new Map<HitResult, number>([[HitResult.Great, 4]])
  const maxCounts = new Map<HitResult, number>([
    [HitResult.Great, 4],
    [HitResult.Miss, 4], // 满分模拟里 miss 的 max 计数语义上不适用，但这里只测试"档次是否出现"
  ])
  const rows = computeBreakdown(scoreCounts, maxCounts)
  const miss = rows.find((r) => r.result === HitResult.Miss)
  assert.ok(miss !== undefined)
  assert.equal(miss!.count, 0)
  assert.equal(miss!.percentage, 0)
})

test('judgementLabel/judgementSlug/judgementColourVar：六个基础档次都有明确映射', () => {
  const cases: Array<[HitResult, string, string, string]> = [
    [HitResult.Perfect, 'PERFECT', 'perfect', '--judgement-great'],
    [HitResult.Great, 'GREAT', 'great', '--judgement-great'],
    [HitResult.Good, 'GOOD', 'good', '--judgement-ok'],
    [HitResult.Ok, 'OK', 'ok', '--judgement-ok'],
    [HitResult.Meh, 'MEH', 'meh', '--judgement-meh'],
    [HitResult.Miss, 'MISS', 'miss', '--judgement-miss'],
  ]
  for (const [result, label, slug, colourVar] of cases) {
    assert.equal(judgementLabel(result), label)
    assert.equal(judgementSlug(result), slug)
    assert.equal(judgementColourVar(result), colourVar)
  }
})
