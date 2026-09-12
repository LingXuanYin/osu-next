import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { TaikoRuleset, type TaikoHitState, type TaikoDrumRollState, type TaikoSwellState } from '../../modes/taiko/TaikoRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { generateTaikoAutoplayFrames } from './taiko.ts'
import { ReplayPlayer } from '../player.ts'
import { attachPlaybackPatch } from '../patch.ts'

function taikoBeatmap(objectsOsu: string): ReturnType<typeof parseBeatmap> {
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
${objectsOsu}
`,
    { onWarning: () => {} },
  )
}

// hitSound 位：0=normal(don), 2=whistle(kat), 4=finish(strong don), 6=whistle+finish(strong kat)
function circle(time: number, hitSound: number): string {
  return `256,192,${time},1,${hitSound},0:0:0:0:`
}
function slider(time: number, hitSound = 0): string {
  return `256,192,${time},2,${hitSound},B|300:192,1,200`
}
function spinner(time: number, endTime: number): string {
  return `256,192,${time},12,0,${endTime},0:0:0:0:`
}

test('taiko autoplay：咚/咔/大音符 + 鼓卷 + 摇铃全部命中，不掉连', () => {
  const beatmap = taikoBeatmap(
    [
      circle(1000, 0), // don
      circle(1500, 2), // kat
      circle(2000, 4), // 大 don（finish）
      slider(3000), // 鼓卷
      spinner(5000, 5600), // 摇铃
    ].join('\n'),
  )
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const frames = generateTaikoAutoplayFrames(ruleset)
  assert.ok(frames.length > 0)
  for (let i = 1; i < frames.length; i++) assert.ok(frames[i]!.timeMs >= frames[i - 1]!.timeMs)

  const patch = attachPlaybackPatch(ruleset)
  const player = new ReplayPlayer(frames, patch.originalApplyInput)
  player.advanceTo(ruleset, 6000)

  const state = ruleset.getScoreState()
  assert.equal(ruleset.isComplete(), true)
  assert.equal(state.hasFailed, false)

  const [don, kat, strongDon] = ruleset.objectStates as [TaikoHitState, TaikoHitState, TaikoHitState]
  assert.equal(don.result, HitResult.Great)
  assert.equal(kat.result, HitResult.Great)
  assert.equal(strongDon.result, HitResult.Great)
  assert.equal(strongDon.isStrong, true)
  assert.equal(strongDon.strongResult, HitResult.LargeBonus, '大音符第二击应该命中，拿到强击奖励')

  const roll = ruleset.objectStates[3] as TaikoDrumRollState
  assert.equal(roll.containerJudged, true)
  for (const tick of roll.ticks) assert.equal(tick.result, HitResult.SmallBonus, '鼓卷每个 tick 都应该被敲中')

  const swell = ruleset.objectStates[4] as TaikoSwellState
  assert.equal(swell.judged, true)
  assert.equal(swell.result, HitResult.LargeBonus, '摇铃应该在结束前就凑满 requiredHits')

  assert.equal(state.combo, 3, '鼓卷/摇铃 bonus 判定不进连击通道，也不会打断已有连击')
  assert.equal(state.highestCombo, 3, '三个真正的"打"物件（don/kat/大 don）全部命中形成的最高连击')
})
