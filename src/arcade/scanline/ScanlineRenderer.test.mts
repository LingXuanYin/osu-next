// #160 Scanline renderer in Node (no WebGL: assertions read the Pixi scene graph, not pixels; pixels are checked by the
// e2e screenshots). It constructs, letterboxes the 2:1 box, maps the canvas to the action and to clamped playfield
// coordinates, puts the line where the timing says, builds geometry once (frames only move things), shows feedback from
// the judge state, and leaves nothing behind on dispose.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container, type Graphics } from 'pixi.js'
import { NO_VISIBILITY } from '../../modes/shared/visibilityWiring.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { SCANLINE_ACTION } from './convert.ts'
import { scanlineMode } from './index.ts'
import { lineXOf } from './layout.ts'
import { scanlineShapesBeatmap } from './scanlineFixtures.mts'
import { SCANLINE_PALETTE, ScanlineRenderer } from './ScanlineRenderer.ts'
import type { ScanlineRuleset } from './ScanlineRuleset.ts'
import { lineProgressAt } from './timing.ts'

async function setup(width = 844, height = 390): Promise<{ root: Container; renderer: ScanlineRenderer; ruleset: ScanlineRuleset }> {
  const root = new Container()
  const renderer = (await scanlineMode.createRenderer(root, width, height, { visibility: NO_VISIBILITY })) as ScanlineRenderer
  const ruleset = scanlineMode.createRuleset() as ScanlineRuleset
  ruleset.loadBeatmap(scanlineShapesBeatmap())
  return { root, renderer, ruleset }
}

function layer(root: Container, label: string): Container {
  const found = root.getChildByLabel(label, true)
  assert.ok(found !== null, label)
  return found
}

function visible(c: Container): Container[] {
  return c.children.filter((g) => g.visible)
}

test('box: a 2:1 box filling the height in landscape, the width on desktop, a landscape frame in portrait', async () => {
  const { renderer } = await setup(844, 390)
  assert.deepEqual(renderer.box, { x: 32, y: 0, width: 780, height: 390 })
  renderer.resize(1280, 720)
  assert.deepEqual(renderer.box, { x: 0, y: 40, width: 1280, height: 640 })
  renderer.resize(390, 844)
  assert.deepEqual(renderer.box, { x: 0, y: (844 - 195) / 2, width: 390, height: 195 })
  renderer.dispose()
})

test('input mapping: the whole canvas presses the action; positions are playfield coordinates clamped into the box', async () => {
  const { renderer } = await setup(844, 390)
  assert.equal(renderer.actionAt(1, 1), SCANLINE_ACTION)
  assert.equal(renderer.actionAt(843, 389), SCANLINE_ACTION)
  assert.equal(renderer.actionAt(-1, 10), null)
  assert.equal(renderer.toModelInput(), null)
  assert.deepEqual(renderer.positionAt(32 + 390, 195), { x: 0.5, y: 0.5 })
  assert.deepEqual(renderer.positionAt(0, -50), { x: 0, y: 0 }, 'off the box: clamped')
  assert.deepEqual(renderer.positionAt(2000, 1000), { x: 1, y: 1 })
  renderer.dispose()
})

test('the line is drawn where the timing puts it, at any time and after any jump', async () => {
  const { root, renderer, ruleset } = await setup(844, 390)
  const line = layer(root, 'scanline-line')
  for (const t of [0, 1000, 1500, 2999, 3000, 7777, 500]) {
    renderer.render(ruleset, t)
    const expected = 32 + 780 * lineXOf(lineProgressAt(ruleset.timing!, t))
    assert.ok(Math.abs(line.position.x - expected) < 1e-9, `t ${t}`)
  }
  renderer.dispose()
})

test('cached geometry: backdrop, line and ticks are built per layout; a drag chain once per drag; frames only move pooled shapes', async () => {
  const { root, renderer, ruleset } = await setup()
  const backdrop = layer(root, 'scanline-backdrop') as Graphics
  const context = backdrop.context
  const chains = layer(root, 'scanline-chains')
  const heads = layer(root, 'scanline-heads')
  renderer.render(ruleset, 2300) // the vertical-slider drag (2500) is showing
  assert.equal(chains.children.length, 1)
  const chain = chains.children[0]
  const pooled = heads.children.slice()
  renderer.render(ruleset, 2320)
  renderer.render(ruleset, 2340)
  assert.equal(backdrop.context, context, 'backdrop not rebuilt')
  assert.equal(chains.children[0], chain, 'chain not rebuilt')
  assert.ok(pooled.every((g, i) => heads.children[i] === g), 'heads pooled, not recreated')
  // A resize rebuilds the layout and drops chains (rebuilt on the next frame).
  renderer.resize(1280, 720)
  renderer.render(ruleset, 2340)
  assert.equal(chains.children.length, 1)
  assert.notEqual(chains.children[0], chain)
  renderer.dispose()
})

test('pre-display and feedback follow the judge state: fade-in over half a beat, a burst on a hit, a red cross on a miss', async () => {
  const { root, renderer, ruleset } = await setup()
  const heads = layer(root, 'scanline-heads')
  const effects = layer(root, 'scanline-effects')
  const first = ruleset.scanObjects[0]!
  renderer.render(ruleset, first.time - first.preemptMs - 1)
  assert.equal(visible(heads).length, 0, 'nothing before the pre-display')
  renderer.render(ruleset, first.time - first.preemptMs * 0.75)
  const early = visible(heads).map((g) => g.alpha)
  assert.ok(early.length > 0 && early.every((a) => a > 0 && a < 1), 'fading in')
  renderer.render(ruleset, first.time - first.preemptMs * 0.4)
  assert.ok(visible(heads).some((g) => g.alpha === 1), 'fully in after half the pre-display')
  // Hit the first click on time: the head disappears into a burst.
  ruleset.advance(first.time)
  ruleset.applyInput({ kind: 'press', action: SCANLINE_ACTION, timeMs: first.time, source: 0 })
  ruleset.applyInput({ kind: 'release', action: SCANLINE_ACTION, timeMs: first.time + 40, source: 0 })
  assert.equal(ruleset.laneObjects[0]!.headResult, HitResult.Great)
  renderer.render(ruleset, first.time + 60)
  const bursts = visible(effects)
  assert.ok(bursts.length >= 3, 'flash, ring and spark')
  assert.ok(bursts.every((g) => (g as Graphics).tint !== SCANLINE_PALETTE.miss))
  // Let the second click pass: a red cross.
  const second = ruleset.scanObjects[1]!
  ruleset.advance(second.time + 200)
  assert.equal(ruleset.laneObjects[1]!.headResult, HitResult.Miss)
  renderer.render(ruleset, second.time + 200)
  assert.ok(visible(effects).some((g) => (g as Graphics).tint === SCANLINE_PALETTE.miss))
  renderer.dispose()
})

test('dispose leaves the playfield root empty and removes the test hook', async () => {
  const { root, renderer, ruleset } = await setup()
  const w = globalThis as { window?: unknown }
  const hadWindow = w.window !== undefined
  renderer.render(ruleset, 3000)
  renderer.dispose()
  assert.equal(root.children.length, 0)
  if (hadWindow) assert.equal((w.window as { __owArcadeScanline?: unknown }).__owArcadeScanline, undefined)
})
