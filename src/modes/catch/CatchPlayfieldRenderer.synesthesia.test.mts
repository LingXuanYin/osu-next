// 22l：Synesthesia（SY）接进真实 `CatchPlayfieldRenderer` + 真实 `CatchRuleset`：物件本体读 ruleset 载入时算好的强调色，不再取连击色。
//
// 走导入皮肤那一路（`fruit-*.png` 都在）：本体是一张精灵，`tint` 就是强调色，读数钩子 `__owCatchObjects().falling[].skinSprite.tint` 读的是真实 Pixi 精灵。
// 内置 Argon 外观与皮肤共用同一份取色（`texturedKindColour`，`applyLook` 里先取色再分路），Argon 路径的发光、盘上堆叠、连击数的颜色由 `CatchPlayfieldRenderer.hitLighting.test.mts` 与
// `texturedKindColour` 的单测钉住。
// 期望值是手算的字面数：拍长 500、偏移 0；时值色板 1 白 `0xffffff`、2 红 `0xe0435c`、3 紫 `0xb864e8`（`beatDivisorColour.ts` 的表，这里是字面值）；水滴固定 `0x90ee90`。
// 官方（`pinned-b11b274d`，`osu.Game.Rulesets.Catch/Mods/CatchModSynesthesia.cs`）：香蕉不染（:40）；水滴、小水滴固定 LightGreen（:46-49）；果实取 StartTime 的时值色。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { currentSkin } from '../../skin/currentSkin.ts'
import { fakeDocument, installBrowserStubs, pngOfSize, withImportedSkin } from '../taiko/taikoRendererTestKit.mts'
import { BANANA_COLOURS, CatchPlayfieldRenderer } from './CatchPlayfieldRenderer.ts'
import { CatchRuleset } from './CatchRuleset.ts'
import { nextInt } from './statelessRng.ts'

const WIDTH = 1280
const HEIGHT = 720

const WHITE = 0xffffff
const RED = 0xe0435c
const PURPLE = 0xb864e8
const LIGHT_GREEN = 0x90ee90

const MAP = `osu file format v14

[General]
Mode: 2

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
100,100,1000,5,0,0:0:0:0:
200,100,1250,1,0,0:0:0:0:
300,100,1333,1,0,0:0:0:0:
200,200,2000,6,0,L|410:200,1,210
400,300,6000,12,0,6600,0:0:0:0:
`
// 果实 1000 / 1250 / 1333（白 / 红 / 紫）；果汁流：头果 2000（白）、水滴 2500、小水滴若干、尾果 2750（5.5 拍，红）；香蕉雨 6000–6600。

const SKIN = {
  'fruit-pear.png': pngOfSize(128, 128),
  'fruit-grapes.png': pngOfSize(128, 128),
  'fruit-apple.png': pngOfSize(128, 128),
  'fruit-orange.png': pngOfSize(128, 128),
  'fruit-drop.png': pngOfSize(128, 128),
  'fruit-bananas.png': pngOfSize(128, 128),
}

interface FallingReading {
  readonly timeMs: number
  readonly kind: string
  readonly skinSprite: { readonly tint: number } | null
}

async function setup(t: TestContext, mods: readonly string[]): Promise<{ renderer: CatchPlayfieldRenderer; ruleset: CatchRuleset; falling: () => FallingReading[] }> {
  const stubs = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  await withImportedSkin(stubs.onCleanup, SKIN)
  const renderer = await CatchPlayfieldRenderer.create(new Container(), WIDTH, HEIGHT)
  t.after(() => renderer.dispose())
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP, { onWarning: () => {} }), { mods })
  const hook = (globalThis as unknown as { window: { __owCatchObjects?: () => { falling: FallingReading[] } } }).window.__owCatchObjects
  assert.ok(hook, '渲染器应当已经把 __owCatchObjects 装到 window 上')
  return { renderer, ruleset, falling: () => hook().falling }
}

const tintAt = (falling: readonly FallingReading[], kind: string, timeMs: number): number | undefined => falling.find((f) => f.kind === kind && f.timeMs === timeMs)?.skinSprite?.tint

test('皮肤路径：开 SY，果实按各自的开始时刻取色（白 / 红 / 紫），头果与尾果各取各的', async (t) => {
  const { renderer, ruleset, falling } = await setup(t, ['SY'])
  renderer.render(ruleset, 700)
  assert.deepEqual([1000, 1250, 1333].map((time) => tintAt(falling(), 'fruit', time)), [WHITE, RED, PURPLE])
  renderer.render(ruleset, 1900)
  assert.equal(tintAt(falling(), 'fruit', 2000), WHITE)
  assert.equal(tintAt(falling(), 'fruit', 2750), RED)
})

test('皮肤路径：开 SY，水滴与小水滴固定 LightGreen，落在整拍上的 2500 水滴也一样', async (t) => {
  const { renderer, ruleset, falling } = await setup(t, ['SY'])
  renderer.render(ruleset, 1900)
  const drops = falling().filter((f) => f.kind === 'droplet' || f.kind === 'tinyDroplet')
  assert.ok(drops.length > 0 && drops.some((d) => d.kind === 'droplet') && drops.some((d) => d.kind === 'tinyDroplet'))
  assert.ok(drops.every((d) => d.skinSprite?.tint === LIGHT_GREEN), JSON.stringify(drops))
})

test('皮肤路径：开 SY，香蕉不染——仍是官方固定三色里按种子选的那一个', async (t) => {
  const { renderer, ruleset, falling } = await setup(t, ['SY'])
  renderer.render(ruleset, 5500)
  const bananas = falling().filter((f) => f.kind === 'banana')
  assert.ok(bananas.length > 0)
  for (const b of bananas) assert.equal(b.skinSprite!.tint, BANANA_COLOURS[nextInt(BANANA_COLOURS.length, Math.trunc(b.timeMs))], `香蕉 ${b.timeMs}`)
})

test('皮肤路径：不开 SY，果实与水滴还是皮肤的连击色', async (t) => {
  const { renderer, ruleset, falling } = await setup(t, [])
  renderer.render(ruleset, 700)
  const combo = (i: number): number => {
    const c = currentSkin.getComboColour(i)
    return (c.r << 16) | (c.g << 8) | c.b
  }
  const fruits = ruleset.objectStates.filter((o) => o.kind === 'fruit' && o.time <= 1333)
  // 48g：玩家层按 `IndexInBeatmap + 1` 取色（`PalpableCatchHitObject.cs:51`）；这三个果实是顶层物件 0、1、2。
  assert.deepEqual(fruits.map((o) => o.indexInBeatmap), [0, 1, 2])
  assert.deepEqual(fruits.map((o) => tintAt(falling(), 'fruit', o.time)), [1, 2, 3].map(combo))
})
