// 39m 单测：旧版判定的「谁来画」规则表（osuLegacyJudgementPlan.ts）。期望值是官方 `OsuLegacySkinTransformer.cs:123-154`、`LegacySkin.cs:475-538` 的逐条字面推演，
// 各层用假的 `LegacyLayerView` 表达（谁有哪张图、答什么版本），不碰皮肤实现。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../../scoring/hitResult.ts'
import { planLegacyJudgement, type LegacyJudgementPlan, type LegacyLayerView } from './osuLegacyJudgementPlan.ts'

/** 假的一层：`animations` 是这一层答得出的动画名（`{名}-0` 或单张），`textures` 是答得出的单张图；`version` 是这一层答的 `Version`（谱面层不答）。 */
function layer(opts: { animations?: string[]; textures?: string[]; version?: number }): LegacyLayerView {
  const animations = new Set(opts.animations ?? [])
  const textures = new Set([...(opts.textures ?? []), ...animations])
  return {
    hasAnimation: (name) => animations.has(name),
    hasTexture: (name) => textures.has(name),
    version: () => opts.version,
  }
}

function piece(animation: string, particle: string | null, layerIndex = 0): LegacyJudgementPlan {
  return { kind: 'piece', layer: layerIndex, animation, particle }
}

test('命中与漏接：Miss → hit0、Meh → hit50、Ok → hit100、Great → hit300、LargeTickMiss → slidertickmiss、IgnoreMiss → sliderendmiss', () => {
  const l = layer({ animations: ['hit0', 'hit50', 'hit100', 'hit300', 'slidertickmiss', 'sliderendmiss'], version: 2.0 })
  assert.deepEqual(planLegacyJudgement(HitResult.Miss, [l]), piece('hit0', null))
  assert.deepEqual(planLegacyJudgement(HitResult.Meh, [l]), piece('hit50', null))
  assert.deepEqual(planLegacyJudgement(HitResult.Ok, [l]), piece('hit100', null))
  assert.deepEqual(planLegacyJudgement(HitResult.Great, [l]), piece('hit300', null))
  assert.deepEqual(planLegacyJudgement(HitResult.LargeTickMiss, [l]), piece('slidertickmiss', null))
  assert.deepEqual(planLegacyJudgement(HitResult.IgnoreMiss, [l]), piece('sliderendmiss', null))
})

test('有对应的 particle50 / particle100 / particle300 时是新式（带粒子），Miss、LargeTickMiss、IgnoreMiss 没有粒子贴图恒为旧式', () => {
  const l = layer({
    animations: ['hit0', 'hit50', 'hit100', 'hit300', 'slidertickmiss', 'sliderendmiss'],
    textures: ['particle50', 'particle100', 'particle300'],
    version: 2.0,
  })
  assert.deepEqual(planLegacyJudgement(HitResult.Meh, [l]), piece('hit50', 'particle50'))
  assert.deepEqual(planLegacyJudgement(HitResult.Ok, [l]), piece('hit100', 'particle100'))
  assert.deepEqual(planLegacyJudgement(HitResult.Great, [l]), piece('hit300', 'particle300'))
  assert.deepEqual(planLegacyJudgement(HitResult.Miss, [l]), piece('hit0', null))
  assert.deepEqual(planLegacyJudgement(HitResult.LargeTickMiss, [l]), piece('slidertickmiss', null))
  assert.deepEqual(planLegacyJudgement(HitResult.IgnoreMiss, [l]), piece('sliderendmiss', null))
  // 只有 particle300：Ok 仍是旧式
  const only300 = layer({ animations: ['hit100', 'hit300'], textures: ['particle300'] })
  assert.deepEqual(planLegacyJudgement(HitResult.Ok, [only300]), piece('hit100', null))
  assert.deepEqual(planLegacyJudgement(HitResult.Great, [only300]), piece('hit300', 'particle300'))
})

test('没有对应动画：不答（交给下一层，最后落回内置判定）；Perfect、Good 等官方不为 osu 建池的结果也不答', () => {
  const l = layer({ animations: ['hit300'] })
  assert.equal(planLegacyJudgement(HitResult.Miss, [l]), null)
  assert.equal(planLegacyJudgement(HitResult.Ok, [l]), null)
  assert.equal(planLegacyJudgement(HitResult.Perfect, [layer({ animations: ['hit300', 'hit0'] })]), null)
  assert.equal(planLegacyJudgement(HitResult.Good, [layer({ animations: ['hit100'] })]), null)
  assert.equal(planLegacyJudgement(HitResult.Great, []), null)
})

test('逐层：先问的那一层答了就用它的（包括它没有粒子贴图时的旧式），不看后面的层；前一层不答时问后一层', () => {
  const beatmap = layer({ animations: ['hit300'] })
  const user = layer({ animations: ['hit300', 'hit0'], textures: ['particle300'], version: 2.0 })
  assert.deepEqual(planLegacyJudgement(HitResult.Great, [beatmap, user]), piece('hit300', null, 0))
  assert.deepEqual(planLegacyJudgement(HitResult.Miss, [beatmap, user]), piece('hit0', null, 1))
  // 粒子贴图在另一层不算：新式只看答出动画的那一层自己
  const particleElsewhere = layer({ textures: ['particle300'] })
  assert.deepEqual(planLegacyJudgement(HitResult.Great, [layer({ animations: ['hit300'] }), particleElsewhere]), piece('hit300', null, 0))
})

test('滑条 tick / 尾命中：Version < 2 且这一层有 sliderpoint30（tick）/ sliderpoint10（尾）时用它；Version ≥ 2、不答版本（谱面层）、缺图都不触发', () => {
  const old = layer({ textures: ['sliderpoint30', 'sliderpoint10'], version: 1.0 })
  assert.deepEqual(planLegacyJudgement(HitResult.LargeTickHit, [old]), { kind: 'tickHit', layer: 0, texture: 'sliderpoint30' })
  assert.deepEqual(planLegacyJudgement(HitResult.SliderTailHit, [old]), { kind: 'tickHit', layer: 0, texture: 'sliderpoint10' })
  // 版本 1.9 仍 < 2；恰为 2.0 不触发
  assert.notEqual(planLegacyJudgement(HitResult.LargeTickHit, [layer({ textures: ['sliderpoint30'], version: 1.9 })]), null)
  assert.equal(planLegacyJudgement(HitResult.LargeTickHit, [layer({ textures: ['sliderpoint30'], version: 2.0 })]), null)
  assert.equal(planLegacyJudgement(HitResult.LargeTickHit, [layer({ textures: ['sliderpoint30'], version: 2.7 })]), null)
  // 谱面自带层不答 Version（`null < 2m` 为假）：带这两张图也不触发
  assert.equal(planLegacyJudgement(HitResult.LargeTickHit, [layer({ textures: ['sliderpoint30', 'sliderpoint10'] })]), null)
  assert.equal(planLegacyJudgement(HitResult.SliderTailHit, [layer({ textures: ['sliderpoint30', 'sliderpoint10'] })]), null)
  // tick 与尾各看各的图
  const onlyTick = layer({ textures: ['sliderpoint30'], version: 1.0 })
  assert.notEqual(planLegacyJudgement(HitResult.LargeTickHit, [onlyTick]), null)
  assert.equal(planLegacyJudgement(HitResult.SliderTailHit, [onlyTick]), null)
  // 这一层缺图时问下一层
  const next = layer({ textures: ['sliderpoint30'], version: 1.0 })
  assert.deepEqual(planLegacyJudgement(HitResult.LargeTickHit, [layer({ version: 1.0 }), next]), { kind: 'tickHit', layer: 1, texture: 'sliderpoint30' })
})

test('压掉 miss：Version < 2 且有 sliderpoint30（tick）/ sliderpoint10（尾）时，这一层只认自己的 slidertickmiss / sliderendmiss，没有就什么都不画，不再问后面的层', () => {
  const withMiss = layer({ animations: ['slidertickmiss', 'sliderendmiss'], textures: ['sliderpoint30', 'sliderpoint10'], version: 1.0 })
  assert.deepEqual(planLegacyJudgement(HitResult.LargeTickMiss, [withMiss]), piece('slidertickmiss', null))
  assert.deepEqual(planLegacyJudgement(HitResult.IgnoreMiss, [withMiss]), piece('sliderendmiss', null))
  const noMiss = layer({ textures: ['sliderpoint30', 'sliderpoint10'], version: 1.0 })
  assert.deepEqual(planLegacyJudgement(HitResult.LargeTickMiss, [noMiss]), { kind: 'none' })
  assert.deepEqual(planLegacyJudgement(HitResult.IgnoreMiss, [noMiss]), { kind: 'none' })
  // 后面的层有 slidertickmiss 也不再看
  const later = layer({ animations: ['slidertickmiss'], version: 2.0 })
  assert.deepEqual(planLegacyJudgement(HitResult.LargeTickMiss, [noMiss, later]), { kind: 'none' })
  // 压掉 tick 的 miss 看的是 sliderpoint30，压掉尾的 miss 看的是 sliderpoint10：只有 10 时 tick 的 miss 不压
  const only10 = layer({ textures: ['sliderpoint10'], version: 1.0 })
  assert.equal(planLegacyJudgement(HitResult.LargeTickMiss, [only10]), null)
  assert.deepEqual(planLegacyJudgement(HitResult.IgnoreMiss, [only10]), { kind: 'none' })
  // Version ≥ 2、谱面层：不压，按普通的 miss 动画查
  const v2 = layer({ animations: ['slidertickmiss'], textures: ['sliderpoint30'], version: 2.0 })
  assert.deepEqual(planLegacyJudgement(HitResult.LargeTickMiss, [v2]), piece('slidertickmiss', null))
  assert.equal(planLegacyJudgement(HitResult.IgnoreMiss, [layer({ textures: ['sliderpoint10'] })]), null)
})
