// 20f 第一阶段：按下照官方 `OrderedHitPolicy` 分配。
//   - 下一个物件已经开始之后，按下落到它（`IsHittable`，`OrderedHitPolicy.cs:34-38`）；
//   - 命中之后，结束时刻更早、还没判的物件强制判 Miss（`HandleHit`，`OrderedHitPolicy.cs:44-72`，`Column.cs:178`）；
//   - 续按长条（头已判、尾未判）也要过可击检查（`DrawableHoldNote.cs:316`）。
// 验收条（票面 20f「验收」(a)(b)(c)，倒回）：
//   (a) 头未判、下一个音符已开始，按下落到音符，长条照规则表强制 miss；
//   (b) 头已被动 Miss、尾未判、下一个音符已开始，按下落到音符，不续按长条；
//   (c) 下一个物件还没开始时，现有行为不变；倒回到按下之前再前进，与从零播放逐项相同。
// 20f 修复轮（裁定 2、3、4）：续按照官方 `DrawableHoldNote.cs:316-327`；长条本身的判定上限取尾的（`HoldNote.cs:94`）；
// 判定落定之后结束按住（`DrawableHoldNote.cs:292`、`:301`）。用例：
//   (d) 续按后按下交给后面的音符：音符被这一下判中，长条同一下被强制 miss，按住随之结束；
//   (e) 尾的宽容期里按下（超出尾的 Meh 窗，尾未被动判）：不续按，按下没有被收下；
//   (f) 续按（正向）：早松手后重新按住，被动到期判定落定之后结束按住；
//   读（改前改后各跑一遍，原文存在 evidence/fix1）：被动到期与晚松手时三条判定的处理时刻与应用顺序；
//   倒回：被动到期与 (d) 的判定落定之前再前进，isHolding 与从零播放逐项相同。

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

// ---- 20f 修复轮 ----

type Steps = Parameters<typeof run>[1]

/** 长条的按住状态（`isHolding`），`index` 是它在 `columnObjects` 里的位置。 */
function held(ruleset: ManiaRuleset, index = 0): boolean {
  return (ruleset.columnObjects[index] as { isHolding: boolean }).isHolding
}

/** 每次判定的结果与处理时刻，按应用顺序逐项配对：`onJudgementCommitted` 与判定事件在同一处、按同一顺序发出。 */
function appliedInOrder(beatmapText: string, steps: Steps): Array<{ result: HitResult; processedMs: number | undefined }> {
  const processed: number[] = []
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(beatmapText), { onJudgementCommitted: (ms) => processed.push(ms) })
  run(ruleset, steps)
  return ruleset.getScoreState().hitEvents.map((e, i) => ({ result: e.result, processedMs: processed[i] }))
}

/** 官方 `TailNote.cs:19` 的 `RELEASE_WINDOW_LENIENCE`。 */
const LENIENCE = 1.5

// 读（改前改后各跑一遍）：被动到期那一帧，尾、长条本身、身体的处理时刻与应用顺序。被动结果的处理时刻是
// endTimeMs + passiveThresholdMs（`judgementResult.ts` 的 `judgementProcessedTimeMs`），不经上限钳位，所以三者同一时刻；
// 应用顺序由稳定排序定为 尾、长条本身、身体（规则表 R6）。
test('读：被动到期时，尾、长条本身、身体的处理时刻相同，应用顺序为 尾、长条本身、身体', (t) => {
  const rows = appliedInOrder('64,192,1000,128,0,1300:0:0:0:0:', [['advance', 1000], ['press', 1000, 0], ['advance', 1510]])
  t.diagnostic(`passive-expiry rows=${JSON.stringify(rows)}`)
  const expiredAt = 1300 + W.meh * LENIENCE
  assert.deepEqual(
    rows.map((r) => r.result),
    [HitResult.Perfect, HitResult.Miss, HitResult.IgnoreMiss, HitResult.ComboBreak],
  )
  assert.deepEqual(
    rows.slice(1).map((r) => r.processedMs),
    [expiredAt, expiredAt, expiredAt],
  )
})

// 读（改前改后各跑一遍）：主动晚松手、尾在放宽内判中。尾的处理时刻 = 尾 + min(偏移, 尾的上限)；长条本身的上限应取尾的
// （`HoldNote.cs:94` → `TailNote.cs:23`），所以与尾同一处理时刻；身体上限 0（`HoldNoteBody.cs:20`）。应用顺序照 R6 主动路径：尾、身体、长条本身。
test('读：主动晚松手时，长条本身的处理时刻等于尾的（上限取尾的）；身体上限 0；应用顺序 尾、身体、长条本身', (t) => {
  const rows = appliedInOrder('64,192,1000,128,0,1300:0:0:0:0:', [
    ['advance', 1000],
    ['press', 1000, 0],
    ['advance', 1010],
    ['release', 1310, 0],
    ['advance', 1400],
  ])
  t.diagnostic(`late-release rows=${JSON.stringify(rows)}`)
  assert.deepEqual(
    rows.map((r) => r.result),
    [HitResult.Perfect, resultForMania(10 / LENIENCE, W), HitResult.IgnoreHit, HitResult.IgnoreHit],
  )
  assert.equal(rows[2]!.processedMs, 1300, '身体：上限 0')
  assert.equal(rows[3]!.processedMs, rows[1]!.processedMs, '长条本身：上限取尾的，与尾同一处理时刻')
})

// (d) 头已命中、早松手、尾未判；长条快结束时重新按下，同列下一个音符还没开始、判定窗已开。
// 官方：长条先 beginHoldAt（按住），按下照样交给后面的音符（`DrawableHoldNote.cs:327`）；音符命中之后
// `HandleHit` 把结束时刻更早、还没判的长条强制 miss（`OrderedHitPolicy.cs:44-53`），`MissForcefully` 里 `ReportHoldState(false)`（`:301`）。
// 所以这一下按下里长条是"先按住、随即被音符的命中强制判掉"：按住结束，音符和长条都在这一下判定。
test('(d) 续按后按下交给后面的音符：音符被这一下判中，长条同一下被强制 miss，结束按住', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap('64,192,1000,128,0,1300:0:0:0:0:\n64,192,1310,1,0,0:0:0:0:0:'))
  run(ruleset, [
    ['advance', 1000],
    ['press', 1000, 0],
    ['advance', 1010],
    ['release', 1020, 0],
    ['advance', 1100],
    ['press', 1305, 0],
    ['advance', 1400],
  ])

  assert.deepEqual(sequence(ruleset), [
    [resultForMania(0, W), true],
    [HitResult.ComboBreak, false],
    [resultForMania(-5, W), true],
    [HitResult.IgnoreMiss, false],
    [HitResult.Miss, true],
  ])
  assert.equal((ruleset.columnObjects[1] as { judged: boolean }).judged, true, '音符被这一下判了')
  assert.equal(held(ruleset), false, '判定落定之后结束按住')
})

// (e) 早松手之后，按下落在尾的宽容期里：已过尾的起点，超出尾的 Meh 窗（`CanBeHit`，原始偏移，不除宽容系数），尾还没被动判掉。
// 官方 `DrawableHoldNote.cs:322-323` 不续按，按下交给后面的物件；后面的音符 2000 还没开窗，所以按下没有被任何物件收下。
test('(e) 尾的宽容期里按下：不续按，按下交给后面的物件（没有被收下），长条不按住', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap('64,192,1000,128,0,1300:0:0:0:0:\n64,192,2000,1,0,0:0:0:0:0:'))
  run(ruleset, [
    ['advance', 1000],
    ['press', 1000, 0],
    ['advance', 1010],
    ['release', 1020, 0],
    ['advance', 1290],
    ['press', 1450, 0],
  ])
  assert.equal(held(ruleset), false, '不续按')
  assert.equal(ruleset.getScoreState().hitEvents.length, 2, '按下没有判任何东西（头、早松手的身体）')
  assert.equal((ruleset.columnObjects[1] as { judged: boolean }).judged, false, '后面的音符没有被这一下收下')

  run(ruleset, [['advance', 1700]])
  assert.deepEqual(sequence(ruleset), [
    [resultForMania(0, W), true],
    [HitResult.ComboBreak, false],
    [HitResult.Miss, true],
    [HitResult.IgnoreMiss, false],
  ])
})

// (f) 续按（正向）：早松手之后，下一个音符还没开始、尾的宽容期也还没到，按下照常重新按住长条，没有被后面的物件收下。
// 随后按住着，直到尾的被动判定落定（裁定 4，`DrawableHoldNote.cs:292`）才结束按住。
test('(f) 续按（正向）：早松手后重新按住，按住直到尾的被动判定落定，之后结束按住', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap('64,192,1000,128,0,1300:0:0:0:0:\n64,192,2000,1,0,0:0:0:0:0:'))
  run(ruleset, [
    ['advance', 1000],
    ['press', 1000, 0],
    ['advance', 1010],
    ['release', 1020, 0],
    ['advance', 1100],
    ['press', 1100, 0],
  ])
  assert.equal(held(ruleset), true, '重新按住')
  assert.equal(ruleset.getScoreState().hitEvents.length, 2, '按下只有续按，没有新判定（头、早松手的身体）')

  run(ruleset, [['advance', 1400]])
  assert.equal(held(ruleset), true, '尾还没到期，按住继续')

  run(ruleset, [['advance', 1510]])
  assert.equal(held(ruleset), false, '尾被动判 Miss，判定落定之后结束按住')
  assert.deepEqual(sequence(ruleset), [
    [resultForMania(0, W), true],
    [HitResult.ComboBreak, false],
    [HitResult.Miss, true],
    [HitResult.IgnoreMiss, false],
  ])
})

// 倒回：被动到期的判定落定之前再前进，isHolding 与从零播放逐项相同（到期前为按住，到期后为不按住）。
test('倒回到被动到期之前再前进：isHolding 与从零播放逐项相同', () => {
  const beatmapText = '64,192,1000,128,0,1300:0:0:0:0:'

  // 从零播放也经过倒回点那一帧（1450）。
  const fresh = new ManiaRuleset()
  fresh.loadBeatmap(maniaBeatmap(beatmapText))
  run(fresh, [['advance', 1000], ['press', 1000, 0], ['advance', 1450]])
  const heldBeforeExpiry = held(fresh)
  run(fresh, [['advance', 1510]])
  const heldAfterExpiry = held(fresh)
  const expected = snapshot(fresh)
  assert.deepEqual([heldBeforeExpiry, heldAfterExpiry], [true, false])

  const rewound = new ManiaRuleset()
  rewound.loadBeatmap(maniaBeatmap(beatmapText))
  run(rewound, [['advance', 1000], ['press', 1000, 0], ['advance', 1510]])
  rewound.seekTo(1450)
  assert.equal(held(rewound), heldBeforeExpiry, '回到到期之前：按住由 holdInputLog 复原')
  run(rewound, [['advance', 1510]])
  assert.equal(held(rewound), heldAfterExpiry, '再前进到到期之后：结束按住')
  assert.deepEqual(snapshot(rewound), expected)
})

// 倒回：(d) 的按下之前再前进，判定、计数与 isHolding 和从零播放逐项相同（强制 miss 的结束按住随判定栈撤销并重放）。
test('倒回到 (d) 的按下之前再前进：判定、计数与 isHolding 和从零播放逐项相同', () => {
  const beatmapText = '64,192,1000,128,0,1300:0:0:0:0:\n64,192,1310,1,0,0:0:0:0:0:'
  const before: Steps = [
    ['advance', 1000],
    ['press', 1000, 0],
    ['advance', 1010],
    ['release', 1020, 0],
    ['advance', 1100],
  ]
  const after: Steps = [
    ['press', 1305, 0],
    ['advance', 1400],
  ]

  // 从零播放也经过倒回点那一帧（1304）。
  const fresh = new ManiaRuleset()
  fresh.loadBeatmap(maniaBeatmap(beatmapText))
  run(fresh, [...before, ['advance', 1304], ...after])
  const expected = snapshot(fresh)
  assert.equal(held(fresh), false)

  const rewound = new ManiaRuleset()
  rewound.loadBeatmap(maniaBeatmap(beatmapText))
  run(rewound, [...before, ...after])
  rewound.seekTo(1304)
  assert.equal(held(rewound), false, '回到按下之前：按住与从零播放一致')
  run(rewound, after)
  assert.equal(held(rewound), false)
  assert.deepEqual(snapshot(rewound), expected)
})
