// 39e 段 3：catch 接盘区连击数——真实 `CatchPlayfieldRenderer` + 真实 `CatchRuleset` 在 Node 里渲染，断言读 Pixi 场景图（不读像素；像素由 tests/39e-skin-number-fonts.spec.ts 覆盖）。
//
// 变换时序本身由 `legacyCatchComboCounter.test.mts` 钉死；这里钉的是接线：
//   - 哪些判定喂给它（官方 CatchComboDisplay.OnNewResult：只有影响连击的结果——果实与水滴，小水滴与香蕉不影响）、数值 = ComboAtJudgement + 1 / 断连击 0、颜色 = 打到的物件的 AccentColour；
//   - 摆在哪（CatcherArea.cs:49-57：接盘区顶边上方 175，跟着接盘的 X；整体 0.8 倍 LegacyCatchComboCounter.cs:27）；
//   - 层间门（CatchLegacySkinTransformer.cs:23：每层套一份 HasFont）：谱面层 / 玩家层任一层有 score-0 就显示，谱面层的前缀不受归档 skin.ini 影响，两层都有时字形取自谱面层，都没有时什么也不画；
//   - 跟着 HUD 淡入淡出（CatchComboDisplay.cs:40-44）；
//   - 官方 IsRewinding：向后跳转时隐藏并对齐计数。
// 谱面：AR 5；三个果实（x = 256，接盘初始位置）@3000 / 3100 / 3200，一个漏接的果实（x = 0）@3500。帧时间直接取这些时刻，期望值是手算的字面数字。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { applyImportedSkin, clearImportedSkin, setBeatmapSkinLayer, setSkinSwitches } from '../../skin/currentSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { parseSkinIni } from '../../skin/ini/legacySkinDecoder.ts'
import type { LegacyGlyphReading, LegacyGlyphSnapshot } from '../../skin/legacyGlyphHook.ts'
import { fakeDocument, installBrowserStubs, pngOfSize } from '../taiko/taikoRendererTestKit.mts'
import { CatchPlayfieldRenderer, comboColourTint, computeTransform } from './CatchPlayfieldRenderer.ts'
import { CatchRuleset } from './CatchRuleset.ts'
import { CATCHER_LINE_Y } from './catchFall.ts'

const WIDTH = 1280
const HEIGHT = 720

const HEADER = `osu file format v14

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
0,500,4,1,1,100,1,0

[HitObjects]
`

const THREE_FRUITS = `256,100,3000,5,0,0:0:0:0:
256,100,3100,1,0,0:0:0:0:
256,100,3200,1,0,0:0:0:0:
`
/** 三个接住的果实，再加一个漏接的（x = 0 @3500）。 */
const MAP = HEADER + THREE_FRUITS + '0,100,3500,5,0,0:0:0:0:\n'

const transform = computeTransform(WIDTH, HEIGHT)

function near(actual: number, expected: number, label: string, tolerance = 1e-6): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tolerance}）`)
}

/** 字形 PNG：数字 n 的宽 = 30 + 2n、高 40——用宽就能认出是哪个字形；`base` 让两层的字形互相可区分。 */
function digitFiles(prefix: string, base = 30): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {}
  for (let n = 0; n < 10; n++) out[`${prefix}-${n}.png`] = pngOfSize(base + 2 * n, 40)
  return out
}

function layerOf(files: Record<string, Uint8Array>, ini?: string): LegacySkinLayer {
  return new LegacySkinLayer({
    files: new Map(Object.entries(files)),
    ini: ini === undefined ? null : parseSkinIni(ini, { onWarning: () => {} }),
    comboColours: null,
  })
}

interface Setup {
  readonly stage: Container
  readonly renderer: CatchPlayfieldRenderer
  readonly ruleset: CatchRuleset
  readonly entries: () => readonly LegacyGlyphReading[]
  readonly entry: (mount: string) => LegacyGlyphReading
  readonly frame: (t: number) => void
  readonly comboRoot: () => Container | undefined
}

async function setup(
  t: TestContext,
  skins: { user?: { files: Record<string, Uint8Array>; ini?: string }; beatmap?: { files: Record<string, Uint8Array>; ini?: string }; beatmapSkinsOn?: boolean; map?: string } = {},
): Promise<Setup> {
  const stubs = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  stubs.onCleanup(() => {
    clearImportedSkin()
    setBeatmapSkinLayer(null)
    setSkinSwitches({ beatmapSkins: true })
  })
  if (skins.user) await applyImportedSkin(new Uint8Array(0), layerOf(skins.user.files, skins.user.ini), 'combo-counter-fixture')
  if (skins.beatmap) setBeatmapSkinLayer(layerOf(skins.beatmap.files, skins.beatmap.ini))
  if (skins.beatmapSkinsOn === false) setSkinSwitches({ beatmapSkins: false })
  const stage = new Container()
  const renderer = await CatchPlayfieldRenderer.create(stage, WIDTH, HEIGHT)
  t.after(() => renderer.dispose())
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(parseBeatmap(skins.map ?? MAP, { onWarning: () => {} }))
  ruleset.advance(0)
  const hook = (): LegacyGlyphSnapshot => {
    const fn = (globalThis as unknown as { window: { __owLegacyGlyphs?: () => LegacyGlyphSnapshot } }).window.__owLegacyGlyphs
    assert.ok(fn, '渲染器应当已经把 __owLegacyGlyphs 装到 window 上')
    return fn()
  }
  const visibleArea = stage.children.find((c) => c.label === 'visible-area') as Container
  return {
    stage,
    renderer,
    ruleset,
    entries: () => hook().entries,
    entry: (mount) => {
      const found = hook().entries.find((e) => e.mount === mount)
      assert.ok(found, `应有 ${mount} 的读数（现有 ${hook().entries.map((e) => e.mount).join(',') || '无'}）`)
      return found
    },
    frame: (time) => {
      ruleset.advance(time)
      renderer.render(ruleset, time)
    },
    comboRoot: () => visibleArea.children.find((c) => c.label === 'comboDisplay') as Container | undefined,
  }
}

test('玩家皮肤有 score-0..9：三个果实接住后，连击数在接盘上方（175 单位）、跟着接盘 X，整体 0.8 倍；字形取自皮肤', async (t) => {
  const s = await setup(t, { user: { files: digitFiles('score') } })
  for (const time of [2500, 3000, 3100, 3200]) s.frame(time)
  // 第三次涨连击在 3200：+100ms
  s.frame(3300)
  const root = s.entry('catchComboRoot')
  near(root.alpha, 1, '根 alpha')
  near(root.scale, 0.8 * transform.scale, '根缩放 = 0.8 × 画布缩放')
  const counter = s.entry('catchCombo')
  assert.equal(counter.kind, 'glyphs')
  assert.equal(counter.text, '2', '3300：计数器要到 +250ms 才换成 3，此刻是上一次定下的 2')
  assert.deepEqual(counter.glyphs.map((g) => g.textureName), ['score-2'])
  near(counter.scale, 1.5 - 0.64 * 0.7, '计数器缩放（+100 / 250：OutQuad(0.4) = 0.64 → 1.5 - 0.448 = 1.052）')
  const explosion = s.entry('catchComboExplosion')
  assert.equal(explosion.text, '3', '爆开副本立刻是新值')
  near(explosion.alpha, 0.75, '爆开副本 alpha（+100 / 400 线性）')
  near(explosion.scale, 1.5 + 0.4375 * 0.4, '爆开副本缩放（+100：OutQuad(0.25) = 0.4375）')
  // 位置：接盘 X（256）、接盘线上方 175 的画布位置——字形行的包围盒中心
  const centre = { x: counter.bounds!.x + counter.bounds!.width / 2, y: counter.bounds!.y + counter.bounds!.height / 2 }
  near(centre.x, transform.originX + 256 * transform.scale, '中心 x')
  near(centre.y, transform.originY + (CATCHER_LINE_Y - 175) * transform.scale, '中心 y')
})

test('稳态：+250ms 之后数字换成 3，弹跳完回到缩放 1；根 alpha 满 1000ms 后线性淡出（3200 起：4200 起 300ms）', async (t) => {
  const s = await setup(t, { user: { files: digitFiles('score') }, map: HEADER + THREE_FRUITS })
  for (const time of [2500, 3000, 3100, 3200]) s.frame(time)
  s.frame(3450)
  assert.equal(s.entry('catchCombo').text, '3')
  assert.deepEqual(s.entry('catchCombo').glyphs.map((g) => g.textureName), ['score-3'])
  near(s.entry('catchCombo').scale, 1, '3450：弹跳起点')
  s.frame(3480)
  near(s.entry('catchCombo').scale, 1.05, '3480：1 → 1.1 的一半')
  s.frame(3600)
  near(s.entry('catchCombo').scale, 1, '3600：弹跳结束')
  near(s.entry('catchComboRoot').alpha, 1, '3600')
  s.frame(4350)
  near(s.entry('catchComboRoot').alpha, 0.5, '4350：淡出的一半')
})

test('爆开副本：加色混合，着色 = 刚接到的果实的颜色（不是白色）；缩放 / alpha 读自场景图', async (t) => {
  const s = await setup(t, { user: { files: digitFiles('score') } })
  for (const time of [2500, 3000, 3100, 3200]) s.frame(time)
  const root = s.comboRoot()!
  const explosionRow = root.children[0] as Container
  assert.equal(explosionRow.blendMode, 'add')
  // 48g：玩家层没有连击色（`comboColours: null`），落到内置色板，序号 = IndexInBeatmap + 1（`PalpableCatchHitObject.cs:51`）。
  // 第三个果实是顶层物件 2 → 序号 3 → 色表第 2 色（与同一连击组的前两个果实不同色）。原值 → 新值：48g 之前按连击组取色，三个果实都是色表第 0 色。
  const hit = s.ruleset.objectStates[2]!
  assert.equal(hit.indexInBeatmap, 2)
  assert.equal(explosionRow.tint, comboColourTint(hit))
  assert.equal(explosionRow.tint, comboColourTint({ indexInBeatmap: 2, comboIndexWithOffsets: 1 }))
  assert.notEqual(explosionRow.tint, comboColourTint({ indexInBeatmap: 0, comboIndexWithOffsets: 1 }), '同一连击组的第一个果实是另一种颜色')
  assert.notEqual(explosionRow.tint, 0xffffff, '默认皮肤的连击色不是白色，否则这条断言分不出着色接没接')
  // 计数器那一行是普通混合、不着色
  const counterRow = root.children[1] as Container
  assert.notEqual(counterRow.blendMode, 'add')
  assert.equal(counterRow.tint, 0xffffff)
})

test('断连击（果实漏接 @3500）：根 alpha 400ms OutQuad 淡到 0，计数器从 3 按 |Δ|×75ms OutQuad 滚到 0', async (t) => {
  const s = await setup(t, { user: { files: digitFiles('score') } })
  for (const time of [2500, 3000, 3100, 3200, 3450, 3500]) s.frame(time)
  assert.equal(s.entry('catchCombo').text, '3', '3500：断连击那一刻计数器还是 3')
  s.frame(3600) // 滚动 225ms：进度 100/225 = 0.4444，OutQuad = 0.69136，3 - 2.0741 = 0.926 → 1；淡出进度 0.25，OutQuad = 0.4375，alpha 0.5625
  assert.equal(s.entry('catchCombo').text, '1')
  near(s.entry('catchComboRoot').alpha, 0.5625, '3600 根 alpha')
  s.frame(3900)
  assert.equal(s.entry('catchCombo').text, '0')
  near(s.entry('catchComboRoot').alpha, 0, '3900 根 alpha')
})

test('香蕉雨不影响连击（CatchBananaJudgement 的结果是奖励，AffectsCombo 为假）：香蕉被接住、漏接都不喂连击数', async (t) => {
  // 一场香蕉雨 @1000-1600（转盘，类型 12）：接盘停在 256，有的香蕉接住、有的漏接
  const s = await setup(t, { user: { files: digitFiles('score') }, map: HEADER + '256,100,1000,12,0,1600\n' })
  for (const time of [500, 1000, 1300, 1700, 2500]) s.frame(time)
  const bananas = s.ruleset.objectStates.filter((o) => o.kind === 'banana')
  assert.ok(bananas.length > 0 && bananas.every((o) => o.judged), '前提：香蕉雨里的香蕉都判定过了')
  near(s.entry('catchComboRoot').alpha, 0, '没有连击数出现过')
  assert.equal(s.entry('catchCombo').text, '0')
})

test('谱面层有 score-0..9、没有玩家皮肤：谱面皮肤开关开时显示（字形取自谱面层），关时不显示', async (t) => {
  const on = await setup(t, { beatmap: { files: digitFiles('score') } })
  for (const time of [2500, 3000, 3100, 3200, 3450]) on.frame(time)
  assert.deepEqual(on.entry('catchCombo').glyphs.map((g) => g.textureName), ['score-3'])
})

test('谱面皮肤开关关：谱面层的 score-N 不算数，什么也不画', async (t) => {
  const off = await setup(t, { beatmap: { files: digitFiles('score') }, beatmapSkinsOn: false })
  for (const time of [2500, 3000, 3100, 3200, 3450]) off.frame(time)
  assert.deepEqual(off.entries(), [])
  assert.equal(off.comboRoot(), undefined)
})

test('谱面层归档里的 skin.ini 写了 ComboPrefix 不改谱面层的前缀（配置取自 .osu，不取归档 skin.ini）：照样读 score-N', async (t) => {
  const s = await setup(t, { beatmap: { files: digitFiles('score'), ini: '[Fonts]\nComboPrefix: num\n' } })
  for (const time of [2500, 3000, 3100, 3200, 3450]) s.frame(time)
  assert.deepEqual(s.entry('catchCombo').glyphs.map((g) => g.textureName), ['score-3'])
})

test('两层都有字体：字形取自谱面层（宽 = 40 + 2n，玩家层是 30 + 2n）', async (t) => {
  const s = await setup(t, { user: { files: digitFiles('score', 30) }, beatmap: { files: digitFiles('score', 40) } })
  for (const time of [2500, 3000, 3100, 3200, 3450]) s.frame(time)
  const counter = s.entry('catchCombo')
  assert.equal(counter.glyphs.length, 1)
  // 单个字形的显示宽 = 原生宽 × 根缩放 0.8 × 画布缩放（+ 弹跳的缩放：3450 时是 1）
  near(counter.glyphs[0]!.bounds.width, (40 + 2 * 3) * 0.8 * transform.scale, '3 号字形的宽（谱面层 46）')
})

test('没有哪一层有字体：什么也不画（已知偏离：官方沿链落到 classic 的位图数字，本仓不画）', async (t) => {
  const s = await setup(t)
  for (const time of [2500, 3000, 3100, 3200, 3450]) s.frame(time)
  assert.deepEqual(s.entries(), [])
  assert.equal(s.comboRoot(), undefined)
})

test('跟着 HUD：隐藏 → 300ms OutQuint 淡到 0，显示 → 淡回；隐藏期间连击数照常更新', async (t) => {
  const s = await setup(t, { user: { files: digitFiles('score') } })
  s.frame(2500)
  s.renderer.setHudVisible(false, 3000)
  s.frame(3000) // 第一个果实：连击 1
  near(s.entry('catchComboRoot').alpha, 1, '3000：淡出起点，根 alpha 1 × HUD 1')
  s.frame(3150) // 第二个果实（3100）：连击 2；HUD 进度 0.5：1 - 0.96875 = 0.03125
  near(s.entry('catchComboRoot').alpha, 0.03125, '3150')
  s.frame(3300) // 第三个果实（3200）：连击 3；HUD 已全隐
  near(s.entry('catchComboRoot').alpha, 0, '3300：已全隐（根 alpha 1 × HUD 0）')
  assert.equal(s.entry('catchCombo').text, '2', '隐藏期间照常更新：3300 涨到 3，计数器先定到上一个值 2')
  assert.equal(s.entry('catchComboExplosion').text, '3')
  s.renderer.setHudVisible(true, 3300)
  s.frame(3450)
  near(s.entry('catchComboRoot').alpha, 0.96875, '3450：淡回的一半（OutQuint 0.5 → 0.96875）')
})

test('向后跳转（回溯）：连击数隐藏、计数对齐到当前连击；再向前涨连击时重新出现', async (t) => {
  const s = await setup(t, { user: { files: digitFiles('score') } })
  for (const time of [2500, 3000, 3100, 3200, 3450]) s.frame(time)
  assert.equal(s.entry('catchCombo').text, '3')
  s.ruleset.seekTo(2900)
  s.renderer.render(s.ruleset, 2900)
  near(s.entry('catchComboRoot').alpha, 0, '向后跳转：隐藏')
  assert.equal(s.entry('catchCombo').text, '0', '计数对齐到 2900 时的连击 0')
  s.frame(3000)
  near(s.entry('catchComboRoot').alpha, 1, '再向前接到果实：重新出现')
  assert.equal(s.entry('catchComboExplosion').text, '1')
})

test('dispose 之后：钩子摘掉、连击数容器随渲染器销毁', async (t) => {
  const s = await setup(t, { user: { files: digitFiles('score') } })
  s.frame(3000)
  const w = (globalThis as unknown as { window: { __owLegacyGlyphs?: unknown } }).window
  assert.ok(w.__owLegacyGlyphs, '前提：dispose 之前钩子在')
  const root = s.comboRoot()!
  s.renderer.dispose()
  assert.equal(w.__owLegacyGlyphs, undefined)
  assert.ok(root.destroyed, '连击数容器随渲染器销毁')
})
