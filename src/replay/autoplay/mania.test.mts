import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset, type ManiaInputEvent } from '../../modes/mania/ManiaRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { ScoreRank } from '../../scoring/rank.ts'
import { generateManiaAutoplayFrames } from './mania.ts'
import { ReplayPlayer } from '../player.ts'

function maniaBeatmap(hitObjectLines: string) {
  const text = `osu file format v14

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
${hitObjectLines}
`
  return parseBeatmap(text, { onWarning: () => {} })
}

test('mania autoplay：混合 tap/hold、跨列，全部命中最高档且不丢连击（全连）', () => {
  // 4K：列宽 128（512/4）。x=64→col0, 192→col1, 320→col2, 448→col3。
  const beatmap = maniaBeatmap(
    [
      '64,192,1000,1,0,0:0:0:0:', // tap, col0
      '192,192,1500,1,0,0:0:0:0:', // tap, col1
      '320,192,2000,128,0,2600:0:0:0:0:', // hold, col2, 2000..2600
      '448,192,3000,1,0,0:0:0:0:', // tap, col3
    ].join('\n'),
  )

  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmap)
  const frames = generateManiaAutoplayFrames(ruleset)
  assert.equal(frames.length, 8, '3 个 tap（各 press+release=6）+ 1 个 hold（press+release=2）')

  const player = new ReplayPlayer(frames, (action) => ruleset.applyInput(action as ManiaInputEvent))
  player.advanceTo(ruleset, 4000)

  const state = ruleset.getScoreState()
  assert.equal(ruleset.isComplete(), true)
  assert.equal(state.hasFailed, false)
  assert.equal(state.judgedCount, state.totalCount, '全部会产生判定的部分都判完了')
  assert.equal(state.rank, ScoreRank.X, '全连、全部最高档 ⇒ 排名 X（SS）')

  for (const obj of ruleset.columnObjects) {
    if (obj.kind === 'tap') {
      assert.equal(obj.result, HitResult.Perfect, `col${obj.column} tap 应为 Perfect（0 偏移）`)
    } else {
      assert.equal(obj.headResult, HitResult.Perfect, 'hold 头应为 Perfect')
      assert.equal(obj.tailResult, HitResult.Perfect, 'hold 尾应为 Perfect（0 偏移落在最窄窗口内）')
      assert.equal(obj.bodyBroken, false, 'autoplay 全程按住，不应该出现提前松手')
    }
  }
})
