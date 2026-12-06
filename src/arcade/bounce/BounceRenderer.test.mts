// #160 Bounce: the renderer and its geometry, in Node on the real Pixi scene graph (no WebGL; assertions read transforms,
// not pixels). The column layout in portrait / landscape, pointer x to catcher x, the wall stepping down, the picture of
// a run (balls in flight, bricks breaking) being the same for the same state, cached geometry (frames never build shapes),
// and `dispose` leaving the playfield root empty.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Container, Graphics } from 'pixi.js'
import { NO_VISIBILITY } from '../../modes/shared/visibilityWiring.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { BounceRenderer } from './BounceRenderer.ts'
import type { BounceRuleset } from './BounceRuleset.ts'
import { play, synthetic } from './bounceTestKit.mts'
import { bounceMode } from './index.ts'
import { bounceLayout, brickCanvasY, catcherXAt, easeOutCubic, fruitCanvasX, FIELD_ASPECT, ROW_SHIFT_MS, upperBound, VISIBLE_ROWS, wallOffset } from './layout.ts'

async function renderer(root: Container, w: number, h: number): Promise<BounceRenderer> {
  return (await bounceMode.createRenderer(root, w, h, { visibility: NO_VISIBILITY })) as BounceRenderer
}

function loaded(): BounceRuleset {
  const r = bounceMode.createRuleset() as BounceRuleset
  r.loadBeatmap(synthetic('osu', 71, 80))
  return r
}

/** Every visible sprite's transform, in scene order. */
function picture(root: Container): unknown[] {
  const out: unknown[] = []
  const walk = (c: Container): void => {
    for (const child of c.children) {
      if (!child.visible) continue
      if (child instanceof Graphics) out.push([child.label, child.x, child.y, child.scale.x, child.scale.y, child.rotation, child.alpha, child.tint])
      walk(child)
    }
  }
  walk(root)
  return out
}

function contexts(root: Container): Set<unknown> {
  const out = new Set<unknown>()
  const walk = (c: Container): void => {
    for (const child of c.children) {
      if (child instanceof Graphics) out.add(child.context)
      walk(child)
    }
  }
  walk(root)
  return out
}

test('layout: the column fills a portrait phone, is a centred strip in landscape; fruit x 0..1 stays inside it', () => {
  const portrait = bounceLayout(390, 844, 0.1)
  assert.equal(portrait.fieldX, 0)
  assert.equal(portrait.fieldW, 390)
  const landscape = bounceLayout(844, 390, 0.1)
  assert.equal(landscape.fieldW, 390 * FIELD_ASPECT)
  assert.equal(landscape.fieldX, (844 - landscape.fieldW) / 2)
  for (const L of [portrait, landscape, bounceLayout(1280, 720, 0.13)]) {
    assert.ok(fruitCanvasX(L, 0) - L.plateHalfW >= L.fieldX - 1e-9, 'catcher fits on the left')
    assert.ok(fruitCanvasX(L, 1) + L.plateHalfW <= L.fieldX + L.fieldW + 1e-9, 'catcher fits on the right')
    assert.ok(L.wallBottom < L.spawnY && L.spawnY < L.plateY && L.plateY < L.height, 'wall, spawn line, catcher top to bottom')
    for (const x of [0, 0.25, 0.5, 0.9, 1]) assert.ok(Math.abs(catcherXAt(L, fruitCanvasX(L, x)) - x) < 1e-12)
    assert.equal(catcherXAt(L, -100), 0)
    assert.equal(catcherXAt(L, L.width + 100), 1)
  }
})

test('wall: steps down one row over ROW_SHIFT_MS when a row resolves, eased; rows sit bottom-up', () => {
  const resolves = [1000, 2000, 2000, 5000]
  assert.equal(wallOffset(resolves, 999), 0)
  assert.equal(wallOffset(resolves, 1000), 0)
  assert.equal(wallOffset(resolves, 1000 + ROW_SHIFT_MS / 2), easeOutCubic(0.5))
  assert.equal(wallOffset(resolves, 1000 + ROW_SHIFT_MS), 1)
  assert.equal(wallOffset(resolves, 2000 + ROW_SHIFT_MS), 3)
  assert.equal(wallOffset(resolves, 9000), 4)
  assert.equal(upperBound(resolves, 2000), 3)
  const L = bounceLayout(390, 844, 0.1)
  assert.ok(brickCanvasY(L, 0) > brickCanvasY(L, VISIBLE_ROWS - 1), 'slot 0 is the front (lowest) row')
  assert.ok(brickCanvasY(L, VISIBLE_ROWS - 1) > L.wallTop)
})

test('pointer: any x steers the catcher (clamped), there are no button actions', async () => {
  const root = new Container()
  const r = await renderer(root, 390, 844)
  r.render(loaded(), 0)
  const L = r.currentLayout
  assert.equal(r.actionAt(), null)
  const p = r.positionAt(fruitCanvasX(L, 0.3))
  assert.ok(Math.abs(p.x - 0.3) < 1e-12)
  assert.equal(p.y, 0.5, 'y is constant (only x is recorded)')
  assert.equal(r.positionAt(-50).x, 0)
  assert.equal(r.positionAt(5000).x, 1)
  r.dispose()
})

test('a run: falling fruits, balls in flight after catches, bricks breaking when the balls land; same state, same picture', async () => {
  const root = new Container()
  const r = await renderer(root, 390, 844)
  const ruleset = loaded()
  const fruits = ruleset.fruits
  const mid = fruits[20]!.fruit
  play(ruleset, bounceMode.autoplay(ruleset), mid.time + 60)
  assert.equal(fruits[20]!.result, HitResult.Great)
  // Just after a catch: its ball is in flight, nothing of it has landed yet.
  const t = mid.time + 60
  r.render(ruleset, t)
  const read = r.readout()
  assert.ok(read.ballsInFlight >= 1, `balls ${read.ballsInFlight}`)
  assert.ok(read.fruitsOnScreen >= 1)
  assert.ok(read.bricksOnScreen >= 1)
  const landed = fruits.filter((s) => s.result === HitResult.Great && t >= s.fruit.time + s.fruit.flightMs).length
  assert.equal(read.bricksBroken, landed)
  assert.ok(landed < 21)
  assert.ok(Math.abs(read.catcher.normalisedX - ruleset.positionAt(t).x) < 1e-12)
  const first = picture(root)
  r.render(ruleset, t + 300)
  r.render(ruleset, t)
  assert.deepEqual(picture(root), first, 'rendering is a function of the state and the time')
  // A second renderer on the same state draws the same picture.
  const root2 = new Container()
  const r2 = await renderer(root2, 390, 844)
  r2.render(ruleset, t)
  assert.deepEqual(picture(root2), first)
  r.dispose()
  r2.dispose()
})

test('cached geometry: frames reuse the layout-time shapes; resize rebuilds them once', async () => {
  const root = new Container()
  const r = await renderer(root, 390, 844)
  const ruleset = loaded()
  play(ruleset, bounceMode.autoplay(ruleset), 6000)
  const backdropContext = (root.children[0]!.children[0] as Graphics).context
  const seen = new Set<unknown>()
  for (let t = 1000; t < 6000; t += 16) {
    r.render(ruleset, t)
    for (const ctx of contexts(root)) seen.add(ctx)
  }
  // 12 shapes plus the backdrop's own context, however many frames and pooled sprites.
  assert.ok(seen.size <= 13, `distinct contexts over 300 frames: ${seen.size}`)
  r.resize(844, 390)
  r.render(ruleset, 6000)
  const resized = contexts(root)
  assert.ok(resized.has(backdropContext), 'the backdrop is redrawn in place')
  assert.ok([...resized].every((ctx) => ctx === backdropContext || !seen.has(ctx)), 'resize swaps every shape')
  r.dispose()
})

test('dispose leaves the playfield root empty', async () => {
  const root = new Container()
  const r = await renderer(root, 1280, 720)
  const ruleset = loaded()
  play(ruleset, bounceMode.autoplay(ruleset), 4000)
  r.render(ruleset, 4000)
  r.resize(390, 844)
  r.render(ruleset, 4100)
  r.dispose()
  assert.equal(root.children.length, 0)
})
