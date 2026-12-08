// #160 Trace renderer in Node (no WebGL: assertions read the Pixi scene graph, not pixels; pixels are checked by the
// e2e screenshots). It constructs, resizes into a 9:16 frame, maps the whole canvas to `tap`, builds its line once per
// chart and layout (a frame only moves things), places a node on the bar exactly at its time, shows hit and miss
// feedback from the judge state, and leaves nothing behind on dispose.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container, type Graphics } from 'pixi.js'
import { NO_VISIBILITY } from '../../modes/shared/visibilityWiring.ts'
import { TRACE_ACTION } from './convert.ts'
import { traceMode } from './index.ts'
import { TRACE_BAR_RATIO, TRACE_FRAME_ASPECT, TraceRenderer } from './TraceRenderer.ts'
import type { TraceRuleset } from './TraceRuleset.ts'
import { traceShapesBeatmap } from './traceFixtures.mts'

async function setup(width = 390, height = 844): Promise<{ root: Container; renderer: TraceRenderer; ruleset: TraceRuleset }> {
  const root = new Container()
  const renderer = (await traceMode.createRenderer(root, width, height, { visibility: NO_VISIBILITY })) as TraceRenderer
  const ruleset = traceMode.createRuleset() as TraceRuleset
  ruleset.loadBeatmap(traceShapesBeatmap())
  return { root, renderer, ruleset }
}

function layer(root: Container, label: string): Container {
  const found = root.getChildByLabel(label, true)
  assert.ok(found !== null, label)
  return found
}

/** Identity comparison (a deep comparison of Pixi objects walks the whole scene graph). */
function same(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i])
}

function visibleChildren(c: Container): Container[] {
  return c.children.filter((g) => g.visible)
}

test('frame: full width in portrait, a centred 9:16 frame in landscape and on desktop; the bar sits at 80 %', async () => {
  const { renderer } = await setup(390, 844)
  assert.deepEqual(renderer.frame, { x: 0, width: 390, barY: 844 * TRACE_BAR_RATIO })
  renderer.resize(844, 390)
  assert.equal(renderer.frame.width, 390 * TRACE_FRAME_ASPECT)
  assert.equal(renderer.frame.x, (844 - 390 * TRACE_FRAME_ASPECT) / 2)
  renderer.resize(1280, 720)
  assert.equal(renderer.frame.width, 405)
  assert.equal(renderer.frame.x, (1280 - 405) / 2)
  renderer.dispose()
})

test('actionAt: every point of the canvas is the tap action (also outside the frame); outside the canvas is null', async () => {
  const { renderer } = await setup(844, 390)
  for (let x = 0; x <= 844; x += 844 / 8) {
    for (let y = 0; y <= 390; y += 390 / 6) assert.equal(renderer.actionAt(x, y), TRACE_ACTION, `${x},${y}`)
  }
  assert.equal(renderer.actionAt(-1, 10), null)
  assert.equal(renderer.actionAt(10, 391), null)
  assert.equal(renderer.toModelInput(), null)
  renderer.resize(390, 844)
  assert.equal(renderer.actionAt(389, 843), TRACE_ACTION)
  renderer.dispose()
})

test('cached geometry: the line, beat dots and rails are built once per chart and layout; frames only move them', async () => {
  const { root, renderer, ruleset } = await setup()
  const glow = layer(root, 'trace-line-glow')
  const rails = layer(root, 'trace-rails')
  const nodes = layer(root, 'trace-nodes')
  renderer.render(ruleset, 0)
  const chunks = glow.children.slice()
  const railList = rails.children.slice()
  assert.ok(chunks.length > 0)
  assert.equal(railList.length, ruleset.traceObjects.filter((o) => o.kind !== 'tap').length, 'one cached rail per hold')
  const scroller = glow.parent!
  const y0 = scroller.position.y
  renderer.render(ruleset, 300)
  const pooled = nodes.children.slice()
  renderer.render(ruleset, 320)
  assert.ok(same(glow.children, chunks), 'no chunk rebuilt')
  assert.ok(same(rails.children, railList), 'no rail rebuilt')
  assert.ok(same(nodes.children, pooled), 'nodes are pooled')
  assert.ok(scroller.position.y > y0, 'the line scrolls down by moving its container')
  const contexts = new Set((nodes.children[0]!.children as Graphics[]).map((g) => g.context))
  for (const n of nodes.children) for (const g of n.children as Graphics[]) assert.ok(contexts.has(g.context), 'every node shares the unit shapes')

  renderer.resize(844, 390)
  renderer.render(ruleset, 320)
  const rebuilt = glow.children.slice()
  assert.ok(!same(rebuilt, chunks), 'a new layout rebuilds once')
  assert.ok(chunks.every((c) => c.destroyed), 'and the old geometry is destroyed')
  renderer.render(ruleset, 400)
  assert.ok(same(glow.children, rebuilt))
  renderer.dispose()
})

test('a node rides the line: half way down at half its look-ahead, on the bar at its time, x from its lateral', async () => {
  const { root, renderer, ruleset } = await setup()
  const nodes = layer(root, 'trace-nodes')
  const node = ruleset.traceObjects[2]! // the hold at 1500, lateral 0
  assert.equal(node.lateral, 0)
  // 120 BPM: the look-ahead is 1500 ms. Objects 0 and 1 are judged by then (auto miss) or still ahead.
  const barY = renderer.frame.barY
  ruleset.advance(750)
  renderer.render(ruleset, 750)
  const centre = visibleChildren(nodes).find((n) => Math.abs(n.position.x - 195) < 1e-9 && Math.abs(n.position.y - barY / 2) < 1e-6)
  assert.ok(centre !== undefined, 'the 1500 node is half way between the top and the bar at 750')
  renderer.render(ruleset, 1500)
  assert.ok(visibleChildren(nodes).some((n) => Math.abs(n.position.x - 195) < 1e-9 && Math.abs(n.position.y - barY) < 1e-6))
  renderer.dispose()
})

test('feedback: a hit bursts at the bar and fades; a miss flashes the bar; the lock ring marks the next node', async () => {
  const { root, renderer, ruleset } = await setup()
  const fx = layer(root, 'trace-fx')
  const bar = layer(root, 'trace-bar')
  const lock = layer(root, 'trace-lock')
  renderer.render(ruleset, 900)
  assert.equal(lock.visible, true)
  const coreTint = bar.tint
  assert.equal(visibleChildren(fx).length, 0)

  ruleset.advance(1000)
  ruleset.applyInput({ kind: 'press', action: TRACE_ACTION, timeMs: 1000, source: 0 })
  ruleset.applyInput({ kind: 'release', action: TRACE_ACTION, timeMs: 1040, source: 0 })
  renderer.onRulesetInput({ type: 'press', action: TRACE_ACTION, timeMs: 1000 })
  renderer.render(ruleset, 1100)
  assert.ok(visibleChildren(fx).length >= 9, 'ring, eight shards for a Great, and the press ripple')
  assert.equal(bar.tint, coreTint, 'no flash on a hit')
  renderer.render(ruleset, 1700)
  assert.equal(visibleChildren(fx).length, 0, 'the burst is over')

  // The 1250 node is never pressed: the automatic miss flashes the bar.
  ruleset.advance(1400)
  renderer.render(ruleset, 1400)
  assert.notEqual(bar.tint, coreTint, 'the bar flashes on a miss')
  renderer.render(ruleset, 1800)
  assert.equal(bar.tint, coreTint, 'and settles')

  // Seeking back to before the hit shows the node again and no burst: effects are a function of judge state and time.
  ruleset.seekTo(800)
  renderer.onSeek()
  renderer.render(ruleset, 800)
  assert.equal(visibleChildren(fx).length, 0)
  renderer.dispose()
})

test('dispose removes and destroys everything', async () => {
  const { root, renderer, ruleset } = await setup()
  renderer.render(ruleset, 1000)
  renderer.render(ruleset, 3800)
  renderer.dispose()
  assert.equal(root.children.length, 0)
})
