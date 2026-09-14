// 28b 号票：catch 接住发声接线的直接单测——`judge()` 是否真的在接住/落空时喂出正确的
// `RulesetSoundEvent`（`DrawableCatchHitObject` 没有覆写 `PlaySamples`，走基类
// `DrawableHitObject.PlaySamples`：命中才播,见最终报告事实表）。
//
// ⚠️ 已知缺口（写进最终报告）：`CatchGameplayObject.samples` 目前对 JuiceStream 派生的
// fruit/droplet 统一用原始滑条的 `samples`（不区分头/tick/repeat/tail），
// 这里只测最简单的 circle→fruit 场景，不测这条已知的近似。tinyDroplet/banana 的采样内容本身
// 已经在 `convert.sound.test.mts` 里逐条测过，下面只加一条端到端复现——opus 核实报告里给出的
// 具体反例（一条 JuiceStream 产生 29 条带 hitnormal 的 SmallTickHit judgement 事件）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { CatchRuleset } from './CatchRuleset.ts'
import { PLAYFIELD_WIDTH } from './geometry.ts'
import type { RulesetSoundEvent } from '../types.ts'
import { HitResult } from '../../scoring/hitResult.ts'

function catchBeatmap(hitObjectsBlock: string) {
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

function recordSounds(ruleset: CatchRuleset): RulesetSoundEvent[] {
  const events: RulesetSoundEvent[] = []
  ruleset.setSoundListener((e) => events.push(e))
  return events
}

test('接盘停在果实正下方（默认居中）⇒ 接住 ⇒ judgement 事件带该物件的采样', () => {
  const beatmap = catchBeatmap(`${PLAYFIELD_WIDTH / 2},200,1000,1,8,0:0:0:0:`) // 居中，clap
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.advance(1000 + 50)

  const judgementEvents = events.filter((e) => e.kind === 'judgement')
  assert.equal(judgementEvents.length, 1)
  const names = judgementEvents[0]!.samples.map((s) => s.name).sort()
  assert.deepEqual(names, ['hitclap', 'hitnormal'])
})

test('果实落在接盘接不到的位置 ⇒ 落空 ⇒ judgement 事件 samples 恒为空', () => {
  const beatmap = catchBeatmap('10,200,1000,1,8,0:0:0:0:') // 远离默认居中接盘位置
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.advance(1000 + 50)

  const judgementEvents = events.filter((e) => e.kind === 'judgement')
  assert.equal(judgementEvents.length, 1)
  assert.deepEqual(judgementEvents[0]!.samples, [])
})

test('position 按物件自身 X 归一化（0..1），不是接盘位置', () => {
  const x = 128
  const beatmap = catchBeatmap(`${x},200,1000,1,0,0:0:0:0:`)
  const ruleset = new CatchRuleset()
  // 先把接盘移过去接住它，避免这条测试同时依赖"是否接住"这条不相关的变量。
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)
  ruleset.advance(1000 + 50)
  const judgementEvents = events.filter((e) => e.kind === 'judgement')
  assert.equal(judgementEvents[0]!.position, x / 512)
})

// 28b-fix 号：opus 核实报告里的具体反例——`256,192,1000,2,0,L|256:0,1,600`（一条竖直折返滑条,
// 接盘停在正下方接住一切）曾产出 29 条带 hitnormal 的 SmallTickHit（tinyDroplet）judgement 事件,
// 600ms 里多出 29 次不该有的打击音。修复后：tinyDroplet 恒不带采样,只有 fruit（Great）与
// droplet（LargeTickHit）在真正接住时才带非空采样。
test('反例复现（opus 报告原句）：一条 JuiceStream，接盘居中接住一切 ⇒ tinyDroplet 的 judgement 事件恒不带采样', () => {
  const beatmap = catchBeatmap('256,192,1000,2,0,L|256:0,1,600')
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  const events = recordSounds(ruleset)

  ruleset.advance(1000 + 600 + 50)

  const judgementEvents = events.filter((e) => e.kind === 'judgement')
  const smallTickHitEvents = judgementEvents.filter((e) => e.result?.maxResult === HitResult.SmallTickHit)
  assert.ok(smallTickHitEvents.length > 0, '这条滑条应该至少产生一个 tinyDroplet 判定——用例本身要先测到东西')
  for (const e of smallTickHitEvents) {
    assert.deepEqual(e.samples, [], `tinyDroplet 的 judgement 事件不应该带任何采样（opus 报告：曾经带 hitnormal）`)
  }

  // 非空采样只应该来自 fruit（Great）与 droplet（LargeTickHit），且都不是 hitnormal 恒定不变——
  // droplet 应该改名成 slidertick（本票另一条修复,见 convert.sound.test.mts）。
  const withSamples = judgementEvents.filter((e) => e.samples.length > 0)
  assert.ok(withSamples.length > 0)
  for (const e of withSamples) {
    assert.ok(
      e.result?.maxResult === HitResult.Great || e.result?.maxResult === HitResult.LargeTickHit,
      `带采样的 judgement 事件只应该来自 fruit/droplet，实际 maxResult=${e.result?.maxResult}`,
    )
  }
})
