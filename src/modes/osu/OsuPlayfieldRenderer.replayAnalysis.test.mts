// 25d：osu! 回放分析叠层经真实 `OsuPlayfieldRenderer` 在 Node 里渲染（不读像素，断言读 Pixi 场景图与叠层自己的画单，经钩子 `__owOsuReplayAnalysis`）。桩同 `OsuPlayfieldRenderer.cursor.test.mts`。
// 期望值全是手算的字面数字；画布像素的换算用 `createOsuPlayfieldTransform`（全仓唯一的换算点）。存活窗口的出处：`AnalysisFrameEntry.cs:17-18`、framework `LifetimeEntryManager.cs:361-367`
// （`LifetimeStart ≤ 现在 < LifetimeEnd`）；装配与隐藏光标：`DrawableOsuRuleset.cs:43-57`；层次：叠层代理在 `Overlays` 里、深度负无穷（`:49`），所以在 FL 之上。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { ModeRenderer } from '../../engine/ModeRenderer.ts'
import { createOsuPlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { buildVisibilityConfig } from '../../mods/visibility.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { fakeDocument, installBrowserStubs } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { OsuFeedbackStatsSnapshot } from './osuFeedbackStats.ts'
import type { OsuCursorReading } from './osuCursorLayer.ts'
import type { OsuReplayAnalysisReading } from './replayAnalysisLayer.ts'

const WIDTH = 1280
const HEIGHT = 720
const K = createOsuPlayfieldTransform(WIDTH, HEIGHT)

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
50,50,60000,5,0,0:0:0:0:
`

/** 手写的回放帧（osu! 像素）。按住：1000–1300 左键；1500–1700 右键。 */
const FRAMES = [
  { timeMs: 1000, action: { kind: 'down', x: 100, y: 100, timeMs: 1000, action: 'primary' } },
  { timeMs: 1100, action: { kind: 'move', x: 110, y: 100, timeMs: 1100 } },
  { timeMs: 1200, action: { kind: 'move', x: 120, y: 100, timeMs: 1200 } },
  { timeMs: 1300, action: { kind: 'up', x: 120, y: 100, timeMs: 1300 } },
  { timeMs: 1500, action: { kind: 'down', x: 300, y: 200, timeMs: 1500, action: 'secondary' } },
  { timeMs: 1600, action: { kind: 'move', x: 310, y: 210, timeMs: 1600 } },
  { timeMs: 1700, action: { kind: 'up', x: 310, y: 210, timeMs: 1700 } },
]

interface Rig {
  readonly stage: Container
  readonly renderer: OsuPlayfieldRenderer
  readonly ruleset: OsuRuleset
  /** 幂等：测试里要自己销毁时用它，收尾的 `t.after` 不会再销毁一次。 */
  dispose(): void
}

async function setup(t: TestContext, options?: { flashlight?: boolean }): Promise<Rig> {
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
  installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const stage = new Container()
  const visibility = options?.flashlight ? buildVisibilityConfig('osu', ['FL']) : undefined
  const renderer = await OsuPlayfieldRenderer.create(stage, WIDTH, HEIGHT, visibility ? { visibility } : undefined)
  let disposed = false
  const dispose = (): void => {
    if (disposed) return
    disposed = true
    renderer.dispose()
  }
  t.after(dispose)
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP, { onWarning: () => {} }))
  return { stage, renderer, ruleset, dispose }
}

type Hooks = {
  __owOsuReplayAnalysis?: () => OsuReplayAnalysisReading
  __owOsuCursorLayer?: () => OsuCursorReading
  __owOsuFeedbackStats?: () => OsuFeedbackStatsSnapshot
}
const hooks = (): Hooks => (globalThis as unknown as { window: Hooks }).window

function analysis(): OsuReplayAnalysisReading {
  const read = hooks().__owOsuReplayAnalysis
  assert.ok(read, '叠层挂上之后应当把 __owOsuReplayAnalysis 装到 window 上')
  return read()
}

function assertClose(actual: number, expected: number, label: string, tolerance = 1e-6): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tolerance}）`)
}

function enable(...keys: Array<'clicks' | 'frames' | 'path' | 'hide'>): void {
  if (keys.includes('clicks')) setSetting(SETTINGS_SCHEMA.replayClickMarkersEnabled, true)
  if (keys.includes('frames')) setSetting(SETTINGS_SCHEMA.replayFrameMarkersEnabled, true)
  if (keys.includes('path')) setSetting(SETTINGS_SCHEMA.replayCursorPathEnabled, true)
  if (keys.includes('hide')) setSetting(SETTINGS_SCHEMA.replayCursorHideEnabled, true)
}

test('实况：没有挂回放时，叠层的节点、钩子都不存在——开关全开也一样（故事 275 原文：实况游玩时完全不存在这个组件）', async (t) => {
  const { stage, renderer, ruleset } = await setup(t)
  const graphicsBefore = hooks().__owOsuFeedbackStats!().created.Graphics
  enable('clicks', 'frames', 'path', 'hide')
  renderer.render(ruleset, 1200)
  assert.equal(stage.children.some((c) => c.label === 'osu-replay-analysis'), false, '舞台里没有叠层容器')
  assert.equal(hooks().__owOsuReplayAnalysis, undefined, '没有钩子')
  assert.equal(hooks().__owOsuFeedbackStats!().created.Graphics, graphicsBefore, '没有新建任何 Graphics')
  assert.equal(hooks().__owOsuCursorLayer!().cursor.rootAlpha, 1, '「隐藏游玩光标」只对回放生效：实况里存着开关也不隐藏')
})

test('观看：挂上之后叠层是舞台最后一个子节点，在光标层与 FL 之上（DrawableOsuRuleset.cs:49 代理深度负无穷）', async (t) => {
  const { stage, renderer } = await setup(t, { flashlight: true })
  ;(renderer as ModeRenderer).setReplayAnalysis?.(FRAMES)
  const labels = stage.children.map((c) => c.label)
  assert.equal(labels[labels.length - 1], 'osu-replay-analysis')
  assert.equal(labels[labels.length - 2], 'flashlight')
  assert.ok(labels.indexOf('osu-cursor') < labels.indexOf('flashlight'))
})

test('默认全关（故事 275）：挂上之后四层都不显示，整份回放也不折叠', async (t) => {
  const { renderer, ruleset } = await setup(t)
  renderer.setReplayAnalysis(FRAMES)
  renderer.render(ruleset, 1600)
  const r = analysis()
  assert.equal(r.trackBuilt, false, '没有任何开关开着：不折叠整份回放（ReplayAnalysisOverlay.cs:67-68）')
  assert.equal(r.clicks.visible, false)
  assert.equal(r.frames.visible, false)
  assert.equal(r.path.visible, false)
  assert.equal(r.clicks.markers.length + r.frames.markers.length + r.path.vertices.length, 0)
  assert.equal(r.paints.clicks + r.paints.frames + r.paints.path, 0, '一笔都没画')
})

test('点击标记：位置是那一帧的光标坐标，左右键可区分；活到点击时刻 + 显示长度（半开）', async (t) => {
  const { renderer, ruleset } = await setup(t)
  renderer.setReplayAnalysis(FRAMES)
  enable('clicks')

  renderer.render(ruleset, 999)
  assert.equal(analysis().clicks.markers.length, 0, '第一次点击之前没有标记')

  renderer.render(ruleset, 1200)
  let r = analysis()
  assert.equal(r.clicks.visible, true)
  assert.equal(r.frames.visible, false, '只开了点击标记：逐帧与路径不显示')
  assert.equal(r.clicks.markers.length, 1)
  const left = K.toCanvas(100, 100)
  assertClose(r.clicks.markers[0]!.x, left.x, '左键点击的 x（第 1000 ms 那一帧 (100, 100)）')
  assertClose(r.clicks.markers[0]!.y, left.y, '左键点击的 y')
  assert.equal(r.clicks.markers[0]!.button, 'left')
  assert.equal(r.clicks.markers[0]!.timeMs, 1000)

  renderer.render(ruleset, 1600)
  r = analysis()
  assert.deepEqual(r.clicks.markers.map((m) => m.button), ['left', 'right'], '1600 ms：左键（1000 + 800 = 1800 才死）与右键并存，按出现先后')
  const right = K.toCanvas(300, 200)
  assertClose(r.clicks.markers[1]!.x, right.x, '右键点击的 x（第 1500 ms 那一帧 (300, 200)）')
  assertClose(r.clicks.markers[1]!.y, right.y, '右键点击的 y')

  renderer.render(ruleset, 1799)
  assert.equal(analysis().clicks.markers.length, 2, '1799：左键点击还差 1 ms 才死')
  renderer.render(ruleset, 1800)
  r = analysis()
  assert.deepEqual(r.clicks.markers.map((m) => m.button), ['right'], '1800：左键点击正好到点（现在 < LifetimeEnd 不再成立）')
})

test('点击标记的尺寸与形状：整体 16 osu 像素，左键只画左半环、右键只画右半环（ClickMarker.cs:77、:84-85）', async (t) => {
  const { renderer, ruleset } = await setup(t)
  renderer.setReplayAnalysis(FRAMES)
  enable('clicks')
  renderer.render(ruleset, 1600)
  const [left, right] = analysis().clicks.markers
  assert.equal(left!.halves, 'left')
  assert.equal(right!.halves, 'right')
  assertClose(left!.diameterPx, 16 * K.scale, '标记整体直径')
})

test('逐帧标记：每一帧一个，在那一帧的坐标；按住的帧带按住的键', async (t) => {
  const { renderer, ruleset } = await setup(t)
  renderer.setReplayAnalysis(FRAMES)
  enable('frames')
  renderer.render(ruleset, 1200)
  let r = analysis()
  assert.equal(r.frames.visible, true)
  assert.equal(r.clicks.visible, false)
  // 现在 1200、长度 800：1000、1100、1200 三帧；都是左键按着。
  assert.deepEqual(r.frames.markers.map((m) => m.timeMs), [1000, 1100, 1200])
  assert.deepEqual(r.frames.markers.map((m) => [m.left, m.right]), [[true, false], [true, false], [true, false]])
  const second = K.toCanvas(110, 100)
  assertClose(r.frames.markers[1]!.x, second.x, '第二帧 x')
  assertClose(r.frames.markers[1]!.y, second.y, '第二帧 y')

  renderer.render(ruleset, 1600)
  r = analysis()
  // 1600：(800, 1600] 里有 1000、1100、1200、1300、1500、1600；1300 松开（全松），1500 起右键。
  assert.deepEqual(r.frames.markers.map((m) => m.timeMs), [1000, 1100, 1200, 1300, 1500, 1600])
  assert.deepEqual(r.frames.markers.map((m) => [m.left, m.right]), [[true, false], [true, false], [true, false], [false, false], [false, true], [false, true]])
})

test('光标轨迹：折线顶点是存活帧的坐标，线宽 2 osu 像素（PathRadius 1）；只有一个顶点时不画线', async (t) => {
  const { renderer, ruleset } = await setup(t)
  renderer.setReplayAnalysis(FRAMES)
  enable('path')
  renderer.render(ruleset, 1000)
  let r = analysis()
  assert.equal(r.path.visible, true)
  assert.equal(r.path.vertices.length, 1)
  assert.equal(r.path.segments, 0, '一个顶点没有线段（framework Path.DrawNode.cs:53）')

  renderer.render(ruleset, 1200)
  r = analysis()
  assert.equal(r.path.segments, 2)
  const expected = [K.toCanvas(100, 100), K.toCanvas(110, 100), K.toCanvas(120, 100)]
  assert.equal(r.path.vertices.length, 3)
  r.path.vertices.forEach((v, i) => {
    assertClose(v.x, expected[i]!.x, `顶点 ${i} x`)
    assertClose(v.y, expected[i]!.y, `顶点 ${i} y`)
  })
  assertClose(r.path.lineWidthPx, 2 * K.scale, '线宽 = 2 × PathRadius × 画布缩放')
  assert.deepEqual(r.path.vertices.map((v) => v.timeMs), [1000, 1100, 1200])
})

test('图元的包围盒就是画单围出的范围：没有从原点拉出来的杂线（左右半环都查）；轨迹的路径网格盖得住折线，且不超出线宽的对角线', async (t) => {
  const { renderer, ruleset } = await setup(t)
  // 现在 1600、长度 800：1000–1600 共六帧都活着，左键点击（100, 100）与右键点击（300, 200）并存，所以左右两种半环都画了。
  renderer.setReplayAnalysis(FRAMES)
  enable('clicks', 'frames', 'path')
  renderer.render(ruleset, 1600)
  const r = analysis()
  const first = K.toCanvas(100, 100) // 第 1000 ms 那一帧，也是左键点击
  const rightClick = K.toCanvas(300, 200)
  const lastFrame = K.toCanvas(310, 210) // 第 1600 ms 那一帧
  const near = (b: { minX: number; minY: number; maxX: number; maxY: number } | null, expected: [number, number, number, number], label: string): void => {
    assert.ok(b, `${label}：画过，应有包围盒`)
    assertClose(b.minX, expected[0], `${label} minX`, 0.05)
    assertClose(b.minY, expected[1], `${label} minY`, 0.05)
    assertClose(b.maxX, expected[2], `${label} maxX`, 0.05)
    assertClose(b.maxY, expected[3], `${label} maxY`, 0.05)
  }
  // 点击标记：外圈外沿 8 osu 像素 = 12 画布像素，圈里面的半环、中心点都在它里面。
  near(r.clicks.boundsPx, [first.x - 12, first.y - 12, rightClick.x + 12, rightClick.y + 12], '点击标记')
  // 逐帧标记：按住时圆半径 2 osu 像素 = 3 画布像素（空闲的 1.25 osu 像素更小，不改外沿）。
  near(r.frames.boundsPx, [first.x - 3, first.y - 3, lastFrame.x + 3, lastFrame.y + 3], '逐帧标记')
  // 路径（185：官方 SmoothPath 的路径网格，每段是一个比线宽多出半径的四边形，所以斜线段的外沿比 Graphics 描边的紧包围盒大一点）：线宽 3、半宽 1.5；
  // 网格盖得住描边的紧包围盒，每边多出的不超过半宽的对角线 1.5 × √2。
  const pb = r.path.boundsPx
  assert.ok(pb, '光标轨迹：画过，应有包围盒')
  const slack = 1.5 * Math.SQRT2 + 0.05
  const want = [first.x - 1.5, first.y - 1.5, lastFrame.x + 1.5, lastFrame.y + 1.5]
  assert.ok(pb.minX <= want[0]! + 0.05 && pb.minX >= want[0]! - slack, `光标轨迹 minX ${pb.minX}，应在 ${want[0]! - slack} ～ ${want[0]}`)
  assert.ok(pb.minY <= want[1]! + 0.05 && pb.minY >= want[1]! - slack, `光标轨迹 minY ${pb.minY}`)
  assert.ok(pb.maxX >= want[2]! - 0.05 && pb.maxX <= want[2]! + slack, `光标轨迹 maxX ${pb.maxX}`)
  assert.ok(pb.maxY >= want[3]! - 0.05 && pb.maxY <= want[3]! + slack, `光标轨迹 maxY ${pb.maxY}`)
})

test('显示长度三档：200 / 800 / 2000 决定活着的帧数（同一时刻，现在 = 1700 与 2400）', async (t) => {
  const { renderer, ruleset } = await setup(t)
  renderer.setReplayAnalysis(FRAMES)
  enable('clicks', 'frames', 'path')
  const count = (lengthMs: number, now: number): { frames: number; clicks: number; path: number } => {
    setSetting(SETTINGS_SCHEMA.replayAnalysisDisplayLength, lengthMs)
    renderer.render(ruleset, now)
    const r = analysis()
    return { frames: r.frames.markers.length, clicks: r.clicks.markers.length, path: r.path.vertices.length }
  }
  // 现在 1700：200 → (1500, 1700] 里 1600、1700 两帧，右键点击 1500 + 200 = 1700 不再大于 1700，已死；
  //            800 → (900, 1700] 全部 7 帧，两个点击都活着；2000 → 同样全部。
  assert.deepEqual(count(200, 1700), { frames: 2, clicks: 0, path: 2 })
  assert.deepEqual(count(800, 1700), { frames: 7, clicks: 2, path: 7 })
  assert.deepEqual(count(2000, 1700), { frames: 7, clicks: 2, path: 7 })
  // 现在 2400：800 → (1600, 2400] 只剩 1700 一帧；2000 → (400, 2400] 全部。
  assert.deepEqual(count(800, 2400), { frames: 1, clicks: 0, path: 1 })
  assert.deepEqual(count(2000, 2400), { frames: 7, clicks: 2, path: 7 })
})

test('显示长度存的是不合法的值：取整并夹进 200–2000，不画出整份回放', async (t) => {
  const { renderer, ruleset } = await setup(t)
  renderer.setReplayAnalysis(FRAMES)
  enable('frames')
  setSetting(SETTINGS_SCHEMA.replayAnalysisDisplayLength, 1e9)
  renderer.render(ruleset, 2400)
  assert.equal(analysis().displayLengthMs, 2000)
  assert.equal(analysis().frames.markers.length, 7)
  setSetting(SETTINGS_SCHEMA.replayAnalysisDisplayLength, -5)
  renderer.render(ruleset, 2400)
  assert.equal(analysis().displayLengthMs, 200)
})

test('seek：叠层只读「现在」，往回拖标记随之减少、往前拖随之增加（不记历史）', async (t) => {
  const { renderer, ruleset } = await setup(t)
  renderer.setReplayAnalysis(FRAMES)
  enable('frames')
  renderer.render(ruleset, 1600)
  assert.equal(analysis().frames.markers.length, 6)
  renderer.render(ruleset, 1050)
  assert.deepEqual(analysis().frames.markers.map((m) => m.timeMs), [1000])
  renderer.render(ruleset, 1700)
  assert.equal(analysis().frames.markers.length, 7)
})

test('开关切换：关掉的层不显示也不留画单，再打开立刻按当前时刻重画', async (t) => {
  const { renderer, ruleset } = await setup(t)
  renderer.setReplayAnalysis(FRAMES)
  enable('frames', 'path')
  renderer.render(ruleset, 1200)
  assert.equal(analysis().frames.markers.length, 3)
  setSetting(SETTINGS_SCHEMA.replayFrameMarkersEnabled, false)
  renderer.render(ruleset, 1600)
  let r = analysis()
  assert.equal(r.frames.visible, false)
  assert.equal(r.frames.markers.length, 0)
  assert.equal(r.path.visible, true, '路径开关没动')
  setSetting(SETTINGS_SCHEMA.replayFrameMarkersEnabled, true)
  renderer.render(ruleset, 1600)
  r = analysis()
  assert.equal(r.frames.visible, true)
  assert.equal(r.frames.markers.length, 6, '再打开：按 1600 ms 的窗口画，不是关掉时的 1200')
})

test('暂停（同一时刻、同一设置）不重画；活着的帧集合变了才重画', async (t) => {
  const { renderer, ruleset } = await setup(t)
  renderer.setReplayAnalysis(FRAMES)
  enable('clicks', 'frames', 'path')
  renderer.render(ruleset, 1200)
  const first = analysis().paints
  renderer.render(ruleset, 1200)
  renderer.render(ruleset, 1200)
  assert.deepEqual(analysis().paints, first, '同一时刻重复渲染：三层都没有重画')
  renderer.render(ruleset, 1250)
  assert.deepEqual(analysis().paints, first, '1250：活着的帧没变（1000、1100、1200），不重画')
  renderer.render(ruleset, 1300)
  assert.equal(analysis().paints.frames, first.frames + 1, '1300：多了一帧，逐帧层重画')
  assert.equal(analysis().paints.path, first.path + 1, '路径也重画')
  assert.equal(analysis().paints.clicks, first.clicks, '点击标记没变，不重画')
})

test('隐藏游玩光标：只对回放生效，整个游玩光标容器的不透明度归零；叠层本身不受影响（DrawableOsuRuleset.cs:52-56）', async (t) => {
  const { renderer, ruleset } = await setup(t)
  renderer.setReplayAnalysis(FRAMES)
  enable('path')
  renderer.render(ruleset, 1200)
  assert.equal(hooks().__owOsuCursorLayer!().cursor.rootAlpha, 1)
  enable('hide')
  renderer.render(ruleset, 1200)
  assert.equal(hooks().__owOsuCursorLayer!().cursor.rootAlpha, 0, '光标容器（光标、拖尾、涟漪）整体隐藏')
  assert.equal(analysis().path.visible, true)
  assert.equal(analysis().path.vertices.length, 3, '轨迹还在')
  setSetting(SETTINGS_SCHEMA.replayCursorHideEnabled, false)
  renderer.render(ruleset, 1200)
  assert.equal(hooks().__owOsuCursorLayer!().cursor.rootAlpha, 1, '关掉就回来')
})

test('销毁：叠层容器与钩子一起卸掉', async (t) => {
  const { stage, renderer, dispose } = await setup(t)
  renderer.setReplayAnalysis(FRAMES)
  assert.ok(hooks().__owOsuReplayAnalysis)
  dispose()
  assert.equal(stage.children.some((c) => c.label === 'osu-replay-analysis'), false)
  assert.equal(hooks().__owOsuReplayAnalysis, undefined)
})
