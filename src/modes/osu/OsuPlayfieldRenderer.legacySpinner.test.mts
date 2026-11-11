// 39f 段 C：旧版皮肤转盘（`LegacyNewStyleSpinner` / `LegacyOldStyleSpinner`）接进真实 `OsuPlayfieldRenderer` + 真实 `OsuRuleset` 的接线。
//
// 公式与时间线在 `osuLegacySpinner.test.mts`（纯函数，期望值手算）；这里证明渲染器按官方的选择规则、把转盘状态正确地喂进去、又把层的尺寸 / 位置读数写出来：
//   - 读数钩子 `window.__owOsuFeedback().spinners[].legacy`（渲染器这一帧真正写进 Pixi 节点的值，画布像素），不读场景图内部；像素由 `tests/39f-legacy-spinner.spec.ts` 读真实画布；
//   - 转盘状态（`totalRotationDeg`、`dampedRotationDeg`、`completedFullSpins`…）直接写在 `ruleset.spinnerStates[0]` 上，同 `OsuPlayfieldRenderer.argonSpinner.test.mts`。
//
// 画布 1280 × 720：官方 640×480 窗口（`LegacySpinner.cs:24-25`）按 4:3 适配成 960 × 720，缩放 1.5，左边留 160（右边同）；窗口 (xw, yw) ⇒ 画布 (160 + 1.5·xw, 1.5·yw)。
// 盘心 (320, 248) ⇒ (640, 372)。贴图的显示尺寸 = 原生像素（@1x），再乘各层的官方缩放（出处写在各用例注释里）。
// CS 5 / OD 5 / AR 5（preempt 1200、fadeIn 400）：转盘 1000–4000，需要 7 圈，最大加成 10 圈。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { applyImportedSkin, clearImportedSkin } from '../../skin/currentSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { parseSkinIni } from '../../skin/ini/legacySkinDecoder.ts'
import { fakeDocument, installBrowserStubs, pngOfSize } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { OsuFeedbackSnapshot } from './osuFeedbackStats.ts'
import type { LegacySpinnerLayerReading } from './osuLegacySpinnerView.ts'

const WIDTH = 1280
const HEIGHT = 720
const K = 1.5
const CENTRE = { x: 640, y: 372 }

const MAP = `osu file format v14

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
256,192,1000,12,0,4000,0:0:0:0:
`

const png = (w: number, h: number): Uint8Array => pngOfSize(w, h)
const SCORE_FONT: Record<string, Uint8Array> = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`score-${i}.png`, png(20, 30)]))
const COMMON: Record<string, Uint8Array> = { 'spinner-spin.png': png(100, 40), 'spinner-clear.png': png(120, 50), 'spinner-rpm.png': png(160, 60), ...SCORE_FONT }

/** 新式：glow 300、bottom 360、top 400、middle 120、approach 500（middle2 另加）。 */
const NEW_FILES: Record<string, Uint8Array> = {
  'spinner-glow.png': png(300, 300),
  'spinner-bottom.png': png(360, 360),
  'spinner-top.png': png(400, 400),
  'spinner-middle.png': png(120, 120),
  'spinner-approachcircle.png': png(500, 500),
  ...COMMON,
}
/** 旧式：background 640×480、circle 300、metre 400×692（显示高 692，`final_metre_height` 的前提）、approach 500。 */
const OLD_FILES: Record<string, Uint8Array> = {
  'spinner-background.png': png(640, 480),
  'spinner-circle.png': png(300, 300),
  'spinner-metre.png': png(400, 692),
  'spinner-approachcircle.png': png(500, 500),
  ...COMMON,
}

interface Skin {
  readonly files: Record<string, Uint8Array>
  readonly ini?: string
}

async function setup(t: TestContext, skin: Skin | null): Promise<{ renderer: OsuPlayfieldRenderer; ruleset: OsuRuleset }> {
  const stubs = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  if (skin) {
    const layer = new LegacySkinLayer({
      files: new Map(Object.entries(skin.files)),
      ini: skin.ini === undefined ? null : parseSkinIni(skin.ini, { onWarning: () => {} }),
      comboColours: null,
    })
    await applyImportedSkin(new Uint8Array(0), layer, 'legacy-spinner-fixture')
    stubs.onCleanup(() => clearImportedSkin())
  }
  const renderer = await OsuPlayfieldRenderer.create(new Container(), WIDTH, HEIGHT)
  t.after(() => renderer.dispose())
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP, { onWarning: () => {} }))
  assert.equal(ruleset.spinnerStates[0]!.spinsRequired, 7, '前提：需要 7 圈')
  return { renderer, ruleset }
}

function spinnerReading(): OsuFeedbackSnapshot['spinners'][number] {
  const read = (globalThis as unknown as { window: { __owOsuFeedback?: () => OsuFeedbackSnapshot } }).window.__owOsuFeedback
  assert.ok(read, '渲染器应当已经把 __owOsuFeedback 装到 window 上')
  const spinner = read().spinners[0]
  assert.ok(spinner, '转盘应当在场')
  return spinner
}

function legacyAt(): NonNullable<OsuFeedbackSnapshot['spinners'][number]['legacy']> {
  const spinner = spinnerReading()
  assert.ok(spinner.legacy, '导入皮肤的旧版转盘应当有读数')
  return spinner.legacy
}

function layer(name: string): LegacySpinnerLayerReading {
  const found = legacyAt().layers.find((l) => l.name === name)
  assert.ok(found, `应当有层 ${name}`)
  return found
}

function near(actual: number, expected: number, eps: number, message: string): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${message}：实际 ${actual}，期望 ${expected}（容差 ${eps}）`)
}

// ---------------------------------------------------------------------------------------------
// 选择与读数门
// ---------------------------------------------------------------------------------------------
test('选择：有 spinner-top 画新式；有 spinner-background 画旧式（两张都有时旧式）；导入皮肤时内置转盘的 Argon 与 RPM 读数都不画', async (t) => {
  const { renderer, ruleset } = await setup(t, { files: NEW_FILES })
  renderer.render(ruleset, 2500)
  const s = spinnerReading()
  assert.equal(s.legacy!.style, 'new')
  assert.equal(s.argon, null, '选了新式：不画 Argon')
  assert.equal(s.rpmVisible, false, '选了新式：不显示 Argon 的 RPM 读数（旧版转盘有自己的 SPM 读数）')
})

test('选择：两张都有时旧式', async (t) => {
  const { renderer, ruleset } = await setup(t, { files: { ...NEW_FILES, ...OLD_FILES } })
  renderer.render(ruleset, 2500)
  assert.equal(legacyAt().style, 'old')
})

test('选择：只带零件（spinner-approachcircle、spinner-glow，没有 top 与 background）⇒ 画内置转盘（Argon），RPM 读数显示，不混用户的零件', async (t) => {
  const { renderer, ruleset } = await setup(t, { files: { 'spinner-approachcircle.png': png(500, 500), 'spinner-glow.png': png(300, 300), 'spinner-circle.png': png(300, 300) } })
  renderer.render(ruleset, 2500)
  const s = spinnerReading()
  assert.equal(s.legacy, null)
  assert.ok(s.argon, '内置转盘：有 Argon 读数')
  assert.equal(s.rpmVisible, true, '内置转盘：RPM 读数显示')
})

// ---------------------------------------------------------------------------------------------
// 新式
// ---------------------------------------------------------------------------------------------
test('新式：各层以盘心 (640, 372) 为中心，尺寸 = 贴图 × 0.625 × (0.8 + 0.2·OutQuad(完成度)) × 1.5；glow 加色着色 (3,151,255)、alpha = 完成度', async (t) => {
  const { renderer, ruleset } = await setup(t, { files: NEW_FILES })
  const spinner = ruleset.spinnerStates[0]!
  // 完成度 0：0.625 × 0.8 = 0.5；× 1.5 = 0.75。glow 300 → 225、bottom 360 → 270、top 400 → 300、middle 120 → 90。
  renderer.render(ruleset, 2500)
  for (const [name, w] of [['spinner-glow', 225], ['spinner-bottom', 270], ['spinner-top', 300], ['spinner-middle', 90]] as const) {
    const l = layer(name)
    near(l.x, CENTRE.x, 1e-6, `${name} 中心 x`)
    near(l.y, CENTRE.y, 1e-6, `${name} 中心 y`)
    near(l.width, w, 1e-6, `${name} 宽`)
    near(l.height, w, 1e-6, `${name} 高`)
  }
  near(layer('spinner-glow').alpha, 0, 1e-12, 'glow alpha = 完成度 0')
  assert.equal(layer('spinner-glow').tint, 0x0397ff, 'glow 着色 (3, 151, 255)')

  // 完成度 0.5（1260° / 360 / 7）：OutQuad(0.5) = 0.75 ⇒ 0.625 × (0.8 + 0.15) = 0.59375；× 1.5 = 0.890625。top 400 → 356.25。
  spinner.totalRotationDeg = 0.5 * 7 * 360
  renderer.render(ruleset, 2516)
  near(layer('spinner-top').width, 356.25, 1e-6, '完成度 0.5 的 top 宽')
  near(layer('spinner-glow').alpha, 0.5, 1e-9, 'glow alpha = 完成度 0.5')
})

test('新式：approach circle 起点 0.625 × 1.86、start 起线性缩到 0.625 × 0.1；不乘盘的缩放，中心同盘心（LegacyNewStyleSpinner.cs:81-93、LegacySpinner.cs:197-198）', async (t) => {
  const { renderer, ruleset } = await setup(t, { files: NEW_FILES })
  renderer.render(ruleset, 1000) // start：0.625 × 1.86 = 1.1625；500 → 581.25；× 1.5 = 871.875
  near(layer('spinner-approachcircle').width, 871.875, 1e-6, 'start 处 approach 宽')
  renderer.render(ruleset, 2500) // 一半：0.625 × (1.86 + (0.1 − 1.86) × 0.5) = 0.625 × 0.98 = 0.6125；500 × 0.6125 × 1.5 = 459.375
  near(layer('spinner-approachcircle').width, 459.375, 1e-6, '一半处 approach 宽')
  near(layer('spinner-approachcircle').x, CENTRE.x, 1e-6, 'approach 中心 x')
  near(layer('spinner-approachcircle').y, CENTRE.y, 1e-6, 'approach 中心 y')
})

test('新式：top 转速为 middle2 的一半、bottom 为 top 的 1/3；没有 middle2 贴图时 top 与旋转量 1:1（LegacyNewStyleSpinner.cs:139-143）', async (t) => {
  const withMiddle2 = await setup(t, { files: { ...NEW_FILES, 'spinner-middle2.png': png(200, 200) } })
  withMiddle2.ruleset.spinnerStates[0]!.dampedRotationDeg = 90
  withMiddle2.renderer.render(withMiddle2.ruleset, 2500)
  near(layer('spinner-middle2').rotationDeg, 90, 1e-9, 'middle2 = 旋转量')
  near(layer('spinner-top').rotationDeg, 45, 1e-9, 'top = 旋转量 × 0.5')
  near(layer('spinner-bottom').rotationDeg, 15, 1e-9, 'bottom = top / 3')
})

test('新式：没有 middle2 贴图时 top = 旋转量 × 1、bottom = top / 3', async (t) => {
  const { renderer, ruleset } = await setup(t, { files: NEW_FILES })
  ruleset.spinnerStates[0]!.dampedRotationDeg = 90
  renderer.render(ruleset, 2500)
  near(layer('spinner-top').rotationDeg, 90, 1e-9, 'top 1:1')
  near(layer('spinner-bottom').rotationDeg, 30, 1e-9, 'bottom = top / 3')
})

test('新式：fixedMiddle 随时间由白线性变红（start 处白，一半处 (1, 0.5, 0.5)，结束处红）；整组淡入 start − 400 起线性', async (t) => {
  const { renderer, ruleset } = await setup(t, { files: NEW_FILES })
  renderer.render(ruleset, 1000)
  assert.equal(layer('spinner-middle').tint, 0xffffff, 'start 处白')
  renderer.render(ruleset, 2500)
  assert.equal(layer('spinner-middle').tint, 0xff8080, '一半处：(255, 127.5, 127.5) 取整')
  renderer.render(ruleset, 4000)
  assert.equal(layer('spinner-middle').tint, 0xff0000, '结束处红')
  renderer.render(ruleset, 800) // 整组淡入从 start − fadeIn(400) = 600 起：800 处 0.5
  near(legacyAt().groupAlpha, 0.5, 1e-9, '整组淡入')
})

// ---------------------------------------------------------------------------------------------
// 旧式
// ---------------------------------------------------------------------------------------------
test('旧式：background、circle 以盘心为中心 × 0.625 × 1.5；background 默认着色 (100,100,100)，皮肤声明 SpinnerBackground 时取声明；circle 随旋转量转', async (t) => {
  const plain = await setup(t, { files: OLD_FILES })
  plain.ruleset.spinnerStates[0]!.dampedRotationDeg = 90
  plain.renderer.render(plain.ruleset, 2500)
  // background 640 × 0.625 × 1.5 = 600；circle 300 × 0.9375 = 281.25
  near(layer('spinner-background').width, 600, 1e-6, 'background 宽')
  near(layer('spinner-circle').width, 281.25, 1e-6, 'circle 宽')
  near(layer('spinner-circle').x, CENTRE.x, 1e-6, 'circle 中心 x')
  near(layer('spinner-circle').y, CENTRE.y, 1e-6, 'circle 中心 y')
  near(layer('spinner-circle').rotationDeg, 90, 1e-9, 'circle 转角 = 旋转量')
  assert.equal(layer('spinner-background').tint, 0x646464, '默认着色 (100, 100, 100)')
})

test('旧式：[Colours] SpinnerBackground 声明时 background 取它', async (t) => {
  const { renderer, ruleset } = await setup(t, { files: OLD_FILES, ini: '[Colours]\nSpinnerBackground: 10,20,30\n' })
  renderer.render(ruleset, 2500)
  assert.equal(layer('spinner-background').tint, 0x0a141e)
})

test('旧式 metre（SpinnerNoBlink: 1）：完成度 0.55 ⇒ 5 格，可见区 [29 + 432.5 − 216.25, 29 + 692 × 0.625] 窗口坐标，左边贴窗口左缘（LegacyOldStyleSpinner.cs:56-71、:104-131）', async (t) => {
  const { renderer, ruleset } = await setup(t, { files: OLD_FILES, ini: '[General]\nSpinnerNoBlink: 1\n' })
  ruleset.spinnerStates[0]!.totalRotationDeg = 0.55 * 7 * 360
  renderer.render(ruleset, 2500)
  const m = legacyAt().metre
  assert.ok(m, '旧式有 metre 读数')
  assert.equal(m.bars, 5)
  // 顶 29 + (432.5 − 5/10 × 432.5) = 245.25 ⇒ 画布 y = 1.5 × 245.25 = 367.875；底 29 + 692 × 0.625 = 461.5 ⇒ 692.25
  near(m.clipTopPx, 367.875, 1e-6, '可见区顶')
  near(m.clipBottomPx, 692.25, 1e-6, '可见区底')
  // 精灵本身：左上角 (0, 29) 窗口坐标 ⇒ 画布 (160, 43.5)，宽 400 × 0.9375 = 375，高 692 × 0.9375 = 648.75
  const l = layer('spinner-metre')
  near(l.x, 160, 1e-6, 'metre 左缘')
  near(l.y, 43.5, 1e-6, 'metre 精灵顶（恒在 29）')
  near(l.width, 375, 1e-6, 'metre 宽')
  near(l.height, 648.75, 1e-6, 'metre 高')
})

test('旧式 metre：满格（完成度 1，不闪烁 ⇒ 10 格）可见区 = 整张精灵；0 格不画', async (t) => {
  const { renderer, ruleset } = await setup(t, { files: OLD_FILES, ini: '[General]\nSpinnerNoBlink: 1\n' })
  renderer.render(ruleset, 2500)
  assert.equal(legacyAt().metre!.bars, 0)
  // 0 格：精灵照常在场，可见区高 0、由遮罩裁空（官方 metre 容器恒在、只挪 Y，`LegacyOldStyleSpinner.cs:56-71`、`:99-113`）。
  // 不能靠藏精灵：藏着的那些帧里遮罩不进指令集，淡入时它「几何待建」的标记会被渲染组清掉，之后 metre 整条画不出来（39f 门禁修复）。
  assert.equal(layer('spinner-metre').visible, true, '0 格：精灵不藏')
  near(legacyAt().metre!.clipTopPx, 692.25, 1e-6, '0 格：可见区顶 = 底 461.5 ⇒ 692.25')
  near(legacyAt().metre!.clipBottomPx, 692.25, 1e-6, '0 格：可见区底 461.5 ⇒ 692.25')
  ruleset.spinnerStates[0]!.totalRotationDeg = 7 * 360
  renderer.render(ruleset, 2516)
  assert.equal(legacyAt().metre!.bars, 10)
  near(legacyAt().metre!.clipTopPx, 43.5, 1e-6, '10 格：顶 = 29 ⇒ 43.5')
  near(legacyAt().metre!.clipBottomPx, 692.25, 1e-6, '10 格：底 461.5 ⇒ 692.25')
})

test('旧式 metre（没声明 SpinnerNoBlink = 闪烁）：同一完成度 0.55 取到两个格数（随机 < 0.5 多一格），完成度 1 时仍按 99% 计（格数在 9 与 10 之间）', async (t) => {
  const { renderer, ruleset } = await setup(t, { files: OLD_FILES })
  ruleset.spinnerStates[0]!.totalRotationDeg = 0.55 * 7 * 360
  t.mock.method(Math, 'random', () => 0.2) // < 5/10：多一格
  renderer.render(ruleset, 2500)
  assert.equal(legacyAt().metre!.bars, 6)
  t.mock.method(Math, 'random', () => 0.7) // ≥ 5/10：不多
  renderer.render(ruleset, 2516)
  assert.equal(legacyAt().metre!.bars, 5)

  ruleset.spinnerStates[0]!.totalRotationDeg = 7 * 360 // 完成度 1 ⇒ 99：基础 9 格，(99 % 10)/10 = 0.9
  t.mock.method(Math, 'random', () => 0.95)
  renderer.render(ruleset, 2532)
  assert.equal(legacyAt().metre!.bars, 9, '随机 ≥ 0.9：9 格')
  t.mock.method(Math, 'random', () => 0.1)
  renderer.render(ruleset, 2548)
  assert.equal(legacyAt().metre!.bars, 10, '随机 < 0.9：10 格')
})

// ---------------------------------------------------------------------------------------------
// 读数层：spin / clear / SPM / bonus（用皮肤的分数字体）
// ---------------------------------------------------------------------------------------------
test('读数层位置（窗口 ⇒ 画布）：spin (320, 364) ⇒ (640, 546)；clear (320, 144) ⇒ (640, 216)；SPM 底图左上 (233, 495 − 50) ⇒ (509.5, 667.5)（LegacySpinner.cs:65-105、:190-191）', async (t) => {
  const { renderer, ruleset } = await setup(t, { files: NEW_FILES })
  renderer.render(ruleset, 2500)
  near(layer('spinner-spin').x, 640, 1e-6, 'spin x')
  near(layer('spinner-spin').y, 546, 1e-6, 'spin y')
  near(layer('spinner-clear').x, 640, 1e-6, 'clear x')
  near(layer('spinner-clear').y, 216, 1e-6, 'clear y')
  near(layer('spinner-rpm').x, 509.5, 1e-6, 'SPM 底图 x')
  near(layer('spinner-rpm').y, 667.5, 1e-6, 'SPM 底图 y（出现后已上移 50）')
  // spin：100 × 0.625 × 1.5 = 93.75；rpm：160 × 0.9375 = 150
  near(layer('spinner-spin').width, 93.75, 1e-6, 'spin 宽')
  near(layer('spinner-rpm').width, 150, 1e-6, 'SPM 底图宽')
  near(layer('spinner-spin').alpha, 1, 1e-9, 'spin 在转盘中段不透明')
  near(layer('spinner-clear').alpha, 0, 1e-9, '没转够：clear 不可见')
})

test('clear：转够后升入，200 ms 处缩放 0.625 × 2 → 0.625 × 0.8 的 OutQuad(200/240)、alpha OutQuad(200/400)（LegacySpinner.cs:151-168）', async (t) => {
  const { renderer, ruleset } = await setup(t, { files: NEW_FILES })
  ruleset.spinnerStates[0]!.completedAtMs = 2400
  renderer.render(ruleset, 2600)
  // OutQuad(200/240) = 0.9722…；缩放 = 1.25 + (0.5 − 1.25) × 0.97222 = 0.520833…；宽 120 × 0.520833 × 1.5 = 93.75
  near(layer('spinner-clear').width, 93.75, 1e-6, 'clear 宽')
  near(layer('spinner-clear').alpha, 0.75, 1e-9, 'clear alpha = OutQuad(0.5)')
})

test('SPM 数字：Math.Truncate(rpm)（123.9 ⇒ "123"）；bonus 数字：整圈 12 = 7 + 2 + 3 ⇒ 150 分，变化时刻起 250 ms 处缩放 / alpha 取 OutQuad(250/800)（LegacySpinner.cs:119-143）', async (t) => {
  const { renderer, ruleset } = await setup(t, { files: NEW_FILES })
  const spinner = ruleset.spinnerStates[0]!
  spinner.rpm = 123.9
  spinner.completedFullSpins = 12
  spinner.fullSpinTimesMs = Array.from({ length: 12 }, (_, i) => 2000 + i * 40) // 末项 2440
  renderer.render(ruleset, 2690) // 变化后 250 ms
  const r = legacyAt()
  assert.equal(r.spm!.text, '123')
  assert.equal(r.bonus!.text, '150')
  // 非满额（150 < 10 × 50）：缩放 1.25 + (0.8 − 1.25) × OutQuad(0.3125)；OutQuad(0.3125) = 0.52734375 ⇒ 1.0126953125；alpha = 1 − 0.52734375
  near(r.bonusScale, 1.0126953125, 1e-9, 'bonus 缩放')
  near(r.bonusAlpha, 0.47265625, 1e-9, 'bonus alpha')
  // 皮肤字形：每个数字 20×30，显示宽 20；3 个字符整行宽 60
  assert.deepEqual(r.bonus!.glyphs.map((g) => g.textureName), ['score-1', 'score-5', 'score-0'])
})

test('没有分数字体（皮肤没有 score-0）：旋转读数的数字不画，SPM 底图等其余层照画（已知偏离：官方由 classic 的 score 字体答）', async (t) => {
  const files = { ...NEW_FILES }
  for (let i = 0; i < 10; i++) delete files[`score-${i}.png`]
  const { renderer, ruleset } = await setup(t, { files })
  ruleset.spinnerStates[0]!.completedFullSpins = 12
  renderer.render(ruleset, 2500)
  const r = legacyAt()
  assert.equal(r.bonus, null)
  assert.equal(r.spm, null)
  assert.ok(layer('spinner-rpm'), 'SPM 底图照画')
})

// ---------------------------------------------------------------------------------------------
// 结束
// ---------------------------------------------------------------------------------------------
test('结束：结果出现后整组 240 ms 线性淡出（DrawableSpinner.cs:186-201），新式 glow 在 Hit 时再按 300 ms 淡出', async (t) => {
  const { renderer, ruleset } = await setup(t, { files: NEW_FILES })
  const spinner = ruleset.spinnerStates[0]!
  spinner.totalRotationDeg = 7 * 360
  spinner.judged = true
  spinner.result = HitResult.Great
  renderer.render(ruleset, 4120) // 结果后 120 ms
  near(legacyAt().groupAlpha, 0.5, 1e-9, '整组 1 − 120/240')
  near(layer('spinner-glow').alpha, 1 * (1 - 120 / 300), 1e-9, 'glow：完成度 1 × (1 − 120/300)')
  renderer.render(ruleset, 4240)
  near(legacyAt().groupAlpha, 0, 1e-9, '240 ms 后全透明')
})
