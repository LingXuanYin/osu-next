// #160 Scanline judgement on the `ModeRuleset` seam: autoplay plays perfectly on every source (and through recorder ->
// codec -> resimulate, position frames included); clicks count anywhere and spam is punished; drag nodes follow the
// tolerance, settle, lose-the-line and let-go rules of `ScanlineJudge.ts`; seek equals playing from zero.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Beatmap } from '../../beatmap/types.ts'
import { createModeRuleset } from '../../modes/registry.ts'
import type { ModeRuleset } from '../../modes/types.ts'
import { generateAutoplayFrames } from '../../replay/autoplay/index.ts'
import { decodeReplay, encodeReplay } from '../../replay/codec.ts'
import { createReplayRecorder } from '../../replay/recorder.ts'
import { resimulateReplay } from '../../replay/resimulate.ts'
import type { ReplayFrame } from '../../replay/types.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { ArcadeInput } from '../core/types.ts'
import { arcadeModeDef } from '../registry.ts'
import { scanlineAutoplay } from './autoplay.ts'
import { SCANLINE_ACTION, SCANLINE_CONVERTER_VERSION } from './convert.ts'
import { scanlineMode } from './index.ts'
import { PLAYFIELD_ASPECT } from './layout.ts'
import { beatmapOf, randomBeatmap, scanlineShapesBeatmap, SOURCE_MODES, sourceFixture } from './scanlineFixtures.mts'
import { DRAG_TOLERANCE_ACROSS, DRAG_TOLERANCE_ALONG, NODE_JUDGE_DELAY_MS, NODE_WINDOW_MS } from './ScanlineJudge.ts'
import { ScanlineRuleset } from './ScanlineRuleset.ts'

const STEP = 1000 / 60

function load(beatmap: Beatmap): ScanlineRuleset {
  const r = scanlineMode.createRuleset() as ScanlineRuleset
  r.loadBeatmap(beatmap)
  return r
}

/** Plays `inputs` on a 60 Hz frame grid (inputs are delivered on the first frame at or after their time), then to `endMs`. */
function playLive(ruleset: ModeRuleset, inputs: readonly ArcadeInput[], endMs: number): void {
  const sorted = [...inputs].sort((a, b) => a.timeMs - b.timeMs)
  let i = 0
  for (let t = 0; t <= endMs; t += STEP) {
    ruleset.advance(t)
    while (i < sorted.length && sorted[i]!.timeMs <= t) ruleset.applyInput(sorted[i++]!)
  }
}

function playFrames(ruleset: ModeRuleset, frames: readonly ReplayFrame[], endMs: number): void {
  for (const f of frames) {
    ruleset.advance(f.timeMs)
    ruleset.applyInput(f.action)
  }
  ruleset.advance(endMs)
}

function results(ruleset: ScanlineRuleset): unknown {
  return {
    lane: ruleset.laneObjects.map((o) => [o.headResult, o.tailResult]),
    nodes: ruleset.nodeStates.map((list) => list.map((n) => n.result)),
    score: ruleset.getScoreState().totalScore,
    combo: ruleset.getScoreState().combo,
    health: ruleset.getScoreState().health,
  }
}

const press = (timeMs: number, source = 0): ArcadeInput => ({ kind: 'press', action: SCANLINE_ACTION, timeMs, source })
const release = (timeMs: number, source = 0): ArcadeInput => ({ kind: 'release', action: SCANLINE_ACTION, timeMs, source })
const at = (timeMs: number, x: number, y: number): ArcadeInput => ({ kind: 'position', x, y, timeMs })

test('autoplay on every source fixture, the shapes map and long random maps: all maximal, accuracy 1, full combo, complete', () => {
  const maps = [...SOURCE_MODES.map(sourceFixture), scanlineShapesBeatmap(), randomBeatmap(3, 200, 0), randomBeatmap(4, 200, 1), randomBeatmap(5, 200, 2), randomBeatmap(6, 200, 3)]
  for (const [m, bm] of maps.entries()) {
    const ruleset = load(bm)
    const frames = scanlineAutoplay(ruleset)
    playFrames(ruleset, frames, (frames[frames.length - 1]?.timeMs ?? 0) + 2000)
    const s = ruleset.getScoreState()
    const where = `map ${m}`
    assert.equal(s.accuracy, 1, where)
    assert.equal(s.judgedCount, s.totalCount, where)
    assert.ok(ruleset.isComplete(), where)
    assert.equal(s.scoreResultCounts.get(HitResult.Miss) ?? 0, 0, where)
    assert.equal(s.scoreResultCounts.get(HitResult.LargeTickMiss) ?? 0, 0, where)
    assert.equal(s.scoreResultCounts.get(HitResult.Ok) ?? 0, 0, where)
    assert.equal(s.highestCombo, s.totalCount, where)
    assert.equal(s.totalScore, 1_000_000, where)
  }
})

test('autoplay replay round trip through the registry: recorder -> codec -> resimulate, position frames included, same result', () => {
  for (const bm of [scanlineShapesBeatmap(), randomBeatmap(8, 150, 0)]) {
    const version = arcadeModeDef('scanline').converterVersion
    assert.equal(version, SCANLINE_CONVERTER_VERSION)
    const live = createModeRuleset('scanline')
    live.loadBeatmap(bm, { mods: ['DT'] })
    const frames = generateAutoplayFrames('scanline', live)
    assert.ok(frames.some((f) => (f.action as ArcadeInput).kind === 'position'), 'autoplay moves the position')
    const recorder = createReplayRecorder('scanline', ['DT'], {}, version)
    for (const f of frames) recorder.record(f.action)
    playFrames(live, frames, frames[frames.length - 1]!.timeMs + 2000)
    const replay = decodeReplay(encodeReplay(recorder.finish()))
    assert.equal(replay.mode, 'scanline')
    assert.equal(replay.converterVersion, version)
    const again = resimulateReplay(bm, replay)
    const final = live.getScoreState()
    assert.equal(again.totalScore, final.totalScore)
    assert.equal(again.accuracy, 1)
    assert.equal(again.highestCombo, final.highestCombo)
    assert.deepEqual([...again.scoreResultCounts], [...final.scoreResultCounts])
  }
})

test('clicks count anywhere on the screen; tapping everywhere is punished by the early-miss zone', () => {
  const bm = beatmapOf(['100,100,1000,1,0', '400,300,2000,1,0', '256,192,3000,1,0'])
  const r = load(bm)
  // A press with the position far from the click still hits it (the position is not read for clicks).
  playLive(r, [at(990, 0.95, 0.95), press(1000), release(1040), press(2000 - 60), release(1990), press(2900), release(2940)], 4000)
  const heads = r.laneObjects.map((o) => o.headResult)
  assert.equal(heads[0], HitResult.Great)
  assert.equal(heads[1], HitResult.Ok)
  assert.equal(heads[2], HitResult.Miss, '100 ms early lands in the early-miss zone')
})

/** A drag: a vertical osu! slider (x 256, y 80 -> 290, 1000 ms) at 2500, alone in the map. */
function dragMap(): { ruleset: ScanlineRuleset; nodes: ReadonlyArray<{ time: number; x: number; y: number }>; head: { time: number; x: number; y: number } } {
  const r = load(beatmapOf(['256,80,2500,2,0,L|256:290,1,280']))
  const o = r.scanObjects[0]!
  assert.equal(o.kind, 'drag')
  return { ruleset: r, nodes: o.nodes, head: o }
}

/** Finger frames along the chain: the head, then one sample per 16 ms interpolating between nodes, shifted by `lagMs`
 *  and offset by `(dx, dy)` (playfield units). */
function follow(head: { time: number; x: number; y: number }, nodes: ReadonlyArray<{ time: number; x: number; y: number }>, lagMs = 0, dx = 0, dy = 0): ArcadeInput[] {
  const keys = [head, ...nodes]
  const out: ArcadeInput[] = []
  for (let k = 1; k < keys.length; k++) {
    const a = keys[k - 1]!
    const b = keys[k]!
    for (let t = a.time; t < b.time; t += 16) {
      const f = (t - a.time) / (b.time - a.time)
      out.push(at(t + lagMs, a.x + (b.x - a.x) * f + dx, a.y + (b.y - a.y) * f + dy))
    }
  }
  const last = keys[keys.length - 1]!
  out.push(at(last.time + lagMs, last.x + dx, last.y + dy))
  return out
}

test('drag: following the chain hits every node; trailing the line by 60 ms still does (forgiving)', () => {
  for (const lag of [0, 60]) {
    const { ruleset, nodes, head } = dragMap()
    playLive(ruleset, [press(head.time + lag), ...follow(head, nodes, lag), release(head.time + 1000 + lag + 20)], 5000)
    assert.deepEqual(
      ruleset.nodeStates[0]!.map((n) => n.result),
      nodes.map(() => HitResult.LargeTickHit),
      `lag ${lag}`,
    )
  }
})

test('drag tolerance: inside the ellipse hits, outside misses (along the motion 0.16, across 0.13 box heights)', () => {
  const along = DRAG_TOLERANCE_ALONG / PLAYFIELD_ASPECT
  for (const [dx, dy, expected] of [
    [along * 0.95, 0, HitResult.LargeTickHit],
    [along * 1.1, 0, HitResult.LargeTickMiss],
    [0, DRAG_TOLERANCE_ACROSS * 0.95, HitResult.LargeTickHit],
    [0, DRAG_TOLERANCE_ACROSS * 1.1, HitResult.LargeTickMiss],
  ] as const) {
    const { ruleset, nodes, head } = dragMap()
    // Held from before the head, standing still exactly at (node + offset) around each node's time.
    const inputs: ArcadeInput[] = [press(head.time - 10)]
    for (const n of nodes) inputs.push(at(n.time - NODE_WINDOW_MS - 5, n.x + dx, n.y + dy))
    inputs.push(release(nodes[nodes.length - 1]!.time + NODE_WINDOW_MS + 10))
    playLive(ruleset, inputs, 5000)
    assert.deepEqual(
      ruleset.nodeStates[0]!.map((n) => n.result),
      nodes.map(() => expected),
      `offset ${dx}, ${dy}`,
    )
  }
})

test('drag: losing the line misses only that node; letting go misses the nodes passing while nothing is held, pressing again picks the chain up', () => {
  {
    const { ruleset, nodes, head } = dragMap()
    // Off the line (0.3 below) only around the second node.
    const path = follow(head, nodes).map((input) => {
      const p = input as Extract<ArcadeInput, { kind: 'position' }>
      return Math.abs(p.timeMs - nodes[1]!.time) <= NODE_WINDOW_MS + 20 ? { ...p, y: p.y + 0.3 } : p
    })
    playLive(ruleset, [press(head.time), ...path, release(head.time + 1020)], 5000)
    const got = ruleset.nodeStates[0]!.map((n) => n.result)
    assert.deepEqual(got, nodes.map((_, i) => (i === 1 ? HitResult.LargeTickMiss : HitResult.LargeTickHit)))
    assert.equal(ruleset.laneObjects[0]!.headResult, HitResult.Great)
  }
  {
    const { ruleset, nodes, head } = dragMap()
    // Let go between the first and the third node, press again before the third.
    const gapFrom = nodes[0]!.time + NODE_WINDOW_MS + 10
    const gapTo = nodes[2]!.time - NODE_WINDOW_MS - 10
    assert.ok(nodes[1]!.time - NODE_WINDOW_MS > gapFrom && nodes[1]!.time + NODE_WINDOW_MS < gapTo)
    playLive(ruleset, [press(head.time), ...follow(head, nodes), release(gapFrom), press(gapTo, 1), release(head.time + 1020, 1)], 5000)
    assert.deepEqual(
      ruleset.nodeStates[0]!.map((n) => n.result),
      nodes.map((_, i) => (i === 1 ? HitResult.LargeTickMiss : HitResult.LargeTickHit)),
    )
  }
})

test('drag nodes settle: judged only once the track time passes node + window + settle', () => {
  const { ruleset, nodes, head } = dragMap()
  const inputs = [press(head.time), ...follow(head, nodes)].sort((a, b) => a.timeMs - b.timeMs)
  const first = nodes[0]!.time
  for (const input of inputs) {
    if (input.timeMs > first + NODE_JUDGE_DELAY_MS) break
    ruleset.advance(input.timeMs)
    ruleset.applyInput(input)
  }
  ruleset.advance(first + NODE_JUDGE_DELAY_MS)
  assert.equal(ruleset.nodeStates[0]![0]!.result, null)
  ruleset.advance(first + NODE_JUDGE_DELAY_MS + 1)
  assert.equal(ruleset.nodeStates[0]![0]!.result, HitResult.LargeTickHit)
})

test('seek: rewinding into a drag and playing on equals playing from zero (judge state, held state, position track)', () => {
  const bm = scanlineShapesBeatmap()
  const reference = load(bm)
  const frames = scanlineAutoplay(reference)
  // Drop the position frames around the first drag's second node: one node misses in both runs.
  const drag = reference.scanObjects.find((o) => o.kind === 'drag')!
  const lostAt = drag.nodes[1]!.time
  const played = frames.map((f) => {
    const a = f.action as ArcadeInput
    return a.kind === 'position' && Math.abs(a.timeMs - lostAt) < 120 ? { timeMs: f.timeMs, action: { ...a, y: Math.min(1, a.y + 0.35) } } : f
  })
  const endMs = played[played.length - 1]!.timeMs + 2000
  playFrames(reference, played, endMs)
  const expected = results(reference)
  assert.ok(JSON.stringify(expected).includes(String(HitResult.LargeTickMiss)))

  for (const seekTo of [drag.time + 100, lostAt + 30, drag.endTime - 50]) {
    const r = load(bm)
    for (const f of played) {
      if (f.timeMs > drag.endTime + 400) break
      r.advance(f.timeMs)
      r.applyInput(f.action as ArcadeInput)
    }
    r.advance(drag.endTime + 400)
    r.seekTo(seekTo)
    playFrames(
      r,
      played.filter((f) => f.timeMs > seekTo),
      endMs,
    )
    assert.deepEqual(results(r), expected, `seek to ${seekTo}`)
  }
})
