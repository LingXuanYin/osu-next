// 25e 号票段 0：catch 的输入事件通知（`ModeRuleset.setInputListener`）。
//
// seam 只取 ModeRuleset 的公开接口（loadBeatmap / applyInput / setInputListener / setSoundListener /
// getScoreState）、replay/patch.ts 的公开函数、ReplayPlayer.advanceTo 与 autoplay 生成器。
// catch 的 applyInput 对三种动作（moveLeft / moveRight / dash）都没有早退，每个按下与松开都发。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { CatchRuleset, type CatchInputEvent } from './CatchRuleset.ts'
import type { RulesetInputEvent, RulesetSoundEvent } from '../types.ts'
import { generateCatchAutoplayFrames } from '../../replay/autoplay/catch.ts'
import { ReplayPlayer } from '../../replay/player.ts'
import { attachPlaybackPatch, attachRecordingPatch } from '../../replay/patch.ts'

function catchBeatmap(hitObjectsBlock: string): ReturnType<typeof parseBeatmap> {
  return parseBeatmap(
    `osu file format v128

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

const FRUIT_AT_1000 = '100,100,1000,1,0,0:0:0:0:'
const FRUIT_AT_1500 = '400,100,1500,1,0,0:0:0:0:'

function recordInputs(ruleset: CatchRuleset): RulesetInputEvent[] {
  const events: RulesetInputEvent[] = []
  ruleset.setInputListener((e) => events.push(e))
  return events
}

function recordSounds(ruleset: CatchRuleset): RulesetSoundEvent[] {
  const events: RulesetSoundEvent[] = []
  ruleset.setSoundListener((e) => events.push(e))
  return events
}

test('U1 自动游玩：生成的帧经 ReplayPlayer.advanceTo 施加，通知按序收到每个按下与松开的动作与时刻（含冲刺）', () => {
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap([FRUIT_AT_1000, FRUIT_AT_1500].join('\n')))
  const events = recordInputs(ruleset)
  const frames = generateCatchAutoplayFrames(ruleset)
  assert.ok(frames.length > 2, '自动游玩应当有移动与冲刺帧')

  // 249：位置帧（`position`）不是按键，不发通知；通知只来自动作集合变化的按下 / 松开（官方帧的 `Actions`）。
  const keyFrames = frames.filter((f) => (f.action as { action: string }).action !== 'position')
  const expected = keyFrames.map((f) => {
    const input = f.action as CatchInputEvent
    return { type: input.pressed ? 'press' : 'release', action: input.action, timeMs: input.timeMs }
  })
  // 100 → 400 在 500 ms 内（0.6 px/ms，超过走路速度 0.5）需要冲刺：官方分「先冲刺再走」两段，冲刺按下之后必有松开。
  assert.ok(expected.some((e) => e.action === 'dash' && e.type === 'press'), '需要冲刺的一段应当有冲刺按下')
  assert.ok(expected.some((e) => e.action === 'dash' && e.type === 'release'), '冲刺按下之后应当松开')
  assert.ok(expected.some((e) => e.action === 'moveLeft'), '向左走（256 → 100）应当有 moveLeft')
  assert.ok(expected.some((e) => e.action === 'moveRight'), '向右走（100 → 400）应当有 moveRight')

  const patch = attachPlaybackPatch(ruleset)
  const player = new ReplayPlayer(frames, patch.originalApplyInput)
  player.advanceTo(ruleset, 2000)

  assert.deepEqual(events, expected)
})

test('按下与松开都发：直接 applyInput，冲刺与移动的按下、松开照原样给出', () => {
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(FRUIT_AT_1000))
  const events = recordInputs(ruleset)

  ruleset.applyInput({ action: 'dash', pressed: true, timeMs: 1000 })
  ruleset.applyInput({ action: 'moveLeft', pressed: true, timeMs: 1010 })
  ruleset.applyInput({ action: 'moveLeft', pressed: false, timeMs: 1100 })
  ruleset.applyInput({ action: 'dash', pressed: false, timeMs: 1200 })

  assert.deepEqual(events, [
    { type: 'press', action: 'dash', timeMs: 1000 },
    { type: 'press', action: 'moveLeft', timeMs: 1010 },
    { type: 'release', action: 'moveLeft', timeMs: 1100 },
    { type: 'release', action: 'dash', timeMs: 1200 },
  ])
})

test('U3 观战：attachPlaybackPatch 生效时，从外面调 applyInput（模拟用户自己按）不产生通知', () => {
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(FRUIT_AT_1000))
  const events = recordInputs(ruleset)
  attachPlaybackPatch(ruleset)

  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
  ruleset.applyInput({ action: 'moveRight', pressed: false, timeMs: 1100 })

  assert.deepEqual(events, [])
})

test('U4 暂停：attachRecordingPatch 的闸门为假时不产生通知，为真时照发一次', () => {
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(FRUIT_AT_1000))
  const events = recordInputs(ruleset)
  let playing = false
  attachRecordingPatch(
    ruleset,
    () => {},
    () => playing,
  )

  ruleset.applyInput({ action: 'dash', pressed: true, timeMs: 1000 })
  assert.deepEqual(events, [], '闸门为假：整条输入被丢弃，不发通知')

  playing = true
  ruleset.applyInput({ action: 'dash', pressed: true, timeMs: 1000 })
  assert.deepEqual(events, [{ type: 'press', action: 'dash', timeMs: 1000 }])
})

test('U5 不变量：同一帧序列，挂了通知与没挂通知，getScoreState 与声音事件序列逐项相同', () => {
  const beatmap = catchBeatmap([FRUIT_AT_1000, FRUIT_AT_1500].join('\n'))
  function run(withInputListener: boolean): { state: ReturnType<CatchRuleset['getScoreState']>; sounds: RulesetSoundEvent[] } {
    const ruleset = new CatchRuleset()
    ruleset.loadBeatmap(beatmap)
    const sounds = recordSounds(ruleset)
    if (withInputListener) recordInputs(ruleset)
    const frames = generateCatchAutoplayFrames(ruleset)
    // 不挂回放补丁的理由见 TaikoRuleset.input.test.mts 的 U5。
    const apply = (action: unknown): void => ruleset.applyInput(action as CatchInputEvent)
    new ReplayPlayer(frames, apply).advanceTo(ruleset, 2500)
    return { state: ruleset.getScoreState(), sounds }
  }

  const without = run(false)
  const withListener = run(true)

  assert.ok(without.sounds.length > 0, '声音事件不能是空的，否则这条比较没有意义')
  assert.ok(without.state.judgedCount > 0, '判定不能是空的，否则这条比较没有意义')
  assert.deepEqual(withListener.state, without.state)
  assert.deepEqual(withListener.sounds, without.sounds)
})

test('U5b 不变量：挂着通知监听时，外面的两次 applyInput 只让 applyInput 被调用两次（通知路径不回调 applyInput，I1 的结构面）', () => {
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(FRUIT_AT_1000))
  recordInputs(ruleset)
  const direct = ruleset.applyInput.bind(ruleset)
  let calls = 0
  ruleset.applyInput = (input: CatchInputEvent) => {
    calls++
    direct(input)
  }

  ruleset.applyInput({ action: 'dash', pressed: true, timeMs: 1000 })
  ruleset.applyInput({ action: 'dash', pressed: false, timeMs: 1100 })

  assert.equal(calls, 2, '两次外部调用各一次；通知路径里多出来的回调会让它超过 2')
})

test('setInputListener(null) 之后不再收到通知', () => {
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(catchBeatmap(FRUIT_AT_1000))
  const events = recordInputs(ruleset)

  ruleset.applyInput({ action: 'dash', pressed: true, timeMs: 1000 })
  ruleset.setInputListener(null)
  ruleset.applyInput({ action: 'dash', pressed: false, timeMs: 1100 })

  assert.deepEqual(events, [{ type: 'press', action: 'dash', timeMs: 1000 }])
})
