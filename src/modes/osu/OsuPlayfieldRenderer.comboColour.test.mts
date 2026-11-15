// 48g：osu 物件的连击色按皮肤层取不同的序号，接进真实 `OsuRuleset` + 真实 `OsuPlayfieldRenderer`。
//
// 官方（pinned-b11b274d）：`IHasComboInformation.cs:70` `GetComboColour(skin) => GetSkinComboColour(this, skin, ComboIndex)`——玩家层与内置层按 `ComboIndex`；
// 只有谱面皮肤层把序号换成 `combo.ComboIndexWithOffsets`（`LegacyBeatmapSkin.cs:89-90`）。
// 夹具三个圈：新连击带偏移 3（type 53）、普通（type 1）、新连击带偏移 2（type 37）。手算（`OsuHitObject.cs:185-209`）：
//   ComboIndex = 1、1、2；ComboIndexWithOffsets = 0 + 3 + 1 = 4、4、4 + 2 + 1 = 7。
// 读数走 `window.__owOsuFeedback()`（渲染器这一帧写进 Pixi 节点的 tint，不重算）；归一化关成 0，期望值直接是色表里的字面颜色。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { currentSkin } from '../../skin/currentSkin.ts'
import { DEFAULT_COMBO_COLOURS } from '../../skin/colours.ts'
import { DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT } from '../../skin/import/ComposedSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { fakeDocument, installBrowserStubs } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { OsuFeedbackSnapshot } from './osuFeedbackStats.ts'

const MAP = `osu file format v14

[General]
Mode: 0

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
100,100,1000,53,0,0:0:0:0:
200,100,1200,1,0,0:0:0:0:
300,100,1400,37,0,0:0:0:0:
`

/** 谱面层的 8 个连击色：r 固定 200，g = 10 × 色号，序号取模 8 后一眼可辨。 */
const BEATMAP_COLOURS = Array.from({ length: 8 }, (_, i) => ({ r: 200, g: i * 10, b: 0, a: 255 }))
const tint = (c: { r: number; g: number; b: number }): number => (c.r << 16) | (c.g << 8) | c.b

async function setup(t: TestContext): Promise<{ renderer: OsuPlayfieldRenderer; ruleset: OsuRuleset }> {
  installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  currentSkin.setComboColourNormalisationAmount(0)
  t.after(() => {
    delete g.getComputedStyle
    currentSkin.setBeatmapLayer(null)
    currentSkin.setSwitches({ beatmapColours: true })
    currentSkin.setComboColourNormalisationAmount(DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT)
  })
  const renderer = await OsuPlayfieldRenderer.create(new Container(), 1280, 720)
  t.after(() => renderer.dispose())
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP, { onWarning: () => {} }), { mods: [] })
  return { renderer, ruleset }
}

/** 三个圈此刻的 tint，按出场顺序（AR 5 预判 1200 ms：900 时三个都在场）。 */
function circleTints(renderer: OsuPlayfieldRenderer, ruleset: OsuRuleset): number[] {
  renderer.render(ruleset, 900)
  const hook = (globalThis as unknown as { window: { __owOsuFeedback?: () => OsuFeedbackSnapshot } }).window.__owOsuFeedback
  assert.ok(hook, '渲染器应当已经把 __owOsuFeedback 装到 window 上')
  return hook()
    .circles.slice()
    .sort((a, b) => a.index - b.index)
    .map((c) => c.accentTint)
}

test('48g 物件状态带两种序号：ComboIndex 1、1、2，ComboIndexWithOffsets 4、4、7', async (t) => {
  const { ruleset } = await setup(t)
  assert.deepEqual(
    ruleset.circleStates.map((c) => c.comboIndex),
    [1, 1, 2],
  )
  assert.deepEqual(
    ruleset.circleStates.map((c) => c.comboIndexWithOffsets),
    [4, 4, 7],
  )
})

test('48g 内置色板：色序号 = ComboIndex 1、1、2（内置色表第 0、0、1 色，偏移不跳号）', async (t) => {
  const { renderer, ruleset } = await setup(t)
  assert.deepEqual(circleTints(renderer, ruleset), [tint(DEFAULT_COMBO_COLOURS[0]!), tint(DEFAULT_COMBO_COLOURS[0]!), tint(DEFAULT_COMBO_COLOURS[1]!)])
})

// 圈的颜色在它出场那一帧定下（`OsuPlayfieldRenderer.render` 分配视觉时），所以每种皮肤配置各自起一局。
const beatmapColoured = (): LegacySkinLayer => new LegacySkinLayer({ files: new Map(), ini: null, comboColours: BEATMAP_COLOURS, allowHighResolutionSprites: false })

test('48g 谱面带色、「谱面颜色」开：色序号 = ComboIndexWithOffsets 4、4、7', async (t) => {
  const { renderer, ruleset } = await setup(t)
  currentSkin.setBeatmapLayer(beatmapColoured())
  assert.deepEqual(circleTints(renderer, ruleset), [tint(BEATMAP_COLOURS[4]!), tint(BEATMAP_COLOURS[4]!), tint(BEATMAP_COLOURS[7]!)])
})

test('48g 谱面带色、「谱面颜色」关：谱面层不答，内置色板按 ComboIndex 1、1、2', async (t) => {
  const { renderer, ruleset } = await setup(t)
  currentSkin.setBeatmapLayer(beatmapColoured())
  currentSkin.setSwitches({ beatmapColours: false })
  assert.deepEqual(circleTints(renderer, ruleset), [tint(DEFAULT_COMBO_COLOURS[0]!), tint(DEFAULT_COMBO_COLOURS[0]!), tint(DEFAULT_COMBO_COLOURS[1]!)])
})
