// 249：回放 / autoplay 的位置帧（`CatchPositionEvent.glideTo`）。官方 `CatchFramedReplayInputHandler.CollectReplayInputs`
// 在相邻两帧之间按时间线性插值接盘位置（`:24`），`CatcherArea.Update` 优先用它而不是积分按键（`CatcherArea.cs:88-91`）。
//
// seam 只取 ModeRuleset 的公开接口（loadBeatmap / applyInput / advance / seekTo / catcherX / getScoreState）与 ReplayPlayer、autoplay 生成器。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { demoOsuText } from '../../testing/demoBeatmaps.ts'
import { CatchRuleset } from './CatchRuleset.ts'
import { generateCatchAutoplayFrames } from '../../replay/autoplay/catch.ts'
import { ReplayPlayer } from '../../replay/player.ts'
import { attachPlaybackPatch } from '../../replay/patch.ts'

function catchBeatmap(hitObjectsBlock: string): ReturnType<typeof parseBeatmap> {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 2
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,0,0,50,1,0

[HitObjects]
${hitObjectsBlock}
`,
    { onWarning: () => {} },
  )
}

function loadDemoCatch(): ReturnType<typeof parseBeatmap> {
  return parseBeatmap(demoOsuText('catch'), { onWarning: () => {} })
}

test('带 glideTo 的位置事件：接盘在两帧之间线性滑动，到点停住，下一个位置事件接手', () => {
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap('256,100,9000,1,0,0:0:0:0:'))
  ruleset.advance(900)
  ruleset.applyInput({ action: 'position', x: 100, timeMs: 1000, glideTo: { x: 300, timeMs: 2000 } })
  assert.equal(ruleset.catcherX, 100, '事件到达的那一刻就在起点')

  ruleset.advance(1250)
  assert.equal(ruleset.catcherX, 150)
  ruleset.advance(1500)
  assert.equal(ruleset.catcherX, 200)
  ruleset.advance(2000)
  assert.equal(ruleset.catcherX, 300)
  ruleset.advance(2600)
  assert.equal(ruleset.catcherX, 300, '到点之后停在终点')

  ruleset.applyInput({ action: 'position', x: 50, timeMs: 2600 })
  ruleset.advance(2800)
  assert.equal(ruleset.catcherX, 50, '不带 glideTo 的位置事件：设一次位置，之后留在原地（Relax 的鼠标位置同款）')
})

test('滑动中按键不再积分位移（官方：有回放位置就不用 Speed * 方向 * dt）', () => {
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap('256,100,9000,1,0,0:0:0:0:'))
  ruleset.advance(900)
  ruleset.applyInput({ action: 'position', x: 100, timeMs: 1000, glideTo: { x: 300, timeMs: 2000 } })
  ruleset.applyInput({ action: 'moveLeft', pressed: true, timeMs: 1000 })
  ruleset.applyInput({ action: 'dash', pressed: true, timeMs: 1000 })
  ruleset.advance(1500)
  assert.equal(ruleset.catcherX, 200)
})

test('滑动的位置夹在 [0, 512]，朝向随位移方向', () => {
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap('256,100,9000,1,0,0:0:0:0:'))
  ruleset.advance(900)
  ruleset.applyInput({ action: 'position', x: 400, timeMs: 1000, glideTo: { x: 700, timeMs: 2000 } })
  ruleset.advance(1500)
  assert.equal(ruleset.catcherX, 512, '550 夹到 512')
  assert.equal(ruleset.catcherVisualDirection, 1)
  ruleset.applyInput({ action: 'position', x: 300, timeMs: 1500, glideTo: { x: 100, timeMs: 1600 } })
  ruleset.advance(1550)
  assert.equal(ruleset.catcherX, 200)
  assert.equal(ruleset.catcherVisualDirection, -1)
})

// 回放 seek：`seekTo(M)` 之后的接盘位置与成绩，等于「从零只推进到 M」的（`seekProperty.test.mts` 的契约），位置帧的滑动也要被 `resyncCatcherPosition` 重放出来。
test('autoplay 的位置帧与 seek：演示谱面上 seekTo(M) 与从零推进到 M 的接盘位置、成绩一致', () => {
  const beatmap = loadDemoCatch()
  const STEP = 1000 / 60
  function play(untilMs: number): { ruleset: CatchRuleset; player: ReplayPlayer } {
    const ruleset = new CatchRuleset()
    ruleset.loadBeatmap(beatmap)
    const frames = generateCatchAutoplayFrames(ruleset)
    const patch = attachPlaybackPatch(ruleset)
    const player = new ReplayPlayer(frames, patch.originalApplyInput)
    for (let k = 0; k * STEP <= untilMs; k++) player.advanceTo(ruleset, k * STEP)
    return { ruleset, player }
  }
  const snapshot = (r: CatchRuleset): unknown => {
    const s = r.getScoreState()
    return { x: r.catcherX, judged: s.judgedCount, combo: s.combo, score: s.totalScore, health: s.health, failed: s.hasFailed, hyper: r.isHyperDashing }
  }

  const full = play(45000)
  for (const m of [5000, 12000, 16000, 16429, 18000, 24000, 33000, 43500]) {
    const target = Math.round(m / STEP) * STEP
    const expected = snapshot(play(target).ruleset)
    full.ruleset.seekTo(target)
    full.player.seekTo(target)
    assert.deepEqual(snapshot(full.ruleset), expected, `seekTo(${target.toFixed(1)}) 之后与从零推进到同一时刻不一致`)
    // 再向前推进回去：后面的位置帧还要被正常喂出（`player.seekTo` 重置游标）
    for (let k = Math.round(target / STEP) + 1; k * STEP <= 45000; k++) full.player.advanceTo(full.ruleset, k * STEP)
    assert.equal(full.ruleset.getScoreState().hasFailed, false, `seek 到 ${target.toFixed(1)} 再播到底不应失败`)
    assert.equal(full.ruleset.isComplete(), true)
  }
})
