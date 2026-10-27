// 20e 第一阶段：长条的身体与长条本身各发一次判定（身体 IgnoreHit/ComboBreak，长条本身 IgnoreHit/IgnoreMiss，
// `hasHitWindows:false`，与尾判定同一真实时刻，进判定栈）。验收条：
//   - 判定类型与条数，两条路径上三次判定的先后（官方 `DrawableHoldNote.cs`，见 `ManiaRuleset.ts` 的 `judgeTailAndBody`）；
//   - 倒回到长条中间、尾之后各一次再前进，计数与从零播放到同一时刻逐项相同；
//   - 分数、连击、血量、带判定窗的判定事件与非 IgnoreHit/IgnoreMiss 的计数与改动前逐项相同（基线见最后一条用例）；
//   - 满数（`maximumResultCounts`）与实际发出的计数相等，判完时 x = y。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { RulesetSoundEvent } from '../types.ts'

function maniaBeatmap(hitObjectLines: string, circleSize = 4) {
  const text = `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:5
CircleSize:${circleSize}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${hitObjectLines}
`
  return parseBeatmap(text, { onWarning: () => {} })
}

// OD=5 的 meh 窗（hitWindows.test.mts 已核对）。尾的被动到期时刻 = 尾 + meh × 1.5（RELEASE_WINDOW_LENIENCE）。
const MEH = 136.5
// 4K 下 x=64→列0，192→列1，320→列2，448→列3。
const HOLD_COL0 = '64,192,1000,128,0,2000:0:0:0:0:' // 头 1000、尾 2000、列 0

/** 判定事件的 [结果, 是否带判定窗]，按发生（入栈）顺序。 */
function sequence(ruleset: ManiaRuleset): Array<[HitResult, boolean]> {
  return ruleset.getScoreState().hitEvents.map((e): [HitResult, boolean] => [e.result, e.hasHitWindows])
}

/** 逐步执行：`advance(t)` 或按 `timeMs=t` 送达一次输入（与逐帧调用方一致：先推进到该时刻，再送输入）。 */
function run(ruleset: ManiaRuleset, steps: ReadonlyArray<readonly [kind: 'advance' | 'press' | 'release', t: number, column?: number]>): void {
  for (const [kind, t, column] of steps) {
    if (kind === 'advance') ruleset.advance(t)
    else ruleset.applyInput({ column: column!, action: kind, timeMs: t })
  }
}

/** 倒回/前进比对用的完整快照：计数、连击、血量与逐条判定事件（含时刻偏移）。计数为 0 的键视为不存在
 *  （`ScoreProcessor.revertResult` 只把计数减回 0，键本身保留，这是改动前就有的行为）。 */
function snapshot(ruleset: ManiaRuleset) {
  const s = ruleset.getScoreState()
  const sorted = (m: ReadonlyMap<HitResult, number>) => [...m.entries()].filter(([, v]) => v !== 0).sort((a, b) => a[0] - b[0])
  return {
    combo: s.combo,
    judgedCount: s.judgedCount,
    totalScore: s.totalScore,
    accuracy: s.accuracy,
    health: s.health,
    scoreResultCounts: sorted(s.scoreResultCounts),
    maximumResultCounts: sorted(s.maximumResultCounts),
    events: s.hitEvents.map((e) => [e.result, e.hasHitWindows, e.timeOffsetMs]),
  }
}

test('全中长条（主动松手）：身体与长条本身各发一次 IgnoreHit，顺序为 尾、身体、长条本身；都不计入 judgedCount/totalCount', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(HOLD_COL0))
  run(ruleset, [
    ['advance', 1000],
    ['press', 1000, 0],
    ['advance', 2000],
    ['release', 2000, 0],
  ])

  assert.deepEqual(sequence(ruleset), [
    [HitResult.Perfect, true], // 头
    [HitResult.Perfect, true], // 尾（官方 OnReleased：Tail.UpdateResult() 同步判尾）
    [HitResult.IgnoreHit, false], // 身体（同一调用里紧接着 Body.TriggerResult(Tail.IsHit)）
    [HitResult.IgnoreHit, false], // 长条本身（父物件下一次 CheckForResult，排在身体之后）
  ])
  const state = ruleset.getScoreState()
  assert.equal(state.judgedCount, 2)
  assert.equal(state.totalCount, 2)
  assert.equal(state.combo, 2)
  assert.equal(state.scoreResultCounts.get(HitResult.IgnoreHit), 2)
  assert.equal(state.maximumResultCounts.get(HitResult.IgnoreHit), 2)
  assert.equal(ruleset.isComplete(), true)
})

test('长条的身体与长条本身不带打击音（judgement 事件的采样表为空）', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(HOLD_COL0))
  const judgements: Array<{ type: HitResult; samples: number }> = []
  ruleset.setSoundListener((event: RulesetSoundEvent) => {
    if (event.kind === 'judgement' && event.result) judgements.push({ type: event.result.type, samples: event.samples.length })
  })
  run(ruleset, [
    ['advance', 1000],
    ['press', 1000, 0],
    ['advance', 2000],
    ['release', 2000, 0],
  ])
  const ignored = judgements.filter((j) => j.type === HitResult.IgnoreHit)
  assert.equal(ignored.length, 2, '身体与长条本身各一次 judgement 事件')
  assert.ok(ignored.every((j) => j.samples === 0), '这两条没有采样，不应该发声')
})

test('长条（头命中、尾到期仍未松手）：被动路径顺序为 尾失误、长条本身、身体（照官方 CheckForResult）', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(HOLD_COL0))
  run(ruleset, [
    ['advance', 1000],
    ['press', 1000, 0],
    ['advance', 2000 + MEH * 1.5 + 1],
  ])

  assert.deepEqual(sequence(ruleset), [
    [HitResult.Perfect, true], // 头（按下即判）
    [HitResult.Miss, true], // 尾（被动到期）
    [HitResult.IgnoreMiss, false], // 长条本身：CheckForResult 里 MissForcefully()（:285）
    [HitResult.ComboBreak, false], // 身体：紧接着 Body.TriggerResult(false)（:289）
  ])
  assert.equal(ruleset.getScoreState().combo, 0)
})

test('长条（尾的窗口已过，松手晚到）：输入前先被动判完尾（失误），松手不再判尾；顺序同被动路径', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(HOLD_COL0))
  run(ruleset, [
    ['advance', 1000],
    ['press', 1000, 0],
    // 没有先 advance：输入到达时刻 2230 的尾偏移 230/1.5 = 153.3 已超出 meh（136.5），`applyInput` 先做被动扫描，
    // 尾判 Miss（长条本身 IgnoreMiss，身体 ComboBreak）；随后的松手找不到可判的物件，不再判尾。
    ['release', 2230, 0],
  ])
  assert.deepEqual(sequence(ruleset), [
    [HitResult.Perfect, true],
    [HitResult.Miss, true],
    [HitResult.IgnoreMiss, false],
    [HitResult.ComboBreak, false],
  ])
  assert.equal(ruleset.getScoreState().combo, 0)
})

test('长条（头尾都未按）：到期的被动判定顺序为 头失误、尾失误、长条本身、身体', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(HOLD_COL0))
  run(ruleset, [['advance', 2000 + MEH * 1.5 + 1]])

  assert.deepEqual(sequence(ruleset), [
    [HitResult.Miss, true],
    [HitResult.Miss, true],
    [HitResult.IgnoreMiss, false],
    [HitResult.ComboBreak, false],
  ])
})

test('长条（提前松手）：身体在松手时刻判 ComboBreak，长条本身等尾到期才判 IgnoreMiss，身体不被重判', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(HOLD_COL0))
  run(ruleset, [
    ['advance', 1000],
    ['press', 1000, 0],
    ['advance', 1200],
    ['release', 1200, 0], // 远早于尾：尾维持未判，身体记 ComboBreak，长条本身不发
  ])
  assert.deepEqual(sequence(ruleset), [
    [HitResult.Perfect, true],
    [HitResult.ComboBreak, false],
  ])

  run(ruleset, [['advance', 2000 + MEH * 1.5 + 1]])
  assert.deepEqual(sequence(ruleset), [
    [HitResult.Perfect, true],
    [HitResult.ComboBreak, false],
    [HitResult.Miss, true],
    [HitResult.IgnoreMiss, false],
  ])
})

test('长条（早松手后重新博尾命中）：身体已判过，不再补发；长条本身按尾的结果发 IgnoreHit', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(HOLD_COL0))
  run(ruleset, [
    ['advance', 1000],
    ['press', 1000, 0],
    ['advance', 1200],
    ['release', 1200, 0], // 身体 ComboBreak
    ['advance', 1995],
    ['press', 1995, 0],
    ['advance', 2005],
    ['release', 2005, 0], // 尾判 Perfect，因身体已断而封顶 Meh；身体不重判；长条本身 IgnoreHit
  ])
  assert.deepEqual(sequence(ruleset), [
    [HitResult.Perfect, true],
    [HitResult.ComboBreak, false],
    [HitResult.Meh, true],
    [HitResult.IgnoreHit, false],
  ])
})

test('满数与实际计数逐项相同：全中局中 maximumResultCounts 含每个长条的身体与长条本身（x = y）', () => {
  const beatmap = maniaBeatmap(
    ['64,192,1000,1,0,0:0:0:0:', '192,192,1200,128,0,1800:0:0:0:0:', '320,192,2000,128,0,2600:0:0:0:0:'].join('\n'),
  )
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  run(ruleset, [
    ['advance', 1000],
    ['press', 1000, 0],
    ['advance', 1200],
    ['press', 1200, 1],
    ['advance', 1800],
    ['release', 1800, 1],
    ['advance', 2000],
    ['press', 2000, 2],
    ['advance', 2600],
    ['release', 2600, 2],
    ['advance', 3000],
  ])
  const state = ruleset.getScoreState()
  assert.equal(state.judgedCount, state.totalCount)
  assert.deepEqual(snapshot(ruleset).scoreResultCounts, snapshot(ruleset).maximumResultCounts)
  assert.equal(state.maximumResultCounts.get(HitResult.IgnoreHit), 4, '两个长条，每个身体与长条本身各一条满数')
  const sum = (m: ReadonlyMap<HitResult, number>) => [...m.values()].reduce((a, b) => a + b, 0)
  assert.equal(sum(state.scoreResultCounts), sum(state.maximumResultCounts))
})

test('满数与实际计数逐项相同：断体局（早松手、重新博尾）中身体判的是 ComboBreak，两边的总数仍然相等（x = y）', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(HOLD_COL0))
  run(ruleset, [
    ['advance', 1000],
    ['press', 1000, 0],
    ['advance', 1200],
    ['release', 1200, 0],
    ['advance', 1995],
    ['press', 1995, 0],
    ['advance', 2005],
    ['release', 2005, 0],
    ['advance', 3000],
  ])
  const state = ruleset.getScoreState()
  const sum = (m: ReadonlyMap<HitResult, number>) => [...m.values()].reduce((a, b) => a + b, 0)
  assert.equal(sum(state.scoreResultCounts), 4, '头、身体（ComboBreak）、重新博到的尾、长条本身')
  assert.equal(sum(state.maximumResultCounts), 4, '满数按全中模拟：头、尾、身体、长条本身')
})

test('倒回：长条中间与尾之后各倒回一次再前进，计数与从零播放到同一时刻逐项相同（新判定随判定栈撤销）', () => {
  const beatmap = maniaBeatmap(`${HOLD_COL0}\n320,192,3000,1,0,0:0:0:0:`)
  const full: Array<readonly [kind: 'advance' | 'press' | 'release', t: number, column?: number]> = [
    ['advance', 1000],
    ['press', 1000, 0],
    ['advance', 2000],
    ['release', 2000, 0],
    ['advance', 3000],
    ['press', 3000, 2],
    ['advance', 3500],
  ]
  const fullRuleset = new ManiaRuleset()
  fullRuleset.loadBeatmap(beatmap)
  run(fullRuleset, full)
  const finalSnapshot = snapshot(fullRuleset)

  const rs = new ManiaRuleset()
  rs.loadBeatmap(beatmap)
  run(rs, full)

  // 倒回到长条中间（头已判、尾未判）：弹出 尾、身体、长条本身，以及列 2 的 tap。
  assert.equal(rs.seekTo(1500), 4)
  const freshMid = new ManiaRuleset()
  freshMid.loadBeatmap(beatmap)
  run(freshMid, [['advance', 1000], ['press', 1000, 0], ['advance', 1500]])
  assert.deepEqual(snapshot(rs), snapshot(freshMid))
  run(rs, [['advance', 2000], ['release', 2000, 0], ['advance', 3000], ['press', 3000, 2], ['advance', 3500]])
  assert.deepEqual(snapshot(rs), finalSnapshot)

  // 倒回到尾之后（尾、身体、长条本身都已判，列 2 的 tap 未判）：只弹出那个 tap。
  assert.equal(rs.seekTo(2500), 1)
  const freshAfterTail = new ManiaRuleset()
  freshAfterTail.loadBeatmap(beatmap)
  run(freshAfterTail, [['advance', 1000], ['press', 1000, 0], ['advance', 2000], ['release', 2000, 0], ['advance', 2500]])
  assert.deepEqual(snapshot(rs), snapshot(freshAfterTail))
  run(rs, [['press', 3000, 2], ['advance', 3500]])
  assert.deepEqual(snapshot(rs), finalSnapshot)
})

// 改动前基线（场景与数值由同一段脚本在改动前录得）：八个物件的混合谱面，头/尾的命中、早松手、被动 miss、
// 不松手到期、头失误后的尾到期、晚按的 tap；逐帧 8 ms 推进。分数、连击、判定事件与非 IgnoreHit/
// IgnoreMiss 的计数都不得变。血量会随 Good/Great/Perfect 的增量读到 hpMultiplierNormal，所以它间接固定
// 了 HP 拟合（见 `buildLegacyDrainObjects`）。20g 起拟合的顶层物件照官方（一个长条一个），血量由 0.9702039382910044
// 变为 0.9504361641249133（hpMultiplierNormal 6.689326476778263 → 4.492907124990358），其余不变。
test('改动前基线：分数、连击、判定事件与计数逐项不变（血量 20g 起由拟合改动，见断言），只多出身体与长条本身的计数', () => {
  const lines = [
    '64,192,1000,1,0,0:0:0:0:',
    '192,192,1500,128,0,2500:0:0:0:0:',
    '320,192,3000,1,0,0:0:0:0:',
    '448,192,3500,128,0,4500:0:0:0:0:',
    '64,192,5000,128,0,5800:0:0:0:0:',
    '192,192,6000,1,0,0:0:0:0:',
    '320,192,6500,128,0,7000:0:0:0:0:',
    '64,192,7500,1,0,0:0:0:0:',
  ].join('\n')
  const inputs: Array<{ column: number; action: 'press' | 'release'; timeMs: number }> = [
    { column: 0, action: 'press', timeMs: 1000 },
    { column: 1, action: 'press', timeMs: 1500 },
    { column: 1, action: 'release', timeMs: 2500 },
    { column: 2, action: 'press', timeMs: 3030 },
    { column: 3, action: 'press', timeMs: 3500 },
    { column: 3, action: 'release', timeMs: 4000 },
    { column: 0, action: 'press', timeMs: 5000 },
    { column: 2, action: 'press', timeMs: 6510 },
    { column: 2, action: 'release', timeMs: 6990 },
    { column: 0, action: 'press', timeMs: 7600 },
  ]
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(lines))
  for (let t = 0; t <= 9000; t += 8) {
    ruleset.advance(t)
    for (const input of inputs) if (input.timeMs > t - 8 && input.timeMs <= t) ruleset.applyInput(input)
  }
  ruleset.advance(9000)

  const s = ruleset.getScoreState()
  assert.equal(s.totalScore, 302658)
  assert.equal(s.combo, 3)
  assert.equal(s.health, 0.9504361641249133)
  assert.equal(s.judgedCount, 12)
  assert.equal(s.totalCount, 12)
  assert.equal(s.hasFailed, false)
  assert.equal(s.failTimeMs, null)
  assert.equal(s.accuracy, 0.6926229508196722)
  assert.deepEqual(
    s.hitEvents.filter((e) => e.hasHitWindows).map((e) => [e.result, e.timeOffsetMs]),
    [
      [HitResult.Perfect, 0],
      [HitResult.Perfect, 0],
      [HitResult.Perfect, 0],
      [HitResult.Great, 30],
      [HitResult.Perfect, 0],
      [HitResult.Miss, 212],
      [HitResult.Perfect, 0],
      [HitResult.Miss, 208],
      [HitResult.Miss, 144],
      [HitResult.Perfect, 10],
      [HitResult.Perfect, -10],
      [HitResult.Ok, 100],
    ],
  )
  const withoutIgnore = (m: ReadonlyMap<HitResult, number>) =>
    [...m.entries()].filter(([k]) => k !== HitResult.IgnoreHit && k !== HitResult.IgnoreMiss).sort((a, b) => a[0] - b[0])
  assert.deepEqual(withoutIgnore(s.scoreResultCounts), [
    [HitResult.Miss, 3],
    [HitResult.Ok, 1],
    [HitResult.Great, 1],
    [HitResult.Perfect, 7],
    [HitResult.ComboBreak, 2],
  ])
  assert.deepEqual(withoutIgnore(s.maximumResultCounts), [[HitResult.Perfect, 12]])
  // 新增：四个长条各一身体、一长条本身；命中两个（列 1、列 2 的尾），失误两个（列 3 早松手后尾到期、列 0 不松手）。
  assert.equal(s.scoreResultCounts.get(HitResult.IgnoreHit), 4)
  assert.equal(s.scoreResultCounts.get(HitResult.IgnoreMiss), 2)
  assert.equal(s.maximumResultCounts.get(HitResult.IgnoreHit), 8)
})
