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
import type { ManiaLegacyReading, ManiaScrollReading } from './ManiaPlayfieldRenderer.ts'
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

/** 4K：x=64 落在列 0，x=192 落在列 1，x=320 落在列 2，x=448 落在列 3。缺省只有一个远在 5000 的单点（不干扰逐帧读数）。 */
function emptyRuleset(hitObjectLines = '64,192,5000,1,0,0:0:0:0:', circleSize = 4): ManiaRuleset {
  const text = `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:5
CircleSize:${circleSize}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${hitObjectLines}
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

/**
 * 导入一份旧版用户皮肤（`files`：文件名 → 字节；`maniaIni`：`[Mania]` 段文本；`opts.version` 缺省 2.5；`opts.objects` 是谱面的物件行），建渲染器，画两帧让贴图解码完。
 * 画的两帧在游玩时刻 1000，谱面里 1000 之前没有物件。
 */
async function setupSkin(
  t: TestContext,
  files: Record<string, Uint8Array>,
  maniaIni = '[Mania]\nKeys: 4\n',
  opts: { readonly version?: string; readonly objects?: string; readonly circleSize?: number } = {},
): Promise<Rig> {
  const kit = installManiaStubs(t)
  // 判定字（谱面里有命中时渲染器会画）读 CSS 令牌：Node 里没有 `getComputedStyle`，补一个什么令牌都答空串的。
  const g = globalThis as unknown as { getComputedStyle?: unknown }
  const hadStyle = 'getComputedStyle' in g
  const savedStyle = g.getComputedStyle
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    resetSettingsStoreForTest()
    if (hadStyle) g.getComputedStyle = savedStyle
    else delete g.getComputedStyle
  })
  await withManiaSkin(kit.onCleanup, { 'mania-key1.png': fakePng(), ...files }, maniaIni, 'pieces-fixture', { version: opts.version ?? '2.5' })
  const renderer = await createManiaRenderer(CANVAS_W, CANVAS_H)
  kit.onCleanup(() => renderer.dispose())
  const wall = { now: 5000 }
  renderer.setWallClockSource(() => wall.now)
  const ruleset = emptyRuleset(opts.objects, opts.circleSize)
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
  renderer.onRulesetInput({ type: 'press', action: 0, timeMs: 1000 })
  wall.now = 7100
  renderer.onRulesetInput({ type: 'release', action: 0, timeMs: 1000 })
  wall.now = 7150
  renderer.onRulesetInput({ type: 'press', action: 0, timeMs: 1000 })
  wall.now = 7400
  assert.ok(close(heightAt(0), 190 * GS, 1e-6), '再按下取消了复原')
})

test('键位区与列光：按下属于未来（渲染的游玩时刻倒回到按下之前）按松开处理，不卡在按下态', async (t) => {
  const { renderer, ruleset, wall } = await setupSkin(t, { ...KEY_FILES, 'mania-stage-light.png': fakePng(30, 200) })
  wall.now = 6000
  renderer.onRulesetInput({ type: 'press', action: 0, timeMs: 5000 }) // 按下发生在游玩时刻 5000
  renderer.render(ruleset, 4000) // 画的却是 4000：这次按下属于未来
  assert.ok(close(readKeyArea().strips[0]!.height, 190 * GS, 1e-6), '倒回那一刻按松开处理：键位区先留 80 ms 的按下图')
  wall.now = 6100
  renderer.render(ruleset, 4000)
  assert.ok(close(readKeyArea().strips[0]!.height, 200 * GS, 1e-6), '80 ms 后复原，不卡在按下态')
  wall.now = 6300
  renderer.render(ruleset, 4000)
  assert.equal(readStage().columnLights.find((l) => l.column === 0)!.visible, false, '列光 250 ms 内淡完')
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

// ---- 打击光 ----
// 官方 `LegacyHitExplosion.cs:22-76`、`PoolableHitExplosion.cs:16-49`、`Column.cs:176-185`：每个「命中且要出判定字」的结果（Perfect 到 Meh；Miss 不算；长条头与尾各算一次，长条本身与身体不算）
// 在该列画一次 `LightingN`（缺省 `lightingN`）：加色混合，中心在判定线上（上行同样在判定线上，图不翻转），非循环动画，帧长 max(1000/60, 170/帧数)，从命中那一刻的第 0 帧起；
// 透明度 80 ms 线性升到 1、再 120 ms 线性降到 0，满 200 ms 移除。缩放：Version < 2.5 为 1，否则 `LightingNWidth`（非 0）或列宽除以 48。
// 手算：命中在 1000（单点在 1000、按键 1000，偏差 0，处理时刻 1000）；列 0 中心 440、判定线 643.2；图 60×40（@1x），列宽 48 ⇒ 缩放 1，显示 60×40。

const TAP_COL0_AT_1000 = '64,192,1000,1,0,0:0:0:0:'
const TAP_COL2_AT_1000 = '320,192,1000,1,0,0:0:0:0:'
const HOLD_COL1_1400_TO_1800 = '192,192,1400,128,0,1800:0:0:0:0:'

/** 在 `timeMs` 按下某列（谱面时间前进到该时刻再施加输入，与游玩里一致）。 */
function pressAt(ruleset: ManiaRuleset, column: number, timeMs: number): void {
  ruleset.advance(timeMs)
  ruleset.applyInput({ column, action: 'press', timeMs })
}

function releaseAt(ruleset: ManiaRuleset, column: number, timeMs: number): void {
  ruleset.advance(timeMs)
  ruleset.applyInput({ column, action: 'release', timeMs })
}

const shownExplosions = (): LegacyStageReading['explosions'] => readStage().explosions.filter((e) => e.visible)

test('打击光：命中后中心在判定线上、加色混合，Version 2.5 且没写宽度时缩放 = 列宽 / 48（默认列宽 48 即 1）', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'lightingN.png': fakePng(60, 40) }, '[Mania]\nKeys: 4\n', { objects: TAP_COL0_AT_1000 })
  pressAt(ruleset, 0, 1000)
  renderer.render(ruleset, 1040)
  const shown = shownExplosions()
  assert.equal(shown.length, 1)
  const e = shown[0]!
  assert.equal(e.column, 0)
  assert.ok(close(e.x, px(440), 1e-6), `x=${e.x}`)
  assert.ok(close(e.y, py(643.2), 1e-6), `y=${e.y}`)
  assert.ok(close(e.width, 60 * GS, 1e-6), `宽=${e.width}`)
  assert.ok(close(e.height, 40 * GS, 1e-6), `高=${e.height}`)
  assert.equal(e.additive, true)
  assert.equal(e.placeholder, false)
  assert.ok(close(e.alpha, 0.5, 1e-9), `命中后 40 ms 的 alpha=${e.alpha}`)
})

test('打击光：命中那一刻 alpha 为 0；80 ms 升到 1，之后 120 ms 降到 0；满 200 ms 移除', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'lightingN.png': fakePng(60, 40) }, '[Mania]\nKeys: 4\n', { objects: TAP_COL0_AT_1000 })
  pressAt(ruleset, 0, 1000)
  const alphaAt = (ms: number): number | null => {
    renderer.render(ruleset, 1000 + ms)
    const shown = shownExplosions()
    return shown.length === 0 ? null : shown[0]!.alpha
  }
  assert.equal(alphaAt(0), null, '命中那一刻 alpha 为 0，不画')
  assert.ok(close(alphaAt(20)!, 0.25, 1e-9))
  assert.ok(close(alphaAt(80)!, 1, 1e-9))
  assert.ok(close(alphaAt(140)!, 0.5, 1e-9), '降了 60 ms：1 - 60/120')
  assert.ok(close(alphaAt(199)!, 1 / 120, 1e-9))
  assert.equal(alphaAt(200), null, '满 200 ms 移除')
  assert.equal(alphaAt(500), null)
})

test('打击光：向上滚动时中心仍在判定线上（124.8），图不翻转', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'lightingN.png': fakePng(60, 40) }, '[Mania]\nKeys: 4\n', { objects: TAP_COL0_AT_1000 })
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  pressAt(ruleset, 0, 1000)
  renderer.render(ruleset, 1040)
  const e = shownExplosions()[0]!
  assert.ok(close(e.y, py(124.8), 1e-6), `y=${e.y}`)
  assert.ok(close(e.height, 40 * GS, 1e-6))
  assert.equal(e.scaleSign, 1)
})

test('打击光：缩放——LightingNWidth 非 0 取它 / 48；Version 低于 2.5 恒为 1；没写宽度时取该列宽 / 48', async (t) => {
  const wide = await setupSkin(t, { 'lightingN.png': fakePng(60, 40) }, '[Mania]\nKeys: 4\nLightingNWidth: 60\n', { objects: TAP_COL0_AT_1000 })
  pressAt(wide.ruleset, 0, 1000)
  wide.renderer.render(wide.ruleset, 1040)
  // 60 × 1.6 = 96 逻辑单位，96 / 48 = 2。
  const e = shownExplosions()[0]!
  assert.ok(close(e.width, 120 * GS, 1e-6), `宽=${e.width}`)
  assert.ok(close(e.height, 80 * GS, 1e-6), `高=${e.height}`)
})

test('打击光：Version 低于 2.5 时缩放恒为 1，即使写了宽度', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'lightingN.png': fakePng(60, 40) }, '[Mania]\nKeys: 4\nLightingNWidth: 60\n', { objects: TAP_COL0_AT_1000, version: '2.4' })
  pressAt(ruleset, 0, 1000)
  renderer.render(ruleset, 1040)
  const e = shownExplosions()[0]!
  assert.ok(close(e.width, 60 * GS, 1e-6), `宽=${e.width}`)
})

test('打击光：没写 LightingNWidth 时按该列列宽 / 48 缩放（列宽 40 → 64 逻辑单位 → 4/3）', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'lightingN.png': fakePng(60, 40) }, '[Mania]\nKeys: 4\nColumnWidth: 40,40,40,40\n', { objects: TAP_COL0_AT_1000 })
  pressAt(ruleset, 0, 1000)
  renderer.render(ruleset, 1040)
  const e = shownExplosions()[0]!
  assert.ok(close(e.width, 80 * GS, 1e-6), `宽=${e.width}`)
  assert.ok(close(e.height, (40 * 4 * GS) / 3, 1e-6), `高=${e.height}`)
})

test('打击光：多帧时帧长 max(1000/60, 170/帧数)，从第 0 帧起、不循环、停在最后一帧', async (t) => {
  const { renderer, ruleset } = await setupSkin(
    t,
    { 'lightingN-0.png': fakePng(60, 40), 'lightingN-1.png': fakePng(60, 40), 'lightingN-2.png': fakePng(60, 40) },
    '[Mania]\nKeys: 4\n',
    { objects: TAP_COL0_AT_1000 },
  )
  pressAt(ruleset, 0, 1000)
  // 3 帧：帧长 max(16.67, 56.67) = 56.67 ms。
  const frameAt = (ms: number): number => {
    renderer.render(ruleset, 1000 + ms)
    return shownExplosions()[0]!.frame
  }
  assert.equal(frameAt(40), 0)
  assert.equal(frameAt(60), 1)
  assert.equal(frameAt(120), 2)
  assert.equal(frameAt(190), 2, '不循环：停在最后一帧')
})

test('打击光：Miss 不出打击光', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'lightingN.png': fakePng(60, 40) }, '[Mania]\nKeys: 4\n', { objects: TAP_COL0_AT_1000 })
  ruleset.advance(1500)
  renderer.render(ruleset, 1500)
  assert.equal(shownExplosions().length, 0)
  renderer.render(ruleset, 1550)
  assert.equal(shownExplosions().length, 0)
})

test('打击光：长条头与尾各出一次，长条本身与身体的判定不出', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'lightingN.png': fakePng(60, 40) }, '[Mania]\nKeys: 4\n', { objects: HOLD_COL1_1400_TO_1800 })
  pressAt(ruleset, 1, 1400)
  renderer.render(ruleset, 1440)
  let shown = shownExplosions()
  assert.equal(shown.length, 1, '头命中')
  assert.equal(shown[0]!.column, 1)
  releaseAt(ruleset, 1, 1800)
  renderer.render(ruleset, 1840)
  shown = shownExplosions()
  assert.equal(shown.length, 1, '头的光已满 200 ms 移除，只剩尾')
  assert.ok(close(shown[0]!.alpha, 0.5, 1e-9), `尾命中后 40 ms 的 alpha=${shown[0]!.alpha}`)
})

test('打击光：同一时刻两列命中画两个，各在自己的列中心', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'lightingN.png': fakePng(60, 40) }, '[Mania]\nKeys: 4\n', { objects: `${TAP_COL0_AT_1000}\n${TAP_COL2_AT_1000}` })
  pressAt(ruleset, 0, 1000)
  pressAt(ruleset, 2, 1000)
  renderer.render(ruleset, 1040)
  const shown = shownExplosions()
  assert.equal(shown.length, 2)
  assert.deepEqual(shown.map((e) => e.column).sort(), [0, 2])
  assert.ok(close(shown.find((e) => e.column === 2)!.x, px(536), 1e-6))
})

test('打击光：命中之前（回放倒退到命中前）不画', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'lightingN.png': fakePng(60, 40) }, '[Mania]\nKeys: 4\n', { objects: TAP_COL0_AT_1000 })
  pressAt(ruleset, 0, 1000)
  renderer.render(ruleset, 1040)
  assert.equal(shownExplosions().length, 1)
  renderer.render(ruleset, 900)
  assert.equal(shownExplosions().length, 0)
})

test('打击光：缺图画自绘替身（已知偏离），时序与加色相同；替身显示 128 逻辑单位见方', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, {}, '[Mania]\nKeys: 4\n', { objects: TAP_COL0_AT_1000 })
  pressAt(ruleset, 0, 1000)
  renderer.render(ruleset, 1040)
  const e = shownExplosions()[0]!
  assert.equal(e.placeholder, true)
  assert.equal(e.additive, true)
  assert.ok(close(e.width, 128 * GS, 1e-6), `宽=${e.width}`)
  assert.ok(close(e.alpha, 0.5, 1e-9))
})

// ---- 长条光 ----
// 官方 `LegacyBodyPiece.cs:51-138`：每个长条一张 `LightingL`（缺省 `lightingL`，`HoldNoteLightImage`）：加色混合、循环动画（帧长 max(1000/60, 170/帧数)，每次开始按住回到第 0 帧），
// 加在 `Column.TopLevelContainer` 里，中心在判定线上（上行同样），缩放同打击光（`HoldNoteLightScale`：Version < 2.5 为 1，否则 `LightingLWidth` 或列宽除以 48）。
// 按住：透明度 80 ms 线性升到 1（从当时的值起）；松开：120 ms 线性降到 0 后移除。淡出中再按住：从当时的值淡入、清掉移除。
// 手算：长条在列 1（中心 488）1400 到 1800，1400 按下、1800 松开；图 50×30（@1x），缩放 1。每个用例都在按下 / 松开的那一帧先画一次（渲染器按帧读按住的边沿）。

test('长条光：按住时中心在判定线上、加色混合、尺寸 = 图的显示尺寸 × 缩放；80 ms 淡入到 1，按住期间保持 1', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'lightingL.png': fakePng(50, 30) }, '[Mania]\nKeys: 4\n', { objects: HOLD_COL1_1400_TO_1800 })
  pressAt(ruleset, 1, 1400)
  renderer.render(ruleset, 1400)
  assert.equal(readStage().holdLights.filter((l) => l.visible).length, 0, '按下那一刻 alpha 为 0')
  renderer.render(ruleset, 1440)
  const lights = readStage().holdLights.filter((l) => l.visible)
  assert.equal(lights.length, 1)
  const l = lights[0]!
  assert.equal(l.column, 1)
  assert.ok(close(l.x, px(488), 1e-6), `x=${l.x}`)
  assert.ok(close(l.y, py(643.2), 1e-6), `y=${l.y}`)
  assert.ok(close(l.width, 50 * GS, 1e-6), `宽=${l.width}`)
  assert.ok(close(l.height, 30 * GS, 1e-6), `高=${l.height}`)
  assert.equal(l.additive, true)
  assert.equal(l.placeholder, false)
  assert.ok(close(l.alpha, 0.5, 1e-9), `alpha=${l.alpha}`)
  renderer.render(ruleset, 1480)
  assert.ok(close(readStage().holdLights.find((x) => x.visible)!.alpha, 1, 1e-9))
  renderer.render(ruleset, 1700)
  assert.ok(close(readStage().holdLights.find((x) => x.visible)!.alpha, 1, 1e-9), '按住期间保持满亮')
})

test('长条光：长条之前没有；松开后 120 ms 线性淡出，淡完移除', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'lightingL.png': fakePng(50, 30) }, '[Mania]\nKeys: 4\n', { objects: HOLD_COL1_1400_TO_1800 })
  renderer.render(ruleset, 1300)
  assert.equal(readStage().holdLights.filter((l) => l.visible).length, 0)
  pressAt(ruleset, 1, 1400)
  renderer.render(ruleset, 1400)
  renderer.render(ruleset, 1790)
  releaseAt(ruleset, 1, 1800)
  const alphaAt = (time: number): number | null => {
    renderer.render(ruleset, time)
    const shown = readStage().holdLights.filter((l) => l.visible)
    return shown.length === 0 ? null : shown[0]!.alpha
  }
  assert.ok(close(alphaAt(1800)!, 1, 1e-9))
  assert.ok(close(alphaAt(1860)!, 0.5, 1e-9), '松开 60 ms：1 - 60/120')
  assert.equal(alphaAt(1920), null, '松开 120 ms：淡完')
})

test('长条光：中途松开（早放）从当时的值淡出；淡出中再按住，从当时的值重新淡入', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'lightingL.png': fakePng(50, 30) }, '[Mania]\nKeys: 4\n', { objects: HOLD_COL1_1400_TO_1800 })
  pressAt(ruleset, 1, 1400)
  renderer.render(ruleset, 1400)
  renderer.render(ruleset, 1500)
  releaseAt(ruleset, 1, 1500)
  const alphaAt = (time: number): number => {
    renderer.render(ruleset, time)
    return readStage().holdLights.find((l) => l.visible)!.alpha
  }
  assert.ok(close(alphaAt(1500), 1, 1e-9))
  assert.ok(close(alphaAt(1530), 0.75, 1e-9), '松开 30 ms：1 - 30/120')
  pressAt(ruleset, 1, 1530)
  assert.ok(close(alphaAt(1530), 0.75, 1e-9), '再按住那一刻仍是 0.75')
  assert.ok(close(alphaAt(1570), 0.875, 1e-9), '从 0.75 起 80 ms 升到 1：40 ms 后 0.75 + 0.25 × 0.5')
  assert.ok(close(alphaAt(1620), 1, 1e-9))
})

test('长条光：向上滚动时中心仍在判定线上（124.8），图不翻转', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'lightingL.png': fakePng(50, 30) }, '[Mania]\nKeys: 4\n', { objects: HOLD_COL1_1400_TO_1800 })
  setSetting(SETTINGS_SCHEMA.maniaScrollDirection, 'up')
  pressAt(ruleset, 1, 1400)
  renderer.render(ruleset, 1400)
  renderer.render(ruleset, 1500)
  const l = readStage().holdLights.find((x) => x.visible)!
  assert.ok(close(l.y, py(124.8), 1e-6), `y=${l.y}`)
  assert.equal(l.scaleSign, 1)
})

test('长条光：缩放——该列的 LightingLWidth 非 0 时取它 / 48（逐列数组，写 60,60,60,60）', async (t) => {
  const wide = await setupSkin(t, { 'lightingL.png': fakePng(50, 30) }, '[Mania]\nKeys: 4\nLightingLWidth: 60,60,60,60\n', { objects: HOLD_COL1_1400_TO_1800 })
  pressAt(wide.ruleset, 1, 1400)
  wide.renderer.render(wide.ruleset, 1400)
  wide.renderer.render(wide.ruleset, 1500)
  const l = readStage().holdLights.find((x) => x.visible)!
  // 60 × 1.6 = 96，96 / 48 = 2。
  assert.ok(close(l.width, 100 * GS, 1e-6), `宽=${l.width}`)
  assert.ok(close(l.height, 60 * GS, 1e-6), `高=${l.height}`)
})

test('长条光：Version 低于 2.5 时缩放恒为 1，即使写了宽度', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { 'lightingL.png': fakePng(50, 30) }, '[Mania]\nKeys: 4\nLightingLWidth: 60,60,60,60\n', { objects: HOLD_COL1_1400_TO_1800, version: '2.4' })
  pressAt(ruleset, 1, 1400)
  renderer.render(ruleset, 1400)
  renderer.render(ruleset, 1500)
  assert.ok(close(readStage().holdLights.find((x) => x.visible)!.width, 50 * GS, 1e-6))
})

test('长条光：多帧时帧长 max(1000/60, 170/帧数)，每次开始按住回到第 0 帧，循环', async (t) => {
  const { renderer, ruleset } = await setupSkin(
    t,
    { 'lightingL-0.png': fakePng(50, 30), 'lightingL-1.png': fakePng(50, 30), 'lightingL-2.png': fakePng(50, 30) },
    '[Mania]\nKeys: 4\n',
    { objects: HOLD_COL1_1400_TO_1800 },
  )
  pressAt(ruleset, 1, 1400)
  renderer.render(ruleset, 1400)
  const frameAt = (ms: number): number => {
    renderer.render(ruleset, 1400 + ms)
    return readStage().holdLights.find((l) => l.visible)!.frame
  }
  // 3 帧：帧长 56.67 ms，一圈 170 ms。
  assert.equal(frameAt(40), 0)
  assert.equal(frameAt(60), 1)
  assert.equal(frameAt(120), 2)
  assert.equal(frameAt(180), 0, '绕回第 0 帧')
})

test('长条光：缺图画自绘替身（已知偏离），时序与加色相同；替身显示 96 逻辑单位见方', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, {}, '[Mania]\nKeys: 4\n', { objects: HOLD_COL1_1400_TO_1800 })
  pressAt(ruleset, 1, 1400)
  renderer.render(ruleset, 1400)
  renderer.render(ruleset, 1480)
  const l = readStage().holdLights.find((x) => x.visible)!
  assert.equal(l.placeholder, true)
  assert.equal(l.additive, true)
  assert.ok(close(l.width, 96 * GS, 1e-6), `宽=${l.width}`)
  assert.ok(close(l.alpha, 1, 1e-9))
})

// ---- 双舞台 ----
// 12 列 = 两个舞台各 6 列（官方 `ManiaBeatmapConverter.cs:67-72`：列数超过 MAX_STAGE_KEYS（10）时对半拆）。每个舞台各有自己的舞台边、判定线、舞台前景，键位区与打击光按全局列号落在各自的舞台里。
// 版式照官方（48i）：内容框填满画布，960×540 时 scale = min(960/1024, 540/768) = 0.703125，框宽 960 / 0.703125 = 4096/3 ≈ 1365.333、不留边（`DrawSizePreservingFillContainer.cs:44-70`）；
// 舞台装在两个等宽格子里各自居中（`ManiaPlayfield.cs:63-80` 的 GridContainer、`Stage.cs:70-73` 的 Anchor/Origin Centre），舞台之间没有固定间距。
// 手算：皮肤写死 6 列各宽 48，每个舞台宽 288；舞台 0 中心 4096/3 × 1/4 = 1024/3 ≈ 341.333，舞台 1 中心 4096/3 × 3/4 = 1024，
// 所以舞台 0 是 1024/3 − 144 .. 1024/3 + 144 ≈ 197.333..485.333，舞台 1 是 880..1168（内容框逻辑单位）。中心折成像素正好是画布宽的 1/4、3/4：240、720。
// 内容框不留边，所以这里换算像素用 fx（x × GS），不用单舞台测试的 px（px 的 OX = 120 是 1024 宽居中框的左缘，单舞台居中时与填满的框给出同一个像素）。
const DUAL_INI = '[Mania]\nKeys: 6\nColumnWidth: 48,48,48,48,48,48\n'
/** 12K 里 x=405 落在列 9（舞台 1 的第四列，局部下标 3）。 */
const DUAL_TAP_COL9_AT_1000 = '405,192,1000,1,0,0:0:0:0:'
const fx = (frameX: number): number => frameX * GS
const DUAL_S0_LEFT = 1024 / 3 - 144
const DUAL_S0_RIGHT = 1024 / 3 + 144
const DUAL_S1_LEFT = 880
const DUAL_S1_RIGHT = 1168

test('双舞台：舞台边、判定线 hint 与线、舞台前景各画两份，各自落在自己的舞台上', async (t) => {
  const { renderer, ruleset } = await setupSkin(
    t,
    { 'mania-stage-left.png': fakePng(20, 100), 'mania-stage-right.png': fakePng(30, 200), 'mania-stage-hint.png': fakePng(100, 20), 'mania-stage-bottom.png': fakePng(60, 40) },
    DUAL_INI,
    { circleSize: 12 },
  )
  renderer.render(ruleset, 1000)
  const stage = readStage()
  const edge = (s: number, side: 'left' | 'right') => stage.edges.find((e) => e.stage === s && e.side === side)!
  // 舞台 0：左图 x = 左缘 + 0.05 − 20，右图 x = 右缘 − 0.05；舞台 1 同理。
  assert.ok(close(edge(0, 'left').x, fx(DUAL_S0_LEFT + 0.05 - 20), 1e-6), `舞台 0 左图 x=${edge(0, 'left').x}`)
  assert.ok(close(edge(0, 'right').x, fx(DUAL_S0_RIGHT - 0.05), 1e-6), `舞台 0 右图 x=${edge(0, 'right').x}`)
  assert.ok(close(edge(1, 'left').x, fx(DUAL_S1_LEFT + 0.05 - 20), 1e-6), `舞台 1 左图 x=${edge(1, 'left').x}`)
  assert.ok(close(edge(1, 'right').x, fx(DUAL_S1_RIGHT - 0.05), 1e-6), `舞台 1 右图 x=${edge(1, 'right').x}`)
  for (const e of stage.edges) assert.equal(e.visible, true, `舞台 ${e.stage} ${e.side} 应当可见`)
  // hint 图中心是舞台中心，折成像素是画布宽的 1/4、3/4（240、720）；宽都是 288；线的左缘是舞台左缘。
  for (const [s, centrePx, left] of [[0, 240, DUAL_S0_LEFT], [1, 720, DUAL_S1_LEFT]] as const) {
    const target = stage.hitTarget.find((h) => h.stage === s)!
    assert.equal(target.hint.visible, true, `舞台 ${s} hint`)
    assert.ok(close(target.hint.x, centrePx, 1e-6), `舞台 ${s} hint 中心 x=${target.hint.x}`)
    assert.ok(close(target.hint.width, 288 * GS, 1e-6), `舞台 ${s} hint 宽=${target.hint.width}`)
    assert.ok(close(target.line.x, fx(left), 1e-6), `舞台 ${s} 线左缘 x=${target.line.x}`)
    assert.ok(close(target.line.width, 288 * GS, 1e-6), `舞台 ${s} 线宽=${target.line.width}`)
  }
  // 舞台前景水平居中于各自的舞台。
  assert.ok(close(stage.foreground.find((f) => f.stage === 0)!.x, 240, 1e-6), '舞台 0 前景居中')
  assert.ok(close(stage.foreground.find((f) => f.stage === 1)!.x, 720, 1e-6), '舞台 1 前景居中')
  assert.equal(stage.foreground.find((f) => f.stage === 1)!.visible, true)
})

test('双舞台：键位区 12 条各在自己的列上；舞台 1 的列 9 命中后打击光中心在这一列的中心', async (t) => {
  const { renderer, ruleset } = await setupSkin(t, { ...KEY_FILES, 'lightingN.png': fakePng(60, 40) }, DUAL_INI, { circleSize: 12, objects: DUAL_TAP_COL9_AT_1000 })
  renderer.render(ruleset, 1000)
  const strips = readKeyArea().strips
  assert.equal(strips.length, 12)
  // 列 c 的中心：舞台 0 是 左缘 + 48c + 24，舞台 1 是 880 + 48(c − 6) + 24。
  const centreOf = (c: number): number => (c < 6 ? DUAL_S0_LEFT + 48 * c + 24 : DUAL_S1_LEFT + 48 * (c - 6) + 24)
  for (let c = 0; c < 12; c++) {
    const strip = strips.find((k) => k.column === c)!
    assert.ok(close(strip.x, fx(centreOf(c)), 1e-6), `列 ${c} 键图中心 x=${strip.x}，应为 ${fx(centreOf(c))}`)
    assert.ok(close(strip.y, py(768), 1e-6), `列 ${c} 键图贴舞台底`)
  }
  pressAt(ruleset, 9, 1000)
  renderer.render(ruleset, 1040)
  const shown = shownExplosions()
  assert.equal(shown.length, 1)
  assert.equal(shown[0]!.column, 9)
  assert.ok(close(shown[0]!.x, fx(1048), 1e-6), `列 9 打击光中心 x=${shown[0]!.x}（舞台 1 局部下标 3：880 + 3 × 48 + 24 = 1048）`)
  assert.ok(close(shown[0]!.y, py(643.2), 1e-6), `打击光中心在判定线上 y=${shown[0]!.y}`)
})

// ---- 长条出问题之后变暗（81） ----
// 官方 `LegacyBodyPiece.cs:173-179`、`LegacyHoldNoteHeadPiece.cs:31-44`、`LegacyHoldNoteTailPiece.cs:32-45`：三件各自在 `MissingStartTime`（头漏 / 身体断 / 尾漏里最先的判定时刻，
// `DrawableHoldNote.cs:222-230`）起，`FadeColour(Colour4.DarkGray, 60)`——60 ms 线性，从件原有的着色渐变到 DarkGray（169,169,169），乘在原有 tint 上（头、尾带节拍色，身体白）。
// 只在导入旧版皮肤贴图的路径；内置外观官方没有这一支。期望值手算：DarkGray 系数 169/255；起点 + 30 ms 为 1 + (169/255 − 1) × 0.5。
// 夹具：第 2 列（x=192）一条 1400 → 1800 的长条；OD 5：头 Miss 被动判在 1537（头 Meh 窗 136.5），尾被动判在 2005。

const DIM_FULL = 169 / 255
const dimAt = (elapsedMs: number): number => 1 + (DIM_FULL - 1) * Math.min(1, Math.max(0, elapsedMs / 60))
const channels = (rgb: number): [number, number, number] => [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255]

const HOLD_SKIN_FILES = Object.fromEntries(
  ['mania-note1', 'mania-note2', 'mania-note1H', 'mania-note1T', 'mania-note1L', 'mania-note2H', 'mania-note2T', 'mania-note2L'].map((n) => [`${n}.png`, fakePng(48, 20)]),
)

function readHolds(): ManiaScrollReading['holds'] {
  const fn = (globalThis as unknown as { window?: { __owManiaScroll?: () => ManiaScrollReading } }).window?.__owManiaScroll
  assert.ok(fn, '渲染器应当已经把 __owManiaScroll 装到 window 上')
  return fn().holds
}

type HoldTints = { head: number; body: number; tail: number }

/** 推进到 `now` 再画这一帧，返回长条 0 的三件着色。 */
function holdTints(rig: Rig, now: number): HoldTints {
  rig.ruleset.advance(now)
  rig.renderer.render(rig.ruleset, now)
  const h = readHolds().find((x) => x.index === 0)
  assert.ok(h, `t=${now} 长条应在场`)
  return { head: h.headBodyTint, body: h.bodyTint, tail: h.tailBodyTint }
}

/** 断言 `actual` 是 `base` 每通道乘 `factor` 四舍五入的结果（容 1 个色阶：渲染器与这里各自取整的顺序不同时的差）。 */
function assertScaled(actual: number, base: number, factor: number, label: string): void {
  const a = channels(actual)
  const b = channels(base)
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(a[i]! - Math.round(b[i]! * factor)) <= 1, `${label}：通道 ${i} 得 ${a[i]}，想要 ${Math.round(b[i]! * factor)}（base ${b[i]} × ${factor}）`)
}

function assertAllScaled(c: HoldTints, base: HoldTints, factor: number, label: string): void {
  assertScaled(c.head, base.head, factor, `${label} 头`)
  assertScaled(c.body, base.body, factor, `${label} 身`)
  assertScaled(c.tail, base.tail, factor, `${label} 尾`)
}

async function holdDimRig(t: TestContext, files: Record<string, Uint8Array> = HOLD_SKIN_FILES): Promise<{ rig: Rig; base: HoldTints }> {
  const rig = await setupSkin(t, files, '[Mania]\nKeys: 4\n', { objects: HOLD_COL1_1400_TO_1800 })
  const base = holdTints(rig, 1300)
  assert.equal(base.body, 0xffffff, '夹具前提：身体白')
  return { rig, base }
}

test('长条变暗：头漏——判头 Miss 的那一帧（1537）起点，之后 60 ms 内三件线性降到 169/255，再恒定；起点之前系数 1', async (t) => {
  const { rig, base } = await holdDimRig(t)
  for (const now of [1400, 1536]) assert.deepEqual(holdTints(rig, now), base, `t=${now} 头判之前不变`)
  for (const [now, elapsed] of [[1537, 0], [1552, 15], [1567, 30], [1582, 45], [1597, 60], [1700, 163]] as const) {
    assertAllScaled(holdTints(rig, now), base, dimAt(elapsed), `t=${now}`)
  }
})

test('长条变暗：提前松手——松手那一刻（1500）为起点；之后尾被动判 Miss（2005）不改起点', async (t) => {
  const { rig, base } = await holdDimRig(t)
  pressAt(rig.ruleset, 1, 1400)
  holdTints(rig, 1400)
  assert.deepEqual(holdTints(rig, 1490), base, '按住中不变')
  releaseAt(rig.ruleset, 1, 1500)
  for (const [now, elapsed] of [[1500, 0], [1515, 15], [1530, 30], [1560, 60], [1800, 300]] as const) {
    assertAllScaled(holdTints(rig, now), base, dimAt(elapsed), `t=${now}`)
  }
  assertScaled(holdTints(rig, 2005).body, base.body, DIM_FULL, 't=2005 尾判之后身体仍是满暗，不重新起算')
})

test('长条变暗：尾漏（按住不放到尾过期）——起点是身体断的时刻 = 尾时刻 1800，判 Miss 的帧（2005）已经暗到底', async (t) => {
  const { rig, base } = await holdDimRig(t)
  pressAt(rig.ruleset, 1, 1400)
  assert.deepEqual(holdTints(rig, 1790), base, '按住中不变')
  assert.deepEqual(holdTints(rig, 2004), base, '尾判之前不变')
  assertAllScaled(holdTints(rig, 2005), base, DIM_FULL, 't=2005')
})

test('长条变暗：全程命中的长条永远不变暗', async (t) => {
  const { rig, base } = await holdDimRig(t)
  pressAt(rig.ruleset, 1, 1400)
  for (const now of [1400, 1500, 1700, 1799]) assert.deepEqual(holdTints(rig, now), base, `t=${now}`)
})

test('长条变暗：seek 到出问题之前恢复原色', async (t) => {
  const { rig, base } = await holdDimRig(t)
  pressAt(rig.ruleset, 1, 1400)
  releaseAt(rig.ruleset, 1, 1500)
  assertScaled(holdTints(rig, 1600).body, base.body, DIM_FULL, '1600 已暗')
  rig.ruleset.seekTo(1450)
  rig.renderer.render(rig.ruleset, 1450)
  const back = readHolds().find((h) => h.index === 0)!
  assert.equal(back.bodyTint, 0xffffff, '倒回松手之前：恢复原色')
  assert.equal(back.headBodyTint, base.head)
})

test('长条变暗：导入皮肤缺长条身体图时，身体画自绘替身，不变暗（只对导入贴图的件）', async (t) => {
  const files = Object.fromEntries(['mania-note1', 'mania-note2', 'mania-note1H', 'mania-note2H', 'mania-note1T', 'mania-note2T'].map((n) => [`${n}.png`, fakePng(48, 20)]))
  const { rig, base } = await holdDimRig(t, files)
  const c = holdTints(rig, 1700)
  assert.equal(c.body, base.body, '身体用替身：不变暗')
  assertScaled(c.head, base.head, DIM_FULL, '头图是导入的：变暗')
})
