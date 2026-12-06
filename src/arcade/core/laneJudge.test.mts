// #160 S1: the lane judge and `ArcadeRulesetBase`, tested on the `ModeRuleset` seam with the provisional mode
// (load beatmap / advance / apply input / read score state / seek). Holds use the provisional mode with `holdSpans`.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { Beatmap } from '../../beatmap/types.ts'
import type { ModeRuleset, ModeRulesetScoreState } from '../../modes/types.ts'
import { createModeRuleset } from '../../modes/registry.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { provisionalMode, ProvisionalRuleset } from './provisional.ts'
import { ArcadeRulesetBase } from './ArcadeRulesetBase.ts'
import { ARCADE_MODE_IDS } from './types.ts'
import { mulberry32 } from './seed.ts'
import type { ArcadeButtonInput } from './types.ts'

// The provisional mode is built directly, not taken from the registry: each arcade id is swapped for its real mode as its lane lands.
const tapMode = provisionalMode('trace', { available: true })
const holdMode = provisionalMode('trace', { available: true, holdSpans: true })

/** A synthetic osu! beatmap: `objects` are raw `[HitObjects]` lines; 120 BPM, SV 1.4 (a 140 px slider lasts 500 ms). */
function beatmapOf(objects: readonly string[], difficulty: { od?: number; hp?: number } = {}): Beatmap {
  const text = [
    'osu file format v14',
    '',
    '[General]',
    'AudioFilename: audio.wav',
    'Mode: 0',
    '',
    '[Difficulty]',
    `HPDrainRate:${difficulty.hp ?? 5}`,
    'CircleSize:4',
    `OverallDifficulty:${difficulty.od ?? 5}`,
    'ApproachRate:5',
    'SliderMultiplier:1.4',
    'SliderTickRate:1',
    '',
    '[TimingPoints]',
    '0,500,4,1,0,100,1,0',
    '',
    '[HitObjects]',
    ...objects,
    '',
  ].join('\n')
  return parseBeatmap(text, { onWarning: () => {} })
}

function circle(time: number): string {
  return `256,192,${time},1,0`
}

/** A 500 ms slider starting at `time` (a hold in `holdSpans` mode). */
function slider(time: number): string {
  return `100,100,${time},2,0,L|240:100,1,140`
}

function tapRuleset(beatmap: Beatmap, mods: readonly string[] = []): ModeRuleset {
  const ruleset = tapMode.createRuleset()
  ruleset.loadBeatmap(beatmap, { mods })
  return ruleset
}

function holdRuleset(beatmap: Beatmap): ModeRuleset {
  const ruleset = holdMode.createRuleset()
  ruleset.loadBeatmap(beatmap)
  return ruleset
}

function press(timeMs: number, source = 0, action = 'tap'): ArcadeButtonInput {
  return { kind: 'press', action, timeMs, source }
}

function release(timeMs: number, source = 0, action = 'tap'): ArcadeButtonInput {
  return { kind: 'release', action, timeMs, source }
}

function count(state: ModeRulesetScoreState, result: HitResult): number {
  return state.scoreResultCounts.get(result) ?? 0
}

function headResults(ruleset: ModeRuleset): Array<HitResult | null> {
  return (ruleset as ProvisionalRuleset).laneObjects.map((o) => o.headResult)
}

test('the registry builds an arcade ruleset for every arcade id (provisional or real); the official ids are unchanged', () => {
  for (const id of ARCADE_MODE_IDS) assert.ok(createModeRuleset(id) instanceof ArcadeRulesetBase, id)
  for (const id of ['osu', 'taiko', 'catch', 'mania'] as const) assert.ok(!(createModeRuleset(id) instanceof ArcadeRulesetBase), id)
})

test('early presses (OD 5): -50 Great, -95 Ok, -140 Miss (consumed), earlier than -140 untouched', () => {
  for (const [offset, expected] of [
    [-50, HitResult.Great],
    [-95, HitResult.Ok],
    [-96, HitResult.Miss],
    [-140, HitResult.Miss],
  ] as const) {
    const r = tapRuleset(beatmapOf([circle(1000)]))
    r.advance(900)
    r.applyInput(press(1000 + offset))
    assert.deepEqual(headResults(r), [expected], `offset ${offset}`)
    assert.equal(r.getScoreState().judgedCount, 1)
  }
  const r = tapRuleset(beatmapOf([circle(1000)]))
  r.applyInput(press(859))
  assert.deepEqual(headResults(r), [null])
  assert.equal(r.getScoreState().judgedCount, 0)
  r.applyInput(release(870))
  r.applyInput(press(1010))
  assert.deepEqual(headResults(r), [HitResult.Great], 'the early press did not use the object up')
})

test('late presses: +95 Ok; later than ok is not consumed and the automatic miss takes it', () => {
  const ok = tapRuleset(beatmapOf([circle(1000)]))
  ok.advance(1090)
  ok.applyInput(press(1095))
  assert.deepEqual(headResults(ok), [HitResult.Ok])

  const late = tapRuleset(beatmapOf([circle(1000), circle(2000)]))
  late.applyInput(press(1096))
  assert.deepEqual(headResults(late), [null, null], 'neither the expired object nor the far next one is touched')
  late.advance(1096)
  assert.deepEqual(headResults(late), [HitResult.Miss, null])
})

test('automatic miss happens strictly after time + ok', () => {
  const r = tapRuleset(beatmapOf([circle(1000)]))
  r.advance(1095)
  assert.equal(r.getScoreState().judgedCount, 0)
  r.advance(1095.5)
  assert.deepEqual(headResults(r), [HitResult.Miss])
  assert.equal(r.isComplete(), true)
})

test('tapping everywhere is punished: spamming every 50 ms misses every object', () => {
  const r = tapRuleset(beatmapOf([circle(1000), circle(2000), circle(3000)]))
  for (let t = 0; t <= 3200; t += 50) {
    r.advance(t)
    r.applyInput(press(t, 0))
    r.applyInput(release(t + 10, 0))
  }
  const state = r.getScoreState()
  assert.equal(count(state, HitResult.Miss), 3)
  assert.equal(count(state, HitResult.Great), 0)
  assert.equal(state.highestCombo, 0)
})

test('holds: holding through the end gives LargeTickHit; letting go before end - ok gives LargeTickMiss and breaks combo', () => {
  const held = holdRuleset(beatmapOf([slider(2000)]))
  held.advance(1990)
  held.applyInput(press(2000))
  held.advance(2499)
  assert.equal(held.getScoreState().judgedCount, 1)
  held.advance(2500)
  let state = held.getScoreState()
  assert.equal(count(state, HitResult.LargeTickHit), 1)
  assert.equal(state.combo, 2)
  assert.equal(state.accuracy, 1)
  held.applyInput(release(2600))
  assert.equal(held.getScoreState().judgedCount, 2, 'a release after the end judges nothing more')

  const early = holdRuleset(beatmapOf([slider(2000)]))
  early.advance(1990)
  early.applyInput(press(2000))
  early.applyInput(release(2404))
  state = early.getScoreState()
  assert.equal(count(state, HitResult.Great), 1)
  assert.equal(count(state, HitResult.LargeTickMiss), 1)
  assert.equal(state.combo, 0)

  const lenient = holdRuleset(beatmapOf([slider(2000)]))
  lenient.applyInput(press(2000))
  lenient.applyInput(release(2405))
  assert.equal(count(lenient.getScoreState(), HitResult.LargeTickHit), 1, 'releasing at end - ok counts as held to the end')
})

test('holds: a missed head misses the tail at the same moment', () => {
  const r = holdRuleset(beatmapOf([slider(2000)]))
  r.advance(2200)
  const state = r.getScoreState()
  assert.equal(count(state, HitResult.Miss), 1)
  assert.equal(count(state, HitResult.LargeTickMiss), 1)
  assert.equal(r.isComplete(), true)
})

test('multi-finger reference counting: the hold stays held while any finger is down', () => {
  const r = holdRuleset(beatmapOf([slider(2000), circle(3000)]))
  r.applyInput(press(2000, 0))
  r.applyInput(press(2100, 1))
  assert.equal(r.getScoreState().judgedCount, 1, 'the second finger is far too early for the next object')
  r.applyInput(release(2200, 0))
  assert.equal(r.getScoreState().judgedCount, 1, 'finger 1 still holds')
  r.advance(2500)
  assert.equal(count(r.getScoreState(), HitResult.LargeTickHit), 1)
  r.applyInput(release(2550, 1))

  const both = holdRuleset(beatmapOf([slider(2000)]))
  both.applyInput(press(2000, 0))
  both.applyInput(press(2050, 1))
  both.applyInput(release(2100, 1))
  both.applyInput(release(2150, 0))
  assert.equal(count(both.getScoreState(), HitResult.LargeTickMiss), 1, 'the last finger up releases the hold')
})

test('a second press from the same source without a release is ignored', () => {
  const r = tapRuleset(beatmapOf([circle(1000), circle(1100)]))
  const events: string[] = []
  r.setInputListener((e) => events.push(`${e.type}@${e.timeMs}`))
  r.applyInput(press(1000, 0))
  r.applyInput(press(1100, 0))
  assert.deepEqual(headResults(r), [HitResult.Great, null])
  assert.deepEqual(events, ['press@1000'])
  r.applyInput(release(1101, 0))
  r.applyInput(release(1102, 0))
  assert.deepEqual(events, ['press@1000', 'release@1101'])
})

test('NF never fails; EZ extra lives fail later than nomod (all misses)', () => {
  const objects = Array.from({ length: 120 }, (_, i) => circle(1000 + i * 100))
  function failTime(mods: readonly string[]): number | null {
    const r = tapRuleset(beatmapOf(objects, { hp: 8 }), mods)
    for (let t = 0; t <= 14000; t += 1000 / 60) r.advance(t)
    return r.getScoreState().failTimeMs
  }
  const nomod = failTime([])
  assert.notEqual(nomod, null)
  assert.equal(failTime(['NF']), null)
  const easy = failTime(['EZ'])
  assert.ok(easy === null || easy > nomod!, `EZ ${easy} vs nomod ${nomod}`)
})

test('EZ widens the windows through OD x 0.5', () => {
  const nomod = tapRuleset(beatmapOf([circle(1000)], { od: 10 }))
  nomod.applyInput(press(1045))
  assert.deepEqual(headResults(nomod), [HitResult.Ok])
  const easy = tapRuleset(beatmapOf([circle(1000)], { od: 10 }), ['EZ'])
  easy.applyInput(press(1045))
  assert.deepEqual(headResults(easy), [HitResult.Great])
})

// ---- seek ----------------------------------------------------------------------------------------------------------

const STEP = 1000 / 60

interface Delivery {
  readonly k: number
  readonly input: ArcadeButtonInput
}

/** Live-clock driver: `advance(k * STEP)`, then the inputs delivered at grid point `k` (their `timeMs` may lie before it). */
function playRange(ruleset: ModeRuleset, deliveries: readonly Delivery[], fromK: number, toK: number): void {
  for (let k = fromK; k <= toK; k++) {
    ruleset.advance(k * STEP)
    for (const d of deliveries) if (d.k === k) ruleset.applyInput(d.input)
  }
}

function snapshot(ruleset: ModeRuleset): unknown {
  const s = ruleset.getScoreState()
  return {
    ...s,
    scoreResultCounts: [...s.scoreResultCounts].filter(([, n]) => n !== 0).sort((a, b) => a[0] - b[0]),
    maximumResultCounts: [...s.maximumResultCounts],
    hitEvents: s.hitEvents.map((e) => [e.timeOffsetMs, e.result, e.endTimeMs]),
    objects: (ruleset as ProvisionalRuleset).laneObjects.map((o) => [o.headResult, o.headResultMs, o.tailResult, o.tailResultMs]),
  }
}

function seekScenario(seed: number): { beatmap: Beatmap; deliveries: Delivery[] } {
  const rng = mulberry32(seed)
  const lines: string[] = []
  let t = 1000
  const targets: Array<{ time: number; end: number }> = []
  for (let i = 0; i < 24; i++) {
    if (rng() < 0.3) {
      lines.push(slider(t))
      targets.push({ time: t, end: t + 500 })
      t += 700
    } else {
      lines.push(circle(t))
      targets.push({ time: t, end: t })
      t += 150 + Math.floor(rng() * 300)
    }
  }
  const deliveries: Delivery[] = []
  let source = 0
  for (const target of targets) {
    if (rng() < 0.15) continue
    const pressAt = target.time + Math.round((rng() - 0.5) * 200)
    const releaseAt = target.end > target.time && rng() < 0.5 ? target.time + Math.round(rng() * 450) : Math.max(target.end, pressAt) + 30
    const s = source++ % 3
    deliveries.push({ k: Math.ceil(pressAt / STEP) + Math.floor(rng() * 3), input: press(pressAt, s) })
    deliveries.push({ k: Math.ceil(releaseAt / STEP) + Math.floor(rng() * 3), input: release(releaseAt, s) })
  }
  deliveries.sort((a, b) => a.k - b.k)
  return { beatmap: beatmapOf(lines, { hp: 7 }), deliveries }
}

test('seek: the state after seekTo(M) equals playing from zero to M, and replaying forward again reaches the same end', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const { beatmap, deliveries } = seekScenario(seed)
    const endK = Math.ceil(9000 / STEP)
    const live = holdRuleset(beatmap)
    playRange(live, deliveries, 0, endK)
    const atEnd = snapshot(live)
    for (const fraction of [0.8, 0.5, 0.2]) {
      const mK = Math.floor(endK * fraction)
      live.seekTo(mK * STEP)
      const reference = holdRuleset(beatmap)
      playRange(reference, deliveries, 0, mK)
      assert.deepEqual(snapshot(live), snapshot(reference), `seed ${seed}, M = ${mK}`)
      playRange(live, deliveries, mK + 1, endK)
      assert.deepEqual(snapshot(live), atEnd, `seed ${seed}, forward again from M = ${mK}`)
    }
  }
})

test('seek back to before the first judgement restores a fresh state', () => {
  const beatmap = beatmapOf([circle(1000), slider(1500)])
  const r = holdRuleset(beatmap)
  playRange(r, [
    { k: 60, input: press(1000) },
    { k: 61, input: release(1020) },
    { k: 90, input: press(1500) },
  ], 0, 150)
  assert.equal(r.getScoreState().judgedCount, 3)
  const popped = r.seekTo(500)
  assert.equal(popped, 3)
  const fresh = holdRuleset(beatmap)
  fresh.advance(500)
  assert.deepEqual(snapshot(r), snapshot(fresh))
})
