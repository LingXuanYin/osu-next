// #158：Rotten Fruits（RF）接进真实 `CatchPlayfieldRenderer` + 真实 `CatchRuleset`。官方 `CatchModRottenFruits.cs`（tag 2026.1204.0-tachyon，行号见 `rottenFruitsLook.ts` 头注释）：
//   · 物件一直是米褐色，漏接换红；判定后 alpha 回到 1、500 ms 里放大到 1.5 并转到一个 ±50° 的随机角，然后消失；
//   · 不放盘（`CatchFruitOnPlate = false`，`:47`）、没有打击发光（`HitExplosionContainer.Expire()`，`:52`）；
//   · 接住（= 漏接）的那一刻，在接盘位置留一个 Fail 态的 hyperdash 残影，缩放 1.5 − CS/10（`:65-68`）。
// 读数走测试钩子 `__owCatchObjects` / `__owCatchPlate` / `__owCatchTrails`，读的是真实 Pixi 容器与渲染器内部条目。
// 场景：CS 3（接盘缩放 1.28，残影缩放 1.2，两者不同才分得出用的是哪个）；接盘不动，停在正中 256。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { installBrowserStubs, fakeDocument } from '../taiko/taikoRendererTestKit.mts'
import { CatchPlayfieldRenderer, type CatchObjectsSnapshot, type CatcherTrailEntry } from './CatchPlayfieldRenderer.ts'
import { CatchRuleset } from './CatchRuleset.ts'
import { catcherScale } from './geometry.ts'

const MAP = `osu file format v14

[General]
Mode: 2

[Difficulty]
HPDrainRate:5
CircleSize:3
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
256,192,1000,5,0,0:0:0:0:
0,192,1500,1,0,0:0:0:0:
0,192,2000,2,0,L|0:292,1,100
`
// 果实 1000（x 256，正落进接盘 ⇒ 接住 = 漏接）、果实 1500（x 0，躲开 = 命中）；果汁流 2000 起，竖直落在 x 0（全躲开），头果 2000、尾果约 2357。

type Hooks = {
  objects: () => CatchObjectsSnapshot
  plate: () => { plate: readonly unknown[]; dropped: readonly unknown[]; hitLighting: readonly unknown[] }
  trails: () => readonly CatcherTrailEntry[]
}

async function setup(t: TestContext, mods: readonly string[]): Promise<{ renderer: CatchPlayfieldRenderer; ruleset: CatchRuleset; hooks: Hooks }> {
  installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const renderer = await CatchPlayfieldRenderer.create(new Container(), 1280, 720)
  t.after(() => renderer.dispose())
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP, { onWarning: () => {} }), { mods })
  const w = (globalThis as unknown as { window: { __owCatchObjects?: Hooks['objects']; __owCatchPlate?: Hooks['plate']; __owCatchTrails?: Hooks['trails'] } }).window
  assert.ok(w.__owCatchObjects && w.__owCatchPlate && w.__owCatchTrails)
  return { renderer, ruleset, hooks: { objects: w.__owCatchObjects, plate: w.__owCatchPlate, trails: w.__owCatchTrails } }
}

/** 按 60 fps 推进 ruleset 并逐帧渲染到 `toMs`。 */
function playTo(renderer: CatchPlayfieldRenderer, ruleset: CatchRuleset, fromMs: number, toMs: number): void {
  for (let t = fromMs; t < toMs; t += 1000 / 60) {
    ruleset.advance(t)
    renderer.render(ruleset, t)
  }
  ruleset.advance(toMs)
  renderer.render(ruleset, toMs)
}

const falling = (hooks: Hooks, timeMs: number) => hooks.objects().falling.find((f) => f.timeMs === timeMs)

test('RF：下落中的物件外层是米褐色 0xEDD7A3，果汁流的嵌套物件再乘一层（0xDCB568）；不开 RF 是白色', async (t) => {
  const { renderer, ruleset, hooks } = await setup(t, ['RF'])
  renderer.render(ruleset, 900)
  assert.equal(falling(hooks, 1000)?.tint, 0xedd7a3)
  renderer.render(ruleset, 1900)
  const stream = hooks.objects().falling.filter((f) => f.timeMs >= 2000)
  assert.ok(stream.length >= 3, '果汁流的头果、水滴与尾果都在下落')
  for (const f of stream) assert.equal(f.tint, 0xdcb568, `${f.kind} @${f.timeMs}`)

  const off = await setup(t, [])
  off.renderer.render(off.ruleset, 900)
  assert.equal(falling(off.hooks, 1000)?.tint, 0xffffff)
})

test('RF：接住（= 漏接）之后 300 ms 物件还在、alpha 1、红色，放大并旋转；500 ms 后消失', async (t) => {
  const { renderer, ruleset, hooks } = await setup(t, ['RF'])
  playTo(renderer, ruleset, 0, 950)
  const before = falling(hooks, 1000)!
  playTo(renderer, ruleset, 950, 1300)
  const caught = falling(hooks, 1000)
  assert.ok(caught, '判定后 300 ms 仍在下落层')
  assert.equal(caught.judged, true)
  assert.equal(caught.isHit, false)
  assert.equal(caught.alpha, 1)
  assert.equal(caught.tint, 0xff0000)
  assert.ok(caught.scale > before.scale * 1.3 && caught.scale < before.scale * 1.7, `外层放大到约 1.5 倍：${caught.scale} / ${before.scale}`)
  assert.ok(Math.abs(caught.rotation) <= ((50 * 1.1) / 180) * Math.PI, `旋转在 ±50° 左右：${caught.rotation}`)
  const judgedAt = caught.judgedAtMs!
  playTo(renderer, ruleset, 1300, judgedAt + 500)
  assert.equal(falling(hooks, 1000), undefined, '判定后 500 ms 不再画')
})

test('RF：躲开（= 命中）的物件判定后也留 500 ms（官方 FadeIn 盖掉命中的瞬间消失），米褐色', async (t) => {
  const { renderer, ruleset, hooks } = await setup(t, ['RF'])
  playTo(renderer, ruleset, 0, 1700)
  const dodged = falling(hooks, 1500)
  assert.ok(dodged)
  assert.equal(dodged.isHit, true)
  assert.equal(dodged.alpha, 1)
  assert.equal(dodged.tint, 0xedd7a3)
})

test('RF：不放盘、不掉落、没有打击发光；对照：不开 RF 时同一个果实落盘并发光', async (t) => {
  const { renderer, ruleset, hooks } = await setup(t, ['RF'])
  playTo(renderer, ruleset, 0, 3000)
  const plate = hooks.plate()
  assert.deepEqual([plate.plate.length, plate.dropped.length, plate.hitLighting.length], [0, 0, 0])

  const off = await setup(t, [])
  playTo(off.renderer, off.ruleset, 0, 1100)
  const offPlate = off.hooks.plate()
  assert.equal(offPlate.plate.length, 1, '不开 RF：正中的果实被接住、上盘')
  assert.equal(offPlate.hitLighting.length, 1, '不开 RF：接住时有打击发光')
})

test('RF：接住的那一刻在接盘位置留一个 Fail 态的 afterimage 残影，缩放 1.5 − CS/10（不是接盘缩放）；躲开的不留', async (t) => {
  const { renderer, ruleset, hooks } = await setup(t, ['RF'])
  playTo(renderer, ruleset, 0, 1000 + 1000 / 60)
  const caught = ruleset.objectStates[0]!
  assert.equal(caught.judged, true)
  const entries = hooks.trails()
  assert.equal(entries.length, 1)
  const entry = entries[0]!
  assert.equal(entry.animation, 'afterimage')
  assert.equal(entry.state, 'fail')
  assert.equal(entry.x, 256)
  assert.equal(entry.spawnTimeMs, caught.judgedAtMs)
  assert.equal(entry.direction, 1)
  // 残影画出来的缩放：afterimage 起始 0.95 × 残影缩放 1.2；接盘本体是 1.28（CS 3），比值 = 1.2 × 0.95 / 1.28。
  const snap = hooks.objects()
  const trail = snap.trails[0]!
  const ratio = Math.abs(trail.node.scaleX) / Math.abs(snap.catcher.node.scaleX)
  const elapsed = snap.trackTimeMs - entry.spawnTimeMs
  assert.ok(elapsed >= 0 && elapsed < 20)
  // afterimage 的缩放在 1200 ms 里从 0.95 走到 1.2（Easing.In），起头 20 ms 内的变化小于 1e-3。
  assert.ok(Math.abs(ratio - (Math.fround(1.2) * 0.95) / catcherScale(3)) < 1e-3, `ratio=${ratio}`)

  playTo(renderer, ruleset, 1000 + 1000 / 60, 1600)
  assert.equal(hooks.trails().filter((e) => e.state === 'fail').length, 1, '躲开 1500 的果实不加残影')
})

test('RF：向后 seek 撤销判定后，那个物件恢复成未判定的样子（米褐色、不放大），残影随之被剪掉', async (t) => {
  const { renderer, ruleset, hooks } = await setup(t, ['RF'])
  playTo(renderer, ruleset, 0, 1200)
  ruleset.seekTo(900)
  renderer.render(ruleset, 900)
  const f = falling(hooks, 1000)!
  assert.equal(f.judged, false)
  assert.equal(f.tint, 0xedd7a3)
  assert.equal(f.rotation, 0)
  assert.equal(hooks.trails().length, 0)
})
