// #160 Dash: the renderer. Presentation choice by aspect ratio with hysteresis, the same canvas point mapped by both
// presentations, perspective scaling in the depth runway, cached geometry (frames reuse pooled sprites and never touch the
// built-once backdrop), and `dispose` leaving the playfield root empty. Runs in Node on the real Pixi scene graph (no
// WebGL): assertions read transforms, not pixels.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container, type Graphics } from 'pixi.js'
import { NO_VISIBILITY } from '../../modes/shared/visibilityWiring.ts'
import type { ArcadeChart } from '../core/types.ts'
import { DASH_CONVERTER_VERSION, type DashLane, type DashObject, type DashObjectKind } from './convert.ts'
import { choosePresentation, DashRenderer, LANDSCAPE_ENTER, PORTRAIT_ENTER } from './DashRenderer.ts'
import { DashRuleset } from './DashRuleset.ts'
import { fixture, play } from './dashTestKit.mts'
import { dashMode } from './index.ts'

function obj(kind: DashObjectKind, time: number, lane: DashLane, extra: Partial<DashObject> = {}): DashObject {
  return { kind, time, endTime: time, lane, dual: false, accent: 'normal', samples: [], ...extra }
}

function rulesetOf(objects: DashObject[]): DashRuleset {
  const chart: ArcadeChart<DashObject> = { mode: 'dash', converterVersion: DASH_CONVERTER_VERSION, objects, breaks: [] }
  const ruleset = new DashRuleset({ id: 'dash', convert: () => chart, windowScale: 1 })
  ruleset.loadBeatmap(fixture('osu'))
  return ruleset
}

async function renderer(root: Container, w: number, h: number): Promise<DashRenderer> {
  return (await dashMode.createRenderer(root, w, h, { visibility: NO_VISIBILITY })) as DashRenderer
}

function visibleChildren(root: Container, label: string): Graphics[] {
  const layer = root.getChildByLabel(label, true)
  assert.ok(layer !== null, label)
  return (layer.children as Graphics[]).filter((g) => g.visible)
}

test('choosePresentation: portrait above 1.1, landscape below 0.9, the current one in between', () => {
  assert.equal(PORTRAIT_ENTER, 1.1)
  assert.equal(LANDSCAPE_ENTER, 0.9)
  assert.equal(choosePresentation(390, 844, null), 'depth')
  assert.equal(choosePresentation(844, 390, null), 'side')
  assert.equal(choosePresentation(1000, 1000, null), 'depth', 'square starts on the depth runway')
  assert.equal(choosePresentation(1000, 990, null), 'side')
  for (const ratio of [0.91, 0.95, 1, 1.05, 1.09]) {
    assert.equal(choosePresentation(1000, 1000 * ratio, 'depth'), 'depth', `keeps depth at ${ratio}`)
    assert.equal(choosePresentation(1000, 1000 * ratio, 'side'), 'side', `keeps side at ${ratio}`)
  }
  assert.equal(choosePresentation(1000, 1110, 'side'), 'depth')
  assert.equal(choosePresentation(1000, 890, 'depth'), 'side')
})

test('resize sweep: the renderer switches presentation only past the thresholds and only toggles visibility', async () => {
  const root = new Container()
  const r = await renderer(root, 390, 844)
  const dashRoot = root.children[0]!
  const [depthRoot, sideRoot] = dashRoot.children
  const sweep: Array<[number, number, 'depth' | 'side']> = [
    [390, 844, 'depth'],
    [844, 390, 'side'],
    [1000, 1050, 'side'],
    [1000, 1150, 'depth'],
    [1000, 950, 'depth'],
    [1000, 850, 'side'],
    [1280, 720, 'side'],
    [720, 1280, 'depth'],
  ]
  for (const [w, h, expected] of sweep) {
    r.resize(w, h)
    assert.equal(r.presentation, expected, `${w} x ${h}`)
    assert.equal(depthRoot!.visible, expected === 'depth')
    assert.equal(sideRoot!.visible, expected === 'side')
    assert.deepEqual(dashRoot.children, [depthRoot, sideRoot], 'both views stay in the scene')
  }
  r.dispose()
})

test('actionAt: the same canvas point is left / right in portrait and upper / lower in landscape; outside is null', async () => {
  const root = new Container()
  const r = await renderer(root, 1000, 1200)
  r.resize(1000, 1000) // stays on the depth runway (hysteresis)
  assert.equal(r.presentation, 'depth')
  assert.equal(r.actionAt(800, 100), 'lane1', 'right half')
  assert.equal(r.actionAt(200, 900), 'lane0', 'left half')
  r.resize(1000, 800)
  r.resize(1000, 1000) // stays on the side scroller
  assert.equal(r.presentation, 'side')
  assert.equal(r.actionAt(800, 100), 'lane0', 'upper half')
  assert.equal(r.actionAt(200, 900), 'lane1', 'lower half')
  assert.equal(r.actionAt(-1, 100), null)
  assert.equal(r.actionAt(100, 1001), null)
  assert.equal(r.toModelInput(), null)
  r.dispose()
})

test('depth runway: nearer notes are lower on screen and larger; both lanes converge towards the centre with distance', async () => {
  const ruleset = rulesetOf([obj('tap', 1000, 0), obj('tap', 1500, 0), obj('tap', 1500, 1)])
  const root = new Container()
  const r = await renderer(root, 390, 844)
  r.render(ruleset, 600)
  const gems = visibleChildren(root, 'dash-depth-objects')
  assert.equal(gems.length, 3)
  const near = gems.find((g) => g.position.x < 195 && g.scale.x === Math.max(...gems.map((x) => x.scale.x)))!
  const far = gems.filter((g) => g !== near)
  for (const g of far) {
    assert.ok(g.scale.x < near.scale.x, 'farther is smaller')
    assert.ok(g.position.y < near.position.y, 'farther is higher (towards the horizon)')
  }
  const farLeft = far.find((g) => g.position.x < 195)!
  const farRight = far.find((g) => g.position.x > 195)!
  assert.ok(195 - farLeft.position.x < 195 - near.position.x, 'the lane 0 note moves towards the centre with distance')
  assert.ok(Math.abs(195 - farLeft.position.x - (farRight.position.x - 195)) < 1e-6, 'lanes are symmetric about the centre')
  r.dispose()
})

test('side scroller: notes sit on their track (lane 0 above lane 1) and move left as time passes', async () => {
  const ruleset = rulesetOf([obj('tap', 1000, 0), obj('tap', 1000, 1, { dual: false })])
  const root = new Container()
  const r = await renderer(root, 844, 390)
  r.render(ruleset, 500)
  const [a, b] = visibleChildren(root, 'dash-side-objects').sort((x, y) => x.position.y - y.position.y)
  assert.ok(a!.position.y < 195 && b!.position.y > 195)
  const x0 = a!.position.x
  r.render(ruleset, 700)
  const [a2] = visibleChildren(root, 'dash-side-objects').sort((x, y) => x.position.y - y.position.y)
  assert.ok(a2!.position.x < x0)
  r.dispose()
})

test('cached geometry: frames reuse the same pooled sprites and contexts, the backdrop is not redrawn, time can go back', async () => {
  const ruleset = dashMode.createRuleset() as DashRuleset
  ruleset.loadBeatmap(fixture('taiko'))
  const frames = dashMode.autoplay(ruleset)
  const root = new Container()
  const r = await renderer(root, 390, 844)
  const backdrop = root.getChildByLabel('dash-depth-backdrop', true) as Graphics
  const backdropContext = backdrop.context
  const instructionCount = backdrop.context.instructions.length
  const layer = root.getChildByLabel('dash-depth-objects', true)!
  const seen = new Set<unknown>()
  // Play through once to warm the pools, then the second pass must allocate nothing new.
  for (let t = 0; t <= 5000; t += 16) {
    play(ruleset, frames.filter((f) => f.timeMs > t - 16 && f.timeMs <= t), t)
    r.render(ruleset, t)
  }
  for (const g of layer.children) seen.add(g)
  const contexts = new Set(layer.children.map((g) => (g as Graphics).context))
  for (let t = 5000; t >= 0; t -= 50) r.render(ruleset, t)
  for (let t = 0; t <= 5000; t += 16) r.render(ruleset, t)
  assert.equal(layer.children.length, seen.size, 'no new sprites on the second pass')
  assert.ok(layer.children.every((g) => seen.has(g)))
  assert.ok(contexts.size <= 6, `object sprites share a handful of cached contexts (${contexts.size})`)
  assert.equal(backdrop.context, backdropContext)
  assert.equal(backdrop.context.instructions.length, instructionCount, 'the backdrop is built in layout only')
  r.render(ruleset, 1000)
  assert.ok(visibleChildren(root, 'dash-depth-objects').length > 0, 'going back in time shows the objects again')
  r.dispose()
})

test('dispose removes everything it added', async () => {
  const root = new Container()
  const ruleset = rulesetOf([obj('tap', 1000, 0), obj('hold', 1200, 1, { endTime: 1800 }), obj('obstacle', 1500, 0)])
  const r = await renderer(root, 390, 844)
  r.render(ruleset, 900)
  r.resize(844, 390)
  r.render(ruleset, 900)
  r.dispose()
  assert.equal(root.children.length, 0)
})
