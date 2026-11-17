// 25e 号票段 0：osu! 的输入事件通知（`ModeRuleset.setInputListener`）。
//
// seam 只取 ModeRuleset 的公开接口（loadBeatmap / applyInput / setInputListener / setSoundListener /
// getScoreState）、replay/patch.ts 的公开函数、ReplayPlayer.advanceTo 与 autoplay 生成器。
// osu 的通知 action 是 `OsuInputEvent.action`（'primary' / 'secondary'）；没有动作的按下与合并的
// 松开（kind:'up'）分别给 undefined。自动挡的帧不带 action（autoplay/osu.ts），所以它的通知也是 undefined。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { OsuRuleset, type OsuInputEvent } from './OsuRuleset.ts'
import type { RulesetInputEvent, RulesetSoundEvent } from '../types.ts'
import { generateOsuAutoplayFrames } from '../../replay/autoplay/osu.ts'
import { ReplayPlayer } from '../../replay/player.ts'
import { attachPlaybackPatch, attachRecordingPatch } from '../../replay/patch.ts'

function beatmapWith(objectsOsu: string): ReturnType<typeof parseBeatmap> {
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 0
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

const CIRCLE_AT_1000 = '256,192,1000,1,0,0:0:0:0:'
const CIRCLE_AT_1500 = '100,100,1500,1,0,0:0:0:0:'

function recordInputs(ruleset: OsuRuleset): RulesetInputEvent[] {
  const events: RulesetInputEvent[] = []
  ruleset.setInputListener((e) => events.push(e))
  return events
}

function recordSounds(ruleset: OsuRuleset): RulesetSoundEvent[] {
  const events: RulesetSoundEvent[] = []
  ruleset.setSoundListener((e) => events.push(e))
  return events
}

test('U1 自动游玩：生成的帧经 ReplayPlayer.advanceTo 施加，通知按序收到每个按下与合并松开的时刻', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmapWith([CIRCLE_AT_1000, CIRCLE_AT_1500].join('\n')))
  const events = recordInputs(ruleset)
  const frames = generateOsuAutoplayFrames(ruleset)
  // 153：物件之间有缓动的移动帧，按下 / 松开仍是每个圆圈一对。
  assert.equal(frames.filter((f) => (f.action as { kind: string }).kind !== 'move').length, 4, '两个圆圈各一对按下/松开')
  assert.ok(frames.some((f) => (f.action as { kind: string }).kind === 'move'), '圆圈之间有缓动的移动帧')

  const patch = attachPlaybackPatch(ruleset)
  const player = new ReplayPlayer(frames, patch.originalApplyInput)
  player.advanceTo(ruleset, 2000)

  // 25e：自动挡的按下帧带动作（按键计数器在 autoplay 里数左右键）；两个圆圈相隔 499 ms，都是默认的左键 primary。松开是合并的 kind:'up'，没有动作；167 起落在官方抬键帧（物件结束 + 50 ms）上。
  assert.deepEqual(events, [
    { type: 'press', action: 'primary', timeMs: 1000 },
    { type: 'release', action: undefined, timeMs: 1050 },
    { type: 'press', action: 'primary', timeMs: 1500 },
    { type: 'release', action: undefined, timeMs: 1550 },
  ])
})

test('带动作的按下与松开都发：直接 applyInput，动作照原样给出', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmapWith(CIRCLE_AT_1000))
  const events = recordInputs(ruleset)

  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000, action: 'primary' })
  ruleset.applyInput({ kind: 'actionUp', x: 256, y: 192, timeMs: 1100, action: 'primary' })

  assert.deepEqual(events, [
    { type: 'press', action: 'primary', timeMs: 1000 },
    { type: 'release', action: 'primary', timeMs: 1100 },
  ])
})

test('applyInput 自己静默丢弃的输入不发通知：没有动作的 actionUp、移动帧', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmapWith(CIRCLE_AT_1000))
  const events = recordInputs(ruleset)

  ruleset.applyInput({ kind: 'move', x: 256, y: 192, timeMs: 1050 })
  ruleset.applyInput({ kind: 'actionUp', x: 256, y: 192, timeMs: 1100 })

  assert.deepEqual(events, [])
})

test('合并松开 kind:up：通知是一次不指明动作的 release', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmapWith(CIRCLE_AT_1000))
  const events = recordInputs(ruleset)

  ruleset.applyInput({ kind: 'up', x: 256, y: 192, timeMs: 1200 })

  assert.deepEqual(events, [{ type: 'release', action: undefined, timeMs: 1200 }])
})

test('heldOnly 的按下（AL/SG 门拦下）：只记按住状态，但这次按下已施加，通知照发，并带 blocked（光标据此闪红，InputBlockingMod.cs:98）', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmapWith(CIRCLE_AT_1000))
  const events = recordInputs(ruleset)

  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000, action: 'secondary', heldOnly: true })

  assert.deepEqual(events, [{ type: 'press', action: 'secondary', timeMs: 1000, blocked: true }])
})

test('U3 观战：attachPlaybackPatch 生效时，从外面调 applyInput（模拟用户自己按）不产生通知', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmapWith(CIRCLE_AT_1000))
  const events = recordInputs(ruleset)
  attachPlaybackPatch(ruleset)

  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000, action: 'primary' })
  ruleset.applyInput({ kind: 'actionUp', x: 256, y: 192, timeMs: 1100, action: 'primary' })

  assert.deepEqual(events, [])
})

test('U4 暂停：attachRecordingPatch 的闸门为假时不产生通知，为真时照发一次', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmapWith(CIRCLE_AT_1000))
  const events = recordInputs(ruleset)
  let playing = false
  attachRecordingPatch(
    ruleset,
    () => {},
    () => playing,
  )

  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000, action: 'primary' })
  assert.deepEqual(events, [], '闸门为假：整条输入被丢弃，不发通知')

  playing = true
  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000, action: 'primary' })
  assert.deepEqual(events, [{ type: 'press', action: 'primary', timeMs: 1000 }])
})

test('U5 不变量：同一帧序列，挂了通知与没挂通知，getScoreState 与声音事件序列逐项相同', () => {
  const beatmap = beatmapWith([CIRCLE_AT_1000, CIRCLE_AT_1500].join('\n'))
  function run(withInputListener: boolean): { state: ReturnType<OsuRuleset['getScoreState']>; sounds: RulesetSoundEvent[] } {
    const ruleset = new OsuRuleset()
    ruleset.loadBeatmap(beatmap)
    const sounds = recordSounds(ruleset)
    if (withInputListener) recordInputs(ruleset)
    const frames = generateOsuAutoplayFrames(ruleset)
    // 不挂回放补丁的理由见 TaikoRuleset.input.test.mts 的 U5。
    const apply = (action: unknown): void => ruleset.applyInput(action as OsuInputEvent)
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
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmapWith(CIRCLE_AT_1000))
  recordInputs(ruleset)
  const direct = ruleset.applyInput.bind(ruleset)
  let calls = 0
  ruleset.applyInput = (input: OsuInputEvent) => {
    calls++
    direct(input)
  }

  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000, action: 'primary' })
  ruleset.applyInput({ kind: 'actionUp', x: 256, y: 192, timeMs: 1100, action: 'primary' })

  assert.equal(calls, 2, '两次外部调用各一次；通知路径里多出来的回调会让它超过 2')
})

test('setInputListener(null) 之后不再收到通知', () => {
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(beatmapWith(CIRCLE_AT_1000))
  const events = recordInputs(ruleset)

  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000, action: 'primary' })
  ruleset.setInputListener(null)
  ruleset.applyInput({ kind: 'actionUp', x: 256, y: 192, timeMs: 1100, action: 'primary' })

  assert.deepEqual(events, [{ type: 'press', action: 'primary', timeMs: 1000 }])
})
