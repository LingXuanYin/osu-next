// 18b 块 A（票面更正 5；设计 notes-05 §2 块 A）：判定时刻 `judgedAtMs`、第二击时刻 `strongJudgedAtMs`，
// 以及小节线与控制点的只读访问器。
//
// **预期值纪律**：期望值从官方公式手算成字面量，不 import 被测模块的窗口常数。
// OD 5 的三档窗口手算（`TaikoHitWindows.cs:12-14`，`DifficultyRange` 在难度 5 时取中值 35 / 80 / 95，
// 再 `floor(x) - 0.5`）：great = 34.5，ok = 79.5，miss = 94.5。
// 被动漏判的判定时刻（`JudgementResult.cs:55`，`TimeAbsolute = min(RawTime, EndTime + MaximumJudgementOffset)`；
// `HitObject.cs:203`，`MaximumJudgementOffset = WindowFor(Miss)`）= min(检测时刻, S + 94.5)。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { TaikoRuleset, type TaikoHitState, type TaikoDrumRollState, type TaikoSwellState } from './TaikoRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'

function taikoBeatmap(objectsOsu: string, od = 5, extra = ''): ReturnType<typeof parseBeatmap> {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 1
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:${od}
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

${extra}
[HitObjects]
${objectsOsu}
`,
    { onWarning: () => {} },
  )
}

// hitSound 位：0 = normal（咚），4 = finish（大音符，即 strong）。
const DON = 0
const STRONG_DON = 4

function circle(time: number, hitSound: number): string {
  return `256,192,${time},1,${hitSound},0:0:0:0:`
}

/** 手算的 OD 5 漏判窗（见文件头）。 */
const MISS_WINDOW_OD5_MS = 94.5

function hitAt(ruleset: TaikoRuleset, index: number): TaikoHitState {
  return ruleset.objectStates[index] as TaikoHitState
}

test('块 A（主动命中）：判定时刻是真实按下时刻 S+20，不是投递键', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, DON)))
  assert.equal(hitAt(ruleset, 0).judgedAtMs, null, '判定前为空')

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1020 })

  const hit = hitAt(ruleset, 0)
  assert.equal(hit.judged, true)
  assert.equal(hit.result, HitResult.Great)
  assert.equal(hit.judgedAtMs, 1020, '1000 + 20，真实按下时刻')
})

test('块 A（投递键夹取）：判定时刻仍是真实按下时刻 1100，不是被单调夹过的投递键 1200', () => {
  // 物件 A（1000）被动漏判，检测帧 1200 把投递键推到 1200（`resolveHit` 的 `deliveryKeyMs(S + 200)`）。
  // 物件 B（1130）此时还没过 Ok 窗（1200 - 1130 = 70 < 79.5），仍未判定。
  // 随后在 1100 按下：B 的判定时刻必须是 1100（真实按下），而 `deliveryKeyMs(1100)` 被夹到 1200。
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(`${circle(1000, DON)}\n${circle(1130, DON)}`))
  ruleset.advance(1200)
  assert.equal(hitAt(ruleset, 0).result, HitResult.Miss, 'A 被动漏判')
  assert.equal(hitAt(ruleset, 1).judged, false, 'B 尚未判定')

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1100 })

  const b = hitAt(ruleset, 1)
  assert.equal(b.result, HitResult.Great)
  assert.equal(b.judgedAtMs, 1100, '真实按下时刻')
  assert.notEqual(b.judgedAtMs, 1200, '不是投递键（判定栈记账时刻，被夹到 A 的检测帧 1200）')
})

test('块 A（被动漏判）：检测到的那一帧是 S+97，判定时刻夹到 S+94.5（OD 5 漏判窗）', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, DON)))

  ruleset.advance(1097)

  const hit = hitAt(ruleset, 0)
  assert.equal(hit.judged, true)
  assert.equal(hit.result, HitResult.Miss)
  assert.equal(hit.judgedAtMs, 1000 + MISS_WINDOW_OD5_MS, '1094.5 = min(1097, 1000 + 94.5)')
})

test('块 A（撤销）：seek 回退后主判定与第二击的判定时刻都清回 null', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, STRONG_DON)))
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1005 })
  ruleset.applyInput({ type: 'press', action: 'centreRight', timeMs: 1020 })
  const before = hitAt(ruleset, 0)
  assert.equal(before.judgedAtMs, 1005)
  assert.equal(before.strongJudgedAtMs, 1000, '第二击按在 1020，官方 TimeAbsolute 夹回 S = 1000')

  ruleset.seekTo(0)

  const after = hitAt(ruleset, 0)
  assert.equal(after.judged, false)
  assert.equal(after.judgedAtMs, null, '主判定撤销后清回 null')
  assert.equal(after.strongJudgedAtMs, null, '第二击撤销后清回 null')
})

test('块 A（第二击）：第二击只写 strongJudgedAtMs，不改主判定的 judgedAtMs', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, STRONG_DON)))
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1005 })
  assert.equal(hitAt(ruleset, 0).strongJudgedAtMs, null, '只按了主音符，第二击尚未判定')

  ruleset.applyInput({ type: 'press', action: 'centreRight', timeMs: 1020 })

  const hit = hitAt(ruleset, 0)
  assert.equal(hit.strongResult, HitResult.LargeBonus)
  assert.equal(hit.strongJudgedAtMs, 1000, '第二击按在 1020，视觉时刻夹回 S = 1000（官方 TimeAbsolute = min(RawTime, EndTime + 0)）')
  assert.equal(hit.judgedAtMs, 1005, '主判定的判定时刻不变')
})

test('块 A（第二击，早于 S）：第二击在 S 之前按下时保持真实时刻，夹取只压上界', () => {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(circle(1000, STRONG_DON)))
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 980 })
  ruleset.applyInput({ type: 'press', action: 'centreRight', timeMs: 990 })

  const hit = hitAt(ruleset, 0)
  assert.equal(hit.strongResult, HitResult.LargeBonus)
  assert.equal(hit.strongJudgedAtMs, 990, '990 < S，不夹')
  assert.equal(hit.judgedAtMs, 980, '主判定的真实时刻')
})

test('块 A（已有字段不变）：鼓卷与摇铃的既有字段不受新增字段影响', () => {
  // 鼓卷：头 1000、长 1000，tick 由谱面 tickRate 决定（与 TaikoRuleset.drumRollTickHit.test.mts 同一夹具）。
  // 摇铃：spinner 型（类型位 12），3000–3500。
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(taikoBeatmap(`256,192,1000,2,0,B|300:192,1,200\n256,192,3000,12,0,3500,0:0:0:0:`))
  const roll = ruleset.objectStates.find((o) => o.kind === 'drumroll') as TaikoDrumRollState
  const swell = ruleset.objectStates.find((o) => o.kind === 'swell') as TaikoSwellState
  assert.ok(roll && swell, '夹具里应当同时有鼓卷与摇铃')
  assert.equal(roll.ticks[0]!.judgedAtMs, null)
  assert.equal(roll.containerJudged, false)
  assert.equal(swell.judged, false)
  assert.equal(swell.result, null)

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: roll.ticks[0]!.time + 7 })

  assert.equal(roll.ticks[0]!.judgedAtMs, roll.ticks[0]!.time + 7, '鼓卷 tick 的判定时刻仍是按下时刻（18g 既有行为）')
  assert.equal(roll.ticks[0]!.judged, true)
  assert.equal(swell.judged, false, '摇铃未被触碰')
  assert.equal(swell.result, null)
})

test('块 A（访问器）：小节线与控制点在 loadBeatmap 后可只读访问，且与谱面一致', () => {
  const ruleset = new TaikoRuleset()
  // 120 BPM（beatLength 500），4/4：第 3000 ms 处的物件把谱面拉到 3000 ms，小节线应当有 0/2000 处的大节。
  const beatmap = taikoBeatmap(circle(3000, DON), 5, '[TimingPoints]\n0,500,4,2,0,100,1,0\n')
  ruleset.loadBeatmap(beatmap)
  assert.equal(ruleset.controlPointInfo, beatmap.controlPoints, '控制点是谱面自己的 ControlPointInfo，不另存副本')
  assert.equal(ruleset.controlPointInfo.timingPointAt(0).beatLength, 500, '控制点可查询')
  assert.ok(ruleset.barLineStates.length > 0, '谱面有时长，至少生成一条小节线')
  assert.ok(ruleset.barLineStates.some((line) => line.major && line.time === 0), '0 ms 是大节')
  for (const line of ruleset.barLineStates) assert.ok(Number.isFinite(line.time) && typeof line.major === 'boolean')
})
