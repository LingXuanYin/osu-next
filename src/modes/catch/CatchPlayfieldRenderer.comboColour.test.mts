// 48g：catch 物件的连击色按皮肤层取不同的序号，接进真实 `CatchRuleset` + 真实 `CatchPlayfieldRenderer`。
//
// 官方（pinned-b11b274d）：可接的物件 `PalpableCatchHitObject.cs:51` `GetComboColour(skin) => GetSkinComboColour(this, skin, IndexInBeatmap + 1)`——
// 玩家层与内置层按 `IndexInBeatmap + 1`；`IndexInBeatmap` 是顶层物件下标，嵌套物件与父物件同号（`CatchBeatmapProcessor.cs:49-53`）。
// 谱面层被 `LegacyBeatmapSkin.cs:89-90` 换成 `ComboIndexWithOffsets`。香蕉照旧固定三色（`Banana.cs:34`）。
// 连击数爆开副本的颜色 = 刚接到的物件的 `AccentColour`（`CatchComboDisplay.cs:63`）。
//
// 夹具（AR 5，拍长 500）：顶层 0/1/2 是同一连击的三个果实（x 100/200/300 @1000/1200/1400），顶层 3 是同一连击的果汁流（@2000，头果、水滴 2500、小水滴、尾果 2750），
// 顶层 4 是新连击带偏移 2 的果实（type 37 @3500）。手算：IndexInBeatmap = 0、1、2、3、4（果汁流的嵌套物件都是 3）；
// ComboIndexWithOffsets = 1、1、1、1、1 + 2 + 1 = 4（`CatchHitObject.cs:158-182`）。
// 读数：内置外观走 Argon 部件，读 `__owCatchObjects().falling[].parts` 里 `large` 层（AccentColour 着色）的 tint；归一化关成 0，期望值直接是色表里的字面颜色。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { currentSkin } from '../../skin/currentSkin.ts'
import { DEFAULT_COMBO_COLOURS } from '../../skin/colours.ts'
import { DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT } from '../../skin/import/ComposedSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { fakeDocument, installBrowserStubs } from '../taiko/taikoRendererTestKit.mts'
import { CatchPlayfieldRenderer, isLastInCombo, type CatchObjectsSnapshot } from './CatchPlayfieldRenderer.ts'
import { CatchRuleset } from './CatchRuleset.ts'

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
200,100,1200,1,0,0:0:0:0:
300,100,1400,1,0,0:0:0:0:
200,200,2000,2,0,L|410:200,1,210
400,100,3500,37,0,0:0:0:0:
`

/** 谱面层的 8 个连击色：r 固定 200，g = 10 × 色号。 */
const BEATMAP_COLOURS = Array.from({ length: 8 }, (_, i) => ({ r: 200, g: i * 10, b: 0, a: 255 }))
const tint = (c: { r: number; g: number; b: number }): number => (c.r << 16) | (c.g << 8) | c.b
/** 内置色板按官方序号取色：`DefaultSkin.getComboColour(i)` 取色表第 `i − 1` 个（官方内置色表从 1 起，`ArgonSkin.cs:53-54`）。 */
const builtIn = (colourIndex: number): number => tint(DEFAULT_COMBO_COLOURS[(colourIndex - 1) % DEFAULT_COMBO_COLOURS.length]!)

async function setup(t: TestContext): Promise<{ renderer: CatchPlayfieldRenderer; ruleset: CatchRuleset; snapshot: (timeMs: number) => CatchObjectsSnapshot }> {
  installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  currentSkin.setComboColourNormalisationAmount(0)
  t.after(() => {
    delete g.getComputedStyle
    currentSkin.setBeatmapLayer(null)
    currentSkin.setComboColourNormalisationAmount(DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT)
  })
  const renderer = await CatchPlayfieldRenderer.create(new Container(), 1280, 720)
  t.after(() => renderer.dispose())
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP, { onWarning: () => {} }))
  const hook = (globalThis as unknown as { window: { __owCatchObjects?: () => CatchObjectsSnapshot } }).window.__owCatchObjects
  assert.ok(hook, '渲染器应当已经把 __owCatchObjects 装到 window 上')
  return {
    renderer,
    ruleset,
    snapshot: (timeMs) => {
      renderer.render(ruleset, timeMs)
      return hook()
    },
  }
}

/** 下落层里某个物件 `large` 层的 tint（Argon 外观里它按 AccentColour 着色）。 */
function accentAt(snap: CatchObjectsSnapshot, kind: string, timeMs: number): number {
  const f = snap.falling.find((x) => x.kind === kind && x.timeMs === timeMs)
  assert.ok(f, `t=${snap.trackTimeMs} 下落层应有 ${kind}@${timeMs}`)
  assert.equal(f.look, 'argon', '没有导入皮肤：内置外观')
  const large = f.parts.find((p) => p.id === 'large')
  assert.ok(large && large.visible, `${kind}@${timeMs} 应有可见的 large 层`)
  return large.tint
}

test('48g 内置色板：第 k 个顶层物件及其嵌套物件的色序号 = k + 1，同一连击组里相邻的果实颜色不同', async (t) => {
  const { snapshot } = await setup(t)
  const early = snapshot(900)
  assert.deepEqual([1000, 1200, 1400].map((time) => accentAt(early, 'fruit', time)), [builtIn(1), builtIn(2), builtIn(3)])
  const late = snapshot(2100)
  // 果汁流（顶层 3）：头果、水滴、小水滴、尾果都是 3 + 1 = 4
  const stream = late.falling.filter((f) => f.timeMs >= 2000 && f.timeMs <= 2750)
  assert.ok(stream.some((f) => f.kind === 'droplet') && stream.some((f) => f.kind === 'tinyDroplet'), '前提：果汁流的水滴与小水滴都在下落层')
  for (const f of stream) assert.equal(accentAt(late, f.kind, f.timeMs), builtIn(4), `${f.kind}@${f.timeMs}`)
  // 顶层 4（新连击带偏移 2）：内置层不看偏移，仍是 4 + 1 = 5
  assert.equal(accentAt(late, 'fruit', 3500), builtIn(5))
})

test('48g 谱面带色（「谱面颜色」开）：色序号 = ComboIndexWithOffsets，同一连击组同色、偏移照跳', async (t) => {
  const { snapshot } = await setup(t)
  currentSkin.setBeatmapLayer(new LegacySkinLayer({ files: new Map(), ini: null, comboColours: BEATMAP_COLOURS, allowHighResolutionSprites: false }))
  const early = snapshot(900)
  assert.deepEqual([1000, 1200, 1400].map((time) => accentAt(early, 'fruit', time)), [tint(BEATMAP_COLOURS[1]!), tint(BEATMAP_COLOURS[1]!), tint(BEATMAP_COLOURS[1]!)])
  const late = snapshot(2100)
  for (const f of late.falling.filter((x) => x.timeMs >= 2000 && x.timeMs <= 2750)) assert.equal(accentAt(late, f.kind, f.timeMs), tint(BEATMAP_COLOURS[1]!), `${f.kind}@${f.timeMs}`)
  assert.equal(accentAt(late, 'fruit', 3500), tint(BEATMAP_COLOURS[4]!))
})

test('48g LastInCombo 按连击分组判断，与颜色序号脱钩：只有果汁流的尾果（下一个顶层物件开新连击）是连击组最后一个', async (t) => {
  const { ruleset } = await setup(t)
  const objects = ruleset.objectStates
  const last = objects.map((_, i) => isLastInCombo(objects, i))
  const tailIndex = objects.findIndex((o) => o.kind === 'fruit' && o.time === 2750)
  assert.ok(tailIndex > 0, '前提：果汁流的尾果在物件流里')
  // 手算（`IHasComboInformation.cs:94-102` 给上一个顶层物件回填、`CatchBeatmapProcessor.cs:55-56` 传给嵌套流末位）：顶层 4 开新连击 → 顶层 3 的末位（尾果）为真；
  // 谱面最后一个物件不是香蕉 → 假；其余都在连击中间 → 假。
  assert.deepEqual(last, objects.map((_, i) => i === tailIndex))
})
