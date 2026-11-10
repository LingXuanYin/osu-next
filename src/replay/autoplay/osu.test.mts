import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { OsuRuleset } from '../../modes/osu/OsuRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { ScoreRank } from '../../scoring/rank.ts'
import { generateOsuAutoplayFrames } from './osu.ts'
import { ReplayPlayer } from '../player.ts'
import { attachPlaybackPatch } from '../patch.ts'

function osuBeatmap(hitObjectLines: string) {
  const text = `osu file format v14

[General]
Mode: 0

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${hitObjectLines}
`
  return parseBeatmap(text, { onWarning: () => {} })
}

test('osu! autoplay：圆圈 + 滑条（含 tick/尾）+ 转盘全部命中最高档，全连、rank=X', () => {
  const beatmap = osuBeatmap(
    [
      '256,192,1000,1,0,0:0:0:0:', // 独立圆圈
      '100,100,2000,2,0,L|300:100,1,200', // 直线滑条，1 个 tick + 尾（同 OsuRuleset.test.mts 夹具）
      '256,192,4000,12,0,7000,0:0:0:0:', // 转盘，3 秒
    ].join('\n'),
  )

  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const frames = generateOsuAutoplayFrames(ruleset)
  assert.ok(frames.length > 0)
  for (let i = 1; i < frames.length; i++) {
    assert.ok(frames[i]!.timeMs >= frames[i - 1]!.timeMs, '生成的帧必须按时间升序，供 ReplayPlayer 单向游标扫描')
  }

  const patch = attachPlaybackPatch(ruleset)
  const player = new ReplayPlayer(frames, patch.originalApplyInput)
  const endTimeMs = beatmap.hitObjects[beatmap.hitObjects.length - 1]!.time + 200
  player.advanceTo(ruleset, Math.max(endTimeMs, ruleset.spinnerStates[0]!.endTime + 50))

  const state = ruleset.getScoreState()
  assert.equal(ruleset.isComplete(), true)
  assert.equal(state.hasFailed, false)
  assert.equal(state.judgedCount, state.totalCount, '全部会产生判定的部分都判完了')
  assert.equal(state.rank, ScoreRank.X, '全部最高档命中 ⇒ rank X（SS）')

  const circle = ruleset.circleStates.find((c) => c.sliderRef === null)!
  assert.equal(circle.result, HitResult.Great)

  const slider = ruleset.sliderStates[0]!
  assert.equal(slider.head.result, HitResult.Great)
  for (const n of slider.nested) {
    assert.equal(n.result, n.kind === 'tail' ? HitResult.SliderTailHit : HitResult.LargeTickHit, `${n.kind} 应命中最高档`)
  }

  const spinner = ruleset.spinnerStates[0]!
  assert.equal(spinner.result, HitResult.Great, `转盘应达到 spinsRequired=${spinner.spinsRequired}，实际 totalRotationDeg=${spinner.totalRotationDeg}`)
  for (const t of spinner.ticks) assert.notEqual(t.result, HitResult.IgnoreMiss, '转盘 tick 不应该被 miss（500rpm 应远超所需转速）')
})

test('osu! autoplay：带 1 次折返的滑条（跟随球需要沿路径折返一次）全部命中', () => {
  // slides=2 ⇒ 一次折返，路径与「单次滑条」测试用例相同的直线几何。
  const beatmap = osuBeatmap('100,100,1000,2,0,L|300:100,2,200')
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const slider = ruleset.sliderStates[0]!
  assert.ok(slider.spanCount >= 2, '本用例要求至少一次折返才能验证 framesForSlider 的 reversed 分支')

  const frames = generateOsuAutoplayFrames(ruleset)
  const patch = attachPlaybackPatch(ruleset)
  const player = new ReplayPlayer(frames, patch.originalApplyInput)
  player.advanceTo(ruleset, slider.endTime + 100)

  assert.equal(slider.head.result, HitResult.Great)
  for (const n of slider.nested) {
    assert.equal(n.result, n.kind === 'tail' ? HitResult.SliderTailHit : HitResult.LargeTickHit, `折返滑条 ${n.kind} 应命中最高档`)
  }
  assert.equal(ruleset.getScoreState().rank, ScoreRank.X)
})

// 25e：按键计数器在 autoplay 里按「注入的动作」数左右键，所以生成的按下帧要带动作。规则照官方 `OsuAutoGenerator`
// （`pinned-b11b274d`，`:271-274` 的 `buttonIndex`、`:290` 的取键、`:306-320` 的「上一帧还按着就强制换手」）：
// 默认左键（primary）；与上一次抬键的间隔小于 `MIN_FRAME_SEPARATION_FOR_ALTERNATING`（266 ms，`:24`）就逐个换手；还按着同一个键时换到另一个键。
function downActions(frames: ReturnType<typeof generateOsuAutoplayFrames>): Array<[number, unknown]> {
  return frames.filter((f) => (f.action as { kind: string }).kind === 'down').map((f) => [f.timeMs, (f.action as { action?: unknown }).action])
}

test('osu! autoplay：按下帧带动作——默认左键，间隔不足 266 ms 逐个换手，隔得远了回到左键', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap(['256,192,1000,1,0,0:0:0:0:', '256,192,1100,1,0,0:0:0:0:', '256,192,1200,1,0,0:0:0:0:', '256,192,3000,1,0,0:0:0:0:'].join('\n')))
  assert.deepEqual(downActions(generateOsuAutoplayFrames(ruleset)), [
    [1000, 'primary'],
    [1100, 'secondary'],
    [1200, 'primary'],
    [3000, 'primary'],
  ])
})

test('osu! autoplay：滑条还按着左键时，落在它里面的圆圈换右键', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(osuBeatmap(['100,100,5000,2,0,L|300:100,1,200', '256,192,5300,1,0,0:0:0:0:'].join('\n')))
  assert.deepEqual(downActions(generateOsuAutoplayFrames(ruleset)), [
    [5000, 'primary'],
    [5300, 'secondary'],
  ])
})

test('osu! autoplay：带动作的帧不改判定——交替换手的一串圆圈加一个滑条照样全是 Great、rank X', () => {
  const beatmap = osuBeatmap(['256,192,1000,1,0,0:0:0:0:', '256,192,1100,1,0,0:0:0:0:', '256,192,1200,1,0,0:0:0:0:', '100,100,3000,2,0,L|300:100,1,200'].join('\n'))
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmap)
  const frames = generateOsuAutoplayFrames(ruleset)
  new ReplayPlayer(frames, attachPlaybackPatch(ruleset).originalApplyInput).advanceTo(ruleset, ruleset.sliderStates[0]!.endTime + 100)
  const state = ruleset.getScoreState()
  assert.equal(state.judgedCount, state.totalCount)
  assert.equal(state.rank, ScoreRank.X)
})
