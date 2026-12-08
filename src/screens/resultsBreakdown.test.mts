import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../scoring/hitResult.ts'
import {
  judgementColourVar,
  judgementLabel,
  judgementSlug,
  statisticColourVar,
  statisticLabel,
  statisticsForDisplay,
} from './resultsBreakdown.ts'

type Counts = Map<HitResult, number>

/** 把一行压成可读的元组，便于整行比较：[判定, 计数, 满数, 显示名]。 */
function rowsOf(mode: Parameters<typeof statisticsForDisplay>[0], counts: Counts, max: Counts) {
  return statisticsForDisplay(mode, counts, max).map((r) => [r.result, r.count, r.maxCount, r.displayName])
}

test('osu：按官方 Order 排列；滑条 tick / 滑条尾 / 转盘奖励分在满数大于 0 时以「x / 满数」出现（slider tick、slider end、spinner spin）', () => {
  const counts: Counts = new Map<HitResult, number>([
    [HitResult.Great, 80],
    [HitResult.Ok, 2],
    [HitResult.Meh, 1],
    [HitResult.Miss, 1],
    [HitResult.LargeTickHit, 30],
    [HitResult.SliderTailHit, 10],
    [HitResult.SmallBonus, 4],
  ])
  const max: Counts = new Map<HitResult, number>([
    [HitResult.LargeTickHit, 32],
    [HitResult.SliderTailHit, 10],
    [HitResult.SmallBonus, 4],
    [HitResult.LargeBonus, 0], // 满数为 0：不出现
  ])
  assert.deepEqual(rowsOf('osu', counts, max), [
    [HitResult.Great, 80, null, 'Great'],
    [HitResult.Ok, 2, null, 'OK'],
    [HitResult.Meh, 1, null, 'Meh'],
    [HitResult.Miss, 1, null, 'Miss'],
    [HitResult.LargeTickHit, 30, 32, 'slider tick'],
    [HitResult.SliderTailHit, 10, 10, 'slider end'],
    [HitResult.SmallBonus, 4, 4, 'spinner spin'],
  ])
})

test('osu：Perfect、Good 不属于 osu 的判定，不出现；Miss 恒在（即使计数与满数都是空的）', () => {
  assert.deepEqual(rowsOf('osu', new Map(), new Map()), [
    [HitResult.Great, 0, null, 'Great'],
    [HitResult.Ok, 0, null, 'OK'],
    [HitResult.Meh, 0, null, 'Meh'],
    [HitResult.Miss, 0, null, 'Miss'],
  ])
})

test('taiko：Great/Ok/Miss 为基础判定；drum tick 在满数大于 0 时出现，满数为 0 的 bonus 不出现', () => {
  const counts: Counts = new Map<HitResult, number>([
    [HitResult.Great, 50],
    [HitResult.Ok, 5],
    [HitResult.Miss, 2],
    [HitResult.SmallBonus, 9],
  ])
  const max: Counts = new Map<HitResult, number>([
    [HitResult.SmallBonus, 12],
    [HitResult.LargeBonus, 0],
  ])
  assert.deepEqual(rowsOf('taiko', counts, max), [
    [HitResult.Great, 50, null, 'Great'],
    [HitResult.Ok, 5, null, 'OK'],
    [HitResult.Miss, 2, null, 'Miss'],
    [HitResult.SmallBonus, 9, 12, 'drum tick'],
  ])
})

test('catch：Large droplet / Small droplet / Banana 的显示名来自 CatchRuleset 的覆写，没有 Ok、Meh、Good', () => {
  const counts: Counts = new Map<HitResult, number>([
    [HitResult.Great, 20],
    [HitResult.Miss, 1],
    [HitResult.LargeTickHit, 4],
    [HitResult.SmallTickHit, 0],
  ])
  const max: Counts = new Map<HitResult, number>([
    [HitResult.LargeTickHit, 6],
    [HitResult.SmallTickHit, 8],
    [HitResult.LargeBonus, 2],
  ])
  assert.deepEqual(rowsOf('catch', counts, max), [
    [HitResult.Great, 20, null, 'Great'],
    [HitResult.Miss, 1, null, 'Miss'],
    [HitResult.LargeTickHit, 4, 6, 'Large droplet'],
    [HitResult.SmallTickHit, 0, 8, 'Small droplet'],
    [HitResult.LargeBonus, 0, 2, 'Banana'],
  ])
})

test('mania：Perfect/Great/Good/Ok/Meh/Miss 六档全部是基础判定（无满数）；ComboBreak 与 IgnoreHit 不进明细', () => {
  const counts: Counts = new Map<HitResult, number>([
    [HitResult.Perfect, 10],
    [HitResult.Great, 5],
    [HitResult.Good, 3],
    [HitResult.Ok, 1],
    [HitResult.Miss, 2],
    [HitResult.ComboBreak, 4],
    [HitResult.IgnoreHit, 1],
  ])
  assert.deepEqual(rowsOf('mania', counts, new Map()), [
    [HitResult.Perfect, 10, null, 'Perfect'],
    [HitResult.Great, 5, null, 'Great'],
    [HitResult.Good, 3, null, 'Good'],
    [HitResult.Ok, 1, null, 'OK'],
    [HitResult.Meh, 0, null, 'Meh'],
    [HitResult.Miss, 2, null, 'Miss'],
  ])
})

test('tick miss 永不单独成行：它在对应 tick 行的「x / 满数」里以缺口体现', () => {
  const counts: Counts = new Map<HitResult, number>([
    [HitResult.Great, 3],
    [HitResult.LargeTickHit, 2],
    [HitResult.LargeTickMiss, 3],
  ])
  const max: Counts = new Map<HitResult, number>([[HitResult.LargeTickHit, 5]])
  const rows = statisticsForDisplay('osu', counts, max)
  assert.ok(!rows.some((r) => r.result === HitResult.LargeTickMiss))
  const tick = rows.find((r) => r.result === HitResult.LargeTickHit)
  assert.ok(tick !== undefined)
  assert.equal(tick.count, 2, '计数')
  assert.equal(tick.maxCount, 5, '满数（网格里显示为「 / 5」）')
})

test('statisticLabel / statisticColourVar：基础判定沿用短标签与判定色；滑条等用官方显示名，颜色照 ForHitResult 落在 great 档', () => {
  const rows = statisticsForDisplay(
    'osu',
    new Map<HitResult, number>([[HitResult.Great, 1]]),
    new Map<HitResult, number>([[HitResult.SliderTailHit, 1]]),
  )
  const great = rows.find((r) => r.result === HitResult.Great)!
  const tail = rows.find((r) => r.result === HitResult.SliderTailHit)!
  assert.equal(statisticLabel(great), 'GREAT')
  assert.equal(statisticColourVar(HitResult.Great), '--judgement-great')
  assert.equal(statisticLabel(tail), 'slider end')
  assert.equal(statisticColourVar(HitResult.SliderTailHit), '--judgement-great')
})

test('statisticColourVar：tick 与滑条尾同 Great 档，bonus 同 Perfect 档（官方 OsuColour.ForHitResult：tick、尾落在 Blue 那一支，bonus 落在 default = BlueLight；令牌六档分开后 Perfect 有自己的 --judgement-perfect）', () => {
  for (const result of [HitResult.SmallTickHit, HitResult.LargeTickHit, HitResult.SliderTailHit]) {
    assert.equal(statisticColourVar(result), statisticColourVar(HitResult.Great), `HitResult ${result} 同 Great`)
    assert.equal(statisticColourVar(result), '--judgement-great', `HitResult ${result}`)
  }
  for (const result of [HitResult.SmallBonus, HitResult.LargeBonus]) {
    assert.equal(statisticColourVar(result), statisticColourVar(HitResult.Perfect), `HitResult ${result} 同 Perfect`)
    assert.equal(statisticColourVar(result), '--judgement-perfect', `HitResult ${result}`)
  }
})

test('judgementLabel/judgementSlug/judgementColourVar：六个基础档次都有明确映射，展示的非基础判定也都有唯一的片段名', () => {
  const cases: Array<[HitResult, string, string, string]> = [
    [HitResult.Perfect, 'PERFECT', 'perfect', '--judgement-perfect'],
    [HitResult.Great, 'GREAT', 'great', '--judgement-great'],
    [HitResult.Good, 'GOOD', 'good', '--judgement-good'],
    [HitResult.Ok, 'OK', 'ok', '--judgement-ok'],
    [HitResult.Meh, 'MEH', 'meh', '--judgement-meh'],
    [HitResult.Miss, 'MISS', 'miss', '--judgement-miss'],
  ]
  for (const [result, label, slug, colourVar] of cases) {
    assert.equal(judgementLabel(result), label)
    assert.equal(judgementSlug(result), slug)
    assert.equal(judgementColourVar(result), colourVar)
  }
  const slugs = [
    HitResult.LargeTickHit,
    HitResult.SmallTickHit,
    HitResult.SliderTailHit,
    HitResult.LargeBonus,
    HitResult.SmallBonus,
  ].map((r) => judgementSlug(r))
  assert.equal(new Set(slugs).size, slugs.length)
  assert.ok(slugs.every((s) => /^[a-z-]+$/.test(s)))
})

test('#160: arcade rows are the mode-defined kinds in display order, Miss always shown', async () => {
  const { arcadeStatisticsForDisplay } = await import('./resultsBreakdown.ts')
  const rows = arcadeStatisticsForDisplay([HitResult.Miss, HitResult.Great, HitResult.Ok], new Map([[HitResult.Great, 7], [HitResult.Ok, 1]]), new Map())
  assert.deepEqual(rows.map((r) => [r.result, r.count, r.maxCount]), [[HitResult.Great, 7, null], [HitResult.Ok, 1, null], [HitResult.Miss, 0, null]])
  const noMiss = arcadeStatisticsForDisplay([HitResult.Great], new Map(), new Map())
  assert.deepEqual(noMiss.map((r) => r.result), [HitResult.Great, HitResult.Miss])
})
