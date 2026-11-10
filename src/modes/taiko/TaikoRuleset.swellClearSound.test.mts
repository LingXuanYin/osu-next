// 39j：旧版摇铃的完成音（官方 `LegacySwell.cs:109`、`:171-178`：`clearSample = new SkinnableSound(new SampleInfo("spinner-osu"))`，命中时 `Play()`，`samplePlayed` 保证每次进入 Hit 只响一次）。
// 它是普通 `SampleInfo`，不是 `HitSampleInfo`，所以 taiko 转换器的音效前缀不作用于它（`TaikoLegacySkinTransformer.GetSample` 只对 `HitSampleInfo` 套 `LegacyTaikoSampleInfo`，`:241-246`）：
// 按名字 `spinner-osu` 沿皮肤链取样本，不加 `taiko-` 前缀；取样本时看的名字就是事件里 `lookupNames` 的那一个。
// 只有渲染器确认皮肤走的是旧版摇铃（门 `spinner-circle`）时才响：内置摇铃没有这个音。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { TaikoRuleset } from './TaikoRuleset.ts'
import type { RulesetSoundEvent } from '../types.ts'

function swellRuleset(): TaikoRuleset {
  const beatmap = parseBeatmap(
    `osu file format v14

[General]
Mode: 1

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
256,192,1000,12,0,3000,0:0:0:0:
`,
    { onWarning: () => {} },
  )
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(beatmap)
  return ruleset
}

function oneshots(ruleset: TaikoRuleset): RulesetSoundEvent[] {
  const events: RulesetSoundEvent[] = []
  ruleset.setSoundListener((e) => {
    if (e.kind === 'oneshot') events.push(e)
  })
  return events
}

/** 交替按咚 / 咔把摇铃打满，返回完成那一刻之前的按键数。 */
function completeSwell(ruleset: TaikoRuleset): number {
  let presses = 0
  for (let i = 0; i < 400; i++) {
    if (ruleset.objectStates[0]!.kind === 'swell' && (ruleset.objectStates[0] as { judged: boolean }).judged) break
    ruleset.applyInput({ type: 'press', action: i % 2 === 0 ? 'centreLeft' : 'rimLeft', timeMs: 1100 + i * 5 })
    presses++
  }
  return presses
}

test('39j 旧版摇铃完成音：打开开关后，摇铃打满那一下发出 oneshot，样本名 spinner-osu，查找名只有 spinner-osu（不带 taiko- 前缀、不限制为只查皮肤）', () => {
  const ruleset = swellRuleset()
  ruleset.legacySwellClearSound = true
  const events = oneshots(ruleset)
  const presses = completeSwell(ruleset)
  assert.ok(presses >= 2, '前提：摇铃确实被打满了')
  assert.equal(events.length, 1)
  const sample = events[0]!.samples[0]!
  assert.equal(sample.name, 'spinner-osu')
  assert.deepEqual([...(sample.lookupNames ?? [])], ['spinner-osu'])
  assert.notEqual(sample.skinOnly, true, '官方沿整条皮肤链找，谱面自带的 spinner-osu 也算')
  assert.equal(sample.volume, 100)
})

test('39j 旧版摇铃完成音：没打满之前不响', () => {
  const ruleset = swellRuleset()
  ruleset.legacySwellClearSound = true
  const events = oneshots(ruleset)
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1100 })
  ruleset.applyInput({ type: 'press', action: 'rimLeft', timeMs: 1150 })
  assert.equal(events.length, 0)
})

test('39j 旧版摇铃完成音：没打满而到期（失败）不响', () => {
  const ruleset = swellRuleset()
  ruleset.legacySwellClearSound = true
  const events = oneshots(ruleset)
  ruleset.advance(3500)
  assert.equal((ruleset.objectStates[0] as { judged: boolean }).judged, true, '前提：已经按失败判了')
  assert.equal(events.length, 0)
})

test('39j 内置摇铃（开关没开）：打满也不响', () => {
  const ruleset = swellRuleset()
  const events = oneshots(ruleset)
  completeSwell(ruleset)
  assert.equal(events.length, 0)
})
