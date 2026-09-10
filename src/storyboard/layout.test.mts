import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeCanvas, framePath } from './layout.ts'

test('computeCanvas: 4:3 storyboard — sprite coordinate box coincides with the aspect canvas (spriteOffsetX === offsetX)', () => {
  const c = computeCanvas(1600, 900, 4 / 3)
  // height-bound: heightPx=900, widthPx=1200 <= 1600 containerWidth, so no width clamp.
  assert.equal(c.heightPx, 900)
  assert.equal(c.widthPx, 1200)
  assert.equal(c.scale, 900 / 480)
  assert.ok(Math.abs(c.spriteOffsetX - c.offsetX) < 1e-9)
})

test('computeCanvas: 16:9 widescreen storyboard — the fixed 640-wide sprite box is centred inside the wider aspect canvas', () => {
  const c = computeCanvas(1600, 900, 16 / 9)
  assert.equal(c.heightPx, 900)
  assert.ok(Math.abs(c.widthPx - (900 * 16) / 9) < 1e-9)
  const expectedSpriteOffset = c.offsetX + (c.widthPx - 640 * c.scale) / 2
  assert.ok(Math.abs(c.spriteOffsetX - expectedSpriteOffset) < 1e-9)
  // The 640-wide box is narrower than the aspect canvas in widescreen, so spriteOffsetX must sit
  // strictly to the right of offsetX (margin > 0) — this is exactly the bug the fix addresses.
  assert.ok(c.spriteOffsetX > c.offsetX)
})

test('computeCanvas: container narrower than the aspect ratio clamps to width, still vertically centred', () => {
  const c = computeCanvas(400, 900, 16 / 9)
  assert.equal(c.widthPx, 400)
  assert.ok(Math.abs(c.heightPx - (400 * 9) / 16) < 1e-9)
  assert.equal(c.offsetX, 0)
  assert.ok(c.offsetY > 0)
})

test('computeCanvas: zero-sized container degrades to the empty canvas (scale 0, no NaN/Infinity)', () => {
  const c = computeCanvas(0, 0, 4 / 3)
  assert.deepEqual(c, { widthPx: 0, heightPx: 0, offsetX: 0, offsetY: 0, scale: 0, spriteOffsetX: 0 })
})

test('framePath: plain sprites are never frame-indexed, regardless of frameIndex', () => {
  assert.equal(framePath('explode.png', false, 0), 'explode.png')
  assert.equal(framePath('explode.png', false, 3), 'explode.png')
})

test('framePath: animation frame 0 gets a "0" inserted before the extension too (matches official Path.Replace(".", $"{i}."))', () => {
  assert.equal(framePath('explode.png', true, 0), 'explode0.png')
  assert.equal(framePath('explode.png', true, 1), 'explode1.png')
  assert.equal(framePath('explode.png', true, 12), 'explode12.png')
})

test('framePath: every "." in the path gets the frame index inserted, matching string.Replace (not just the last one)', () => {
  assert.equal(framePath('dir.name/explode.png', true, 0), 'dir0.name/explode0.png')
})
