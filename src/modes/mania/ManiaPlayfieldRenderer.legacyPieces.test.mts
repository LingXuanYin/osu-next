// 39k 段 B1：旧版舞台组件（舞台边、判定线、舞台前景、列光、键位区、打击光、长条光）——渲染器在 Node 里跑，读钩子 `window.__owManiaLegacy().stage`
// （读数全是渲染器写进 Pixi 对象的真实值：位置、尺寸、透明度、纹理帧，画布像素）。
// seam：旧版组件的门（用户 `.osk` 带 mania-key1）+ 皮肤配置 + 设置（滚动方向）+ 输入通知 / 判定栈 / 长条状态 → Pixi 对象的状态。期望值手算写死，出处在各用例。
//
// 官方依据（`pinned-b11b274d`）见各用例。缺图的处理是已知偏离（官方此时从 classic 默认皮肤取同名图，那些图不是 MIT，不可抄），用例说明里标明，不当作官方行为来断言。
// 画布 960×540：gameScale = 0.703125，偏移 (120, 0)。4K 默认配置：列宽 48，舞台宽 192，舞台左缘 416、右缘 608（逻辑单位）。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'
import type { ManiaLegacyReading } from './ManiaPlayfieldRenderer.ts'
import { createManiaRenderer, fakePng, installManiaStubs, settleTextures, withManiaSkin } from './maniaRendererTestKit.mts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'

const GS = 0.703125
const OX = 120
const CANVAS_W = 960
const CANVAS_H = 540
const px = (logicalX: number): number => OX + logicalX * GS
const py = (logicalY: number): number => logicalY * GS

const close = (actual: number, expected: number, tol = 1e-6): boolean => Math.abs(actual - expected) < tol

type LegacyStageReading = NonNullable<ManiaLegacyReading['stage']>

function readStage(): LegacyStageReading {
  const fn = (globalThis as unknown as { window?: { __owManiaLegacy?: () => ManiaLegacyReading } }).window?.__owManiaLegacy
  assert.ok(fn, '渲染器应当已经把 __owManiaLegacy 装到 window 上')
  const stage = fn().stage
  assert.ok(stage, '旧版组件启用时应该有舞台读数')
  return stage
}

function emptyRuleset(): ManiaRuleset {
  const text = `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
64,192,5000,1,0,0:0:0:0:
`
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(parseBeatmap(text, { onWarning: () => {} }))
  return ruleset
}

interface Rig {
  readonly renderer: Awaited<ReturnType<typeof createManiaRenderer>>
  readonly ruleset: ManiaRuleset
  readonly onCleanup: (fn: () => void) => void
  /** 墙钟（毫秒），渲染器读的是它；用例直接改 `wall.now` 推进。 */
  readonly wall: { now: number }
}

/** 导入一份旧版用户皮肤（`files`：文件名 → 字节；`maniaIni`：`[Mania]` 段文本；Version 2.5），建渲染器，画两帧让贴图解码完。 */
async function setupSkin(t: TestContext, files: Record<string, Uint8Array>, maniaIni = '[Mania]\nKeys: 4\n'): Promise<Rig> {
  const kit = installManiaStubs(t)
  t.after(() => resetSettingsStoreForTest())
  await withManiaSkin(kit.onCleanup, { 'mania-key1.png': fakePng(), ...files }, maniaIni, 'pieces-fixture', { version: '2.5' })
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  kit.onCleanup(() => renderer.dispose())
  const wall = { now: 5000 }
  renderer.setWallClockSource(() => wall.now)
  const ruleset = emptyRuleset()
  renderer.render(ruleset, 1000)
  await settleTextures()
  renderer.render(ruleset, 1000)
  return { renderer, ruleset, onCleanup: kit.onCleanup, wall }
}

// ---- 舞台边 ----
// 官方 `LegacyStageBackground.cs:30-80`：左图 Anchor TopLeft / Origin TopRight / X = +0.05，右图 Anchor TopRight / Origin TopLeft / X = −0.05（像素）；
// 每帧 `Scale = (1, 舞台高 / 图高)`，横向不拉伸，上缘贴舞台顶。图名取 `StageLeft` / `StageRight`，缺省 `mania-stage-left` / `mania-stage-right`。

test('舞台边：左图右缘落在舞台左缘 + 0.05，右图左缘落在舞台右缘 − 0.05；宽不拉伸，纵向拉满舞台高（0 到 768）', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'mania-stage-left.png': fakePng(20, 100), 'mania-stage-right.png': fakePng(30, 200) })
  renderer.render(ruleset, 1000)
  const edges = readStage().edges
  const left = edges.find((e) => e.stage === 0 && e.side === 'left')!
  const right = edges.find((e) => e.stage === 0 && e.side === 'right')!
  assert.equal(left.visible, true)
  assert.equal(right.visible, true)
  // 左：x = 416 + 0.05 − 20 = 396.05（逻辑）；宽 20；高 = 舞台高 768。
  assert.ok(close(left.x, px(396.05), 1e-6), `左图 x=${left.x}`)
  assert.ok(close(left.width, 20 * GS, 1e-6), `左图宽=${left.width}`)
  assert.ok(close(left.y, 0, 1e-6), `左图上缘=${left.y}`)
  assert.ok(close(left.height, py(768), 1e-6), `左图高=${left.height}`)
  // 右：x = 608 − 0.05 = 607.95；宽 30；高同样拉满（图高 200 ≠ 100，说明按各自的图高算比例）。
  assert.ok(close(right.x, px(607.95), 1e-6), `右图 x=${right.x}`)
  assert.ok(close(right.width, 30 * GS, 1e-6), `右图宽=${right.width}`)
  assert.ok(close(right.height, py(768), 1e-6), `右图高=${right.height}`)
})

test('舞台边：图名取 StageLeft / StageRight 声明，没声明用缺省名；@2x 的图按显示尺寸（像素 ÷ 2）画', async (t) => {
  const { renderer, ruleset } = await setupSkin(
    t,
    { 'my-left.png': fakePng(20, 100), 'mania-stage-right@2x.png': fakePng(60, 400) },
    '[Mania]\nKeys: 4\nStageLeft: my-left\n',
  )
  renderer.render(ruleset, 1000)
  const edges = readStage().edges
  const left = edges.find((e) => e.side === 'left')!
  const right = edges.find((e) => e.side === 'right')!
  assert.equal(left.visible, true, '声明的名字 my-left 要用上')
  assert.ok(close(left.width, 20 * GS, 1e-6))
  assert.equal(right.visible, true, '没声明 StageRight：用缺省名 mania-stage-right')
  assert.ok(close(right.width, 30 * GS, 1e-6), `@2x 的右图显示宽 30：${right.width}`)
})

test('舞台边：缺图不画（已知偏离：官方此时取 classic 默认皮肤的舞台边，那些图不是 MIT，本仓不画）', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, {})
  renderer.render(ruleset, 1000)
  for (const edge of readStage().edges) assert.equal(edge.visible, false, `${edge.side} 缺图应不画`)
})

test('舞台边：向上滚动时不翻转、位置不变（官方舞台背景不随方向变）', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'mania-stage-left.png': fakePng(20, 100), 'mania-stage-right.png': fakePng(30, 200) })
  renderer.render(ruleset, 1000)
  const down = readStage().edges.map((e) => ({ ...e }))
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  renderer.render(ruleset, 1000)
  assert.deepEqual(readStage().edges, down)
})

// ---- 判定线 ----
// 官方 `LegacyHitTarget.cs:24-78`：`mania-stage-hint`（`StageHint` 声明；横向铺满舞台宽，纵向缩放 0.9 × 1.6025，中心在判定线上）加一条高 1 的线
// （颜色 `ColourJudgementLine` 缺省白，透明度 `JudgementLine` 为 1 时 0.9、否则 0）；上行时整体绕判定线翻转（Scale −1）。线永远画；hint 图缺图不画（已知偏离）。
// 手算（hint 图 100×20，@1x）：高 = 20 × 0.9 × 1.6025 = 28.845 逻辑；宽 = 舞台宽 192；判定线 y = 768 − 124.8 = 643.2。

test('判定线：hint 图中心在判定线上、宽铺满舞台宽、高 = 图高 × 0.9 × 1.6025；线高 1、紧贴判定线下方（Down）、透明度 0.9、默认白', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'mania-stage-hint.png': fakePng(100, 20) })
  renderer.render(ruleset, 1000)
  const target = readStage().hitTarget.find((h) => h.stage === 0)!
  assert.equal(target.hint.visible, true)
  assert.ok(close(target.hint.x, px(512), 1e-6), `hint 中心 x=${target.hint.x}`)
  assert.ok(close(target.hint.y, py(643.2), 1e-6), `hint 中心 y=${target.hint.y}`)
  assert.ok(close(target.hint.width, 192 * GS, 1e-6), `hint 宽=${target.hint.width}`)
  assert.ok(close(target.hint.height, 28.845 * GS, 1e-6), `hint 高=${target.hint.height}`)
  assert.equal(target.hint.scaleSign, 1)
  assert.equal(target.line.visible, true)
  assert.ok(close(target.line.x, px(416), 1e-6), `线左缘 x=${target.line.x}`)
  assert.ok(close(target.line.width, 192 * GS, 1e-6))
  assert.ok(close(target.line.y, py(643.2), 1e-6), `线上缘 y=${target.line.y}`)
  assert.ok(close(target.line.height, 1 * GS, 1e-6))
  assert.ok(close(target.line.alpha, 0.9, 1e-9))
  assert.equal(target.line.tint, 0xffffff)
})

test('判定线：向上滚动时 hint 图竖向翻转，线移到判定线上方（上缘 = 判定线 − 1）', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'mania-stage-hint.png': fakePng(100, 20) })
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  renderer.render(ruleset, 1000)
  const target = readStage().hitTarget.find((h) => h.stage === 0)!
  // Up 的判定线 = 768 − 643.2 = 124.8。
  assert.ok(close(target.hint.y, py(124.8), 1e-6), `hint 中心 y=${target.hint.y}`)
  assert.equal(target.hint.scaleSign, -1)
  assert.ok(close(target.line.y, py(123.8), 1e-6), `线上缘 y=${target.line.y}`)
})

test('判定线：ColourJudgementLine 给线着色', async (t) => {
  const colored = await setupSkin(t, { 'mania-stage-hint.png': fakePng(100, 20) }, '[Mania]\nKeys: 4\nColourJudgementLine: 255,0,0\n')
  colored.renderer.render(colored.ruleset, 1000)
  const line = readStage().hitTarget.find((h) => h.stage === 0)!.line
  assert.equal(line.tint, 0xff0000)
  assert.ok(close(line.alpha, 0.9, 1e-9))
})

test('判定线：JudgementLine: 0 时线的透明度为 0', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'mania-stage-hint.png': fakePng(100, 20) }, '[Mania]\nKeys: 4\nJudgementLine: 0\n')
  renderer.render(ruleset, 1000)
  assert.equal(readStage().hitTarget.find((h) => h.stage === 0)!.line.alpha, 0)
})

test('判定线：皮肤没有 hint 图时不画 hint（已知偏离：官方取 classic 的 mania-stage-hint，本仓也不拿内置图顶替），线照画', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, {})
  renderer.render(ruleset, 1000)
  const target = readStage().hitTarget.find((h) => h.stage === 0)!
  assert.equal(target.hint.visible, false)
  assert.equal(target.line.visible, true)
  assert.ok(close(target.line.alpha, 0.9, 1e-9))
})

// ---- 舞台前景 ----
// 官方 `LegacyStageForeground.cs:24-52`：`mania-stage-bottom`（`StageBottom` 声明；动画，循环，缩放 1.6），下行 Anchor = Origin = BottomCentre（贴舞台底），上行 TopCentre（贴舞台顶），不翻转。
// 多帧时帧长 = 1000 / 帧数（`LegacySkinExtensions.GetAnimation` 不给 frameLength 时按整段 1 秒摊开），从组件加载时刻起循环，走游玩时刻（舞台在游玩时钟里）。
// 缺图不画：官方 classic 清单里没有 `mania-stage-bottom`，与官方一致。
// 手算（图 60×40，@1x）：显示 96×64（× 1.6），画布 67.5 × 45；舞台底 768 → 画布 540，舞台顶 0。

test('舞台前景：缩放 1.6、居中于舞台，下行贴舞台底边（锚点在图的下缘）', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'mania-stage-bottom.png': fakePng(60, 40) })
  renderer.render(ruleset, 1000)
  const fg = readStage().foreground.find((f) => f.stage === 0)!
  assert.equal(fg.visible, true)
  assert.ok(close(fg.x, px(512), 1e-6), `x=${fg.x}`)
  assert.equal(fg.anchorY, 1)
  assert.ok(close(fg.y, py(768), 1e-6), `锚点 y=${fg.y}`)
  assert.ok(close(fg.width, 96 * GS, 1e-6), `宽=${fg.width}`)
  assert.ok(close(fg.height, 64 * GS, 1e-6), `高=${fg.height}`)
  assert.equal(fg.scaleSign, 1)
})

test('舞台前景：上行时贴舞台顶边（锚点在图的上缘），图不翻转', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'mania-stage-bottom.png': fakePng(60, 40) })
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  renderer.render(ruleset, 1000)
  const fg = readStage().foreground.find((f) => f.stage === 0)!
  assert.equal(fg.anchorY, 0)
  assert.ok(close(fg.y, 0, 1e-6), `锚点 y=${fg.y}`)
  assert.equal(fg.scaleSign, 1)
})

test('舞台前景：多帧时帧长 1000 / 帧数，从第一次画起随游玩时刻循环', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, {
    'mania-stage-bottom-0.png': fakePng(60, 40),
    'mania-stage-bottom-1.png': fakePng(60, 40),
    'mania-stage-bottom-2.png': fakePng(60, 40),
  })
  // setupSkin 在 1000 画了第一帧；3 帧，帧长 1000 / 3 ≈ 333.33 ms。
  const frameAt = (time: number): number => {
    renderer.render(ruleset, time)
    return readStage().foreground.find((f) => f.stage === 0)!.frame
  }
  assert.equal(frameAt(1000), 0)
  assert.equal(frameAt(1300), 0)
  assert.equal(frameAt(1400), 1)
  assert.equal(frameAt(1700), 2)
  assert.equal(frameAt(2000), 0, '满 1000 ms 绕回第 0 帧')
})

test('舞台前景：缺图不画（与官方一致：classic 清单里没有 mania-stage-bottom）', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, {})
  renderer.render(ruleset, 1000)
  assert.equal(readStage().foreground.find((f) => f.stage === 0)!.visible, false)
})

// ---- 列光 ----
// 官方 `LegacyColumnBackground.cs:30-104`：每列一张 `StageLight`（缺省 `mania-stage-light`，动画循环，帧长 1000 / `LightFramePerSecond`），颜色 `ColourLight{N}`（N = 全局列号 + 1，缺省白），
// 宽铺满列宽、高取图高，底边离舞台底 `LightPosition`；按下立即亮（alpha 1、纵向缩放 1），松开后 250 ms 线性淡出并纵向收到 0（收向底边）；上行整块绕舞台顶翻转。
// 通知来自 `onRulesetInput`（25e 的入口），时间走墙钟。缺图画自绘替身（已知偏离：官方此时取 classic 的 mania-stage-light，不可抄），着色、时序相同。
// 手算（图 30×200，@1x；`LightPosition: 400` → (480 − 400) × 1.6 = 128）：Down 底边 y = 768 − 128 = 640（画布 450）；列中心（逻辑）440、488、536、584；列宽 48。

const LIGHT_INI = '[Mania]\nKeys: 4\nLightPosition: 400\nColourLight1: 255,0,0\nColourLight2: 0,255,0\n'

test('列光：按下后 alpha 1、满高，颜色取该列的 ColourLight{N}（全局列号 + 1）；底边在舞台底上方 LightPosition，宽铺满列宽', async (t) => {
  const { renderer, ruleset, wall } = await setupSkin(t, { 'mania-stage-light.png': fakePng(30, 200) }, LIGHT_INI)
  renderer.onRulesetInput({ type: 'press', action: 1, timeMs: 1000 })
  renderer.render(ruleset, 1000)
  const lights = readStage().columnLights
  const c1 = lights.find((l) => l.column === 1)!
  assert.equal(c1.visible, true)
  assert.equal(c1.tint, 0x00ff00, '第 1 列（0 起）取 ColourLight2')
  assert.ok(close(c1.alpha, 1, 1e-9))
  assert.ok(close(c1.x, px(488), 1e-6), `x=${c1.x}`)
  assert.ok(close(c1.y, py(640), 1e-6), `底边 y=${c1.y}`)
  assert.ok(close(c1.width, 48 * GS, 1e-6), `宽=${c1.width}`)
  assert.ok(close(c1.height, 200 * GS, 1e-6), `高=${c1.height}`)
  assert.equal(c1.scaleSign, 1)
  assert.equal(c1.placeholder, false)
  // 没按的列不亮。
  assert.equal(lights.find((l) => l.column === 0)!.visible, false)
  assert.equal(wall.now, 5000)
})

test('列光：松开后 250 ms 线性淡出，同时纵向收向底边；淡完不画；淡出中再按下立即回到满亮', async (t) => {
  const { renderer, ruleset, wall } = await setupSkin(t, { 'mania-stage-light.png': fakePng(30, 200) }, LIGHT_INI)
  renderer.onRulesetInput({ type: 'press', action: 0, timeMs: 1000 })
  renderer.render(ruleset, 1000)
  wall.now = 5100
  renderer.onRulesetInput({ type: 'release', action: 0, timeMs: 1100 })
  const at = (ms: number): ReturnType<typeof readStage>['columnLights'][number] => {
    wall.now = 5100 + ms
    renderer.render(ruleset, 1100 + ms)
    return readStage().columnLights.find((l) => l.column === 0)!
  }
  const a0 = at(0)
  assert.ok(close(a0.alpha, 1, 1e-9) && close(a0.height, 200 * GS, 1e-6))
  const a125 = at(125)
  assert.ok(close(a125.alpha, 0.5, 1e-9), `松开 125 ms 的 alpha=${a125.alpha}`)
  assert.ok(close(a125.height, 100 * GS, 1e-6), `松开 125 ms 的高=${a125.height}`)
  assert.ok(close(a125.y, py(640), 1e-6), '收向底边：底边位置不变')
  assert.equal(at(250).visible, false, '松开 250 ms：淡完')
  // 再按下：立即回到满亮。
  at(100)
  wall.now = 5100 + 100
  renderer.onRulesetInput({ type: 'press', action: 0, timeMs: 1200 })
  renderer.render(ruleset, 1200)
  const back = readStage().columnLights.find((l) => l.column === 0)!
  assert.ok(close(back.alpha, 1, 1e-9) && close(back.height, 200 * GS, 1e-6), `再按下：alpha=${back.alpha}`)
})

test('列光：向上滚动时底边移到舞台顶下方 LightPosition，图绕底边翻转（往下伸）', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'mania-stage-light.png': fakePng(30, 200) }, LIGHT_INI)
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  renderer.onRulesetInput({ type: 'press', action: 0, timeMs: 1000 })
  renderer.render(ruleset, 1000)
  const c0 = readStage().columnLights.find((l) => l.column === 0)!
  assert.ok(close(c0.y, py(128), 1e-6), `Up 底边 y=${c0.y}`)
  assert.equal(c0.scaleSign, -1)
  assert.ok(close(c0.height, 200 * GS, 1e-6))
})

test('列光：多帧时帧长 = 1000 / LightFramePerSecond，从第一次画起循环；按下只改透明度，不重置帧', async (t) => {
  const { renderer, ruleset, wall } = await setupSkin(
    t,
    { 'mania-stage-light-0.png': fakePng(30, 200), 'mania-stage-light-1.png': fakePng(30, 200), 'mania-stage-light-2.png': fakePng(30, 200) },
    '[Mania]\nKeys: 4\nLightFramePerSecond: 30\n',
  )
  // 第一次画在墙钟 5000；30 帧每秒 → 帧长 33.33 ms；3 帧一圈 100 ms。
  renderer.onRulesetInput({ type: 'press', action: 0, timeMs: 1000 })
  const frameAt = (ms: number): number => {
    wall.now = 5000 + ms
    renderer.render(ruleset, 1000)
    return readStage().columnLights.find((l) => l.column === 0)!.frame
  }
  assert.equal(frameAt(0), 0)
  assert.equal(frameAt(40), 1)
  assert.equal(frameAt(70), 2)
  assert.equal(frameAt(110), 0, '一圈 100 ms 后绕回')
})

test('列光：缺图画自绘替身（已知偏离），仍按 ColourLight{N} 着色、同一套时序', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, {}, LIGHT_INI)
  renderer.onRulesetInput({ type: 'press', action: 0, timeMs: 1000 })
  renderer.render(ruleset, 1000)
  const c0 = readStage().columnLights.find((l) => l.column === 0)!
  assert.equal(c0.visible, true)
  assert.equal(c0.placeholder, true)
  assert.equal(c0.tint, 0xff0000)
  assert.ok(close(c0.width, 48 * GS, 1e-6))
  assert.ok(close(c0.height, 300 * GS, 1e-6), `替身显示高 300 逻辑单位：${c0.height}`)
})

// ---- 键位区 ----
// 官方 `LegacyKeyArea.cs:34-112`：两张图（抬起 `mania-key{F}`、按下 `mania-key{F}D`）宽铺满列宽、高取图高，底边对齐列底、往上画（D394；本仓此前是顶边贴判定线往下画）；
// 上行贴列顶、竖向翻转；按下立即换按下图，松开后延迟 80 ms 复原，80 ms 内再按下则取消复原；`KeysUnderNotes` 为真时在音符之下，否则在音符之上，都在判定字之下。
// 图高故意不等于判定线到列底的距离（124.8）：抬起图 200、按下图 190，证明锚点在列底而不是判定线。
// 4K 的列类型：第 0、3 列是 `1`，第 1、2 列是 `2`。

const KEY_FILES = {
  'mania-key1.png': fakePng(40, 200),
  'mania-key1D.png': fakePng(40, 190),
  'mania-key2.png': fakePng(40, 200),
  'mania-key2D.png': fakePng(40, 190),
}

type KeyAreaReading = NonNullable<ManiaLegacyReading['keyArea']>

function readKeyArea(): KeyAreaReading {
  const fn = (globalThis as unknown as { window?: { __owManiaLegacy?: () => ManiaLegacyReading } }).window?.__owManiaLegacy
  const keyArea = fn?.().keyArea
  assert.ok(keyArea, '旧版组件启用时应该有键位区读数')
  return keyArea
}

test('键位区：图的底边贴舞台底（768）、往上画，宽铺满列宽、高取图高（抬起图 200）；上行贴舞台顶、竖向翻转', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, KEY_FILES)
  renderer.render(ruleset, 1000)
  const k0 = readKeyArea().strips.find((k) => k.column === 0)!
  assert.equal(k0.visible, true)
  assert.equal(k0.anchorY, 1, '锚点在图的下缘')
  assert.ok(close(k0.y, py(768), 1e-6), `底边 y=${k0.y}`)
  assert.ok(close(k0.x, px(440), 1e-6), `列 0 中心 x=${k0.x}`)
  assert.ok(close(k0.width, 48 * GS, 1e-6), `宽=${k0.width}`)
  assert.ok(close(k0.height, 200 * GS, 1e-6), `高=${k0.height}`)
  assert.equal(k0.scaleSign, 1)
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  renderer.render(ruleset, 1000)
  const up = readKeyArea().strips.find((k) => k.column === 0)!
  assert.ok(close(up.y, py(0), 1e-6), `上行 y=${up.y}`)
  assert.equal(up.scaleSign, -1)
  assert.ok(close(up.height, 200 * GS, 1e-6))
})

test('键位区：按下立即换按下图；松开后 80 ms 才复原；80 ms 内再按下则取消复原', async (t) => {
  const { renderer, ruleset, wall } = await setupSkin(t, KEY_FILES)
  const heightAt = (column: number): number => {
    renderer.render(ruleset, 1000)
    return readKeyArea().strips.find((k) => k.column === column)!.height
  }
  assert.ok(close(heightAt(0), 200 * GS, 1e-6), '没按：抬起图')
  wall.now = 6000
  renderer.onRulesetInput({ type: 'press', action: 0, timeMs: 1000 })
  assert.ok(close(heightAt(0), 190 * GS, 1e-6), '按下立即是按下图')
  assert.ok(close(heightAt(1), 200 * GS, 1e-6), '别的列不受影响')
  wall.now = 6100
  renderer.onRulesetInput({ type: 'release', action: 0, timeMs: 1100 })
  wall.now = 6179
  assert.ok(close(heightAt(0), 190 * GS, 1e-6), '松开 79 ms：仍是按下图')
  wall.now = 6180
  assert.ok(close(heightAt(0), 200 * GS, 1e-6), '松开 80 ms：复原')
  // 松开后 50 ms 再按下：取消复原，一直是按下图。
  wall.now = 7000
  renderer.onRulesetInput({ type: 'press', action: 0, timeMs: 2000 })
  wall.now = 7100
  renderer.onRulesetInput({ type: 'release', action: 0, timeMs: 2100 })
  wall.now = 7150
  renderer.onRulesetInput({ type: 'press', action: 0, timeMs: 2150 })
  wall.now = 7400
  assert.ok(close(heightAt(0), 190 * GS, 1e-6), '再按下取消了复原')
})

test('键位区：层序——默认在音符之上、判定字之下', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, KEY_FILES)
  renderer.render(ruleset, 1000)
  const labels = renderer.stageForTest().children.map((c) => c.label)
  assert.ok(labels.indexOf('mania-key-strip') > labels.indexOf('mania-notes'), `默认应在音符之上：${labels.join(',')}`)
  assert.ok(labels.lastIndexOf('mania-key-strip') < labels.indexOf('mania-judgements-stage-0'), '判定字在键位区之上')
  assert.equal(readKeyArea().layer, 'above')
})

test('键位区：KeysUnderNotes: 1 时在音符之下（判定字之下不变）', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, KEY_FILES, '[Mania]\nKeys: 4\nKeysUnderNotes: 1\n')
  renderer.render(ruleset, 1000)
  const labels = renderer.stageForTest().children.map((c) => c.label)
  assert.ok(labels.lastIndexOf('mania-key-strip') < labels.indexOf('mania-notes'), `KeysUnderNotes 时应在音符之下：${labels.join(',')}`)
  assert.ok(labels.lastIndexOf('mania-key-strip') < labels.indexOf('mania-judgements-stage-0'))
  assert.equal(readKeyArea().layer, 'under')
})
