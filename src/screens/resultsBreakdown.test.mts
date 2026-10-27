import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../scoring/hitResult.ts'
import { parseBeatmap } from '../beatmap/parser.ts'
import { ManiaRuleset } from '../modes/mania/ManiaRuleset.ts'
import { SECOND_HIT_WINDOW_MS } from '../modes/taiko/hitWindows.ts'
import { TaikoRuleset } from '../modes/taiko/TaikoRuleset.ts'
import {
  formatStatisticCount,
  judgementColourVar,
  judgementLabel,
  judgementProgress,
  judgementSlug,
  statisticColourVar,
  statisticLabel,
  statisticsForDisplay,
  statisticsTotal,
} from './resultsBreakdown.ts'

type Counts = Map<HitResult, number>

/** 把一行压成可读的元组，便于整行比较：[判定, 计数, 满数, 显示名]。 */
function rowsOf(mode: Parameters<typeof statisticsForDisplay>[0], counts: Counts, max: Counts) {
  return statisticsForDisplay(mode, counts, max).map((r) => [r.result, r.count, r.maxCount, r.displayName])
}

/**
 * 不进任何显示行的判定之和（裁定 12）：计数里有、但没有出现在明细行里的类别，计数加起来。从计数求，不写死；
 * 20e 给 mania 加了 IgnoreHit、IgnoreMiss 之后，它们也被这里算进去。
 */
function hiddenJudgementCount(counts: ReadonlyMap<HitResult, number>, rows: ReturnType<typeof statisticsForDisplay>): number {
  const shown = new Set(rows.map((r) => r.result))
  let hidden = 0
  for (const [result, n] of counts) if (!shown.has(result)) hidden += n
  return hidden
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
  assert.equal(formatStatisticCount(tick), '2 / 5')
})

test('合计 = 各行计数之和；带满数的行只计 count，不计 maxCount', () => {
  const rows = statisticsForDisplay(
    'osu',
    new Map<HitResult, number>([
      [HitResult.Great, 4],
      [HitResult.SliderTailHit, 1],
    ]),
    new Map<HitResult, number>([[HitResult.SliderTailHit, 2]]),
  )
  assert.equal(statisticsTotal(rows), 5)
})

test('formatStatisticCount：带满数写「x / 满数」，基础判定只写计数', () => {
  const basic = statisticsForDisplay('osu', new Map<HitResult, number>([[HitResult.Great, 7]]), new Map<HitResult, number>())[0]!
  assert.equal(formatStatisticCount(basic), '7')
  const withMax = statisticsForDisplay(
    'osu',
    new Map<HitResult, number>([[HitResult.SliderTailHit, 1]]),
    new Map<HitResult, number>([[HitResult.SliderTailHit, 1]]),
  ).find((r) => r.result === HitResult.SliderTailHit)!
  assert.equal(formatStatisticCount(withMax), '1 / 1')
})

test('statisticLabel / statisticColourVar：基础判定沿用短标签与判定色；滑条等用官方显示名与次要文字色', () => {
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
  assert.equal(statisticColourVar(HitResult.SliderTailHit), '--text-secondary')
})

test('judgementLabel/judgementSlug/judgementColourVar：六个基础档次都有明确映射，展示的非基础判定也都有唯一的片段名', () => {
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

test('判定次数（裁定 11）：通过、tick miss 的局：各显示行之和 + 被隐藏的 tick miss = x，且 x = y（全部判完）', () => {
  // 三个判定：头 Great 命中；tick 没中（LargeTickMiss 计入 scoreResultCounts，不进任何显示行）；尾命中。
  const counts: Counts = new Map<HitResult, number>([
    [HitResult.Great, 1],
    [HitResult.LargeTickMiss, 1],
    [HitResult.SliderTailHit, 1],
  ])
  const max: Counts = new Map<HitResult, number>([
    [HitResult.Great, 1],
    [HitResult.LargeTickHit, 1],
    [HitResult.SliderTailHit, 1],
  ])
  const rows = statisticsForDisplay('osu', counts, max)
  // tick 行以「0 / 1」出现；隐藏的 tick miss 不单独成行。
  assert.equal(formatStatisticCount(rows.find((r) => r.result === HitResult.LargeTickHit)!), '0 / 1')
  assert.equal(statisticsTotal(rows), 2, '显示行之和不含隐藏的 tick miss')
  const progress = judgementProgress({ scoreResultCounts: counts, maximumResultCounts: max })
  assert.equal(progress.judged, 3, 'x = scoreResultCounts 之和（含 tick miss）')
  assert.equal(progress.total, 3, 'y = maximumResultCounts 之和')
  assert.equal(statisticsTotal(rows) + hiddenJudgementCount(counts, rows), progress.judged, '各显示行之和 + 隐藏的判定 = x')
  assert.equal(progress.judged, progress.total, '通过且全部判完：x = y')
})

test('判定次数（裁定 11）：失败局只计失败之前的判定：各显示行之和 + 隐藏的 tick miss = x = 3；y 是全中的满数，失败局 x < y', () => {
  // 失败之后的判定不计入 scoreResultCounts，所以 x 只到失败那一刻为止：Great 2、tick miss 1，尾未判。
  const counts: Counts = new Map<HitResult, number>([
    [HitResult.Great, 2],
    [HitResult.LargeTickMiss, 1],
  ])
  const max: Counts = new Map<HitResult, number>([
    [HitResult.Great, 3],
    [HitResult.LargeTickHit, 1],
    [HitResult.SliderTailHit, 2],
  ])
  const rows = statisticsForDisplay('osu', counts, max)
  const progress = judgementProgress({ scoreResultCounts: counts, maximumResultCounts: max })
  assert.equal(statisticsTotal(rows) + hiddenJudgementCount(counts, rows), progress.judged, '各显示行之和 + 隐藏的判定 = x')
  assert.equal(progress.judged, 3)
  assert.equal(progress.total, 6, 'y 是全中的满数（3 + 1 + 2），不随失败截断')
})

// 下面几条直接驱动真实的 ruleset（与 `TaikoRuleset.test.mts` / `ManiaRuleset.test.mts` 同一套输入），
// 检查「判定次数」的 x 与各显示行的关系（裁定 11）：各显示行之和 + 被隐藏的判定 = x；通过且全部判完 → x = y（mania 断体局的 x = y 标 todo，见 D277）。

function taikoBeatmap(objects: string) {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 1
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`,
    { onWarning: () => {} },
  )
}

function maniaBeatmap(hitObjects: string) {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${hitObjects}
`,
    { onWarning: () => {} },
  )
}

test('判定次数（裁定 11）· taiko：强音符的第二击没中（IgnoreMiss）计入 x；对象只有 1 个，判定次数是 2；各显示行之和 + 隐藏的 IgnoreMiss = x，且 x = y', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap('256,192,1000,1,4,0:0:0:0:')) // hitSound 4 = finish → 大音符（centre）
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 }) // 主击 Great
  ruleset.advance(1000 + SECOND_HIT_WINDOW_MS + 1) // 第二击超时 → 强击 IgnoreMiss
  const state = ruleset.getScoreState()
  // 对象计数只有 1 个音符；判定计数是主击 Great + 强击 IgnoreMiss = 2。
  assert.equal(state.judgedCount, 1)
  assert.equal(state.hasFailed, false, '这一局通过')
  assert.equal(state.scoreResultCounts.get(HitResult.IgnoreMiss), 1)
  const rows = statisticsForDisplay('taiko', state.scoreResultCounts, state.maximumResultCounts)
  const progress = judgementProgress(state)
  assert.equal(progress.judged, 2)
  // 满数：主击 Great + 强击奖励 LargeBonus = 2。
  assert.equal(progress.total, 2)
  assert.equal(statisticsTotal(rows) + hiddenJudgementCount(state.scoreResultCounts, rows), progress.judged, '各显示行之和 + 隐藏的判定 = x')
  assert.equal(progress.judged, progress.total, '通过且全部判完：x = y')
})

/** mania 断体的那一局（头 Perfect、中途松手断体、重按后尾 Meh；通过）。两条断体用例共用，输入只写一处。 */
function brokenHoldState() {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap('64,192,1000,128,0,2000:0:0:0:0:'))
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 }) // 头 Perfect
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 1200 }) // 提前松手：身体断开，ComboBreak
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1995 })
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 2005 }) // 尾 Meh
  return ruleset.getScoreState()
}

test('判定次数（裁定 11）· mania：断开的 hold 身体：各显示行之和 + 隐藏的判定 = x（隐藏的从计数里求，不写死）', () => {
  const state = brokenHoldState()
  assert.equal(state.hasFailed, false, '这一局通过（断体不致失败）')
  assert.ok((state.scoreResultCounts.get(HitResult.ComboBreak) ?? 0) > 0, '这局确实断了身体')
  const rows = statisticsForDisplay('mania', state.scoreResultCounts, state.maximumResultCounts)
  const progress = judgementProgress(state)
  assert.equal(statisticsTotal(rows), 2, '显示行：头 Perfect + 尾 Meh')
  assert.equal(statisticsTotal(rows) + hiddenJudgementCount(state.scoreResultCounts, rows), progress.judged, '各显示行之和 + 隐藏的判定 = x')
})

// 通过局的 x = y 留给 D277 / 20e：本地 mania 不给身体与长条本身发判定，断体局的 x 比 y 多一次。
test('判定次数（裁定 11）· mania：断开的 hold 身体的通过局：x = y', { todo: 'D277 → 20e：本地 mania 不给身体与长条本身发判定' }, () => {
  const progress = judgementProgress(brokenHoldState())
  assert.equal(progress.judged, progress.total, '通过且全部判完：x = y')
})

test('判定次数（裁定 11）· mania：全中、全部判完的通过局：x = y；各显示行之和 + 隐藏的判定 = x', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap('64,192,1000,128,0,2000:0:0:0:0:'))
  ruleset.applyInput({ column: 0, action: 'press', timeMs: 1000 }) // 头
  ruleset.applyInput({ column: 0, action: 'release', timeMs: 2000 }) // 尾：按到尾的时刻松手，不断体
  const state = ruleset.getScoreState()
  assert.equal(state.hasFailed, false, '这一局通过')
  const rows = statisticsForDisplay('mania', state.scoreResultCounts, state.maximumResultCounts)
  const progress = judgementProgress(state)
  assert.ok(progress.judged > 0, '确实判了')
  assert.equal(progress.judged, progress.total, '通过且全部判完：x = y')
  assert.equal(statisticsTotal(rows) + hiddenJudgementCount(state.scoreResultCounts, rows), progress.judged, '各显示行之和 + 隐藏的判定 = x')
})
