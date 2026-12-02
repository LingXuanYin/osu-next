import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import { formatAbsoluteDateTime } from '../../scores/scoreTimeLabel.ts'
import { statisticsForDisplay } from '../resultsBreakdown.ts'
import {
  PERFECT_MARK_AT,
  comboMaxCount,
  isAccuracyPerfect,
  isComboPerfect,
  maxAchievableCombo,
  maxCountLabel,
  perfectMarkOpacityAt,
  playedOnLabel,
  splitBasicRows,
  splitStatisticRows,
} from './statisticGrid.ts'

const labels = (rows: readonly { result: number }[]): number[] => rows.map((r) => r.result)

test('分行（osu）：不高于 Perfect 的进第二行，高于的进第三行；行内保持官方 GetStatisticsForDisplay 的顺序', () => {
  const counts = new Map<HitResult, number>([
    [HitResult.Great, 10],
    [HitResult.Ok, 2],
    [HitResult.Meh, 1],
    [HitResult.Miss, 3],
    [HitResult.LargeTickHit, 4],
    [HitResult.SmallTickHit, 5],
    [HitResult.SliderTailHit, 2],
    [HitResult.LargeBonus, 1],
    [HitResult.SmallBonus, 6],
  ])
  const maximum = new Map<HitResult, number>([
    [HitResult.LargeTickHit, 5],
    [HitResult.SmallTickHit, 9],
    [HitResult.SliderTailHit, 2],
    [HitResult.LargeBonus, 1],
    [HitResult.SmallBonus, 8],
  ])
  const { second, third } = splitStatisticRows(statisticsForDisplay('osu', counts, maximum))
  assert.deepEqual(labels(second), [HitResult.Great, HitResult.Ok, HitResult.Meh, HitResult.Miss])
  assert.deepEqual(labels(third), [HitResult.LargeTickHit, HitResult.SmallTickHit, HitResult.SliderTailHit, HitResult.LargeBonus, HitResult.SmallBonus])
})

test('分行（taiko）：第二行 Great、Ok、Miss，第三行只有两种 bonus', () => {
  const counts = new Map<HitResult, number>([
    [HitResult.Great, 20],
    [HitResult.Ok, 1],
    [HitResult.Miss, 2],
    [HitResult.SmallBonus, 4],
    [HitResult.LargeBonus, 1],
  ])
  const maximum = new Map<HitResult, number>([
    [HitResult.SmallBonus, 4],
    [HitResult.LargeBonus, 1],
  ])
  const { second, third } = splitStatisticRows(statisticsForDisplay('taiko', counts, maximum))
  assert.deepEqual(labels(second), [HitResult.Great, HitResult.Ok, HitResult.Miss])
  assert.deepEqual(labels(third), [HitResult.LargeBonus, HitResult.SmallBonus])
})

test('分行（catch）：第二行 Great、Miss，第三行是大小果实与接住的香蕉（满数大于 0 才有）', () => {
  const counts = new Map<HitResult, number>([
    [HitResult.Great, 30],
    [HitResult.Miss, 1],
    [HitResult.LargeTickHit, 4],
    [HitResult.SmallTickHit, 12],
    [HitResult.LargeBonus, 2],
  ])
  const maximum = new Map<HitResult, number>([
    [HitResult.LargeTickHit, 4],
    [HitResult.SmallTickHit, 12],
    [HitResult.LargeBonus, 2],
  ])
  const { second, third } = splitStatisticRows(statisticsForDisplay('catch', counts, maximum))
  assert.deepEqual(labels(second), [HitResult.Great, HitResult.Miss])
  assert.deepEqual(labels(third), [HitResult.LargeTickHit, HitResult.SmallTickHit, HitResult.LargeBonus])
})

test('分行（mania）：Perfect 也在第二行（它本身不高于 Perfect），第三行为空', () => {
  const counts = new Map<HitResult, number>([
    [HitResult.Perfect, 50],
    [HitResult.Great, 10],
    [HitResult.Good, 3],
    [HitResult.Ok, 1],
    [HitResult.Meh, 0],
    [HitResult.Miss, 2],
  ])
  const { second, third } = splitStatisticRows(statisticsForDisplay('mania', counts, new Map()))
  assert.deepEqual(labels(second), [HitResult.Perfect, HitResult.Great, HitResult.Good, HitResult.Ok, HitResult.Meh, HitResult.Miss])
  assert.deepEqual(third, [])
})

test('分行：分界看底层数值而不是 [Order]——Miss（Order 5）在第二行，LargeTickHit（Order 6）在第三行', () => {
  assert.ok(HitResult.Miss <= HitResult.Perfect)
  assert.ok(HitResult.LargeTickHit > HitResult.Perfect)
  const rows = [
    { result: HitResult.Miss, count: 0, maxCount: null, displayName: '' },
    { result: HitResult.LargeTickHit, count: 0, maxCount: 1, displayName: '' },
  ]
  const { second, third } = splitStatisticRows(rows)
  assert.deepEqual(labels(second), [HitResult.Miss])
  assert.deepEqual(labels(third), [HitResult.LargeTickHit])
})

test('最大可达连击：只累加 AffectsCombo 的判定（官方 GetMaximumAchievableCombo）', () => {
  const maximum = new Map<HitResult, number>([
    [HitResult.Great, 4],
    [HitResult.LargeTickHit, 2],
    [HitResult.SliderTailHit, 1],
    [HitResult.SmallTickHit, 9], // 小 tick 不影响连击（官方 AffectsCombo 的列表里没有它）
    [HitResult.LargeBonus, 5], // bonus 不影响连击
  ])
  assert.equal(maxAchievableCombo(maximum), 7)
})

test('满数文本：斜杠后面不留空格（官方 CounterStatistic.cs:64 的 /{maxCount}）；没有满数时缺省', () => {
  assert.equal(maxCountLabel(1), '/1')
  assert.equal(maxCountLabel(12), '/12')
  assert.equal(maxCountLabel(null), undefined)
  assert.equal(maxCountLabel(undefined), undefined)
})

test('最大连击的满数：等于可达连击并拼成「/N」；可达连击为 0 时返回 0、不是空（官方 CounterStatistic 只在满数为空时才省略，ExpandedPanelMiddleContent.cs:77 传的是整数）', () => {
  const maximum = new Map<HitResult, number>([
    [HitResult.Great, 4],
    [HitResult.SliderTailHit, 1],
    [HitResult.LargeBonus, 3], // bonus 不影响连击
  ])
  assert.equal(comboMaxCount(maximum), 5)
  assert.equal(maxCountLabel(comboMaxCount(maximum)), '/5')
  assert.equal(comboMaxCount(new Map<HitResult, number>()), 0)
  assert.equal(comboMaxCount(new Map<HitResult, number>([[HitResult.SmallBonus, 9]])), 0)
  assert.equal(maxCountLabel(comboMaxCount(new Map<HitResult, number>())), '/0', '可达连击为 0 时满数一栏照样显示「/0」')
})

test('PERFECT：最大连击等于可达连击时为真，不等于（漏掉一个）时为假', () => {
  const maximum = new Map<HitResult, number>([
    [HitResult.Great, 4],
    [HitResult.LargeTickHit, 2],
    [HitResult.SliderTailHit, 1],
    [HitResult.SmallBonus, 3],
  ])
  assert.equal(isComboPerfect(7, maximum), true)
  assert.equal(isComboPerfect(6, maximum), false, '漏掉一个判定，连击少 1，不算 PERFECT')
  assert.equal(isComboPerfect(8, maximum), false)
})

test('PERFECT：出现条件只有 combo == maxCombo（官方 ComboStatistic.cs:33），可达连击为 0、最大连击也为 0 时同样为真', () => {
  assert.equal(isComboPerfect(0, new Map()), true)
  assert.equal(isComboPerfect(0, new Map<HitResult, number>([[HitResult.LargeBonus, 1]])), true, '只有 bonus（例如只有一个摇铃的 taiko 局）：可达连击 0，最大连击 0')
  assert.equal(isComboPerfect(1, new Map()), false)
})

test('PERFECT 的时刻：连击项开始淡入（650 ms）之后 1500 ms，再 50 ms 淡入（官方 ComboStatistic.cs:42-43）', () => {
  assert.equal(PERFECT_MARK_AT, 2150)
  assert.equal(perfectMarkOpacityAt(2149, true), 0)
  assert.equal(perfectMarkOpacityAt(2150, true), 0)
  assert.equal(perfectMarkOpacityAt(2175, true), 0.5)
  assert.equal(perfectMarkOpacityAt(2200, true), 1)
  assert.equal(perfectMarkOpacityAt(Number.POSITIVE_INFINITY, true), 1, '不播时间线时直接是终态')
})

test('PERFECT 不成立时任何时刻都不显示', () => {
  assert.equal(perfectMarkOpacityAt(Number.POSITIVE_INFINITY, false), 0)
  assert.equal(perfectMarkOpacityAt(5000, false), 0)
})

test('游玩日期：没有 playedAt（缺省、0、非有限数）时不显示', () => {
  assert.equal(playedOnLabel(undefined), null)
  assert.equal(playedOnLabel(0), null)
  assert.equal(playedOnLabel(Number.NaN), null)
  assert.equal(playedOnLabel(Number.POSITIVE_INFINITY), null)
})

test('游玩日期：有 playedAt 时是「游玩于」接 formatAbsoluteDateTime（同一个格式，不另写一份）', () => {
  const at = Date.UTC(2026, 9, 28, 12, 34, 0)
  const label = playedOnLabel(at)
  assert.equal(label, `游玩于 ${formatAbsoluteDateTime(at)}`)
  assert.match(label ?? '', /游玩于 \d{4}年\d{1,2}月\d{1,2}日 \d{2}:\d{2}$/)
})

test('游玩日期：「24 小时制」开关为假时是 12 小时制（33 段 A，官方 `PlayedOnText.cs:50`）', () => {
  const at = new Date(2026, 9, 28, 15, 4, 0).getTime()
  assert.equal(playedOnLabel(at, true), '游玩于 2026年10月28日 15:04')
  assert.equal(playedOnLabel(at, false), '游玩于 2026年10月28日 下午3:04')
})

test('分行：空输入得到两个空行', () => {
  const { second, third } = splitStatisticRows([])
  assert.deepEqual(second, [])
  assert.deepEqual(third, [])
})

// ---- #17 PR-2：Argon V2 统计格的分行与 PERFECT 边（`ArgonScoreStatisticsGrid.cs`，`latest-20261126`） ----

test('V2 分行：基础判定不超过 4 个时一行放完；超过 4 个时前一半（向下取整）一行、其余一行（`:157-176`）', () => {
  const rows = (n: number): { result: number }[] => Array.from({ length: n }, (_, i) => ({ result: i }))
  assert.deepEqual(splitBasicRows(rows(4)).map((r) => r.length), [4, 0])
  assert.deepEqual(splitBasicRows(rows(3)).map((r) => r.length), [3, 0])
  assert.deepEqual(splitBasicRows(rows(6)).map((r) => r.length), [3, 3])
  assert.deepEqual(splitBasicRows(rows(5)).map((r) => r.length), [2, 3])
  assert.deepEqual(splitBasicRows(rows(6))[1].map((r) => r.result), [3, 4, 5])
})

test('PERFECT 边：准确率恰好 100% 才有（`:145`）；连击格沿用 isComboPerfect（`:148`）', () => {
  assert.equal(isAccuracyPerfect(1), true)
  assert.equal(isAccuracyPerfect(0.99999), false)
  assert.equal(isAccuracyPerfect(Number.NaN), false)
})
