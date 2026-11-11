// 22g：taiko 的 Relax（RX）。官方 `TaikoModRelax.cs:20-38`：**不自动击打**，只放宽两件事——
//   · 任何一个键都能打咚与咔（`hit.HitActions = allActions`，`:27-29`；大音符的第二击也认 `ParentHitObject.HitActions`，`DrawableHit.cs:253`）；
//   · 摇铃不用交替（`swell.MustAlternate = false`，`:31-33`）。
// 打击时机仍要玩家自己掌握。期望值手写，出处是官方源码。
//
// 接缝：`ModeRuleset` 的 `loadBeatmap(beatmap, { mods })` → `applyInput` → `objectStates` / `getScoreState`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { TaikoRuleset, type TaikoHitState, type TaikoSwellState } from './TaikoRuleset.ts'
import { SECOND_HIT_WINDOW_MS } from './hitWindows.ts'

const MAP = (objects: string): string => `osu file format v14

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

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
${objects}
`

function load(objects: string, mods: readonly string[]): TaikoRuleset {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP(objects), { onWarning: () => {} }), { mods })
  return ruleset
}

const DON = '256,192,1000,1,0,0:0:0:0:'
const KAT = '256,192,1000,1,2,0:0:0:0:'
const STRONG_DON = '256,192,1000,1,4,0:0:0:0:'
const SWELL = '256,192,1000,12,0,1600,0:0:0:0:'

test('RX：咔键打咚 ⇒ Great（任何键都能打任何类型）', () => {
  const ruleset = load(DON, ['RX'])
  ruleset.applyInput({ type: 'press', action: 'rimLeft', timeMs: 1000 })
  assert.equal((ruleset.objectStates[0] as TaikoHitState).result, HitResult.Great)
})

test('RX：咚键打咔 ⇒ Great', () => {
  const ruleset = load(KAT, ['RX'])
  ruleset.applyInput({ type: 'press', action: 'centreRight', timeMs: 1000 })
  assert.equal((ruleset.objectStates[0] as TaikoHitState).result, HitResult.Great)
})

test('对照：没开 RX，敲错类型 ⇒ Miss（官方 DrawableHit.cs:75-79）', () => {
  const ruleset = load(DON, [])
  ruleset.applyInput({ type: 'press', action: 'rimLeft', timeMs: 1000 })
  assert.equal((ruleset.objectStates[0] as TaikoHitState).result, HitResult.Miss)
})

test('RX 不自动击打：不按键、过了判定窗照样 Miss', () => {
  const ruleset = load(DON, ['RX'])
  ruleset.advance(1400)
  assert.equal((ruleset.objectStates[0] as TaikoHitState).result, HitResult.Miss)
})

test('RX：大音符的第二击不要求同类型（DrawableHit.cs:253 `ParentHitObject.HitActions.Contains`）', () => {
  const ruleset = load(STRONG_DON, ['RX'])
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'press', action: 'rimRight', timeMs: 1000 + SECOND_HIT_WINDOW_MS })
  const hit = ruleset.objectStates[0] as TaikoHitState
  assert.equal(hit.result, HitResult.Great)
  assert.equal(hit.strongResult, HitResult.LargeBonus)
})

test('对照：没开 RX，大音符的第二击用另一种类型 ⇒ 不升级', () => {
  const ruleset = load(STRONG_DON, [])
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'press', action: 'rimRight', timeMs: 1000 + SECOND_HIT_WINDOW_MS })
  ruleset.advance(1000 + SECOND_HIT_WINDOW_MS + 1)
  assert.equal((ruleset.objectStates[0] as TaikoHitState).strongResult, HitResult.IgnoreMiss)
})

test('RX：摇铃连续敲同一类型也计入进度（MustAlternate = false）', () => {
  const ruleset = load(SWELL, ['RX'])
  const swell = ruleset.objectStates[0] as TaikoSwellState
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1010 })
  ruleset.applyInput({ type: 'press', action: 'centreRight', timeMs: 1020 })
  assert.equal(swell.hitsSoFar, 3)
})

test('RX：摇铃只敲一种键也能打满', () => {
  const ruleset = load(SWELL, ['RX'])
  const swell = ruleset.objectStates[0] as TaikoSwellState
  let t = 1000
  for (let i = 0; i < swell.requiredHits; i++) {
    ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: t })
    t += 5
  }
  assert.equal(swell.judged, true)
  assert.equal(swell.result, HitResult.LargeBonus)
})

test('RX：摇铃的进度在回退后重放仍然不要求交替（recomputeSwellProgress 与 handleSwellPress 同一语义）', () => {
  const ruleset = load(SWELL, ['RX'])
  const swell = ruleset.objectStates[0] as TaikoSwellState
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1000 })
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1010 })
  ruleset.applyInput({ type: 'press', action: 'centreLeft', timeMs: 1020 })
  ruleset.seekTo(1015)
  assert.equal(swell.hitsSoFar, 2)
})
