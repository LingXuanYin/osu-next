// 20f 第一阶段：按下照官方 `OrderedHitPolicy` 分配。
//   - 下一个物件已经开始之后，按下落到它（`IsHittable`，`OrderedHitPolicy.cs:34-38`）；
//   - 命中之后，结束时刻更早、还没判的物件强制判 Miss（`HandleHit`，`OrderedHitPolicy.cs:44-72`，`Column.cs:178`）；
//   - 续按长条（头已判、尾未判）也要过可击检查（`DrawableHoldNote.cs:316`）。
// 验收条（票面 20f「验收」(a)(b)(c)，倒回）：
//   (a) 头未判、下一个音符已开始，按下落到音符，长条照规则表强制 miss；
//   (b) 头已被动 Miss、尾未判、下一个音符已开始，按下落到音符，不续按长条；
//   (c) 下一个物件还没开始时，现有行为不变；倒回到按下之前再前进，与从零播放逐项相同。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'
import { odToManiaHitWindows, resultForMania } from './hitWindows.ts'
import { HitResult } from '../../scoring/hitResult.ts'

// 与下面 `maniaBeatmap` 的 `OverallDifficulty:5` 一致；窗口数值从 hitWindows.ts 取，不在这里抄。
const W = odToManiaHitWindows(5)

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

/** 逐步执行：`advance(t)`，或按 `timeMs=t` 送达一次输入（与逐帧调用方一致：先推进，再送输入）。 */
function run(ruleset: ManiaRuleset, steps: ReadonlyArray<readonly [kind: 'advance' | 'press' | 'release', t: number, column?: number]>): void {
  for (const [kind, t, column] of steps) {
    if (kind === 'advance') ruleset.advance(t)
    else ruleset.applyInput({ column: column!, action: kind, timeMs: t })
  }
}

/** 判定事件的 [结果, 是否带判定窗]，按发生（入栈）顺序。 */
function sequence(ruleset: ManiaRuleset): Array<[HitResult, boolean]> {
  return ruleset.getScoreState().hitEvents.map((e): [HitResult, boolean] => [e.result, e.hasHitWindows])
}

/** 倒回/前进比对用的完整快照（同 holdJudgements 的写法：计数、连击、血量与逐条判定事件含时刻偏移）。 */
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

// (a)：长条头 1000、尾 1050（同列，短于头的 meh 窗）；下一个音符 1080 在尾之后开始。1080 按下时头未判、尾未判。
// 按下落到音符（Perfect），长条按官方 `enumerateHitObjectsUpTo` 的顺序强制：长条本身 IgnoreMiss → 头 Miss → 尾 Miss → 身体 ComboBreak。
test('(a) 长条头未判、下一个音符已开始：按下落到音符，长条强制 miss（长条本身 IgnoreMiss、头 Miss、尾 Miss、身体 ComboBreak）', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap('64,192,1000,128,0,1050:0:0:0:0:\n64,192,1080,1,0,0:0:0:0:0:'))
  run(ruleset, [
    ['advance', 1000],
    ['press', 1080, 0],
    ['advance', 1200],
  ])

  assert.deepEqual(sequence(ruleset), [
    [resultForMania(0, W), true],
    [HitResult.IgnoreMiss, false],
    [HitResult.Miss, true],
    [HitResult.Miss, true],
    [HitResult.ComboBreak, false],
  ])
  assert.equal(ruleset.getScoreState().judgedCount, 3, '音符 1 + 长条头 1 + 长条尾 1')
  assert.equal(ruleset.isComplete(), true)
  const hold = ruleset.columnObjects[0] as { headJudged: boolean; tailJudged: boolean; isHolding: boolean }
  assert.equal(hold.headJudged, true)
  assert.equal(hold.tailJudged, true)
  assert.equal(hold.isHolding, false)
})

// (b)：长条头 1000、尾 1300；头被动 Miss（1400 时 meh 窗已过，sweep 先判完），尾仍在窗内（1400 - 1300 = 100，按 1.5 缩放 ≈ 67 ≤ meh）。
// 音符 1350 已开始，按下 1400 落到音符（判 Good 档附近，见 resultForMania），不续按长条。
test('(b) 长条头已被动 Miss、尾未判、下一个音符已开始：按下落到音符，不续按长条', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap('64,192,1000,128,0,1300:0:0:0:0:\n64,192,1350,1,0,0:0:0:0:0:'))
  run(ruleset, [
    ['advance', 1000],
    ['press', 1400, 0],
    ['advance', 1500],
  ])

  assert.deepEqual(sequence(ruleset), [
    [HitResult.Miss, true],
    [resultForMania(50, W), true],
    [HitResult.IgnoreMiss, false],
    [HitResult.Miss, true],
    [HitResult.ComboBreak, false],
  ])
  const hold = ruleset.columnObjects[0] as { isHolding: boolean }
  assert.equal(hold.isHolding, false, '不续按长条：按下没有被长条收下')
})

// 续按（头已判、尾未判）也过可击检查：早松手（1020：(1300 - 1020) / 1.5 ≈ 187 > 尾的 miss 窗 173.5，松手判不了，尾维持未判），
// 1360 再按，下一个音符 1350 已开始 → 落到音符，不重新按住长条。
test('续按长条也过可击检查：头已判、尾未判、下一个音符已开始，按下落到音符，不把长条重新标记为按住', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap('64,192,1000,128,0,1300:0:0:0:0:\n64,192,1350,1,0,0:0:0:0:0:'))
  run(ruleset, [
    ['advance', 1000],
    ['press', 1000, 0],
    ['advance', 1010],
    ['release', 1020, 0],
    ['press', 1360, 0],
    ['advance', 1500],
  ])

  assert.deepEqual(sequence(ruleset), [
    [resultForMania(0, W), true],
    [HitResult.ComboBreak, false],
    [resultForMania(10, W), true],
    [HitResult.IgnoreMiss, false],
    [HitResult.Miss, true],
  ])
  const hold = ruleset.columnObjects[0] as { isHolding: boolean }
  assert.equal(hold.isHolding, false)
})

// (c)：下一个物件 1600 还没开始，按下 1000 照旧判长条头；不强制任何东西，后面的音符也不被动。
test('(c) 下一个物件还没开始：按下照旧判长条头，不强制 miss，后面的物件不受影响', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap('64,192,1000,128,0,1300:0:0:0:0:\n64,192,1600,1,0,0:0:0:0:0:'))
  run(ruleset, [
    ['advance', 1000],
    ['press', 1000, 0],
  ])

  assert.deepEqual(sequence(ruleset), [[resultForMania(0, W), true]])
  const hold = ruleset.columnObjects[0] as { isHolding: boolean }
  assert.equal(hold.isHolding, true)
  assert.equal((ruleset.columnObjects[1] as { judged: boolean }).judged, false)
})

// 命中之后更早的未判单键强制 miss：1000 的音符在 1100 时仍在窗内（meh 窗的被动边界是 1136.5），1080 的音符已开始，
// 按下落到 1080 那个；1000 那个在按下时刻立即判 Miss（timeOffsetMs = 80，即按下时刻；被动判定则按判定那一帧计）。
test('命中之后，更早的未判单键强制 miss：按下落到后一个音符，前一个音符在按下时刻立即判 Miss', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap('64,192,1000,1,0,0:0:0:0:0:\n64,192,1080,1,0,0:0:0:0:0:'))
  run(ruleset, [
    ['advance', 1000],
    ['press', 1080, 0],
    ['advance', 1100],
  ])

  assert.deepEqual(sequence(ruleset), [
    [resultForMania(0, W), true],
    [HitResult.Miss, true],
  ])
  assert.equal(ruleset.getScoreState().hitEvents.at(1)?.timeOffsetMs, 80, '强制 miss 的时刻取按下时刻')
  assert.equal(ruleset.getScoreState().judgedCount, 2)
})

// 倒回：(a) 的按下之前再前进，判定与计数和从零播放到同一时刻逐项相同（新判定随判定栈撤销）。
test('倒回到 (a) 的按下之前再前进：判定与计数和从零播放逐项相同', () => {
  const beatmapText = '64,192,1000,128,0,1050:0:0:0:0:\n64,192,1080,1,0,0:0:0:0:0:'
  const steps = [
    ['advance', 1000],
    ['press', 1080, 0],
    ['advance', 1200],
  ] as const

  // 从零播放也经过倒回点那一帧（1079，与 `seekTo` 内部的 `advance(1079)` 同一套帧），`timeOffsetMs` 才可比。
  const fresh = new ManiaRuleset()
  fresh.loadBeatmap(maniaBeatmap(beatmapText))
  run(fresh, [['advance', 1000], ['advance', 1079], ['press', 1080, 0], ['advance', 1200]])
  const expected = snapshot(fresh)

  const rewound = new ManiaRuleset()
  rewound.loadBeatmap(maniaBeatmap(beatmapText))
  run(rewound, steps)
  rewound.seekTo(1079)
  run(rewound, [
    ['press', 1080, 0],
    ['advance', 1200],
  ])
  assert.deepEqual(snapshot(rewound), expected)
})

// 倒回：(b) 的按下之前再前进，判定与计数和从零播放逐项相同（头的被动 Miss 也在 1400 之后才判，随判定栈撤销并重放）。
test('倒回到 (b) 的按下之前再前进：判定与计数和从零播放逐项相同', () => {
  const beatmapText = '64,192,1000,128,0,1300:0:0:0:0:\n64,192,1350,1,0,0:0:0:0:0:'
  const steps = [
    ['advance', 1000],
    ['press', 1400, 0],
    ['advance', 1500],
  ] as const

  // 从零播放也经过倒回点那一帧（1399，与 `seekTo` 内部的 `advance(1399)` 同一套帧）：头的被动 Miss 在这一帧判定，`timeOffsetMs` 才可比。
  const fresh = new ManiaRuleset()
  fresh.loadBeatmap(maniaBeatmap(beatmapText))
  run(fresh, [['advance', 1000], ['advance', 1399], ['press', 1400, 0], ['advance', 1500]])
  const expected = snapshot(fresh)

  const rewound = new ManiaRuleset()
  rewound.loadBeatmap(maniaBeatmap(beatmapText))
  run(rewound, steps)
  rewound.seekTo(1399)
  run(rewound, [
    ['press', 1400, 0],
    ['advance', 1500],
  ])
  assert.deepEqual(snapshot(rewound), expected)
})
