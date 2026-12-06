// #10 A4：设置「打击动画」（官方 e643ee3 `OsuRulesetSetting.HitAnimations`）接到 osu 渲染器的三处——圆圈整体 60 ms Out 淡出、滑条尾 60 ms Out 淡出、
// 版本 > 1.0 的旧版皮肤数字不再单独 60 ms 淡出。曲线本身的手算在 `osuFeedbackCurves.test.mts`、`osuLegacyFeedbackCurves.test.mts`、`osuSliderParts.test.mts`，
// 这里只验证开关被渲染器逐帧读到、接到了对的节点。断言读 `__owOsuFeedback` 钩子（Pixi 节点这一帧真实的值，不读像素）。桩同 `OsuPlayfieldRenderer.legacyFeedback.test.mts`。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'
import { applyImportedSkin, clearImportedSkin } from '../../skin/currentSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { parseSkinIni } from '../../skin/ini/legacySkinDecoder.ts'
import { fakeDocument, installBrowserStubs, pngOfSize } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { OsuFeedbackSnapshot } from './osuFeedbackStats.ts'

const MAP = (objects: string[]): string => `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${objects.join('\n')}
`

const MAP_CIRCLE = MAP(['100,100,1000,1,0,0:0:0:0:'])
const MAP_SLIDER = MAP(['200,200,1000,2,0,L|400:200,1,200'])
const CIRCLE_SKIN = { 'hitcircle.png': pngOfSize(128, 128), 'hitcircleoverlay.png': pngOfSize(128, 128) }

async function setup(t: TestContext, mapText: string, hitAnimations: boolean, legacySkin: boolean): Promise<{ renderer: OsuPlayfieldRenderer; ruleset: OsuRuleset }> {
  const stubs = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  if (legacySkin) {
    const layer = new LegacySkinLayer({
      files: new Map(Object.entries(CIRCLE_SKIN)),
      ini: parseSkinIni('[General]\nVersion: 2.0\n', { onWarning: () => {} }),
      comboColours: null,
    })
    await applyImportedSkin(layer, 'hit-animations-fixture')
    stubs.onCleanup(() => clearImportedSkin())
  }
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
  setSetting(SETTINGS_SCHEMA.osuHitAnimations, hitAnimations)
  const renderer = await OsuPlayfieldRenderer.create(new Container(), 1280, 720)
  t.after(() => renderer.dispose())
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(mapText, { onWarning: () => {} }))
  return { renderer, ruleset }
}

function feedback(): OsuFeedbackSnapshot {
  const read = (globalThis as unknown as { window: { __owOsuFeedback?: () => OsuFeedbackSnapshot } }).window.__owOsuFeedback
  assert.ok(read)
  return read()
}

function near(actual: number, expected: number, label: string, tolerance = 1e-4): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tolerance}）`)
}

test('缺省值是开', () => {
  resetSettingsStoreForTest()
  assert.equal(SETTINGS_SCHEMA.osuHitAnimations.default, true)
})

test('旧版皮肤圆圈：关时判定后 30 ms，整体 alpha = 圆自己的 240 ms 线性淡出 × 60 ms Out 淡出；数字不再单独淡出', async (t) => {
  // 手算：圆 1 − 30/240 = 0.875；整体 Out(0.5) = 0.75 → 0.25；数字（版本 2.0）开：1 − 30/60 = 0.5，关：1 × 0.25。
  for (const [on, circle, number] of [[true, 0.875, 0.5], [false, 0.875 * 0.25, 0.25]] as const) {
    const { renderer, ruleset } = await setup(t, MAP_CIRCLE, on, true)
    ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000 })
    renderer.render(ruleset, 1030)
    const c = feedback().circles.find((x) => x.index === 0)!
    assert.equal(c.kind, 'legacy')
    near(c.alpha, circle, `开关 ${on}：圆 alpha`)
    near(c.numberAlpha, number, `开关 ${on}：数字 alpha`)
  }
})

test('旧版皮肤圆圈：关时 60 ms 后整体淡完，开时 60 ms 时圆还可见', async (t) => {
  for (const [on, expected] of [[true, 0.75], [false, 0]] as const) {
    const { renderer, ruleset } = await setup(t, MAP_CIRCLE, on, true)
    ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000 })
    renderer.render(ruleset, 1060)
    near(feedback().circles.find((x) => x.index === 0)!.alpha, expected, `开关 ${on}：60 ms 时圆 alpha`)
  }
})

test('内置（Argon）圆圈：关时整物件再乘 60 ms Out 淡出（判定后 30 ms 与开着的比值 = 0.25）', async (t) => {
  const alphaAt = async (on: boolean): Promise<number> => {
    const { renderer, ruleset } = await setup(t, MAP_CIRCLE, on, false)
    ruleset.applyInput({ kind: 'down', x: 100, y: 100, timeMs: 1000 })
    renderer.render(ruleset, 1030)
    const c = feedback().circles.find((x) => x.index === 0)!
    assert.equal(c.kind, 'argon')
    return c.alpha
  }
  const on = await alphaAt(true)
  const off = await alphaAt(false)
  assert.ok(on > 0.5, `开着时 30 ms 圆仍清晰（${on}）`)
  near(off / on, 0.25, '关 / 开')
})

test('旧版皮肤滑条尾：关时命中后 30 ms 尾圆片 alpha = 60 ms Out 淡出 × 240 ms 线性淡出；开时只有 240 ms 那段', async (t) => {
  // 手算：开 1 − 30/240 = 0.875；关 0.25 × 0.875 = 0.21875。
  for (const [on, expected] of [[true, 0.875], [false, 0.21875]] as const) {
    const { renderer, ruleset } = await setup(t, MAP_SLIDER, on, true)
    const tail = ruleset.sliderStates[0]!.nested.find((n) => n.kind === 'tail')!
    tail.judged = true
    tail.result = HitResult.SliderTailHit
    tail.judgedAtMs = 1700
    renderer.render(ruleset, 1730)
    near(feedback().sliders[0]!.tailAlpha, expected, `开关 ${on}：尾 alpha`)
  }
})
