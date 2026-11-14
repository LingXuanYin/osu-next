// 48o（所有者 2026-11-14 裁定 C）：成绩记录照官方 `ScoreInfo.Statistics` / `MaximumStatistics` 存每种判定结果的计数。
// 这里测的是存与读的往返：判定结果以名字（`Great`、`Ok`…，同官方存库的 JSON 键）为键，读回来的是 `Map<HitResult, number>`；
// 旧记录没有这个字段（返回 `null`）、字段里混进了不认识的键或坏值（忽略，不抛）。期望值手写。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../scoring/hitResult.ts'
import { storedStatisticsOf, toStoredStatistics } from './storedStatistics.ts'

test('toStoredStatistics：判定结果换成名字作键，计数原样', () => {
  const stored = toStoredStatistics(
    new Map([
      [HitResult.Great, 5],
      [HitResult.Ok, 1],
      [HitResult.Miss, 2],
      [HitResult.LargeTickHit, 3],
      [HitResult.SliderTailHit, 1],
    ]),
  )
  assert.deepEqual(stored, { Great: 5, Ok: 1, Miss: 2, LargeTickHit: 3, SliderTailHit: 1 })
})

test('toStoredStatistics：空表 → 空对象；None 不存（尚未判定，不是一种判定结果）', () => {
  assert.deepEqual(toStoredStatistics(new Map()), {})
  assert.deepEqual(toStoredStatistics(new Map([[HitResult.None, 4]])), {})
})

test('storedStatisticsOf：旧形状的记录（没有这两个字段）→ null', () => {
  assert.equal(storedStatisticsOf({}), null)
  assert.equal(storedStatisticsOf({ maximumStatistics: { Great: 3 } }), null, '只有满数没有实际计数也算没有')
})

test('storedStatisticsOf：存下的两份读回 Map，名字换回判定结果', () => {
  const read = storedStatisticsOf({ statistics: { Great: 5, Ok: 1, Miss: 2 }, maximumStatistics: { Great: 8 } })
  assert.ok(read)
  assert.deepEqual([...read.scoreResultCounts], [[HitResult.Great, 5], [HitResult.Ok, 1], [HitResult.Miss, 2]])
  assert.deepEqual([...read.maximumResultCounts], [[HitResult.Great, 8]])
})

test('storedStatisticsOf：只有实际计数、没有满数：满数是空表（不是 null）', () => {
  const read = storedStatisticsOf({ statistics: { Great: 5 } })
  assert.ok(read)
  assert.equal(read.scoreResultCounts.get(HitResult.Great), 5)
  assert.equal(read.maximumResultCounts.size, 0)
})

test('storedStatisticsOf：存档是外部数据——不认识的键、非整数、负数、非数值一律忽略，不抛', () => {
  const read = storedStatisticsOf({
    statistics: { Great: 5, Bogus: 9, Ok: -1, Meh: 1.5, Good: Number.NaN, Perfect: '3' as unknown as number, None: 2 },
  })
  assert.ok(read)
  assert.deepEqual([...read.scoreResultCounts], [[HitResult.Great, 5]])
})

test('storedStatisticsOf：字段不是对象（数组、字符串）→ 当作没有', () => {
  assert.equal(storedStatisticsOf({ statistics: [1, 2] as unknown as Record<string, number> }), null)
  assert.equal(storedStatisticsOf({ statistics: 'x' as unknown as Record<string, number> }), null)
})
