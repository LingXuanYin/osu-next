// #159：`OsuRuleset.hasJudgeableCircleAt`——触屏映射判「直接触点」用（官方 `OsuInputManager.CheckScreenSpaceActionPressJudgeable`）。
// 期望由夹具里的圆心、半径与 preempt 算出，不手抄像素。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { OsuRuleset } from './OsuRuleset.ts'

function load(lines: string[]): OsuRuleset {
  const rs = new OsuRuleset()
  rs.loadBeatmap(
    parseBeatmap(
      `osu file format v14

[General]
Mode: 0
StackLeniency: 0

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${lines.join('\n')}
`,
      { onWarning: () => {} },
    ),
  )
  return rs
}

test('圆内且已进入存活期 → 真；圆外、存活期之前 → 假', () => {
  const rs = load(['100,100,2000,1,0,0:0:0:0:'])
  const c = rs.circleStates[0]!
  const appear = c.time - c.preemptMs
  assert.equal(rs.hasJudgeableCircleAt(appear, c.x, c.y), true)
  assert.equal(rs.hasJudgeableCircleAt(appear - 1, c.x, c.y), false, '还没出现')
  assert.equal(rs.hasJudgeableCircleAt(c.time, c.x + c.radius * 0.99, c.y), true, '圆内贴边')
  assert.equal(rs.hasJudgeableCircleAt(c.time, c.x + c.radius * 1.01, c.y), false, '圆外')
})

test('判完的圆圈不再算（官方 CanBeHit = !AllJudged）', () => {
  const rs = load(['100,100,2000,1,0,0:0:0:0:'])
  const c = rs.circleStates[0]!
  rs.advance(c.time)
  rs.applyInput({ kind: 'down', x: c.x, y: c.y, timeMs: c.time, action: 'primary' })
  assert.equal(rs.circleStates[0]!.judged, true, '前提：按中之后已判')
  assert.equal(rs.hasJudgeableCircleAt(c.time + 1, c.x, c.y), false)
})

test('滑条头也算', () => {
  const rs = load(['300,200,2000,2,0,L|400:200,1,100'])
  const head = rs.circleStates[0]!
  assert.ok(head.sliderRef, '前提：这是滑条头')
  assert.equal(rs.hasJudgeableCircleAt(head.time, head.x, head.y), true)
})
