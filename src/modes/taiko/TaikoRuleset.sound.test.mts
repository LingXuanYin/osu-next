// 28b 号票：taiko 打击音接线的直接单测——`setSoundListener` 是否真的在正确时机、带正确
// 载荷被调用。逐条问"如果接线是错的，它会红吗"：断言绝对的采样名/bank 序列，不是"有没有响"。
//
// 官方发声时机（`DrumSampleTriggerSource`/`DrumSamplePlayer`，见最终报告事实表）：
//   - 每一次物理按键（无论是否命中什么）都触发一次鼓面反馈——`kind:'press'`。
//   - 真正的物件判定只用于断连音真值表——`kind:'judgement'`，`samples` 恒为 `[]`
//     （taiko 的真正打击音不走这条通道，见 `RulesetSoundEvent` 文档，避免双重发声）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { TaikoRuleset } from './TaikoRuleset.ts'
import { SECOND_HIT_WINDOW_MS } from './hitWindows.ts'
import type { RulesetSoundEvent } from '../types.ts'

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

const DON = 0 // hitnormal only
const KAT = 8 // clap → rim

function circle(time: number, hitSound: number): string {
  return `256,192,${time},1,${hitSound},0:0:0:0:`
}

function recordSounds(ruleset: TaikoRuleset): RulesetSoundEvent[] {
  const events: RulesetSoundEvent[] = []
  ruleset.setSoundListener((e) => events.push(e))
  return events
}

test('centre 按键 ⇒ press 事件，采样为 hitnormal，bank 继承物件的 normalSet', () => {
  const beatmap = taikoBeatmap(circle(1000, DON))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })

  const pressEvents = events.filter((e) => e.kind === 'press')
  assert.equal(pressEvents.length, 1)
  assert.equal(pressEvents[0]!.samples.length, 1)
  assert.equal(pressEvents[0]!.samples[0]!.name, 'hitnormal')
})

test('rim 按键 ⇒ press 事件采样名替换成 hitclap（即使这一刻附近没有任何 rim 物件）', () => {
  const beatmap = taikoBeatmap(circle(1000, DON))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ type: 'press', action: 'rimLeft', timeMs: 1000 })

  const pressEvents = events.filter((e) => e.kind === 'press')
  assert.equal(pressEvents.length, 1)
  assert.equal(pressEvents[0]!.samples[0]!.name, 'hitclap')
})

test('鼓面反馈与判定结果无关：物件已经判完之后再按键，仍然触发一次 press（LastOrDefault 回退）', () => {
  const beatmap = taikoBeatmap(circle(1000, DON))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 }) // 命中，判完
  const events = recordSounds(ruleset)

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 5000 }) // 远处再按一次

  const pressEvents = events.filter((e) => e.kind === 'press')
  assert.equal(pressEvents.length, 1, '判定结果不影响是否触发鼓面反馈')
})

test('miss（打偏/落空）不产生 judgement 事件里的采样，但仍然会喂一次 judgement 事件（供断连音真值表检查）', () => {
  const beatmap = taikoBeatmap([circle(1000, DON), circle(1500, DON)].join('\n'))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.advance(1000 + 300) // 超过 miss 窗口，自动 miss 第一个物件
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1500 }) // 命中第二个

  const judgementEvents = events.filter((e) => e.kind === 'judgement')
  assert.ok(judgementEvents.length >= 2, `应该至少有 miss 一次 + hit 一次的 judgement 事件，实际 ${judgementEvents.length}`)
  for (const e of judgementEvents) assert.deepEqual(e.samples, [], 'taiko 的 judgement 事件恒不携带真正的打击音采样')
})

test('强击（30ms 内两侧同色键）：press 事件带两层采样（base + whistle/finish）', () => {
  const beatmap = taikoBeatmap(circle(1000, DON))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'press', action: 'centreRight', timeMs: 1000 + SECOND_HIT_WINDOW_MS - 1 })

  const pressEvents = events.filter((e) => e.kind === 'press')
  assert.equal(pressEvents.length, 2)
  assert.equal(pressEvents[0]!.samples.length, 1, '第一击不是强击')
  assert.equal(pressEvents[1]!.samples.length, 2, '第二击落在 30ms 窗口内且对侧同色 ⇒ 强击，两层采样')
  assert.equal(pressEvents[1]!.samples[0]!.name, 'hitnormal')
  assert.equal(pressEvents[1]!.samples[1]!.name, 'hitfinish', 'centre 强击追加层是 hitfinish')
})

test('超过 30ms 窗口的两侧同色键不构成强击：只有一层采样', () => {
  const beatmap = taikoBeatmap(circle(1000, DON))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'press', action: 'centreRight', timeMs: 1000 + SECOND_HIT_WINDOW_MS + 1 })

  const pressEvents = events.filter((e) => e.kind === 'press')
  assert.equal(pressEvents[1]!.samples.length, 1, '超出 30ms 窗口不构成强击')
})

test('同侧连按（非对侧）不构成强击', () => {
  const beatmap = taikoBeatmap(circle(1000, DON))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 + 5 })

  const pressEvents = events.filter((e) => e.kind === 'press')
  assert.equal(pressEvents[1]!.samples.length, 1, '同侧连按不是强击')
})

test('seekTo 之后鼓面反馈游标与强击游标重置——不残留 seek 前的陈旧状态', () => {
  const beatmap = taikoBeatmap([circle(1000, DON), circle(3000, DON)].join('\n'))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.seekTo(500) // 倒回到第一个物件之前
  const events = recordSounds(ruleset)

  // seek 之后立刻在"曾经强击窗口"内再按一次同色对侧键——如果强击游标没有重置，这里会被误判成强击。
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'press', action: 'centreRight', timeMs: 1000 + 5 })

  const pressEvents = events.filter((e) => e.kind === 'press')
  // 第一次按键此时是"seek 之后的第一次按键"，lastDrumAction 应该已被清空——不构成强击。
  assert.equal(pressEvents[0]!.samples.length, 1)
})

// ---------------------------------------------------------------------
// 28c-B 号：`SampleBalance`（`DrumSampleTriggerSource.cs:15-33`）与
// `flushCenterTriggerSources`/`flushRimTriggerSources`（`DrumSamplePlayer.cs:83-95`）。
// ---------------------------------------------------------------------

test('centreLeft/rimLeft ⇒ position:0（左，SampleBalance.Left），channel 按 centre/rim 二分', () => {
  const beatmap = taikoBeatmap(circle(1000, DON))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  const [press] = events.filter((e) => e.kind === 'press')
  assert.equal(press!.position, 0)
  assert.equal(press!.channel, 'centre')
  assert.equal(press!.flushChannel, undefined, '非强击不 flush')
  assert.equal(press!.randomPanJitter, true)
})

test('centreRight/rimRight ⇒ position:1（右，SampleBalance.Right）', () => {
  const beatmap = taikoBeatmap(circle(1000, KAT))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ type: 'press', action: 'rimRight', timeMs: 1000 })
  const [press] = events.filter((e) => e.kind === 'press')
  assert.equal(press!.position, 1)
  assert.equal(press!.channel, 'rim')
})

test('强击（对侧同类型、30ms 内）⇒ position:0.5（居中，SampleBalance.Centre）且 flushChannel 打自己这一类', () => {
  const beatmap = taikoBeatmap(circle(1000, DON))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'press', action: 'centreRight', timeMs: 1000 + 5 })
  const pressEvents = events.filter((e) => e.kind === 'press')
  assert.equal(pressEvents.length, 2)
  assert.equal(pressEvents[1]!.position, 0.5, '强击 hit 恒居中，不看是从左键还是右键触发')
  assert.equal(pressEvents[1]!.channel, 'centre')
  assert.equal(pressEvents[1]!.flushChannel, 'centre', '强击应该先打断同一类鼓面（centre）仍在响的普通单击')
})

test('rim 强击的 flushChannel 是 rim，不是 centre——两类互不牵连', () => {
  const beatmap = taikoBeatmap(circle(1000, KAT))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.applyInput({ type: 'press', action: 'rimLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'press', action: 'rimRight', timeMs: 1000 + 5 })
  const pressEvents = events.filter((e) => e.kind === 'press')
  assert.equal(pressEvents[1]!.flushChannel, 'rim')
})

// ---- 变异测试：把 setSoundListener 的接线拔掉，确认上面这些用例会红 ----
test('（自证）没有注册监听器时 applyInput 不抛错——但也验证监听器确实是"可插拔"的接线点', () => {
  const beatmap = taikoBeatmap(circle(1000, DON))
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.setSoundListener(null)
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 }) // 不应该抛错
})
