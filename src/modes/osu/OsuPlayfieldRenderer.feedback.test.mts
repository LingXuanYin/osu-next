// 17b S2a：osu 渲染器的摇晃、跟随点、转盘 RPM 读数、计数池化——真实 `OsuPlayfieldRenderer` + 真实 `OsuRuleset`，在 Node 里渲染（不读像素，断言读 Pixi 场景图的真实状态）。
//
// 桩同 `OsuPlayfieldRenderer.failDrop.test.mts`（`installBrowserStubs` + `document.fonts` + `getComputedStyle`）。
// 期望值全是手算的字面数字，式子写在注释里，不 import 被测模块的常数来算期望。画布像素的换算用 `createOsuPlayfieldTransform`（全仓唯一的换算点）。
//
// 出处（`pinned-b11b274d`，只读，逐条 `git show` 核过）：
//   摇晃：`osu.Game/Extensions/DrawableExtensions.cs:19-36`（振幅 8；四段：OutSine 半段、InOutSine 三段、InSine 半段，共 4 × 30 = 120 ms）；
//         `DrawableHitCircle.cs:72-75`（ShakeDuration = 30，ShakeContainer 在 scaleContainer 里面，所以圆的振幅乘 Scale）；
//         `DrawableSlider.cs:103-120`（滑条的 shakeContainer 直接挂在 DrawableSlider 下，没有缩放，振幅 8 不乘）；
//         `DrawableSliderHead.cs:75-79`（头被拒时身体一起摇）。
//         `LegacyRulesetExtensions.cs:46-60`（Scale = (1 − 0.7·(CS−5)/5)/2 × 1.00041；OsuHitObject 用 applyFudge = true）。
//   跟随点：`FollowPointConnection.cs:20-21`（间距 32、PREEMPT 800）、`:63-73`（距离截断成整数；首点 d = 48，之后每 32，末点距终点不小于 32，即 d < distance − 32）、
//         `:82-93`、`:121-122`（点的出现、消失时刻）、`FollowPointLifetimeEntry.cs:82`（没有终点、新连击、两端任一是转盘，都不连）。
//   转盘读数：`ArgonSpinner.cs:51-75`（数字 28 SemiBold，顶端在 Y = 60；标签 16 SemiBold，在数字下方 30）、`:111`（Math.Truncate）、`:122-128`（淡入 = Clamp((t − TimeStarted) / TimeFadeIn)）。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container, Sprite, Text } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { createOsuPlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { currentSkin } from '../../skin/currentSkin.ts'
import { HitResult, isHit } from '../../scoring/hitResult.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'
import { fakeDocument, installBrowserStubs, pngOfSize, withImportedSkin } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer, type OsuFeedbackOptions } from './OsuPlayfieldRenderer.ts'
import { readOsuJudgementColoursFromTokens } from './osuJudgementLayer.ts'
import { OsuRuleset, type OsuCircleState, type OsuInputEvent } from './OsuRuleset.ts'
import type { OsuFeedbackStatsSnapshot } from './osuFeedbackStats.ts'
import { getSkinTextureScale, getSkinTextureSync } from './skinTextureBridge.ts'
import { TEXTURE_CATALOGUE } from '../../skin/svg/catalogue.ts'
import { followCircleAt } from './osuFeedbackCurves.ts'
import { positionAtProgress } from '../../beatmap/sliderPath.ts'
import type { ArrowReading } from './osuSliderPartsView.ts'

const WIDTH = 1280
const HEIGHT = 720

/** 17c 光标层构造时一次建好的节点（手点：精灵 = 拖尾池 256 + 涟漪池 20 + 边框 8 条线 + 光标 4 层（外环、内环、光晕、中心点）= 288；
 *  容器 = 边框、光标根、光标缩放、外环放大、淡出、拖尾层、涟漪层 = 7）。之后稳态不再新建（池化用例逐帧核）。 */
const CURSOR_LAYER_NODES = { Sprite: 288, Container: 7 } as const

/** 官方 `1.00041f`（`LegacyRulesetExtensions.cs:56`）。 */
const BROKEN_GAMEFIELD_ALLOWANCE = 1.00041
/** CS 5 的 Scale：(1 − 0.7 × 0) / 2 × 1.00041 = 0.500205。圆的摇晃振幅 = 8 × 它 = 4.00164（osu 单位，`DrawableExtensions.cs:19` 的 8）。 */
const SCALE_CS5 = 0.5 * BROKEN_GAMEFIELD_ALLOWANCE
const CIRCLE_SHAKE_OSU = 8 * SCALE_CS5

/** CS 5、AR 5：preempt 1200，TimeFadeIn 400。圆 A 在 100,100，圆 B 在 300,100（相距 200，之间不堆叠）。 */
const MAP_SHAKE = `osu file format v14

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
100,100,1000,5,0,0:0:0:0:
300,100,1500,1,0,0:0:0:0:
`

/** 圆 A 在 800（未判），滑条头在 300,100 于 1000 开始（1 次折返，长 30）。头在 700 被按下：A 还没判、早于 A，所以是 note lock 挡回，头被拒。 */
const MAP_SLIDER = `osu file format v14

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
100,100,800,5,0,0:0:0:0:
300,100,1000,2,0,L|330:100,1,30
`

/** 圆 A 在 100,100 于 1000 开始（新连击）；圆 B 在 300,100 于 1800（不是新连击）：两者之间 800 ms、距离 200。 */
const MAP_FOLLOW = `osu file format v14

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
100,100,1000,5,0,0:0:0:0:
300,100,1800,1,0,0:0:0:0:
`

/** 同 `MAP_FOLLOW`，但 B 是新连击（type 的第 4 位）：不连。 */
const MAP_FOLLOW_NEW_COMBO = MAP_FOLLOW.replace('300,100,1800,1,0', '300,100,1800,5,0')

/** 圆 A、转盘（1800–2500，新连击）、圆 B（3000）：转盘两端都不连，整张谱面没有跟随点。 */
const MAP_FOLLOW_SPINNER = `osu file format v14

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
100,100,1000,5,0,0:0:0:0:
256,192,1800,12,0,2500,0:0:0:0:
300,100,3000,1,0,0:0:0:0:
`

/** 一个转盘（1000–4000）。RPM 读数只看它的字段。 */
const MAP_SPINNER = `osu file format v14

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

/** 圆、滑条、转盘、圆与跟随点混在一起，覆盖池化的各个池。 */
const MAP_POOL = `osu file format v14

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
100,100,1000,5,0,0:0:0:0:
300,100,1800,1,0,0:0:0:0:
200,250,2600,2,0,L|260:250,1,60
256,192,3400,12,0,4600,0:0:0:0:
120,80,5000,1,0,0:0:0:0:
`

/** `skinFiles`：把这组「文件名 → 字节」当导入皮肤装上（必须在渲染器构造之前）；`feedback`：判定色表的读法与环爆的随机源。 */
interface SetupOptions {
  readonly skinFiles?: Record<string, Uint8Array>
  readonly feedback?: OsuFeedbackOptions
}

async function setup(t: TestContext, map: string, options?: SetupOptions): Promise<{ stage: Container; renderer: OsuPlayfieldRenderer; ruleset: OsuRuleset }> {
  const stubs = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  // 命中圈数字与 RPM 文字是 Pixi `Text`：`canvasFontFamily()` 在有 `document` 时读 `getComputedStyle`，字体加载走 `document.fonts`。
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const stage = new Container()
  if (options?.skinFiles) await withImportedSkin(stubs.onCleanup, options.skinFiles)
  const renderer = await OsuPlayfieldRenderer.create(stage, WIDTH, HEIGHT, undefined, options?.feedback)
  t.after(() => renderer.dispose())
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(map, { onWarning: () => {} }))
  return { stage, renderer, ruleset }
}

function hook(): OsuFeedbackStatsSnapshot {
  const read = (globalThis as unknown as { window: { __owOsuFeedbackStats?: () => OsuFeedbackStatsSnapshot } }).window.__owOsuFeedbackStats
  assert.ok(read, '渲染器应当已经把 __owOsuFeedbackStats 装到 window 上')
  return read()
}

function assertClose(actual: number, expected: number, label: string, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tolerance}）`)
}

function layerNamed(stage: Container, label: string): Container {
  const found = stage.children.find((c) => c.label === label)
  assert.ok(found, `舞台上应有 ${label}`)
  return found as Container
}

/** 圆（含滑条头）的物件容器：没有 label、可见、位置恰是 `target`。 */
function circleContainerAt(layer: Container, target: { x: number; y: number }): Container {
  const hits = layer.children.filter((c) => !c.label && c.visible && c.position.x === target.x && c.position.y === target.y)
  assert.equal(hits.length, 1, `位置 (${target.x}, ${target.y}) 处应恰有一个可见的圆容器`)
  return hits[0] as Container
}

/** 转盘容器（label `osu-spinner`）里的两段读数文字：先渲染一帧让它的池化容器建出来，再取引用。 */
function readoutAfterFirstRender(stage: Container, renderer: OsuPlayfieldRenderer, ruleset: OsuRuleset, tMs: number): { number: Text; label: Text } {
  renderer.render(ruleset, tMs)
  const container = layerNamed(layerNamed(stage, 'osu-spinner-layer'), 'osu-spinner')
  const texts = container.children.filter((c) => c instanceof Text) as Text[]
  assert.equal(texts.length, 2, '转盘容器里有两段读数文字')
  return { number: texts[0]!, label: texts[1]! }
}

/** 逐物件容器里的第一层（摇晃用的内层容器）。 */
function shakeBoxOf(container: Container): Container {
  assert.equal(container.children.length, 1, '逐物件容器里只有一个内层')
  return container.children[0] as Container
}

test('摇晃（圆）：被挡回的按下之后，圆的 shakeBox 走官方 shake 的四段（8 × Scale 振幅，120 ms）；物件容器的位置不动', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SHAKE)
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const s = transform.scale
  // 900 时按下圆 B：A 还没判且早于 B，note lock 挡回（B 的 index 为 1）。
  ruleset.applyInput({ kind: 'down', x: 300, y: 100, timeMs: 900 })
  assert.deepEqual(
    ruleset.rejectedPresses.map((p) => [p.timeMs, p.kind, p.circleIndex, p.sliderHead]),
    [[900, 'noteLock', 1, false]],
  )
  const layer = layerNamed(stage, 'osu-objects')
  const target = transform.toCanvas(300, 100)
  // 手算：dt = t − 900。
  //   [0,15]   OutSine 从 0 到 +A：dt 7.5 时 A·sin(π/4)；dt 15 时 A。
  //   [15,45]  InOutSine 从 +A 到 −A：dt 30 时 0。
  //   [45,75]  InOutSine 从 −A 到 +A：dt 75 时 +A。
  //   [75,105] InOutSine 从 +A 到 −A：dt 105 时 −A。
  //   [105,120] InSine 从 −A 到 0：dt 112.5 时 −A + A·(1 − cos(π/4)) = −A·sin(π/4)。
  //   dt ≥ 120 时 0。
  const cases: Array<[number, number]> = [
    [900, 0],
    [907.5, CIRCLE_SHAKE_OSU * Math.SQRT1_2],
    [915, CIRCLE_SHAKE_OSU],
    [930, 0],
    [945, -CIRCLE_SHAKE_OSU],
    [975, CIRCLE_SHAKE_OSU],
    [1005, -CIRCLE_SHAKE_OSU],
    [1012.5, -CIRCLE_SHAKE_OSU * Math.SQRT1_2],
    [1020, 0],
    [1100, 0],
  ]
  for (const [tMs, osu] of cases) {
    renderer.render(ruleset, tMs)
    const container = circleContainerAt(layer, target)
    assertClose(shakeBoxOf(container).position.x, osu * s, `t=${tMs} 的圆 shakeBox.x`, 1e-4)
    assert.equal(container.position.x, target.x, `t=${tMs} 物件容器 x 不动`)
    assert.equal(container.position.y, target.y, `t=${tMs} 物件容器 y 不动`)
  }
  // 圆 A 没有被挡回：它的 shakeBox 一直是 0。
  const a = circleContainerAt(layer, transform.toCanvas(100, 100))
  assert.equal(shakeBoxOf(a).position.x, 0, '没被挡回的圆不摇')
})

test('摇晃（滑条头被拒）：头圈按 8 × Scale 摇；滑条主体与其余部件的内层按 8（不乘 Scale）一起摇', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SLIDER)
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const s = transform.scale
  ruleset.applyInput({ kind: 'down', x: 300, y: 100, timeMs: 700 })
  const head = ruleset.sliderStates[0]!.head
  assert.deepEqual(
    ruleset.rejectedPresses.map((p) => [p.timeMs, p.kind, p.circleIndex, p.sliderHead]),
    [[700, 'noteLock', head.index, true]],
  )
  const layer = layerNamed(stage, 'osu-objects')
  const headTarget = transform.toCanvas(300, 100)
  // 滑条的逐物件容器在它第一次渲染的那一帧才建（池化），所以先渲染一帧再取引用。
  renderer.render(ruleset, 700)
  const bodyContainer = layerNamed(layer, 'osu-slider-body')
  const partsContainer = layerNamed(layer, 'osu-slider-parts')
  // 手算：头 = 8 × Scale = 4.00164；身体 = 8（DrawableSlider 的 shakeContainer 没有缩放）。dt = t − 700。
  //   dt 15：头 +A，身体 +8；dt 45：头 −A，身体 −8；dt 30：都是 0。
  const cases: Array<[number, number, number]> = [
    [700, 0, 0],
    [715, CIRCLE_SHAKE_OSU, 8],
    [730, 0, 0],
    [745, -CIRCLE_SHAKE_OSU, -8],
  ]
  for (const [tMs, headOsu, bodyOsu] of cases) {
    renderer.render(ruleset, tMs)
    const headContainer = circleContainerAt(layer, headTarget)
    assertClose(shakeBoxOf(headContainer).position.x, headOsu * s, `t=${tMs} 头圈 shakeBox.x`, 1e-6)
    // 17f：身体容器 = [身体内层, 部件内层]（尾、tick、折返箭头与身体同在最底的容器里，球与跟随圈在部件容器里、摇晃内层外面）。
    assertClose((bodyContainer.children[0] as Container).position.x, bodyOsu * s, `t=${tMs} 滑条主体内层 x`, 1e-6)
    assertClose((bodyContainer.children[1] as Container).position.x, bodyOsu * s, `t=${tMs} 滑条其余部件内层 x`, 1e-6)
    assert.equal(bodyContainer.position.x, 0, '滑条主体的物件容器不动')
    assert.equal(partsContainer.position.x, 0, '滑条其余部件的物件容器不动')
    assert.equal(headContainer.position.x, headTarget.x, '头圈的物件容器不动')
  }
})

test('跟随点：两个连击之间 4 个点，停稳后位于官方几何的 x = 148、180、212、244（首点 48、步长 32，距离 200）', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_FOLLOW)
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const followLayer = layerNamed(stage, 'osu-follow-points')
  // 首个点在 fadeIn = 392 出现（fadeOut 1192 − preempt 800）；t = 300 还没有点。
  renderer.render(ruleset, 300)
  assert.equal(followLayer.children.filter((c) => c.visible).length, 0, '首点出现之前没有可见的跟随点')
  // 手算：d = 48、80、112、144，f = d/200 = 0.24、0.40、0.56、0.72，终点 x = 100 + 200·f = 148、180、212、244。
  // 每个点在 fadeIn + 400 停稳（最晚 776 + 400 = 1176），t = 1200 时四个都在场上。
  renderer.render(ruleset, 1200)
  const visible = followLayer.children.filter((c) => c.visible) as Sprite[]
  assert.equal(visible.length, 4, '两个连击之间的点数')
  const xs = visible.map((c) => c.position.x).sort((a, b) => a - b)
  const want = [148, 180, 212, 244].map((x) => transform.toCanvas(x, 100).x)
  for (let i = 0; i < 4; i++) assertClose(xs[i]!, want[i]!, `第 ${i + 1} 个点的 x`, 1e-6)
  for (const c of visible) assertClose(c.position.y, transform.toCanvas(100, 100).y, '点的 y', 1e-6)
  // 箭头是 Argon 的加色混合（内置外观）。
  for (const c of visible) assert.equal(c.blendMode, 'add', '内置跟随点用加色混合')
})

test('跟随点：隔了新连击不连（官方 `FollowPointLifetimeEntry.cs:82`）', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_FOLLOW_NEW_COMBO)
  const followLayer = layerNamed(stage, 'osu-follow-points')
  renderer.render(ruleset, 1200)
  assert.equal(followLayer.children.filter((c) => c.visible).length, 0, '新连击的开头不连')
  assert.equal(hook().pools.follow.live + hook().pools.follow.free, 0, '一个精灵都不建')
})

test('跟随点：转盘两端都不连（官方 `FollowPointLifetimeEntry.cs:82`），整张谱面一个精灵都不建', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_FOLLOW_SPINNER)
  for (let tMs = 0; tMs <= 3500; tMs += 100) renderer.render(ruleset, tMs)
  const pools = hook().pools.follow
  assert.equal(pools.live + pools.free, 0, '转盘两端不连，不建跟随点精灵')
})

test('转盘读数：RPM 数字随 rpm 变、取整（ArgonSpinner.cs:111 的 Math.Truncate）；标签与位置照 Argon（Y 60、标签再 +30）', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SPINNER)
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const s = transform.scale
  const spinner = ruleset.spinnerStates[0]!
  spinner.timeStartedMs = 2000
  spinner.rpm = 123.7
  const { number, label } = readoutAfterFirstRender(stage, renderer, ruleset, 2200)
  assert.equal(number.text, '123', '123.7 向零截断成 123')
  assert.equal(label.text, 'SPINS PER MINUTE', '官方英文标签')
  // 手算：中心 (256, 192) 的画布位置；数字顶端在中心下方 60，标签在数字下方 30（即 90）。
  const centre = transform.toCanvas(256, 192)
  assertClose(number.position.x, centre.x, '数字 x', 1e-6)
  assertClose(number.position.y, centre.y + 60 * s, '数字 y', 1e-6)
  assertClose(label.position.y, centre.y + 90 * s, '标签 y', 1e-6)
  assertClose(number.style.fontSize as number, 28 * s, '数字字号', 1e-6)
  assertClose(label.style.fontSize as number, 16 * s, '标签字号', 1e-6)

  spinner.rpm = 99.99
  renderer.render(ruleset, 2200)
  assert.equal(number.text, '99', '99.99 不四舍五入成 100')
  spinner.rpm = 0.2
  renderer.render(ruleset, 2200)
  assert.equal(number.text, '0')
  spinner.rpm = 100
  renderer.render(ruleset, 2200)
  assert.equal(number.text, '100')
})

test('转盘读数：淡入 = Clamp((t − TimeStarted) / TimeFadeIn)，TimeFadeIn = 400（AR 5）；还没开始转时为 0', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SPINNER)
  const spinner = ruleset.spinnerStates[0]!
  spinner.rpm = 60
  const { number, label } = readoutAfterFirstRender(stage, renderer, ruleset, 2200)
  assert.equal(number.alpha, 0, '还没 TimeStarted：0')
  spinner.timeStartedMs = 2000
  // 手算：(2000 − 2000)/400 = 0；(2200 − 2000)/400 = 0.5；(2400 − 2000)/400 = 1；之后钳在 1。转盘本身在 1000–4000 之间，自己的 alpha 是 1。
  renderer.render(ruleset, 2000)
  assertClose(number!.alpha, 0, '开始的那一刻 alpha 0', 1e-9)
  renderer.render(ruleset, 2200)
  assertClose(number!.alpha, 0.5, '开始后 200 ms', 1e-9)
  assertClose(label!.alpha, 0.5, '标签与数字同一个淡入', 1e-9)
  renderer.render(ruleset, 2400)
  assertClose(number!.alpha, 1, '开始后 400 ms', 1e-9)
  renderer.render(ruleset, 3500)
  assertClose(number!.alpha, 1, '之后钳在 1', 1e-9)
})

// 39f：RPM 读数的门改成「画的是不是内置转盘」（见 `OsuPlayfieldRenderer.legacySpinner.test.mts` 的选择三条：选了新式 / 旧式时 `rpmVisible` 为假，只带零件时画内置转盘、读数显示）。

test('池化：同一段谱面跑两轮，第二轮工厂新建数为 0，每个池的 live + free 不增长（设计 §2.4，票面验收 3）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_POOL)
  const round = (): void => {
    for (let tMs = 0; tMs <= 6000; tMs += 20) renderer.render(ruleset, tMs)
  }
  round()
  const first = hook()
  assert.ok(first.created.Sprite > 0 && first.created.Text > 0, '第一轮确实建了节点')
  assert.ok(first.pools.follow.live + first.pools.follow.free > 0, '这张谱面用到了跟随点的池')
  round()
  const second = hook()
  assert.deepEqual(second.created, first.created, '第二轮的新建数（按种类）为 0')
  for (const name of ['circle', 'slider', 'spinner', 'follow', 'judgementText', 'judgementRing', 'judgementDot'] as const) {
    const a = first.pools[name]
    const b = second.pools[name]
    assert.equal(b.live + b.free, a.live + a.free, `${name} 池的 live + free`)
  }
})

test('摇晃：回池时 shakeBox 复原成 0（回池不清零的话，下一次取出的圆会带着残留的位移出现）', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SHAKE)
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  ruleset.applyInput({ kind: 'down', x: 300, y: 100, timeMs: 900 })
  const layer = layerNamed(stage, 'osu-objects')
  renderer.render(ruleset, 915)
  const shaking = circleContainerAt(layer, transform.toCanvas(300, 100))
  assert.ok(Math.abs(shakeBoxOf(shaking).position.x) > 0, '摇晃中的圆位移不为 0')
  // 3000 时两个圆都已消失（最晚的 B 在 1700 之后），都回池。
  renderer.render(ruleset, 3000)
  const pooled = layer.children.filter((c) => !c.label && !c.visible) as Container[]
  assert.ok(pooled.length >= 1, '至少有一个圆回池')
  for (const c of pooled) assert.equal(shakeBoxOf(c).position.x, 0, '回池的圆 shakeBox.x 为 0')
})

test('层序：跟随点层在物件层之下（官方 `OsuPlayfield.cs:69`，FollowPoints 在 HitObjectContainer 前面）', async (t) => {
  const { stage } = await setup(t, MAP_FOLLOW)
  const order = stage.children.map((c) => c.label)
  const follow = order.indexOf('osu-follow-points')
  const objects = order.indexOf('osu-objects')
  assert.ok(follow >= 0 && objects >= 0, '两层都在舞台上')
  assert.ok(follow < objects, `跟随点层（${follow}）应在物件层（${objects}）之下`)
})

test('钩子：构造时装 window.__owOsuFeedbackStats，dispose 时摘（成对）；读数只在调用时计算', async (t) => {
  installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const w = globalThis as unknown as { window: { __owOsuFeedbackStats?: () => OsuFeedbackStatsSnapshot } }
  const renderer = await OsuPlayfieldRenderer.create(new Container(), WIDTH, HEIGHT)
  assert.equal(typeof w.window.__owOsuFeedbackStats, 'function', '构造后钩子在')
  const snap = hook()
  // 17c：加上光标层构造时一次建好的节点（见 `CURSOR_LAYER_NODES`）。
  assert.deepEqual(
    snap.created,
    { Sprite: CURSOR_LAYER_NODES.Sprite, Graphics: 0, Text: 0, Container: 4 + CURSOR_LAYER_NODES.Container, SmoothPath: 0 },
    '构造时建了四个层（跟随点层、判定层的两个容器、物件层）与光标层',
  )
  assert.deepEqual(snap.pools.circle, { live: 0, free: 0 })
  renderer.dispose()
  assert.equal(w.window.__owOsuFeedbackStats, undefined, 'dispose 后钩子摘掉')
})

// =============================================================================================
// 17b S2b：Argon 命中变换、kiai 光、miss、跟随圈四态、判定文字与环爆、tick miss 圆点、球与跟随圈不摇、跟随点顺序、池化
// =============================================================================================
//
// 期望值不 import 被测的曲线：缓动在下面手写一份（framework `DefaultEasingFunction.cs`），官方常数写在各测试的注释里，读数取 Pixi 节点的真实状态。
// 出处（`pinned-b11b274d`，只读，`git show` 回源核过）：
//   命中变换：`ArgonMainCirclePiece.cs:62-111`（层序）、`:158-233`（命中分支：数字 75 ms 淡出、填充 150 ms OutQuint 淡出、边框 400 ms OutElasticHalf 缩到 0.8 × 128 + 边厚、
//            外渐变延迟 12.5 ms 后缩到 0.8、80 ms 变白、再 150 ms 淡出、kiai 150 ms OutQuint 淡出并同样缩小、闪光 150 ms OutQuint 淡入、整个圈 800 ms OutQuad 淡出；边框 800 ms 变成
//            `GradientVertical(accent.Opacity(0.5), accent.Opacity(0))`）、`:27` 边厚 128 × 2/58；`OsuArgonSkinTransformer.cs:49,52`（滑条头不画外填充）。
//   kiai：`KiaiFlash.cs`（拍前 80 ms 开始 FadeTo(0.25, 80, OutQuint)，再 FadeOut(max(80, BL − 80), OutSine)，加色）。
//   miss：`DrawableHitCircle.cs:220-222`（FadeOut(100)）、`DrawableSliderTail.cs:104-106`（100）、`DrawableSliderTick.cs:90-91`（150，OutQuint）、
//         `DrawableSliderRepeat.cs:96,106-108`（min(300, SpanDuration)）、`DrawableSlider.cs:351-355`（身体 240）。
//   跟随圈：`ArgonFollowCircle.cs:62-101`、`FollowCircle.cs:34-95`。
//   判定：`ArgonJudgementPiece.cs:46-169`、`OsuArgonSkinTransformer.cs:32-38`、`DrawableOsuJudgement.cs:51-59`、`OsuPlayfield.cs:60-87`。

const clamp01 = (p: number): number => Math.min(1, Math.max(0, p))
const outQuint = (p: number): number => 1 - Math.pow(1 - clamp01(p), 5)
const outQuad = (p: number): number => 1 - Math.pow(1 - clamp01(p), 2)
const outSine = (p: number): number => Math.sin((clamp01(p) * Math.PI) / 2)
const inQuad = (p: number): number => Math.pow(clamp01(p), 2)
const inQuint = (p: number): number => Math.pow(clamp01(p), 5)
/** OutElasticHalf：2^(−10p) · sin((0.5p − 0.075) · 2π / 0.3) + 1 − offset · p，offset = 2^(−10) · sin(0.425 · 2π / 0.3) = 2^(−10) × 0.5（sin(8.9012) = 0.5）。 */
const outElasticHalf = (p: number): number => {
  const q = clamp01(p)
  if (q >= 1) return 1
  return Math.pow(2, -10 * q) * Math.sin(((0.5 * q - 0.075) * (2 * Math.PI)) / 0.3) + 1 - Math.pow(2, -10) * 0.5 * q
}

/** 命中圈的整圈直径（画布像素）：128 × Scale × 画布缩放（CS 5 时 Scale = 0.500205）。 */
function circleDiameter(canvasScale: number): number {
  return 128 * SCALE_CS5 * canvasScale
}

/** 皮肤给的连击色（{ r, g, b }）→ Pixi 的 0xRRGGBB tint。 */
/** 第一个物件的连击色序号：官方 `ComboIndexWithOffsets` 从 1 起（首个物件算一次新连击，`beatmap/comboInformation.ts:36-45`、`OsuHitObject.cs:196-202`）。 */
const FIRST_OBJECT_COMBO_COLOUR_INDEX = 1

function rgbOf(c: { r: number; g: number; b: number }): number {
  return (c.r << 16) | (c.g << 8) | c.b
}

/** 单个圆（CS 5、AR 5）在 (256, 192)，1000 ms；没有 kiai。 */
const MAP_ARGON_HIT = `osu file format v14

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
256,192,1000,1,0,0:0:0:0:
`

/** 同上，但整张谱面是 kiai（时间点的 effects = 1）；拍长 500，拍点在 …、500、1000、1500…；圆放在 1250（不在拍点上），好让 1000 前后的几次读数都落在圆的显示窗口里（1250 起 200 ms）。 */
const MAP_KIAI = MAP_ARGON_HIT.replace('0,500,4,1,1,100,1,0', '0,500,4,1,1,100,1,1').replace('256,192,1000,1,0', '256,192,1250,1,0')

/** 一个圆（100,100）与一个滑条头（300,300）同在 2000 ms。 */
const MAP_HEAD_AND_CIRCLE = `osu file format v14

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
100,100,2000,1,0,0:0:0:0:
300,300,2000,2,0,L|330:300,1,30
`

interface ArgonLayers {
  readonly approach: Sprite
  readonly piece: Container
  readonly outerFill: Sprite
  readonly outerGradient: Sprite
  readonly inner: Sprite
  readonly kiai: Sprite
  readonly number: Text
  readonly flash: Sprite
  readonly border: Sprite
  readonly borderFade: Sprite
  /** 边框此刻用的厚度档（0 = 原名纹理；两层同一档）。 */
  readonly borderBank: number
}

/** 边框的厚度档数（17b S2b-F1）：第 0 档是原名 `argon-circle-border` / `-borderfade`，其余加 `-1` … `-5`。 */
const BORDER_BANKS = 6
const borderBankName = (base: string, bank: number): string => (bank === 0 ? base : `${base}-${bank}`)

/** 这张精灵的纹理是 `base` 的第几档；不是任何一档就返回 -1。 */
function bankOfTexture(sprite: Sprite, base: string): number {
  for (let k = 0; k < BORDER_BANKS; k++) if (sprite.texture === getSkinTextureSync(borderBankName(base, k))) return k
  return -1
}

/** 第 `bank` 档边框纹理里画的边宽（128 画布里的像素），从总表生成的 SVG 里读 `stroke-width`。 */
function bankStrokeWidth(base: string, bank: number): number {
  const uri = TEXTURE_CATALOGUE[borderBankName(base, bank)]!.build()
  const svg = atob(uri.slice('data:image/svg+xml;base64,'.length))
  const m = /stroke-width="([\d.]+)"/.exec(svg)
  assert.ok(m, `${borderBankName(base, bank)} 的 SVG 里应有 stroke-width`)
  return Number(m![1])
}

/** #123：边框贴图的画布边长：外径 128 + 两侧各 3 单位透明边（`osuTextures.ts` 的 `RING_TEXTURE_PAD`），精灵边长 = 外径 × 134 / 128。 */
const BORDER_CANVAS = 134

/** 边框此刻在屏上的边宽（画布像素）：纹理里的边宽 × 精灵宽 / 134（纹理画在 134 画布里，#123 之前是 128）。 */
function borderOnScreenThickness(sprite: Sprite, base: string): number {
  const bank = bankOfTexture(sprite, base)
  assert.ok(bank >= 0, `${base} 的纹理应是某一档`)
  return (bankStrokeWidth(base, bank) * sprite.width) / BORDER_CANVAS
}

/** 内置命中圈的节点：`container > shakeBox > [approach, piece > [outerFill, outerGradient, inner, kiai, number, flash, border, borderFade]]`（官方层序 `ArgonMainCirclePiece.cs:62-111`），并核每层的纹理名。
 *  `flashName`：闪光层此刻该用的纹理（设置「命中光效」开 = 发光半径 1.2 倍的 `argon-circle-flash`，关 = 0.6 倍的 `argon-circle-flash-dim`，`:271`）。 */
function argonLayersOf(container: Container, flashName = 'argon-circle-flash'): ArgonLayers {
  const shakeBox = container.children[0] as Container
  assert.equal(shakeBox.children.length, 2, 'shakeBox = [approach, piece]')
  const [approach, piece] = shakeBox.children as [Sprite, Container]
  assert.deepEqual(
    piece.children.map((c) => c.constructor.name),
    ['Sprite', 'Sprite', 'Sprite', 'Sprite', 'Text', 'Sprite', 'Sprite', 'Sprite'],
    'piece 的层序（外填充、外渐变、内层、kiai、数字、闪光、边框、边框渐变）',
  )
  const [outerFill, outerGradient, inner, kiai, number, flash, border, borderFade] = piece.children as [Sprite, Sprite, Sprite, Sprite, Text, Sprite, Sprite, Sprite]
  const names: Array<[Sprite, string]> = [
    [outerFill, 'argon-circle-outerfill'],
    [outerGradient, 'argon-circle-outergradient'],
    [inner, 'argon-circle-inner'],
    [kiai, 'argon-circle-kiai'],
    [flash, flashName],
  ]
  for (const [sprite, name] of names) assert.equal(sprite.texture, getSkinTextureSync(name), `纹理应是 ${name}`)
  // 边框与它的竖向 alpha 渐变层：厚度档的纹理，两层同一档。
  const borderBank = bankOfTexture(border, 'argon-circle-border')
  assert.ok(borderBank >= 0, '边框的纹理应是 argon-circle-border 的某一档')
  assert.equal(borderFade.texture, getSkinTextureSync(borderBankName('argon-circle-borderfade', borderBank)), '渐变层与边框同一档')
  return { approach, piece, outerFill, outerGradient, inner, kiai, number, flash, border, borderFade, borderBank }
}

/** 0xRRGGBB → 三个通道。 */
function channels(rgb: number): [number, number, number] {
  return [(rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff]
}

test('Argon 命中圈：命中后 0、12.5、80、150、200、400、800 ms 各层的透明度、尺寸、颜色（ArgonMainCirclePiece.cs:158-233）', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_ARGON_HIT)
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const s = transform.scale
  const D = circleDiameter(s)
  const unit = D / 128
  const accent = rgbOf(currentSkin.getComboColour(FIRST_OBJECT_COMBO_COLOUR_INDEX))
  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000 })
  const c = ruleset.circleStates[0]!
  assert.equal(c.judgedAtMs, 1000, '前置：按在 1000 ms 判成命中')
  assert.notEqual(c.result, HitResult.Miss)
  const layer = layerNamed(stage, 'osu-objects')
  const target = transform.toCanvas(256, 192)

  for (const dt of [0, 12.5, 80, 150, 200, 400, 800]) {
    renderer.render(ruleset, 1000 + dt)
    const container = circleContainerAt(layer, target)
    const l = argonLayersOf(container)
    const tag = `命中后 ${dt} ms`
    // 整个圈：OutQuad 800 ms 淡出。dt = 12.5：1 − (1 − (1 − 12.5/800)²) = 0.968994；dt = 800：0。
    assertClose(l.piece.alpha, 1 - outQuad(dt / 800), `${tag} piece.alpha`, 1e-6)
    // 外填充、内层：OutQuint 150 ms 淡出。dt = 12.5：(1 − 0.083333)^5 = 0.647227；dt = 80：(1 − 0.53333)^5 = 0.022133；dt ≥ 150：0。
    assertClose(l.outerFill.alpha, 1 - outQuint(dt / 150), `${tag} outerFill.alpha`, 1e-6)
    assertClose(l.inner.alpha, 1 - outQuint(dt / 150), `${tag} inner.alpha`, 1e-6)
    assertClose(l.outerFill.width, D, `${tag} outerFill 尺寸`, 1e-4)
    // 数字：75 ms 线性淡出。
    assertClose(l.number.alpha, Math.max(0, 1 - dt / 75), `${tag} number.alpha`, 1e-6)
    // 闪光：OutQuint 150 ms 淡入（设置「命中光效」缺省开，`OsuConfigManager.cs:146`；关的那一支见下一条）；命中前不可见。
    assertClose(l.flash.alpha, outQuint(dt / 150), `${tag} flash.alpha`, 1e-6)
    assert.equal(l.flash.visible, dt > 0, `${tag} flash.visible`)
    assertClose(l.flash.width, 218 * unit, `${tag} flash 尺寸（画布 218）`, 1e-4)
    assert.equal(l.flash.blendMode, 'add')
    // 外渐变：延迟 12.5 ms 后 400 ms OutElasticHalf 缩到 0.8；80 ms 变白；变白结束后 150 ms 线性淡出。
    const gp = dt - 12.5
    assertClose(l.outerGradient.width, D * (1 + (0.8 - 1) * outElasticHalf(gp / 400)), `${tag} outerGradient 尺寸`, 1e-4)
    assertClose(l.outerGradient.alpha, 1 - clamp01((dt - 92.5) / 150), `${tag} outerGradient.alpha`, 1e-6)
    if (dt <= 12.5) assert.equal(l.outerGradient.tint, accent, `${tag} 变白之前是强调色`)
    else if (dt >= 92.5) assert.equal(l.outerGradient.tint, 0xffffff, `${tag} 变白完成`)
    else {
      // 中间：每个通道介于强调色与白之间、整体比强调色亮（线性空间插值，端点与比例的算式在 `lerpColourViaLinearRgb` 的单测里）。
      const a = channels(accent)
      const g = channels(l.outerGradient.tint as number)
      for (let i = 0; i < 3; i++) assert.ok(g[i]! >= a[i]! && g[i]! <= 255, `${tag} 通道 ${i}`)
      assert.ok(g[0]! + g[1]! + g[2]! > a[0]! + a[1]! + a[2]!, `${tag} 比强调色亮`)
    }
    // kiai（这张谱面不是 kiai，闪光为 0）。
    assert.equal(l.kiai.alpha, 0, `${tag} kiai.alpha`)
    // 边框：外径 = 128 + (128 × 0.8 + 4.4138 − 128) × OutElasticHalf(dt / 400)（边厚补在尺寸里）。
    const borderSize = (128 + (128 * 0.8 + 128 * (2 / 58) - 128) * outElasticHalf(dt / 400)) * unit
    // #123：精灵边长 = 外径 × 134/128（贴图四周留了透明边），屏上的外径仍是 borderSize。
    assertClose(l.border.width, (borderSize * BORDER_CANVAS) / 128, `${tag} border 尺寸`, 1e-4)
    assertClose(l.borderFade.width, (borderSize * BORDER_CANVAS) / 128, `${tag} borderFade 尺寸`, 1e-4)
    // 边框粗细：官方 `RingPiece` 的边宽固定，`ResizeTo` 只改外径（:195），所以屏上边宽 = BORDER_THICKNESS（128 × 2/58 = 4.41379）× 缩放，不随外径变；
    // Pixi 的精灵整体缩放会让环变细，渲染器按外径比换厚度档的纹理，偏差不超过半个档距（档距 0.038 的一半 0.019 / 最小外径比 0.81 → 2.35%）。
    const wantThickness = 128 * (2 / 58) * unit
    assertClose(borderOnScreenThickness(l.border, 'argon-circle-border') / wantThickness, 1, `${tag} 边框屏上边宽 / (BORDER_THICKNESS × 缩放)`, 0.025)
    assertClose(borderOnScreenThickness(l.borderFade, 'argon-circle-borderfade') / wantThickness, 1, `${tag} 渐变层屏上边宽 / (BORDER_THICKNESS × 缩放)`, 0.025)
    // 边框颜色：800 ms 线性，p = dt / 800；上端 alpha 1 − 0.5p、下端 1 − p，拆成「均匀层 alpha = 下端」+「竖向渐变层 alpha = (上 − 下) / (1 − 下) = 0.5」（p > 0）。
    const p = dt / 800
    assertClose(l.border.alpha, 1 - p, `${tag} border.alpha`, 1e-6)
    assert.equal(l.borderFade.visible, p > 0, `${tag} borderFade.visible`)
    if (p > 0) assertClose(l.borderFade.alpha, 0.5, `${tag} borderFade.alpha`, 1e-6)
    if (dt === 0) assert.equal(l.border.tint, 0xffffff, '命中那一刻边框还是白的')
    if (dt === 800) {
      assert.equal(l.border.tint, accent, '800 ms 后边框是强调色')
      assert.equal(l.borderFade.tint, accent)
    }
    // 位置、旋转不动。
    assert.equal(container.rotation, 0)
    assert.equal(l.piece.rotation, 0)
    assert.equal(container.position.x, target.x)
    assert.equal(container.position.y, target.y)
  }
  // 800 ms 之后物件消失（回池）。
  renderer.render(ruleset, 1801)
  assert.equal(
    layer.children.filter((c2) => !c2.label && c2.visible).length,
    0,
    '命中 800 ms 之后圈不再显示',
  )
})

/** 69：命中后某个 dt 的闪光与整圈读数（单圆谱面 `MAP_ARGON_HIT`，圆在 (256, 192)、1000 ms）。 */
function argonHitReadout(
  stage: Container,
  renderer: OsuPlayfieldRenderer,
  ruleset: OsuRuleset,
  dt: number,
  flashName: string,
): { flash: Sprite; piece: Container; unit: number } {
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  renderer.render(ruleset, 1000 + dt)
  const l = argonLayersOf(circleContainerAt(layerNamed(stage, 'osu-objects'), transform.toCanvas(256, 192)), flashName)
  return { flash: l.flash, piece: l.piece, unit: circleDiameter(transform.scale) / 128 }
}

test('Argon 命中圈（设置「命中光效」关）：闪光 150 ms 淡入再 150 ms 淡出、发光半径 0.6 倍（画布 142）；整圈 640 ms 淡出（ArgonMainCirclePiece.cs:221-229、:271）', async (t) => {
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
  setSetting(SETTINGS_SCHEMA.hitLighting, false)
  const { stage, renderer, ruleset } = await setup(t, MAP_ARGON_HIT)
  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000 })
  assert.equal(ruleset.circleStates[0]!.judgedAtMs, 1000, '前置：按在 1000 ms 判成命中')
  for (const dt of [0, 75, 150, 225, 300, 320, 639]) {
    const { flash, piece, unit } = argonHitReadout(stage, renderer, ruleset, dt, 'argon-circle-flash-dim')
    const tag = `命中后 ${dt} ms`
    // 闪光：FadeTo(1, 150, OutQuint) 之后 FadeOut(150, OutQuint)（`:224-226`）：dt = 75 时 OutQuint(0.5) = 0.96875；dt = 225 时 1 − 0.96875 = 0.03125。
    assertClose(flash.alpha, dt <= 150 ? outQuint(dt / 150) : 1 - outQuint((dt - 150) / 150), `${tag} flash.alpha`, 1e-6)
    assertClose(flash.width, 142 * unit, `${tag} 闪光尺寸（画布 142）`, 1e-4)
    // 整圈：FadeOut(800 × 0.8 = 640, OutQuad)（`:228`）：dt = 320 时 1 − OutQuad(0.5) = 0.25。
    assertClose(piece.alpha, 1 - outQuad(dt / 640), `${tag} piece.alpha`, 1e-6)
  }
  assertClose(argonHitReadout(stage, renderer, ruleset, 225, 'argon-circle-flash-dim').flash.alpha, 0.03125, '字面值：dt = 225 的闪光', 1e-9)
  assertClose(argonHitReadout(stage, renderer, ruleset, 320, 'argon-circle-flash-dim').piece.alpha, 0.25, '字面值：dt = 320 的整圈', 1e-9)
  // 640 ms 整圈已经全透明，之后（官方的 800 ms 窗口里）也不再显示。
  assertClose(argonHitReadout(stage, renderer, ruleset, 700, 'argon-circle-flash-dim').piece.alpha, 0, '640 ms 之后整圈全透明', 1e-9)
})

test('Argon 命中圈（设置「命中光效」开，缺省）：闪光停在 1、发光半径 1.2 倍（画布 218）；整圈 800 ms 淡出——与关的那条成对，证明区别只在设置', async (t) => {
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
  const { stage, renderer, ruleset } = await setup(t, MAP_ARGON_HIT)
  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000 })
  const at300 = argonHitReadout(stage, renderer, ruleset, 300, 'argon-circle-flash')
  assertClose(at300.flash.alpha, 1, 'dt = 300 的闪光（开：不再淡出）', 1e-9)
  assertClose(at300.flash.width, 218 * at300.unit, 'dt = 300 的闪光尺寸（画布 218）', 1e-4)
  assertClose(at300.piece.alpha, 1 - outQuad(300 / 800), 'dt = 300 的整圈（800 ms 淡出）', 1e-6)
})

test('Argon 命中圈：设置在命中那一刻读（官方 `updateStateTransforms` 只在 Hit 时读一次）——开着命中的，中途关掉照旧', async (t) => {
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
  const { stage, renderer, ruleset } = await setup(t, MAP_ARGON_HIT)
  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000 }) // 开着命中
  argonHitReadout(stage, renderer, ruleset, 100, 'argon-circle-flash')
  setSetting(SETTINGS_SCHEMA.hitLighting, false)
  const stillOn = argonHitReadout(stage, renderer, ruleset, 300, 'argon-circle-flash')
  assertClose(stillOn.flash.alpha, 1, '开着命中：中途关了设置，闪光仍停在 1', 1e-9)
  assertClose(stillOn.piece.alpha, 1 - outQuad(300 / 800), '开着命中：整圈仍按 800 ms 淡出', 1e-6)
})

test('Argon 命中圈：设置在命中那一刻读——关着命中的，中途打开照旧', async (t) => {
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
  setSetting(SETTINGS_SCHEMA.hitLighting, false)
  const { stage, renderer, ruleset } = await setup(t, MAP_ARGON_HIT)
  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000 }) // 关着命中
  argonHitReadout(stage, renderer, ruleset, 100, 'argon-circle-flash-dim')
  setSetting(SETTINGS_SCHEMA.hitLighting, true)
  const stillOff = argonHitReadout(stage, renderer, ruleset, 300, 'argon-circle-flash-dim')
  assertClose(stillOff.flash.alpha, 1 - outQuint(150 / 150), '关着命中：中途打开设置，闪光仍按关的曲线淡出（dt = 300 已为 0）', 1e-9)
  assertClose(stillOff.piece.alpha, 1 - outQuad(300 / 640), '关着命中：整圈仍按 640 ms 淡出', 1e-6)
})

test('Argon 命中圈：边框粗细在整个缩放窗口（命中后 0–400 ms，每 5 ms 一读）都等于 BORDER_THICKNESS × 缩放（偏差 ≤ 2.5%）；换档不新建节点，也不改外径', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_ARGON_HIT)
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const unit = circleDiameter(transform.scale) / 128
  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000 })
  const layer = layerNamed(stage, 'osu-objects')
  const target = transform.toCanvas(256, 192)
  const wantThickness = 128 * (2 / 58) * unit
  renderer.render(ruleset, 1000)
  const createdBefore = hook().created
  const banks = new Set<number>()
  let worst = 0
  for (let dt = 0; dt <= 400; dt += 5) {
    renderer.render(ruleset, 1000 + dt)
    const l = argonLayersOf(circleContainerAt(layer, target))
    banks.add(l.borderBank)
    const ratio = borderOnScreenThickness(l.border, 'argon-circle-border') / wantThickness
    worst = Math.max(worst, Math.abs(ratio - 1))
    assertClose(ratio, 1, `命中后 ${dt} ms 的边框边宽比`, 0.025)
  }
  assert.ok(banks.size >= 4, `缩放窗口里应当用到至少 4 个不同的厚度档，实际 ${[...banks].sort().join(',')}`)
  assert.deepEqual(hook().created, createdBefore, '换档只换纹理，不新建节点')
  assert.ok(worst <= 0.025, `最大偏差 ${worst}`)
})

test('Argon 命中圈：滑条头没有外填充（OsuArgonSkinTransformer.cs:49,52），普通圆有；未命中时各层都在', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_HEAD_AND_CIRCLE)
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const layer = layerNamed(stage, 'osu-objects')
  renderer.render(ruleset, 1900)
  const circle = argonLayersOf(circleContainerAt(layer, transform.toCanvas(100, 100)))
  const head = argonLayersOf(circleContainerAt(layer, transform.toCanvas(300, 300)))
  assert.equal(circle.outerFill.visible, true, '普通圆有外填充')
  assert.equal(head.outerFill.visible, false, '滑条头没有外填充')
  // 其余层滑条头与普通圆一样。
  for (const l of [circle, head]) {
    assert.equal(l.outerGradient.visible && l.inner.visible && l.border.visible, true)
    assert.equal(l.piece.alpha, 1, '淡入完成')
  }
  // 头命中之后仍然没有外填充。
  ruleset.applyInput({ kind: 'down', x: 300, y: 300, timeMs: 2000 })
  renderer.render(ruleset, 2020)
  assert.equal(argonLayersOf(circleContainerAt(layer, transform.toCanvas(300, 300))).outerFill.visible, false, '命中之后也没有')
})

test('内置命中圈（Argon 分层）的节点数：approach + 7 层精灵 = 8 个精灵、1 个文字；容器 = 4 个层 + 物件容器、shakeBox、piece', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_ARGON_HIT)
  renderer.render(ruleset, 900)
  assert.deepEqual(
    hook().created,
    { Sprite: 8 + CURSOR_LAYER_NODES.Sprite, Graphics: 0, Text: 1, Container: 7 + CURSOR_LAYER_NODES.Container, SmoothPath: 0 },
    '内置：Argon 分层（加光标层的常量节点）',
  )
})

test('导入皮肤（hitcircle 来自导入）：命中圈的节点结构、纹理与命中表现与 17b 之前一样', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_ARGON_HIT, {
    skinFiles: { 'hitcircle.png': pngOfSize(128, 128), 'hitcircleoverlay.png': pngOfSize(128, 128) },
  })
  assert.equal(getSkinTextureScale('hitcircle'), 1, '前置：hitcircle 来自导入皮肤')
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const s = transform.scale
  const D = circleDiameter(s)
  renderer.render(ruleset, 900)
  // 导入：approach、body、overlay 三个精灵与一个文字，39m 再加一个 kiai 闪精灵；容器 = 4 个层 + 物件容器、shakeBox，没有 piece；再加光标层的常量节点（17c）。
  assert.deepEqual(
    hook().created,
    { Sprite: 4 + CURSOR_LAYER_NODES.Sprite, Graphics: 0, Text: 1, Container: 6 + CURSOR_LAYER_NODES.Container, SmoothPath: 0 },
    '导入皮肤：17b 之前的结构 + 39m 的 kiai 闪（加光标层的常量节点）',
  )
  const layer = layerNamed(stage, 'osu-objects')
  const container = circleContainerAt(layer, transform.toCanvas(256, 192))
  const shakeBox = container.children[0] as Container
  assert.deepEqual(
    shakeBox.children.map((c) => c.constructor.name),
    ['Sprite', 'Sprite', 'Text', 'Sprite', 'Sprite'],
    '[approach, body, number, overlay, kiai 闪]：39g 起 overlay 缺省画在数字之上（`HitCircleOverlayAboveNumber` 缺省 true，`LegacyMainCirclePiece.cs:119-122`）',
  )
  const [, body, , overlay] = shakeBox.children as Sprite[]
  assert.equal(body!.texture, getSkinTextureSync('hitcircle'))
  assert.equal(overlay!.texture, getSkinTextureSync('hitcircleoverlay'))
  // 39m：命中表现换成官方的 `LegacyMainCirclePiece.updateStateTransforms`：从判定时刻起 240 ms 线性淡出、同时放大到 1.4（Out）（贴图 128 / 缩放 1 × Scale × 画布缩放 = D）。
  // 手算：100 ms 时 alpha = 1 − 100/240 = 0.583333；Out(100/240) = 0.416667 × 1.583333 = 0.659722，缩放 = 1 + 0.4 × 0.659722 = 1.263889。
  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000 })
  renderer.render(ruleset, 1100)
  assertClose(body!.alpha, 0.583333333, '命中后 100 ms 的 body.alpha（1 − 100/240）', 1e-6)
  assertClose(overlay!.alpha, 0.583333333, 'overlay.alpha', 1e-6)
  assertClose(body!.width, D * 1.263888889, 'body 放大到 1 + 0.4 × Out(100/240)', 1e-3)
  assertClose(overlay!.width, D * 1.263888889, 'overlay 放大', 1e-3)
  renderer.render(ruleset, 1240)
  assertClose(body!.alpha, 0, '命中后 240 ms 淡完', 1e-9)
})

test('kiai 光：拍前 80 ms、拍点、拍后各读一次（加色、峰值 0.25、强调色）；命中后跟着 kiaiAlpha 与尺寸走', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_KIAI)
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const s = transform.scale
  const D = circleDiameter(s)
  const accent = rgbOf(currentSkin.getComboColour(FIRST_OBJECT_COMBO_COLOUR_INDEX))
  const layer = layerNamed(stage, 'osu-objects')
  const target = transform.toCanvas(256, 192)
  const kiaiAt = (tMs: number): Sprite => {
    renderer.render(ruleset, tMs)
    return argonLayersOf(circleContainerAt(layer, target)).kiai
  }
  // 手算（拍点 1000，拍长 500，前一拍 500；淡出 D = max(80, 500 − 80) = 420，OutSine；淡入 80 ms，OutQuint，从拍点 − 80 起）：
  //   920：前一拍的淡出在 500 + 420 = 920 走完，淡入刚开始 → 0；
  //   960：淡入 p = 0.5，0.25 × (1 − 0.5^5) = 0.2421875；
  //   1000：峰值 0.25；
  //   1210：淡出 p = 210/420 = 0.5，0.25 × (1 − sin(π/4)) = 0.0731767；
  //   1420：淡出走完 → 0。
  const cases: Array<[number, number]> = [
    [920, 0],
    [960, 0.25 * (1 - Math.pow(0.5, 5))],
    [1000 - 1e-9, 0.25],
    [1210, 0.25 * (1 - Math.SQRT1_2)],
    [1420, 0],
  ]
  for (const [tMs, want] of cases) {
    const kiai = kiaiAt(tMs)
    assertClose(kiai.alpha, want, `t=${tMs} 的 kiai.alpha`, 1e-6)
    assert.equal(kiai.blendMode, 'add', 'kiai 光是加色')
    assert.equal(kiai.tint, accent, 'kiai 光是强调色')
    assertClose(kiai.width, D, `t=${tMs} kiai 尺寸（未命中）`, 1e-4)
  }
  // 命中后（1250 ms 命中，读 1300）：光 = 拍点 1000 之后 300 ms 的值（淡出 p = 300/420）× kiai 容器的 150 ms OutQuint 淡出（命中后 50 ms）；尺寸按 OutElasticHalf 缩向 0.8。
  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1250 })
  const kiai = kiaiAt(1300)
  assertClose(kiai.alpha, 0.25 * (1 - outSine(300 / 420)) * (1 - outQuint(50 / 150)), '命中后 50 ms 的 kiai.alpha', 1e-6)
  assertClose(kiai.width, D * (1 + (0.8 - 1) * outElasticHalf(50 / 400)), '命中后 50 ms 的 kiai 尺寸', 1e-4)
})

/** 一个 1 段、长 200 的滑条（200,200 → 400,200），1000 ms 开始；速度 1.4 × 100 / 500 = 0.28 px/ms，一段 714.29 ms。 */
const MAP_SLIDER_ONE = `osu file format v14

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
200,200,1000,2,0,L|400:200,1,200
`

/** 同上，但 2 段（折返一次）：一段 714.29 ms，共 1428.57 ms，结束于 2428.57。 */
const MAP_SLIDER_TWO = MAP_SLIDER_ONE.replace('L|400:200,1,200', 'L|400:200,2,200')

/** 逐帧推进到 `endMs`（5 ms 一步）：被动 miss 的 `judgedAtMs` 是推进到的那一帧，一步推到底会让所有嵌套物件的判定时刻都等于终点。 */
function advanceThrough(ruleset: OsuRuleset, endMs: number): void {
  for (let t = 0; t <= endMs; t += 5) ruleset.advance(t)
}

/** 取一个节点在舞台坐标系里的 x（沿父链累加 position.x；这些容器都没有缩放、枢轴）。 */
function worldX(node: Container | Sprite | Text): number {
  let x = 0
  let cur: Container | null = node
  while (cur) {
    x += cur.position.x
    cur = cur.parent
  }
  return x
}

/**
 * 滑条的两个逐物件容器（17f 后的层序）：
 *   `bodyContainer` = [`bodyShake`(身体), `partsShake`(尾, 尾 overlay, ticks, 折返箭头槽 × 4（每槽 Argon 根容器 + 导入皮肤精灵）)]；
 *   `partsContainer` = [导入皮肤的球（精灵）, Argon 球（根容器）, 跟随圈]。
 * `ball` 取当前在场的那个球（内置是 Argon 根容器，导入皮肤是精灵）。
 */
function sliderPartsOf(stage: Container): {
  bodyContainer: Container
  partsContainer: Container
  partsShake: Container
  ticks: Container
  tail: Sprite
  tailOverlay: Sprite
  slots: Array<{ root: Container; legacy: Sprite }>
  ball: Container
  legacyBall: Sprite
  argonBall: Container
  follow: Sprite
} {
  const layer = layerNamed(stage, 'osu-objects')
  const bodyContainer = layerNamed(layer, 'osu-slider-body')
  const partsContainer = layerNamed(layer, 'osu-slider-parts')
  assert.deepEqual(
    bodyContainer.children.map((c) => c.constructor.name),
    ['Container', 'Container'],
    '身体容器 = [身体内层, 部件内层]',
  )
  assert.deepEqual(
    partsContainer.children.map((c) => c.constructor.name),
    ['Sprite', 'Container', 'Sprite'],
    '部件容器 = [球（导入）, 球（Argon）, 跟随圈]',
  )
  const partsShake = bodyContainer.children[1] as Container
  // 39m：尾 overlay 之后多一个 kiai 闪精灵（`tailFlash`，加色，盖在尾 overlay 之上）。
  const [tail, tailOverlay, , ticks, ...slotNodes] = partsShake.children as [Sprite, Sprite, Sprite, Container, ...Array<Container | Sprite>]
  assert.equal(slotNodes.length, 8, '部件内层 = 尾、尾 overlay、尾 kiai 闪、ticks + 4 个箭头槽 × （Argon 根容器，导入精灵）')
  const slots: Array<{ root: Container; legacy: Sprite }> = []
  for (let i = 0; i < slotNodes.length; i += 2) slots.push({ root: slotNodes[i] as Container, legacy: slotNodes[i + 1] as Sprite })
  const legacyBall = partsContainer.children[0] as Sprite
  const argonBall = partsContainer.children[1] as Container
  return { bodyContainer, partsContainer, partsShake, ticks, tail, tailOverlay, slots, ball: argonBall.visible ? argonBall : legacyBall, legacyBall, argonBall, follow: partsContainer.children[2] as Sprite }
}

/** 当前在场（可见）的折返箭头槽（Argon 根容器可见，或导入皮肤精灵可见）。 */
function visibleArrowSlots(parts: ReturnType<typeof sliderPartsOf>): Array<{ root: Container; legacy: Sprite }> {
  return parts.slots.filter((slot) => slot.root.visible || slot.legacy.visible)
}

function visibilityHook(): { objects: Array<{ kind: string; alpha: number; tickAlphas?: number[] }> } {
  const read = (globalThis as unknown as { window: { __owVisibility?: () => { objects: Array<{ kind: string; alpha: number; tickAlphas?: number[] }> } } }).window.__owVisibility
  assert.ok(read, '渲染器应当已经装了 __owVisibility')
  return read()
}

test('miss（圆，内置）：判定后 0、50、100 ms 整个圈线性淡出（1 − dt/100），位置、旋转、缩放不变，各层不动', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_ARGON_HIT)
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const D = circleDiameter(transform.scale)
  ruleset.advance(1400)
  const c = ruleset.circleStates[0]!
  assert.equal(c.result, HitResult.Miss, '前置：没有输入，被动 miss')
  const missMs = c.judgedAtMs!
  const layer = layerNamed(stage, 'osu-objects')
  const target = transform.toCanvas(256, 192)
  for (const dt of [0, 50, 100]) {
    renderer.render(ruleset, missMs + dt)
    const container = circleContainerAt(layer, target)
    const l = argonLayersOf(container)
    assertClose(l.piece.alpha, 1 - dt / 100, `miss 后 ${dt} ms 整个圈的 alpha`, 1e-9)
    // 各层不动：miss 分支里官方只淡出整个物件（`ArgonMainCirclePiece.cs:158` 的 switch 只有 Hit 一支）。
    assert.equal(l.outerFill.alpha, 1)
    assert.equal(l.number.alpha, 1)
    assert.equal(l.flash.visible, false)
    assertClose(l.outerFill.width, D, '尺寸不变', 1e-4)
    assertClose(l.border.width, (D * BORDER_CANVAS) / 128, '边框尺寸不变（精灵边长 = 外径 D × 134/128）', 1e-4)
    assert.equal(container.rotation, 0, '不旋转')
    assert.equal(l.piece.rotation, 0, '不旋转')
    assert.equal(container.scale.x, 1)
    assert.equal(container.position.x, target.x, '原地')
    assert.equal(container.position.y, target.y, '原地')
  }
  renderer.render(ruleset, missMs + 101)
  assert.equal(layer.children.filter((c2) => !c2.label && c2.visible).length, 0, '淡完之后回池')
})

test('miss（圆，导入皮肤）：同样原地线性淡出 100 ms，不再放大（此前的 1.15 倍放大官方没有），不旋转', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_ARGON_HIT, {
    skinFiles: { 'hitcircle.png': pngOfSize(128, 128), 'hitcircleoverlay.png': pngOfSize(128, 128) },
  })
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const D = circleDiameter(transform.scale)
  ruleset.advance(1400)
  const c = ruleset.circleStates[0]!
  assert.equal(c.result, HitResult.Miss)
  const missMs = c.judgedAtMs!
  const layer = layerNamed(stage, 'osu-objects')
  const target = transform.toCanvas(256, 192)
  for (const dt of [0, 50, 100]) {
    renderer.render(ruleset, missMs + dt)
    const container = circleContainerAt(layer, target)
    const [, body, overlay, number] = (container.children[0] as Container).children as [Sprite, Sprite, Sprite, Text]
    assertClose(body.alpha, 1 - dt / 100, `miss 后 ${dt} ms 的 body.alpha`, 1e-9)
    assertClose(overlay.alpha, 1 - dt / 100, 'overlay.alpha', 1e-9)
    assertClose(number.alpha, 1 - dt / 100, 'number.alpha', 1e-9)
    assertClose(body.width, D, '不放大', 1e-4)
    assert.equal(container.rotation, 0)
    assert.equal(body.rotation, 0)
    assert.equal(container.position.x, target.x)
  }
})

test('miss（滑条）：头、尾、tick、折返、身体各自原地淡出（头 100 线性、尾 100 线性、tick 150 OutQuint、折返 min(300, 一段) 线性、身体 240 线性）；命中的当场消失', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SLIDER_TWO)
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  advanceThrough(ruleset, 5000)
  const s = ruleset.sliderStates[0]!
  const tick = s.nested.find((n) => n.kind === 'tick')!
  const repeat = s.nested.find((n) => n.kind === 'repeat')!
  const tail = s.nested.find((n) => n.kind === 'tail')!
  for (const n of [s.head, tick, repeat, tail]) {
    assert.ok(n.judged && n.result !== null && !isHit(n.result), `前置：${'kind' in n ? n.kind : '头'} 没有输入，被判 miss`)
    assert.ok(n.judgedAtMs !== null)
  }
  const layer = layerNamed(stage, 'osu-objects')
  const spanMs = s.spanDuration
  const missFadeOfRepeat = Math.min(300, spanMs)

  // 头：Argon 圈整体 100 ms 线性淡出。
  for (const dt of [0, 50, 100]) {
    renderer.render(ruleset, s.head.judgedAtMs! + dt)
    const head = argonLayersOf(circleContainerAt(layer, transform.toCanvas(200, 200)))
    assertClose(head.piece.alpha, 1 - dt / 100, `头 miss 后 ${dt} ms`, 1e-9)
  }

  // 尾：内置（Argon）下什么也不画——官方 `DrawableSliderTail.cs:65` 给的是 `new SkinnableDrawable(new OsuSkinComponentLookup(OsuSkinComponents.SliderTailHitCircle), _ => Empty())`，
  // `OsuArgonSkinTransformer.cs` 没有这个组件的分支。读判定时刻前 200 ms、miss 当刻与淡出窗口里（0、50、100 ms）：圆和它的 overlay 都不在场；折返箭头不受影响（下面检查）。
  for (const dt of [-200, 0, 50, 100]) {
    renderer.render(ruleset, tail.judgedAtMs! + dt)
    const parts = sliderPartsOf(stage)
    assert.equal(parts.tail.visible, false, `内置：尾 ${dt} ms 时不画圆`)
    assert.equal(parts.tailOverlay.visible, false, `内置：尾 ${dt} ms 时不画 overlay`)
  }
  // tick：每个 tick 圈一项（折返画成箭头、尾不画圆，都不在里面），miss 后 150 ms OutQuint 淡出；淡完（alpha 0）的不再画。期望数组按各自的判定时刻整个算出来。
  // 17f：折返不再画圈（Argon 的折返只有箭头，下面单独核）；tick 的出现 150 ms 淡入早在判定之前走完，所以未判定的 tick 是 1。
  const ringsOf = (tMs: number): number[] => {
    const out: number[] = []
    for (const n of s.nested) {
      if (n.kind !== 'tick') continue
      const dt = tMs - n.judgedAtMs!
      const fade = 1 - outQuint(dt / 150)
      if (dt >= 0 && fade <= 0) continue
      out.push(dt < 0 ? tickEntrance(n.time, tMs) : fade)
    }
    return out
  }
  // 未判定的 tick 在淡入里（出现 = StartTime − [(StartTime − 本段起点) / 2 + offset]，首段 offset = 0.66 × P，其后 200；淡入 150 ms 线性）。
  const tickEntrance = (tickTime: number, tMs: number): number => {
    const spanIndex = Math.floor((tickTime - s.startTime) / spanMs)
    const preempt = (tickTime - (s.startTime + spanIndex * spanMs)) / 2 + (spanIndex > 0 ? 200 : 0.66 * s.preemptMs)
    return clamp01((tMs - (tickTime - preempt)) / 150)
  }
  for (const tMs of [tick.judgedAtMs!, tick.judgedAtMs! + 75, tick.judgedAtMs! + 150, repeat.judgedAtMs!, repeat.judgedAtMs! + 150, repeat.judgedAtMs! + 300]) {
    renderer.render(ruleset, tMs)
    const slider = visibilityHook().objects.find((o) => o.kind === 'slider')!
    const want = ringsOf(tMs)
    assert.equal(slider.tickAlphas!.length, want.length, `t=${tMs} 的 tick 圈个数`)
    for (let i = 0; i < want.length; i++) assertClose(slider.tickAlphas![i]!, want[i]!, `t=${tMs} 第 ${i} 个圈的 alpha`, 1e-9)
  }
  // 折返的箭头：原地淡出（整个折返物件 `FadeOut(min(300, 一段))` 线性，`DrawableSliderRepeat.cs:96,106-108`），位置是折返点，淡完之后不再画。
  for (const dt of [0, 150]) {
    renderer.render(ruleset, repeat.judgedAtMs! + dt)
    const parts = sliderPartsOf(stage)
    const at = transform.toCanvas(repeat.x, repeat.y)
    const arrow = visibleArrowSlots(parts).find((slot) => Math.abs(slot.root.position.x - at.x) < 1e-6 && Math.abs(slot.root.position.y - at.y) < 1e-6)
    assert.ok(arrow, `折返 miss 后 ${dt} ms：箭头在折返点上`)
    assertClose(arrow.root.alpha, 1 - dt / missFadeOfRepeat, `折返 miss 后 ${dt} ms 的箭头 alpha`, 1e-9)
  }
  renderer.render(ruleset, repeat.judgedAtMs! + missFadeOfRepeat)
  assert.equal(visibleArrowSlots(sliderPartsOf(stage)).length, 0, '淡完之后隐藏')

  // 身体：结束后 240 ms 线性淡出（命中、miss 一样，`DrawableSlider.cs:351-355`）。
  for (const dt of [0, 120, 240]) {
    renderer.render(ruleset, s.endTime + dt)
    const slider = visibilityHook().objects.find((o) => o.kind === 'slider')!
    assertClose(slider.alpha, 1 - dt / 240, `结束后 ${dt} ms 的身体 alpha`, 1e-9)
  }
})

/** 导入皮肤：自己带 hitcircle / hitcircleoverlay 和滑条尾的两张图（128 × 128，缩放 1）。滑条尾的圆只在这一路才画。 */
const IMPORTED_TAIL_SKIN = {
  'hitcircle.png': pngOfSize(128, 128),
  'hitcircleoverlay.png': pngOfSize(128, 128),
  'sliderendcircle.png': pngOfSize(128, 128),
  'sliderendcircleoverlay.png': pngOfSize(128, 128),
}

/** 圆 A 在 990（未判），滑条头在 1000：985 按在头上的那一下被 note lock 挡回（挡回要求按下时刻早于挡住它的圆的开始时刻，`OsuRuleset.ts:1231`），头与身体摇，球与跟随圈不摇。 */
async function runHeadRejectedShakeScenario(t: TestContext, skinFiles: Record<string, Uint8Array> | undefined): Promise<void> {
  const map = MAP_SLIDER.replace('100,100,800,5,0,0:0:0:0:', '100,100,990,5,0,0:0:0:0:')
  const { stage, renderer, ruleset } = await setup(t, map, skinFiles ? { skinFiles } : undefined)
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const s = transform.scale
  ruleset.applyInput({ kind: 'down', x: 300, y: 100, timeMs: 985 })
  const sl = ruleset.sliderStates[0]!
  assert.deepEqual(
    ruleset.rejectedPresses.map((p) => [p.timeMs, p.kind, p.sliderHead]),
    [[985, 'noteLock', true]],
    '前置：头被 note lock 挡回',
  )
  // 手算：shake 的 dt = t − 985：t = 1000（dt 15）→ +8，t = 1030（dt 45）→ −8（滑条身体的振幅 8 不乘 Scale）；球沿路径从 (300,100) 走向 (330,100)，进度 = (t − 1000) / 一段时长。
  for (const [tMs, shakeOsu] of [
    [1000, 8],
    [1030, -8],
  ] as const) {
    renderer.render(ruleset, tMs)
    const parts = sliderPartsOf(stage)
    const progress = (tMs - 1000) / sl.spanDuration
    const ballCanvas = transform.toCanvas(300 + 30 * progress, 100)
    assert.equal(parts.ball.visible, true)
    assert.equal(parts.follow.visible, true)
    assertClose(worldX(parts.ball), ballCanvas.x, `t=${tMs} 球的舞台 x 不受摇晃`, 1e-6)
    assertClose(worldX(parts.follow), ballCanvas.x, `t=${tMs} 跟随圈的舞台 x 不受摇晃`, 1e-6)
    if (skinFiles) assertClose(worldX(parts.tail), transform.toCanvas(330, 100).x + shakeOsu * s, `t=${tMs} 尾在摇`, 1e-6)
    else assert.equal(parts.tail.visible, false, `t=${tMs} 内置：尾不画圆`)
    assertClose(parts.partsShake.position.x, shakeOsu * s, `t=${tMs} 摇晃内层`, 1e-6)
    assert.equal(parts.ball.parent, parts.partsContainer, '球在部件容器里、摇晃内层外')
    assert.equal(parts.follow.parent, parts.partsContainer, '跟随圈在部件容器里、摇晃内层外')
    assert.equal(parts.tail.parent, parts.partsShake, '尾在摇晃内层里')
    const bodyContainer = layerNamed(layerNamed(stage, 'osu-objects'), 'osu-slider-body')
    assertClose((bodyContainer.children[0] as Container).position.x, shakeOsu * s, `t=${tMs} 身体在摇`, 1e-6)
  }
}

test('球与跟随圈在头被拒时不动，身体在动：它们在摇晃内层外面（官方 Ball 在 shakeContainer 外，DrawableSlider.cs:103-122）；内置下尾不画圆', async (t) => {
  await runHeadRejectedShakeScenario(t, undefined)
})

test('球与跟随圈在头被拒时不动，身体与尾在动（导入皮肤，尾的圆在摇晃内层里跟着摇）', async (t) => {
  await runHeadRejectedShakeScenario(t, IMPORTED_TAIL_SKIN)
})

test('滑条尾（导入皮肤，有 hitcircle）：圆与 overlay 照旧画（sliderendcircle 贴图、贴图尺寸、强调色），miss 后 100 ms 线性淡出（OsuLegacySkinTransformer.cs:185-187）', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SLIDER_TWO, { skinFiles: IMPORTED_TAIL_SKIN })
  assert.equal(getSkinTextureScale('hitcircle'), 1, '前置：hitcircle 来自导入皮肤')
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const D = circleDiameter(transform.scale)
  const accent = rgbOf(currentSkin.getComboColour(FIRST_OBJECT_COMBO_COLOUR_INDEX))
  const s = ruleset.sliderStates[0]!
  const tail = s.nested.find((n) => n.kind === 'tail')!

  // 尾还没判定：圆在尾的位置，用导入的 sliderendcircle / sliderendcircleoverlay，画成贴图自己的尺寸（128 / 缩放 1 × Scale × 画布缩放 = D），圆吃强调色、overlay 不吃，alpha 1。
  renderer.render(ruleset, 1500)
  let parts = sliderPartsOf(stage)
  const at = transform.toCanvas(tail.x, tail.y)
  assert.equal(parts.tail.visible, true)
  assert.equal(parts.tail.texture, getSkinTextureSync('sliderendcircle'))
  assert.equal(parts.tail.tint, accent)
  assertClose(parts.tail.width, D, '尾的圆的直径', 1e-4)
  assertClose(parts.tail.position.x, at.x, '尾的位置', 1e-6)
  assertClose(parts.tail.position.y, at.y, '尾的位置', 1e-6)
  assert.equal(parts.tail.alpha, 1)
  assert.equal(parts.tailOverlay.visible, true)
  assert.equal(parts.tailOverlay.texture, getSkinTextureSync('sliderendcircleoverlay'))
  assertClose(parts.tailOverlay.width, D, 'overlay 的直径', 1e-4)
  assert.equal(parts.tail.parent, parts.partsShake, '尾在摇晃内层里')

  // 没有输入：全部被动 miss，尾的 miss 在原地 100 ms 线性淡出（`DrawableSliderTail.cs:104-106`），到 100 ms 消失。
  advanceThrough(ruleset, 5000)
  assert.ok(tail.judged && tail.result !== null && !isHit(tail.result) && tail.judgedAtMs !== null, '前置：尾被判 miss')
  for (const dt of [0, 50]) {
    renderer.render(ruleset, tail.judgedAtMs! + dt)
    parts = sliderPartsOf(stage)
    assert.equal(parts.tail.visible, true, `尾 miss 后 ${dt} ms 还在`)
    assertClose(parts.tail.alpha, 1 - dt / 100, `尾 miss 后 ${dt} ms 的 alpha`, 1e-9)
    assertClose(parts.tailOverlay.alpha, 1 - dt / 100, `尾 miss 后 ${dt} ms 的 overlay alpha`, 1e-9)
  }
  renderer.render(ruleset, tail.judgedAtMs! + 100)
  parts = sliderPartsOf(stage)
  assert.equal(parts.tail.visible, false, '尾淡完之后隐藏')
  assert.equal(parts.tailOverlay.visible, false)
})

test('滑条尾（导入皮肤，只有 hitcircle、没有 sliderendcircle）：整体回落到 hitcircle 与 hitcircleoverlay，与 17b 之前一样', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SLIDER_ONE, {
    skinFiles: { 'hitcircle.png': pngOfSize(128, 128), 'hitcircleoverlay.png': pngOfSize(128, 128) },
  })
  renderer.render(ruleset, 1500)
  const parts = sliderPartsOf(stage)
  assert.equal(parts.tail.visible, true)
  assert.equal(parts.tail.texture, getSkinTextureSync('hitcircle'))
  assert.equal(parts.tailOverlay.visible, true)
  assert.equal(parts.tailOverlay.texture, getSkinTextureSync('hitcircleoverlay'))
})

test('滑条尾（内置）：尾没判定的整个窗口里也什么都不画，折返箭头与滑条球照旧', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SLIDER_TWO)
  assert.equal(getSkinTextureScale('hitcircle'), undefined, '前置：内置皮肤')
  for (const tMs of [900, 1000, 1500, 2000, 2400]) {
    renderer.render(ruleset, tMs)
    const parts = sliderPartsOf(stage)
    assert.equal(parts.tail.visible, false, `t=${tMs} 尾不画圆`)
    assert.equal(parts.tailOverlay.visible, false, `t=${tMs} 尾不画 overlay`)
  }
  // 折返箭头：滑条进行中、还有没判定的折返时，箭头在下一个折返点（内置、导入一样）。
  renderer.render(ruleset, 1200)
  assert.ok(visibleArrowSlots(sliderPartsOf(stage)).length >= 1, '折返箭头在场（Argon）')
  assert.equal(sliderPartsOf(stage).ball.visible, true, '滑条球照旧')
})

/** 给跟随圈测试用的读数：部件容器里的跟随圈精灵。 */
function followSpriteAt(stage: Container, renderer: OsuPlayfieldRenderer, ruleset: OsuRuleset, tMs: number): Sprite {
  renderer.render(ruleset, tMs)
  return sliderPartsOf(stage).follow
}

test('跟随圈（内置，Argon）：按下 / tick 脉冲 / 松开各时刻的缩放与透明度（ArgonFollowCircle.cs:62-97）；新纹理、加色、强调色', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SLIDER_TWO)
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const D = circleDiameter(transform.scale)
  const s = ruleset.sliderStates[0]!
  const tick = s.nested.find((n) => n.kind === 'tick')!
  // 渲染器读 ruleset 公开的状态（追踪切换、嵌套物件的判定）：这里直接写这些字段（不走输入），时间线：1000 按下，tick 命中，1800 脱手。
  s.trackingTransitions = [
    { timeMs: 1000, tracking: true },
    { timeMs: 1800, tracking: false },
  ]
  tick.judged = true
  tick.result = HitResult.LargeTickHit
  tick.judgedAtMs = tick.time
  assert.ok(tick.time > 1400 && tick.time + 240 < 1800, `前置：tick 在 ${tick.time}`)
  const accent = rgbOf(currentSkin.getComboColour(FIRST_OBJECT_COMBO_COLOUR_INDEX))

  // 手算（官方 `ArgonFollowCircle.cs`，OutQuint(p) = 1 − (1 − p)^5，OutQuint(0.25) = 0.7626953，OutQuint(0.5) = 0.96875）：
  //   按下（alpha ≈ 0 → 先瞬时 ScaleTo(1)）：scale 1 → 2.4、alpha 0 → 1，300 ms：dt 0：(1, 0)；dt 75：(1 + 1.4 × 0.7626953 = 2.0677734, 0.7626953)；dt ≥ 300：(2.4, 1)。
  //   tick 脉冲（scale ≥ 2.4 × 0.98 才脉冲）：2.4 → 2.592 用 40 ms，再 2.592 → 2.4 用 200 ms：dt 20：2.4 + 0.192 × 0.96875 = 2.586；dt 40：2.592；dt 140：2.592 − 0.192 × 0.96875 = 2.40600。
  //   松开：scale 2.4 → 2.88、alpha 1 → 0，150 ms：dt 37.5：(2.4 + 0.48 × 0.7626953 = 2.7660938, 1 − 0.7626953 = 0.2373047)；dt 150：(2.88, 0)。
  const cases: Array<[number, number, number]> = [
    [1000, 1, 0],
    [1075, 1 + 1.4 * 0.7626953125, 0.7626953125],
    [1300, 2.4, 1],
    [tick.time + 20, 2.4 + 0.192 * 0.96875, 1],
    [tick.time + 40, 2.592, 1],
    [tick.time + 140, 2.592 - 0.192 * 0.96875, 1],
    [1837.5, 2.4 + 0.48 * 0.7626953125, 1 - 0.7626953125],
    [1950, 2.88, 0],
  ]
  for (const [tMs, scale, alpha] of cases) {
    const follow = followSpriteAt(stage, renderer, ruleset, tMs)
    assert.equal(follow.visible, true, `t=${tMs} 在场`)
    assertClose(follow.width, D * scale, `t=${tMs} 跟随圈直径 = 2 · radius · 画布缩放 · ${scale}`, 1e-3)
    assertClose(follow.height, D * scale, `t=${tMs} 跟随圈高`, 1e-3)
    assertClose(follow.alpha, alpha, `t=${tMs} 跟随圈 alpha`, 1e-6)
    assert.equal(follow.texture, getSkinTextureSync('argon-followcircle'), '内置的新纹理')
    assert.equal(follow.blendMode, 'add', 'Argon 跟随圈加色（ArgonFollowCircle.cs:32）')
    assert.equal(follow.tint, accent, '乘强调色')
  }
  // 1000 之前（滑条还没开始）不在场。
  assert.equal(followSpriteAt(stage, renderer, ruleset, 999).visible, false, '滑条开始之前不画')
})

test('跟随圈（内置）：滑条尾命中 → 结束：300 ms 缩回 1，150 ms 淡出（ArgonFollowCircle.cs:81-87）', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SLIDER_TWO)
  const D = circleDiameter(createOsuPlayfieldTransform(WIDTH, HEIGHT).scale)
  const s = ruleset.sliderStates[0]!
  const tail = s.nested.find((n) => n.kind === 'tail')!
  s.trackingTransitions = [{ timeMs: 1000, tracking: true }]
  tail.judged = true
  tail.result = HitResult.SliderTailHit
  tail.judgedAtMs = s.endTime - 36 // 尾的判定比滑条结束早一个宽容；结束动画从滑条自己的结束时刻起（FollowCircle.cs:83-88）
  // 手算：结束前 100 ms：(2.4, 1)；dt 75：scale = 2.4 − 1.4 × OutQuint(0.25) = 2.4 − 1.0677734 = 1.3322266，
  //       alpha = (1 − OutQuint(0.5)) × 滑条整体的 240 ms 淡出 (1 − 75/240) = 0.03125 × 0.6875；
  //       dt 150：scale = 2.4 − 1.4 × OutQuint(0.5) = 1.04375，alpha 0。
  // 325：跟随圈是滑条的孩子，乘滑条整体的淡出（`ArgonFollowCircle.cs:62-97`；整体 `FadeOut(240)` 在 `DrawableSlider.cs:365`）。旧版（325 前）没乘，这里的期望值是新的。
  const cases: Array<[number, number, number]> = [
    [s.endTime - 100, 2.4, 1],
    [s.endTime, 2.4, 1],
    [s.endTime + 75, 2.4 - 1.4 * 0.7626953125, (1 - 0.96875) * (1 - 75 / 240)],
    [s.endTime + 150, 2.4 - 1.4 * 0.96875, 0],
  ]
  for (const [tMs, scale, alpha] of cases) {
    const follow = followSpriteAt(stage, renderer, ruleset, tMs)
    assertClose(follow.width, D * scale, `t=${tMs} 直径`, 1e-3)
    assertClose(follow.alpha, alpha, `t=${tMs} alpha`, 1e-6)
  }
})

/** 滑条体在画布上的包围盒宽度（身体内层的第一个孩子是路径本身，`body.root`）。 */
function sliderBodyWidth(stage: Container): number {
  const shake = sliderPartsOf(stage).bodyContainer.children[0] as Container
  return (shake.children[0] as Container).getBounds().width
}

function sliderBodyWidthAt(stage: Container, renderer: OsuPlayfieldRenderer, ruleset: OsuRuleset, tMs: number): number {
  renderer.render(ruleset, tMs)
  return sliderBodyWidth(stage)
}

test('滑条体（325）：命中后 40 ms 线性淡出，再乘整体 240 ms 淡出（DrawableSlider.cs:359-365）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SLIDER_ONE)
  const s = ruleset.sliderStates[0]!
  s.head.judged = true
  s.head.result = HitResult.Great
  s.head.judgedAtMs = s.startTime
  const bodyAt = (tMs: number): number => {
    renderer.render(ruleset, tMs)
    return feedbackHook().sliders.find((x) => x.index === s.index)!.bodyAlpha
  }
  assertClose(bodyAt(s.endTime - 1), 1, '结束前不淡出')
  assertClose(bodyAt(s.endTime + 20), (1 - 20 / 240) * (1 - 20 / 40), '判定后 20 ms：整体 240 ms 的 1 − 20/240 乘上体 40 ms 的 1 − 20/40')
  assertClose(bodyAt(s.endTime + 40), 0, '判定后 40 ms 体已经没有')
})

test('滑条体（325）：头没打中时没有那 40 ms 淡出，只有整体 240 ms；整条不收回（DrawableSlider.cs:265-268、351-365）', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SLIDER_ONE)
  const s = ruleset.sliderStates[0]!
  s.head.judged = true
  s.head.result = HitResult.Miss
  s.head.judgedAtMs = s.startTime + 150
  const full = sliderBodyWidthAt(stage, renderer, ruleset, s.startTime + 100)
  const afterEnd = sliderBodyWidthAt(stage, renderer, ruleset, s.endTime + 100)
  assert.ok(Math.abs(afterEnd - full) < 1, `头没打中：结束后 100 ms 的体宽 ${afterEnd} 应等于整条 ${full}`)
  assertClose(feedbackHook().sliders.find((x) => x.index === s.index)!.bodyAlpha, 1 - 100 / 240, '头没打中：只有整体 240 ms 淡出')
})

/** 滑条体在画布上的右边缘（含圆头）。 */
function sliderBodyRightAt(stage: Container, renderer: OsuPlayfieldRenderer, ruleset: OsuRuleset, tMs: number): number {
  renderer.render(ruleset, tMs)
  const shake = sliderPartsOf(stage).bodyContainer.children[0] as Container
  const b = (shake.children[0] as Container).getBounds()
  return b.x + b.width
}

test('蛇形出现（325）：直线滑条的体按 preempt / 3 从头往尾生长（AR 8：750 / 3 = 250 ms），不是按淡入时长', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SLIDER_ONE.replace('ApproachRate:5', 'ApproachRate:8'))
  const s = ruleset.sliderStates[0]!
  assert.equal(s.preemptMs, 750)
  const scale = createOsuPlayfieldTransform(WIDTH, HEIGHT).scale
  const full = sliderBodyRightAt(stage, renderer, ruleset, s.startTime + 100)
  // 蛇形出现 125 ms = preempt / 3 的一半：可见段到路径的中点，右边缘比整条少半条路径（直线，两端的圆头相同，所以差值就是路径差）。
  // 旧做法按淡入（400 ms）的进度是 125 / 400 ≈ 0.31，差值会是 0.69 条路径，这里就红。
  const half = sliderBodyRightAt(stage, renderer, ruleset, s.startTime - s.preemptMs + 125)
  assertClose(full - half, (s.geometry.distance / 2) * scale, '右边缘少了半条路径（画布像素）', 1)
})

test('跟随圈（导入皮肤，sliderfollowcircle 来自导入）：39m 起画旧版四态——normal 混合，按下 scale 1 → 2（Out）、alpha 0 → 1（60 ms），显示尺寸 × 0.5 × scale', async (t) => {
  // 此前（17b）这一路画静态的圈（追踪时 2·radius·1.1 与 alpha 0.9，未追踪时 2·followRadius 与 0.4）：不是官方行为，39m 换成 `LegacyFollowCircle`（`LegacyFollowCircle.cs:23-58`）。
  const { stage, renderer, ruleset } = await setup(t, MAP_SLIDER_ONE, { skinFiles: { 'sliderfollowcircle.png': pngOfSize(256, 256) } })
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const D = circleDiameter(transform.scale)
  const s = ruleset.sliderStates[0]!
  s.trackingTransitions = [{ timeMs: s.startTime, tracking: true }]
  // 手算：图 256 × 0.5 = 128 = 圈直径，所以屏上直径 = D × scale。按下后 30 ms：scale = 1 + Out(30 / 180) = 1 + 0.1666667 × 1.8333333 = 1.3055556，alpha = 30 / 60 = 0.5；
  // 180 ms 起 scale 2；60 ms 起 alpha 1。
  const at30 = followSpriteAt(stage, renderer, ruleset, s.startTime + 30)
  assert.equal(at30.blendMode, 'normal')
  assert.equal(at30.tint, 0xffffff)
  assertClose(at30.width, D * 1.3055556, '按下后 30 ms 的直径', 1e-3)
  assertClose(at30.alpha, 0.5, '按下后 30 ms 的 alpha', 1e-6)
  const at200 = followSpriteAt(stage, renderer, ruleset, s.startTime + 200)
  assertClose(at200.width, D * 2, '按下 180 ms 后的直径', 1e-3)
  assertClose(at200.alpha, 1, '按下 60 ms 后的 alpha', 1e-9)
})

// ---------------------------------------------------------------------------------------------
// 判定文字、环爆、tick miss 圆点、跟随点顺序与导入皮肤、判定层池化
// ---------------------------------------------------------------------------------------------
//
// 出处（`pinned-b11b274d`）：`ArgonJudgementPiece.cs:46-169`（Bold 20、字距 5、加色；命中文字 300 ms OutQuint 淡入、1800 ms OutQuint 放大到 1.2；miss 缩放 1.6 → 1 用 100 ms In、
// 下落 100 用 800 ms InQuint、旋转 40° 用 800 ms InQuint；整体 800 ms 线性淡出；环爆 1000 ms OutQuint 淡出、环 600 ms OutQuint 从 0.3 倍距离飞到完整距离）、
// `ArgonJudgementPieceSliderTickMiss.cs:35-47`（圆点直径 12、加色、缩放 1.4 → 1 用 150 ms Out、600 ms 线性淡出）、`OsuArgonSkinTransformer.cs:32-38`（哪些判定出文字、哪些出圆点）、
// `OsuPlayfield.cs:60-87`（层序与 8 个判定池）、`DrawableOsuJudgement.cs:51-59`（位置与缩放）。

/** 注入的判定色表：每一格都不同，读错一格（比如 Ok 读成 Great）测试就红。 */
const JUDGE_COLOURS = { great: 0x112233, ok: 0x445566, meh: 0x778899, miss: 0xaabbcc, ignoreMiss: 0xddeeff }

/** 四个圆相距很远（不堆叠、判定窗口互不重叠）：1000 Great、2000 Ok、3000 Meh、4000 被动 Miss（OD 5：Great ±50、Ok ±100、Meh ±150）。 */
const MAP_JUDGE = `osu file format v14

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
100,100,1000,1,0,0:0:0:0:
200,250,2000,1,0,0:0:0:0:
300,100,3000,1,0,0:0:0:0:
400,250,4000,1,0,0:0:0:0:
`

/** 按 5 ms 一步把整张谱面的判定推到 `endMs`：每一步先施加这一刻的输入，再推进（被动 miss 的判定时刻因此是真实的、不是一步推到底的终点）。 */
function playScript(ruleset: OsuRuleset, events: readonly OsuInputEvent[], endMs: number): void {
  for (let t = 0; t <= endMs; t += 5) {
    for (const e of events) if (e.timeMs === t) ruleset.applyInput(e)
    ruleset.advance(t)
  }
}

/** 判定文字（`osu-judgement-above` 里可见的 Text）。 */
function judgementTexts(stage: Container): Text[] {
  return layerNamed(stage, 'osu-judgement-above').children.filter((c) => c instanceof Text && c.visible) as Text[]
}

/** tick miss 圆点（`osu-judgement-above` 里可见、纹理是圆点图的精灵）。 */
function judgementDots(stage: Container): Sprite[] {
  const dotTexture = getSkinTextureSync('argon-judgement-dot')
  return layerNamed(stage, 'osu-judgement-above').children.filter((c) => !(c instanceof Text) && c.visible && (c as Sprite).texture === dotTexture) as Sprite[]
}

/** 环爆的环（`osu-judgement-below` 里可见的精灵）。 */
function judgementRings(stage: Container): Sprite[] {
  return layerNamed(stage, 'osu-judgement-below').children.filter((c) => c.visible) as Sprite[]
}

/** 渲染到 `tMs`：与上一次读数之间按 20 ms 一帧补渲染（回池发生在帧与帧之间，和真实播放一致），最后一帧正好落在 `tMs`。读数时刻必须升序。 */
function makeFrameAt(renderer: OsuPlayfieldRenderer, ruleset: OsuRuleset): (tMs: number) => void {
  let last = 0
  return (tMs) => {
    for (let f = last + 20; f < tMs; f += 20) renderer.render(ruleset, f)
    renderer.render(ruleset, tMs)
    last = tMs
  }
}

test('判定文字（Argon，内置外观）：GREAT / OK / MEH / MISS 的文字、颜色、位置、字号、字距、透明度；miss 的缩放、下落与旋转；环的个数；颜色表只读一次；四个判定复用同一个文字节点', async (t) => {
  let colourReads = 0
  const { stage, renderer, ruleset } = await setup(t, MAP_JUDGE, {
    feedback: {
      judgement: {
        readJudgementColours: () => {
          colourReads += 1
          return JUDGE_COLOURS
        },
        random: () => 0.5,
      },
    },
  })
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  // 判定文字的缩放 = HitObject.Scale（`DrawableOsuJudgement.cs:51-59`）× 画布缩放；官方的 20 号字、字距 5 都在这个缩放里。
  const k = SCALE_CS5 * transform.scale
  playScript(
    ruleset,
    [
      { kind: 'down', x: 100, y: 100, timeMs: 1000 },
      { kind: 'up', x: 100, y: 100, timeMs: 1010 },
      { kind: 'down', x: 200, y: 250, timeMs: 2075 },
      { kind: 'up', x: 200, y: 250, timeMs: 2085 },
      { kind: 'down', x: 300, y: 100, timeMs: 3125 },
      { kind: 'up', x: 300, y: 100, timeMs: 3135 },
    ],
    4600,
  )
  const [c0, c1, c2, c3] = ruleset.circleStates as [OsuCircleState, OsuCircleState, OsuCircleState, OsuCircleState]
  assert.deepEqual(
    [c0.result, c1.result, c2.result, c3.result],
    [HitResult.Great, HitResult.Ok, HitResult.Meh, HitResult.Miss],
    '前置：偏移 0 → Great，75 → Ok，125 → Meh，没有输入 → Miss',
  )
  const frameAt = makeFrameAt(renderer, ruleset)
  /** 读一个时刻：这一刻只该有一个判定文字；环的个数与颜色一并核。 */
  const readOne = (tMs: number, ringCount: number, ringColour: number): Text => {
    frameAt(tMs)
    const texts = judgementTexts(stage)
    assert.equal(texts.length, 1, `t=${tMs} 只有一个判定文字在场`)
    const rings = judgementRings(stage)
    assert.equal(rings.length, ringCount, `t=${tMs} 环的个数`)
    for (const ring of rings) assert.equal(ring.tint, ringColour, `t=${tMs} 环的颜色`)
    return texts[0]!
  }
  const sizeOf = (text: Text): number => (text.style.fontSize as number) * text.scale.x
  const spacingOf = (text: Text): number => (text.style.letterSpacing as number) * text.scale.x

  // 命中：整体 800 ms 线性淡出，文字 300 ms OutQuint 淡入、1800 ms OutQuint 从 1 放大到 1.2（Argon 两个轴一起动）。
  // 手算 GREAT：dt 300 → 放大 1 + 0.2 × (1 − (5/6)^5) = 1.1196244，alpha = (1 − 300/800) × 1 = 0.625；
  //            dt 700 → 放大 1 + 0.2 × (1 − (0.61111)^5) = 1.1829548，alpha = 0.125；dt 0 → alpha 0（文字还没淡入）。
  const cases: Array<{ c: OsuCircleState; word: string; colour: number; rings: number; x: number; y: number; dts: number[] }> = [
    { c: c0, word: 'GREAT', colour: JUDGE_COLOURS.great, rings: 8, x: 100, y: 100, dts: [0, 300, 700] },
    { c: c1, word: 'OK', colour: JUDGE_COLOURS.ok, rings: 4, x: 200, y: 250, dts: [0, 100] },
    { c: c2, word: 'MEH', colour: JUDGE_COLOURS.meh, rings: 3, x: 300, y: 100, dts: [200] },
  ]
  for (const { c, word, colour, rings, x, y, dts } of cases) {
    const centre = transform.toCanvas(x, y)
    for (const dt of dts) {
      const text = readOne(c.judgedAtMs! + dt, rings, colour)
      const textScale = 1 + 0.2 * outQuint(dt / 1800)
      assert.equal(text.text, word, `${word} 的文字`)
      assert.equal(text.tint, colour, `${word} 的颜色`)
      assertClose(text.position.x, centre.x, `${word} dt=${dt} 位置 x（圆心）`, 1e-4)
      assertClose(text.position.y, centre.y, `${word} dt=${dt} 位置 y（圆心）`, 1e-4)
      assertClose(sizeOf(text), 20 * k * textScale, `${word} dt=${dt} 实际字号 = 20 × Scale × 画布缩放 × 放大`, 1e-4)
      assertClose(spacingOf(text), 5 * k * textScale, `${word} dt=${dt} 实际字距`, 1e-4)
      assertClose(text.alpha, (1 - dt / 800) * outQuint(dt / 300), `${word} dt=${dt} alpha`, 1e-4)
      assert.equal(text.blendMode, 'add', '文字是加色（ArgonJudgementPiece.cs:51）')
      assert.equal(text.style.fontWeight, 'bold', 'Bold')
      assert.equal(text.rotation, 0)
    }
  }

  // miss：本体缩放 1.6 → 1（100 ms，In = 二次缓入）、下落 100 osu 像素（800 ms InQuint）、旋转 40°（800 ms InQuint）、整体 800 ms 线性淡出；文字自己不放大、不淡入。
  // 手算：dt 50 → 缩放 1.6 − 0.6 × 0.25 = 1.45；dt 400 → 缩放 1，下落 100 × 0.5^5 = 3.125，旋转 40 × 0.03125 = 1.25°，alpha 0.5；
  //       dt 700 → 下落 100 × 0.875^5 = 51.2909，旋转 20.5164°，alpha 0.125。
  const centre3 = transform.toCanvas(400, 250)
  for (const dt of [0, 50, 400, 700]) {
    const text = readOne(c3.judgedAtMs! + dt, 0, JUDGE_COLOURS.miss)
    const pieceScale = 1.6 - 0.6 * inQuad(dt / 100)
    assert.equal(text.text, 'MISS')
    assert.equal(text.tint, JUDGE_COLOURS.miss)
    assertClose(text.position.x, centre3.x, `MISS dt=${dt} 位置 x`, 1e-4)
    assertClose(text.position.y, centre3.y + 100 * inQuint(dt / 800) * k, `MISS dt=${dt} 位置 y（圆心 + 下落）`, 1e-4)
    assertClose(sizeOf(text), 20 * k * pieceScale, `MISS dt=${dt} 实际字号`, 1e-4)
    assertClose(spacingOf(text), 5 * k * pieceScale, `MISS dt=${dt} 实际字距`, 1e-4)
    assertClose(text.rotation, ((40 * inQuint(dt / 800)) * Math.PI) / 180, `MISS dt=${dt} 旋转`, 1e-9)
    assertClose(text.alpha, 1 - dt / 800, `MISS dt=${dt} alpha`, 1e-9)
  }
  frameAt(c3.judgedAtMs! + 800)
  assert.equal(judgementTexts(stage).length, 0, '800 ms 之后判定文字不在场')
  assert.equal(judgementRings(stage).length, 0)
  assert.equal(colourReads, 1, '颜色表只在构造时读一次，之后每帧都不再读')
  const pool = hook().pools.judgementText
  assert.deepEqual(pool, { live: 0, free: 1 }, '四个判定的窗口互不重叠、逐帧渲染：同一个文字节点被复用，池里只有 1 个')
})

test('判定层：层序（环爆在物件层之下，文字与圆点在物件层之上）；LargeTickHit / SliderTailHit / Good / Perfect 不出文字也不出环；LargeTickMiss 与 IgnoreMiss 出圆点', async (t) => {
  const map = `osu file format v14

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
100,100,500,1,0,0:0:0:0:
200,200,1000,2,0,L|400:200,1,200
`
  const { stage, renderer, ruleset } = await setup(t, map, { feedback: { judgement: { readJudgementColours: () => JUDGE_COLOURS, random: () => 0.5 } } })
  const labels = stage.children.map((c) => c.label).filter((l) => l.startsWith('osu-'))
  // 17c：边框在最底（`OsuPlayfield.cs:62-65`），光标层在判定层之上（`Playfield.cs:146`）；其余四层的相对顺序不变。
  // 326：approach circle 的单独一层（官方 `approachCircles`，`OsuPlayfield.cs:73`，在物件层与判定层之上）插在判定层与光标之间。
  // 330：转盘层（官方 `spinnerProxies`，`OsuPlayfield.cs:60-74`）在边框之后、跟随点层之前。
  assert.deepEqual(
    labels,
    ['osu-playfield-border', 'osu-spinner-layer', 'osu-follow-points', 'osu-judgement-below', 'osu-objects', 'osu-judgement-above', 'osu-approach', 'osu-cursor'],
    '官方 OsuPlayfield.cs:60-74 的层序（326 起含 approach 层，330 起含转盘层）',
  )
  const circle = ruleset.circleStates.find((c) => c.sliderRef === null)!
  const slider = ruleset.sliderStates[0]!
  const tick = slider.nested.find((n) => n.kind === 'tick')!
  const tail = slider.nested.find((n) => n.kind === 'tail')!
  // 这些判定不经输入：直接写 ruleset 公开的状态（渲染器只读它们）。
  circle.judged = true
  circle.result = HitResult.Perfect
  circle.judgedAtMs = 500
  tick.judged = true
  tick.result = HitResult.LargeTickHit
  tick.judgedAtMs = tick.time
  tail.judged = true
  tail.result = HitResult.SliderTailHit
  tail.judgedAtMs = slider.endTime
  const none = (tMs: number, what: string): void => {
    renderer.render(ruleset, tMs)
    assert.equal(judgementTexts(stage).length, 0, `${what}：不出文字`)
    assert.equal(judgementRings(stage).length, 0, `${what}：不出环`)
    assert.equal(judgementDots(stage).length, 0, `${what}：不出圆点`)
  }
  none(550, 'Perfect（8 个判定池之外）')
  circle.result = HitResult.Good
  none(550, 'Good（8 个判定池之外）')
  // 对照：同一个圆改成 Great 就有文字和 8 个环——上面的「没有」不是因为什么都画不出来。
  circle.result = HitResult.Great
  renderer.render(ruleset, 550)
  assert.deepEqual(
    judgementTexts(stage).map((x) => x.text),
    ['GREAT'],
  )
  assert.equal(judgementRings(stage).length, 8)
  none(tick.time + 50, 'LargeTickHit（圆的窗口已过）')
  none(slider.endTime + 50, 'SliderTailHit')
  // 对照：tick 改成 LargeTickMiss 出一个圆点；尾再改成 IgnoreMiss 又多一个（tick 的圆点 264 ms 还在）。
  tick.result = HitResult.LargeTickMiss
  renderer.render(ruleset, tick.time + 50)
  assert.equal(judgementDots(stage).length, 1, 'LargeTickMiss 出圆点')
  tail.result = HitResult.IgnoreMiss
  renderer.render(ruleset, slider.endTime + 50)
  assert.equal(judgementDots(stage).length, 2, 'IgnoreMiss 也出圆点（tick 的那个还在）')
  assert.equal(judgementTexts(stage).length, 0, '圆点不是文字')
})

test('环爆（固定随机序列）：Great 4 个小环 + 4 个大环；位置 = 圆心 + 方向 × 距离 × (0.3 + 0.7 × OutQuint(dt / 600))；尺寸 9 / 14 × Scale；透明度 = (1 − OutQuint(dt / 1000)) × (1 − dt / 800)', async (t) => {
  // 随机序列：每个环先抽方向（弧度制直接取 360 × u，官方 `ArgonJudgementPiece.cs:153` 把 [0, 360) 的数当弧度）、再抽距离（travel / 2 + travel / 2 × u，Great 的 travel = 52）。
  const sequence: number[] = []
  for (let i = 0; i < 8; i++) sequence.push(i / 8, 0.25 + 0.1 * i)
  let used = 0
  const { stage, renderer, ruleset } = await setup(t, MAP_ARGON_HIT, {
    feedback: { judgement: { readJudgementColours: () => JUDGE_COLOURS, random: () => sequence[used++] ?? 0 } },
  })
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const k = SCALE_CS5 * transform.scale
  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1000 })
  assert.equal(ruleset.circleStates[0]!.result, HitResult.Great)
  const centre = transform.toCanvas(256, 192)
  // 手算环 0（u1 = 0 → 方向 0 弧度，u2 = 0.25 → 距离 26 + 26 × 0.25 = 32.5）：dt 0 → 比例 0.3，x 偏移 9.75；
  //   dt 100 → 比例 0.3 + 0.7 × (1 − (5/6)^5) = 0.7186854，x 偏移 23.3572；dt 600 → 比例 1，x 偏移 32.5；alpha：dt 100 → 0.9^5 × (1 − 100/800) = 0.5167。
  const dtList = [0, 100, 600, 799]
  let first = true
  for (const dt of dtList) {
    renderer.render(ruleset, 1000 + dt)
    const rings = judgementRings(stage)
    assert.equal(rings.length, 8, `dt=${dt} 环的个数`)
    if (first) assert.equal(used, 16, '8 个环各抽两次（方向、距离）')
    first = false
    const ratio = 0.3 + 0.7 * outQuint(dt / 600)
    const alpha = (1 - outQuint(dt / 1000)) * (1 - dt / 800)
    for (let i = 0; i < 8; i++) {
      const ring = rings[i]!
      const direction = 360 * (i / 8)
      const distance = 26 + 26 * (0.25 + 0.1 * i)
      assert.equal(ring.texture, getSkinTextureSync(i < 4 ? 'argon-judgement-ring-small' : 'argon-judgement-ring-large'), `环 ${i}：前四个小环、后四个大环`)
      assertClose(ring.position.x, centre.x + Math.cos(direction) * distance * ratio * k, `dt=${dt} 环 ${i} x`, 1e-4)
      assertClose(ring.position.y, centre.y + Math.sin(direction) * distance * ratio * k, `dt=${dt} 环 ${i} y`, 1e-4)
      assertClose(ring.width, (i < 4 ? 9 : 14) * k, `环 ${i} 尺寸`, 1e-4)
      assertClose(ring.height, (i < 4 ? 9 : 14) * k, `环 ${i} 尺寸（高）`, 1e-4)
      assertClose(ring.alpha, alpha, `dt=${dt} 环 ${i} alpha`, 1e-4)
      assert.equal(ring.tint, JUDGE_COLOURS.great)
      assert.equal(ring.blendMode, 'add', '环是加色（ArgonJudgementPiece.cs:115）')
    }
  }
  renderer.render(ruleset, 1800)
  assert.equal(judgementRings(stage).length, 0, '800 ms 之后环不在场')
  assert.equal(used, 16, '之后没有再抽随机数')
})

test('tick miss 圆点（Argon）：LargeTickMiss 在 tick 的位置、IgnoreMiss 在尾的位置（不是头）；缩放 1.4 → 1（150 ms Out）、600 ms 线性淡出、加色、各自的判定色', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SLIDER_ONE, { feedback: { judgement: { readJudgementColours: () => JUDGE_COLOURS, random: () => 0.5 } } })
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const k = SCALE_CS5 * transform.scale
  advanceThrough(ruleset, 3000)
  const s = ruleset.sliderStates[0]!
  const tick = s.nested.find((n) => n.kind === 'tick')!
  const tail = s.nested.find((n) => n.kind === 'tail')!
  assert.equal(tick.result, HitResult.LargeTickMiss, '前置：没有输入，tick 被判 LargeTickMiss')
  assert.equal(tail.result, HitResult.IgnoreMiss, '前置：尾被判 IgnoreMiss')
  assert.ok(tick.x === 340 && tail.x === 400 && s.head.x === 200, '前置：头、tick、尾在不同的位置')
  const tickAt = transform.toCanvas(tick.x, tick.y)
  const tailAt = transform.toCanvas(tail.x, tail.y)
  // 手算：圆点直径 12 osu 像素 × Scale × 画布缩放 × 缩放；缩放 = 1.4 − 0.4 × (1 − (1 − p)²)，p = dt / 150：dt 75 → 1.4 − 0.4 × 0.75 = 1.1；dt ≥ 150 → 1。alpha = 1 − dt / 600。
  const times = new Set<number>()
  for (const h of [tick.judgedAtMs!, tail.judgedAtMs!]) for (const dt of [0, 75, 150, 300, 599, 600]) times.add(h + dt)
  const frameAt = makeFrameAt(renderer, ruleset)
  const checkOne = (dots: Sprite[], at: { x: number; y: number }, hitMs: number, tMs: number, colour: number, what: string): void => {
    const dot = dots.find((d) => Math.abs(d.position.x - at.x) < 1e-6 && Math.abs(d.position.y - at.y) < 1e-6)
    const dt = tMs - hitMs
    if (dt < 0 || dt >= 600) {
      assert.equal(dot, undefined, `${what} t=${tMs}：不在窗口里，没有圆点`)
      return
    }
    assert.ok(dot, `${what} t=${tMs}：圆点在场`)
    const scale = 1.4 - 0.4 * outQuad(dt / 150)
    assertClose(dot!.width, 12 * k * scale, `${what} dt=${dt} 直径`, 1e-4)
    assertClose(dot!.height, 12 * k * scale, `${what} dt=${dt} 直径（高）`, 1e-4)
    assertClose(dot!.alpha, 1 - dt / 600, `${what} dt=${dt} alpha`, 1e-9)
    assert.equal(dot!.tint, colour, `${what} 颜色`)
    assert.equal(dot!.blendMode, 'add', '圆点是加色（ArgonJudgementPieceSliderTickMiss.cs:35）')
  }
  for (const tMs of [...times].sort((a, b) => a - b)) {
    frameAt(tMs)
    const dots = judgementDots(stage)
    checkOne(dots, tickAt, tick.judgedAtMs!, tMs, JUDGE_COLOURS.miss, 'tick（LargeTickMiss，红）')
    checkOne(dots, tailAt, tail.judgedAtMs!, tMs, JUDGE_COLOURS.ignoreMiss, '尾（IgnoreMiss，灰）')
    for (const d of dots) assert.ok(!(Math.abs(d.position.x - transform.toCanvas(s.head.x, s.head.y).x) < 1e-6), '头的位置上没有圆点（头的 miss 是文字）')
  }
})

/** 只有一个转盘（1000–2000）、CS 3 的谱面：没有圆、没有滑条，判定文字的缩放只能来自谱面 CS。 */
const MAP_SPINNER_ONLY_CS3 = `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:3
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
256,192,1000,12,0,2000,0:0:0:0:
`

test('判定文字（转盘）：只有转盘、CS 不是 5 的谱面，文字缩放 = 该 CS 的 HitObject.Scale（DrawableOsuJudgement.cs:59），不用圆或滑条推、也没有 0.5 兜底', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SPINNER_ONLY_CS3, { feedback: { judgement: { readJudgementColours: () => JUDGE_COLOURS, random: () => 0.5 } } })
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  // 手算：CS 3 的 Scale = (1 + 0.7 × 0.4) / 2 × 1.00041 = 0.64 × 1.00041 = 0.6402624（不是 CS 5 的 0.500205，也不是兜底的 0.5）。
  const k = 0.6402624 * transform.scale
  playScript(ruleset, [], 2300)
  const spinner = ruleset.spinnerStates[0]!
  assert.ok(spinner.judged && spinner.result === HitResult.Miss, '前置：没有输入，转盘在结束时刻被判 Miss')
  assert.equal(ruleset.circleStates.length + ruleset.sliderStates.length, 0, '前置：谱面里只有转盘')
  const frameAt = makeFrameAt(renderer, ruleset)
  // miss 文字：缩放 1.6 → 1 用 100 ms，100 ms 之后是 1；字号 = 20 × k（栅格化在 1.6 倍上、之后缩小，字号 × 缩放才是屏上大小）。
  for (const tMs of [spinner.endTime + 100, spinner.endTime + 300]) {
    frameAt(tMs)
    const texts = judgementTexts(stage)
    assert.equal(texts.length, 1, `t=${tMs} 转盘的判定文字在场`)
    const text = texts[0]!
    assert.equal(text.text, 'MISS')
    const onScreenSize = (text.style.fontSize as number) * text.scale.x
    assertClose(onScreenSize / (20 * k), 1, `t=${tMs} 文字的屏上字号 / (20 × CS 3 的 Scale × 画布缩放)`, 1e-5)
    assertClose(((text.style.letterSpacing as number) * text.scale.x) / (5 * k), 1, `t=${tMs} 字距 / (5 × Scale × 画布缩放)`, 1e-5)
  }
})

/** 圆 A（滑条，300,100）与圆 B（100,300）同在 1000，圆 D（400,300）在 2000；文件里 A 在 B 前。 */
const MAP_FOLLOW_ORDER = `osu file format v14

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
300,100,1000,2,0,L|330:100,1,30
100,300,1000,1,0,0:0:0:0:
400,300,2000,1,0,0:0:0:0:
`

test('跟随点：同一时刻的物件按谱面顺序连（官方 FollowPointRenderer.cs:61-73 按加入顺序），不是按种类', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_FOLLOW_ORDER)
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const slider = ruleset.sliderStates[0]!
  const circleB = ruleset.circleStates.find((c) => c.sliderRef === null && c.time === 1000)!
  const circleD = ruleset.circleStates.find((c) => c.sliderRef === null && c.time === 2000)!
  assert.deepEqual([slider.beatmapOrder, circleB.beatmapOrder, circleD.beatmapOrder], [0, 1, 2], '前置：谱面顺序 滑条 → 圆 B → 圆 D')
  // 正确的顺序 滑条 → B → D：连线 滑条尾→B（持续时间为负，早已消失）与 B → D（(100,300) → (400,300)，水平）。
  // 若按种类先排圆再排滑条，顺序是 B → 滑条 → D：连线 滑条尾 (330,100) → D (400,300) 是斜线，那会让 y 不都是 300。
  // 手算 B → D：长 300，d = 48、80、…、240（< 300 − 32 = 268）共 7 个点，f = d / 300，淡出时刻 = 1000 + f × 1000，点在淡出时刻 + 400 之后消失；
  //   t = 1700 在场的是淡出时刻 ∈ (1300, 2500) 的点：d = 112、144、176、208、240（淡出 1373、1480、1587、1693、1800），都已走到终点 x = 100 + d。
  renderer.render(ruleset, 1700)
  const visible = layerNamed(stage, 'osu-follow-points').children.filter((c) => c.visible) as Sprite[]
  assert.equal(visible.length, 5, 't=1700 在场的跟随点数')
  const xs = visible.map((c) => c.position.x).sort((a, b) => a - b)
  const want = [212, 244, 276, 308, 340].map((x) => transform.toCanvas(x, 300).x)
  for (let i = 0; i < 5; i++) assertClose(xs[i]!, want[i]!, `第 ${i + 1} 个点的 x`, 1e-4)
  for (const c of visible) assertClose(c.position.y, transform.toCanvas(100, 300).y, '点都在 y = 300 的水平线上', 1e-4)
})

test('跟随点（导入皮肤，followpoint 来自导入）：normal 混合，尺寸 = 贴图尺寸 / 缩放 × Scale × 画布缩放（不是 Argon 的 12 × 8 加色箭头）', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_FOLLOW, { skinFiles: { 'followpoint.png': pngOfSize(32, 16) } })
  assert.equal(getSkinTextureScale('followpoint'), 1, '前置：followpoint 来自导入皮肤')
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  renderer.render(ruleset, 1200)
  const visible = layerNamed(stage, 'osu-follow-points').children.filter((c) => c.visible) as Sprite[]
  assert.equal(visible.length, 4, '跟随点个数不变（几何与皮肤无关）')
  for (const c of visible) {
    assert.equal(c.blendMode, 'normal', '导入的跟随点是 normal 混合')
    assert.equal(c.texture.width, 32, '39m：贴图取自 `create()` 解出的旧版跟随点帧（32 × 16，没超过 128 × 64 的上限，不裁）')
    // 停稳之后缩放 = HitObject.Scale = 0.500205：32 × 0.500205 × 画布缩放、16 × 0.500205 × 画布缩放。
    assertClose(c.width, 32 * SCALE_CS5 * transform.scale, '宽', 1e-4)
    assertClose(c.height, 16 * SCALE_CS5 * transform.scale, '高', 1e-4)
  }
})

/** 池化用的谱面：Great（圆）、Ok（圆）、整条没动的滑条（头 miss、tick miss、尾 IgnoreMiss）、没动的转盘（miss）、被动 miss 的圆；文字、环、圆点三个池都用到。 */
const MAP_POOL_JUDGE = `osu file format v14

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
100,100,1000,1,0,0:0:0:0:
300,100,1800,1,0,0:0:0:0:
200,250,2600,2,0,L|400:250,1,200
256,192,3800,12,0,4200,0:0:0:0:
120,80,5000,1,0,0:0:0:0:
`

test('池化（判定层）：同一张谱面带判定播放两轮（每轮一个新的 ruleset），第二轮工厂新建数为 0，七个池的 live + free 都不增长，轮末全部回池', async (t) => {
  const { renderer } = await setup(t, MAP_POOL_JUDGE, { feedback: { judgement: { readJudgementColours: () => JUDGE_COLOURS, random: () => 0.37 } } })
  const events: OsuInputEvent[] = [
    { kind: 'down', x: 100, y: 100, timeMs: 1000 },
    { kind: 'up', x: 100, y: 100, timeMs: 1010 },
    { kind: 'down', x: 300, y: 100, timeMs: 1875 },
    { kind: 'up', x: 300, y: 100, timeMs: 1885 },
  ]
  const round = (): OsuRuleset => {
    const r = new OsuRuleset()
    r.loadBeatmap(parseBeatmap(MAP_POOL_JUDGE, { onWarning: () => {} }))
    for (let tMs = 0; tMs <= 6400; tMs += 5) {
      for (const e of events) if (e.timeMs === tMs) r.applyInput(e)
      r.advance(tMs)
      if (tMs % 20 === 0) renderer.render(r, tMs)
    }
    return r
  }
  const r1 = round()
  assert.equal(r1.circleStates[0]!.result, HitResult.Great, '前置：第一个圆 Great')
  assert.equal(r1.circleStates[1]!.result, HitResult.Ok, '前置：第二个圆 Ok')
  const first = hook()
  assert.ok(first.pools.judgementText.live + first.pools.judgementText.free > 0, '第一轮用到了判定文字池')
  assert.ok(first.pools.judgementRing.live + first.pools.judgementRing.free > 0, '第一轮用到了环池')
  assert.ok(first.pools.judgementDot.live + first.pools.judgementDot.free > 0, '第一轮用到了圆点池')
  round()
  const second = hook()
  assert.deepEqual(second.created, first.created, '第二轮的新建数（按种类）为 0')
  for (const name of ['circle', 'slider', 'spinner', 'follow', 'judgementText', 'judgementRing', 'judgementDot'] as const) {
    const a = first.pools[name]
    const b = second.pools[name]
    assert.equal(b.live + b.free, a.live + a.free, `${name} 池的 live + free`)
    assert.equal(b.live, 0, `${name} 池轮末全部回池`)
  }
})

// ---------------------------------------------------------------------------------------------
// 逐帧不分配（17b S2b-F1）：跟随圈只在事件列表变了才重编，稳态每帧只读；渲染路径上不调会新建数组的数组方法
// ---------------------------------------------------------------------------------------------

/** 会新建数组（或每次调用都带一个闭包）的数组方法：渲染路径上不该出现。`push` / `pop` 是池的摊销增长，不在内。 */
const ALLOCATING_ARRAY_METHODS = ['map', 'filter', 'slice', 'concat', 'flat', 'flatMap', 'splice', 'sort', 'find', 'findIndex', 'findLast', 'some', 'every', 'forEach', 'reduce'] as const

/**
 * 在 `Array.prototype` 上装探针，记下被 `src/` 里的代码（不含测试文件）调用的次数与调用处；返回卸载函数。
 * 归属靠调用栈：探针里 `new Error().stack` 的第 3 行就是调用者。只抓数组方法，抓不到数组 / 对象字面量与展开——那几处靠读代码确认（交付报告里写明）。
 */
function spyArrayMethods(sink: string[]): () => void {
  const proto = Array.prototype as unknown as Record<string, (...args: unknown[]) => unknown>
  const originals = new Map<string, (...args: unknown[]) => unknown>()
  for (const name of ALLOCATING_ARRAY_METHODS) {
    const original = proto[name]!
    originals.set(name, original)
    proto[name] = function (this: unknown, ...args: unknown[]): unknown {
      const caller = (new Error().stack ?? '').split('\n')[2] ?? ''
      if (caller.includes('/src/') && !caller.includes('.test.mts') && !caller.includes('node_modules')) sink.push(`${name} @ ${caller.trim()}`)
      return original.apply(this, args)
    }
  }
  return () => {
    for (const [name, original] of originals) proto[name] = original
  }
}

/** 圆（Great、Ok）、一条被一路跟到底的滑条（按下、tick、尾命中，跟随圈有按下 / tick 脉冲 / 结束事件）、没动的转盘（miss）、被动 miss 的圆：判定文字、环爆、跟随圈、边框换档都用到。 */
const ALLOC_EVENTS: OsuInputEvent[] = (() => {
  const events: OsuInputEvent[] = [
    { kind: 'down', x: 100, y: 100, timeMs: 1000 },
    { kind: 'up', x: 100, y: 100, timeMs: 1010 },
    { kind: 'down', x: 300, y: 100, timeMs: 1875 },
    { kind: 'up', x: 300, y: 100, timeMs: 1885 },
    { kind: 'down', x: 200, y: 250, timeMs: 2600 },
  ]
  // 滑条 200,250 → 400,250，0.28 px/ms：光标跟着球走。
  for (let tMs = 2620; tMs <= 3300; tMs += 20) events.push({ kind: 'move', x: 200 + 0.28 * (tMs - 2600), y: 250, timeMs: tMs })
  events.push({ kind: 'up', x: 400, y: 250, timeMs: 3320 })
  return events
})()

test('逐帧不分配：同一状态下的稳态帧不重编跟随圈（编译计数不动），渲染路径上 src 里的代码一次也不调会新建数组的数组方法', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_POOL_JUDGE, { feedback: { judgement: { readJudgementColours: () => JUDGE_COLOURS, random: () => 0.37 } } })
  // 第一轮：推进谱面、边推边渲染。事件列表只在按下 / tick / 尾命中这几个时刻变，编译次数应当远少于帧数。
  let frames = 0
  for (let tMs = 0; tMs <= 6400; tMs += 5) {
    for (const e of ALLOC_EVENTS) if (e.timeMs === tMs) ruleset.applyInput(e)
    ruleset.advance(tMs)
    if (tMs % 20 === 0) {
      renderer.render(ruleset, tMs)
      frames += 1
    }
  }
  const slider = ruleset.sliderStates[0]!
  assert.ok(slider.trackingTransitions.some((x) => x.tracking), '前置：滑条被跟上了')
  const tail = slider.nested.find((n) => n.kind === 'tail')!
  assert.ok(tail.judged && tail.result !== null && isHit(tail.result), '前置：尾命中')
  const eventCount = slider.trackingTransitions.length + slider.nested.filter((n) => n.judged && n.result !== null && isHit(n.result) && n.judgedAtMs !== null).length
  const afterRound1 = hook()
  assert.ok(afterRound1.followCircleBuilds >= 1, '第一轮至少编译过一次')
  assert.ok(afterRound1.followCircleBuilds <= eventCount + 1, `第一轮的编译次数 ${afterRound1.followCircleBuilds} 不超过「事件数 + 1」= ${eventCount + 1}（事件列表只增不减，每次变才编）`)
  assert.ok(afterRound1.followCircleBuilds * 10 < frames, `编译次数 ${afterRound1.followCircleBuilds} 远少于帧数 ${frames}`)

  // 探针自检：src 里的 followCircleAt 内部用 map / sort，探针必须抓得到（不然下面的 0 说明不了任何事）。
  const control: string[] = []
  const unspyControl = spyArrayMethods(control)
  try {
    followCircleAt([{ kind: 'press', timeMs: 0 }], 10)
  } finally {
    unspyControl()
  }
  assert.ok(control.some((c) => c.startsWith('map @') && c.includes('osuFeedbackCurves.ts')), `探针应抓到 followCircleAt 里的 map，实际 ${control.join(' | ')}`)

  // 第二轮：同一个 ruleset（状态不再变），把整段帧再渲染一遍。编译计数不动，探针记 0 次。
  const calls: string[] = []
  const unspy = spyArrayMethods(calls)
  let sawFollow = false
  let sawText = false
  let sawRing = false
  try {
    for (let tMs = 0; tMs <= 6400; tMs += 20) {
      renderer.render(ruleset, tMs)
      if (sliderPartsOf(stage).follow.visible && sliderPartsOf(stage).follow.alpha > 0) sawFollow = true
      if (judgementTexts(stage).length > 0) sawText = true
      if (judgementRings(stage).length > 0) sawRing = true
    }
  } finally {
    unspy()
  }
  assert.ok(sawFollow && sawText && sawRing, `第二轮要真的走过跟随圈（${sawFollow}）、判定文字（${sawText}）、环爆（${sawRing}）`)
  assert.equal(hook().followCircleBuilds, afterRound1.followCircleBuilds, '第二轮没有重编跟随圈')
  assert.deepEqual(calls, [], '渲染路径上 src 里的代码不调会新建数组的数组方法')
})

// =============================================================================================
// 17b S3：读数钩子 `window.__owOsuFeedback()`（端到端读每个物件的反馈状态，字段取渲染器实际写进 Pixi 的值）
// =============================================================================================

type FeedbackReading = import('./osuFeedbackStats.ts').OsuFeedbackSnapshot

function feedbackHook(): FeedbackReading {
  const read = (globalThis as unknown as { window: { __owOsuFeedback?: () => FeedbackReading } }).window.__owOsuFeedback
  assert.ok(read, '渲染器应当已经把 __owOsuFeedback 装到 window 上')
  return read()
}

test('读数钩子 __owOsuFeedback：构造时装、dispose 时按身份摘；圆的摇晃、kiai、尺寸与 Pixi 节点逐项一致', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SHAKE)
  const w = globalThis as unknown as { window: { __owOsuFeedback?: () => FeedbackReading } }
  assert.equal(typeof w.window.__owOsuFeedback, 'function', '构造后钩子在')
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const layer = layerNamed(stage, 'osu-objects')

  ruleset.applyInput({ kind: 'down', x: 300, y: 100, timeMs: 900 })
  renderer.render(ruleset, 915)
  const reading = feedbackHook()
  assertClose(reading.trackTimeMs, 915, 'trackTimeMs')
  assertClose(reading.canvasScale, transform.scale, 'canvasScale')
  assert.equal(reading.circles.length, 2, '两个圆都在场')
  const b = reading.circles.find((c) => c.index === 1)!
  const bTarget = transform.toCanvas(300, 100)
  const bNode = circleContainerAt(layer, bTarget)
  assertClose(b.shakeX, shakeBoxOf(bNode).position.x, 'B 的 shakeX 就是 shakeBox.position.x', 1e-12)
  assertClose(b.shakeX, CIRCLE_SHAKE_OSU * transform.scale, 'B 在 dt=15 处振幅 8 × Scale × 画布缩放', 1e-4)
  assertClose(b.x, bNode.position.x, '物件容器 x', 1e-12)
  assertClose(b.y, bNode.position.y, '物件容器 y', 1e-12)
  const a = reading.circles.find((c) => c.index === 0)!
  assert.equal(a.shakeX, 0, '没被挡回的圆 shakeX 为 0')
  assert.equal(b.kind, 'argon', '内置外观')
  assert.equal(b.rotation, 0, '没有失败掉落时圈不旋转')
  assertClose(b.scaleX, 1, '没有命中变换时圈体不缩放', 1e-12)
  const argon = argonLayersOf(bNode)
  assertClose(b.kiaiAlpha, argon.kiai.alpha, 'kiaiAlpha 是 kiai 精灵的 alpha', 1e-12)
  assertClose(b.alpha, (shakeBoxOf(bNode).children[1] as Container).alpha, '本体 alpha 是 piece.alpha', 1e-12)
  assertClose(b.borderWidthPx, (argon.border.width * 128) / BORDER_CANVAS, '边框外径（精灵边长 × 128/134，#123 贴图留了透明边）', 1e-9)
  assertClose(b.diameterPx, circleDiameter(transform.scale), '整圈直径', 1e-4)

  renderer.dispose()
  assert.equal(w.window.__owOsuFeedback, undefined, 'dispose 后钩子摘掉')
})

test('读数钩子 __owOsuFeedback：判定层（文字、环爆）的字段与 Pixi 节点一致', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_JUDGE, { feedback: { judgement: { readJudgementColours: () => JUDGE_COLOURS, random: () => 0.5 } } })
  playScript(
    ruleset,
    [
      { kind: 'down', x: 100, y: 100, timeMs: 1000 },
      { kind: 'up', x: 100, y: 100, timeMs: 1010 },
    ],
    1500,
  )
  const c0 = ruleset.circleStates[0]!
  const frameAt = makeFrameAt(renderer, ruleset)
  frameAt(c0.judgedAtMs! + 300)
  const reading = feedbackHook()
  assert.equal(reading.judgements.length, 1, '只有 GREAT 一条判定在场')
  const j = reading.judgements[0]!
  const text = judgementTexts(stage)[0]!
  assert.equal(j.kind, 'text')
  assert.equal(j.result, HitResult.Great)
  assert.equal(j.text, 'GREAT')
  assertClose(j.x, text.position.x, '文字 x', 1e-12)
  assertClose(j.y, text.position.y, '文字 y', 1e-12)
  assertClose(j.scale, text.scale.x, '文字 scale.x', 1e-12)
  assertClose(j.alpha, text.alpha, '文字 alpha', 1e-12)
  assertClose(j.rotation, text.rotation, '文字 rotation', 1e-12)
  const rings = judgementRings(stage)
  assert.equal(j.rings.length, rings.length, '环爆的环数')
  assert.equal(j.rings.length, 8, 'Great 有 8 个环')
  for (let i = 0; i < rings.length; i++) {
    assertClose(j.rings[i]!.alpha, rings[i]!.alpha, `环 ${i} alpha`, 1e-12)
    assertClose(j.rings[i]!.x, rings[i]!.position.x, `环 ${i} x`, 1e-12)
    assertClose(j.rings[i]!.y, rings[i]!.position.y, `环 ${i} y`, 1e-12)
    assertClose(j.rings[i]!.widthPx, rings[i]!.width, `环 ${i} 外径`, 1e-12)
  }
  frameAt(c0.judgedAtMs! + 900)
  assert.equal(feedbackHook().judgements.length, 0, '800 ms 之后判定不在场')
})

test('读数钩子 __owOsuFeedback：转盘 RPM 读数的文字、显隐、alpha；转盘不在场时 spinners 为空', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SPINNER)
  const spinner = ruleset.spinnerStates[0]!
  spinner.timeStartedMs = 2000
  spinner.rpm = 123.7
  const { number, label } = readoutAfterFirstRender(stage, renderer, ruleset, 2200)
  const reading = feedbackHook()
  assert.equal(reading.spinners.length, 1)
  const sp = reading.spinners[0]!
  assert.equal(sp.rpmText, number.text)
  assert.equal(sp.rpmText, '123')
  assert.equal(sp.labelText, label.text)
  assert.equal(sp.rpmVisible, number.visible)
  assertClose(sp.rpmAlpha, number.alpha, 'rpm alpha', 1e-12)
  renderer.render(ruleset, 5000)
  assert.equal(feedbackHook().spinners.length, 0, '转盘结束并淡出之后（4000 + 200 ms）没有读数')
})

test('读数钩子 __owOsuFeedback：跟随点的字段与 Pixi 节点一致', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_FOLLOW)
  renderer.render(ruleset, 1500)
  const reading = feedbackHook()
  const followLayer = layerNamed(stage, 'osu-follow-points')
  const sprites = followLayer.children.filter((c) => c.visible) as Sprite[]
  assert.ok(sprites.length > 0, '1500 ms 处应有跟随点')
  assert.equal(reading.followPoints.length, sprites.length)
  for (const p of reading.followPoints) {
    const hit = sprites.find((sp) => sp.position.x === p.x && sp.position.y === p.y)
    assert.ok(hit, `读数里的点 (${p.x}, ${p.y}) 在 Pixi 里有对应的精灵`)
    assertClose(p.alpha, hit!.alpha, '点 alpha', 1e-12)
    assertClose(p.rotationDeg, (hit!.rotation * 180) / Math.PI, '点旋转', 1e-9)
  }
})

test('读数钩子 __owOsuFeedback：滑条的跟随圈 scale / alpha、球位置、身体与部件的摇晃位移与 Pixi 节点一致', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SLIDER_TWO)
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const D = circleDiameter(transform.scale)
  const s = ruleset.sliderStates[0]!
  s.trackingTransitions = [{ timeMs: 1000, tracking: true }]
  const follow = followSpriteAt(stage, renderer, ruleset, 1075)
  const reading = feedbackHook()
  assert.equal(reading.sliders.length, 1)
  const sr = reading.sliders[0]!
  assertClose(sr.followAlpha, follow.alpha, '跟随圈 alpha', 1e-12)
  assertClose(sr.followScale, follow.width / D, '跟随圈 scale = 直径 / 整圈直径', 1e-6)
  assert.equal(sr.followVisible, follow.visible)
  assertClose(sr.followScale, 1 + 1.4 * 0.7626953125, '按下后 75 ms 的跟随圈 scale（手算 1 + 1.4 × OutQuint(0.25)）', 1e-5)
  const parts = sliderPartsOf(stage)
  assertClose(sr.ballX, parts.ball.position.x, '球 x', 1e-12)
  assertClose(sr.partsShakeX, parts.partsShake.position.x, '部件摇晃内层 x', 1e-12)
})

test('判定色表的默认读法：生产构建把令牌压成 #rrggbb 也读得出，hsl() 写法同样；读不出的非空令牌回落白并记一条 warn（S3 视觉循环发现：只认 hsl 时每个字都是白的）', async (t) => {
  // 画布桩：`cssColourToPixi` 把值交给 2D 画布的 fillStyle 归一化。表是浏览器对这些写法的读回（hsl 换算按 CSS Color 4，同 mania 判定字测试的表）。
  const readback: Record<string, string> = {
    '#000001': '#000001',
    '#000002': '#000002',
    '#8f70eb': '#8f70eb',
    '#30a66b': '#30a66b',
    '#ef9a39': '#ef9a39',
    '#f01997': '#f01997',
    '#6f6e7c': '#6f6e7c',
    'hsl(255 75% 68%)': '#8f70eb',
  }
  const ctx = {
    current: '#000000',
    get fillStyle(): string {
      return this.current
    },
    set fillStyle(value: string) {
      const normal = readback[value]
      if (normal !== undefined) this.current = normal
    },
  }
  const g = globalThis as unknown as { document?: unknown; getComputedStyle?: unknown }
  const savedDocument = g.document
  const savedStyle = g.getComputedStyle
  const savedWarn = console.warn
  const warnings: string[] = []
  console.warn = (...args: unknown[]) => {
    warnings.push(args.join(' '))
  }
  g.document = { documentElement: {}, createElement: () => ({ width: 1, height: 1, getContext: () => ctx }) }
  t.after(() => {
    g.document = savedDocument
    g.getComputedStyle = savedStyle
    console.warn = savedWarn
  })
  const useTokens = (tokens: Record<string, string>): void => {
    g.getComputedStyle = () => ({ getPropertyValue: (name: string) => tokens[name] ?? '' })
  }

  // 生产构建的写法：#rrggbb。
  useTokens({ '--judgement-great': '#8f70eb', '--judgement-ok': '#30a66b', '--judgement-meh': '#ef9a39', '--judgement-miss': '#f01997', '--judgement-ignore-miss': '#6f6e7c' })
  assert.deepEqual(readOsuJudgementColoursFromTokens(), { great: 0x8f70eb, ok: 0x30a66b, meh: 0xef9a39, miss: 0xf01997, ignoreMiss: 0x6f6e7c }, '#rrggbb 令牌读成对应的 0xRRGGBB，不是白')
  assert.deepEqual(warnings, [], '读得出就不记 warn')

  // 开发构建的写法：hsl()。
  useTokens({ '--judgement-great': 'hsl(255 75% 68%)', '--judgement-ok': '#30a66b', '--judgement-meh': '#ef9a39', '--judgement-miss': '#f01997', '--judgement-ignore-miss': '#6f6e7c' })
  assert.equal(readOsuJudgementColoursFromTokens().great, 0x8f70eb, 'hsl() 令牌读成对应的 0xRRGGBB')

  // 读不出的非空令牌：回落白并记一条。
  useTokens({ '--judgement-great': 'not-a-colour', '--judgement-ok': '#30a66b', '--judgement-meh': '#ef9a39', '--judgement-miss': '#f01997', '--judgement-ignore-miss': '#6f6e7c' })
  assert.equal(readOsuJudgementColoursFromTokens().great, 0xffffff, '读不出回落白')
  assert.equal(warnings.length, 1, '记一条 warn')
  assert.match(warnings[0]!, /--judgement-great/, 'warn 里写明是哪个令牌')
})

// 325：折返箭头的位置跟着蛇形两端（`DrawableSliderRepeat.UpdateSnakingPosition`，DrawableSliderRepeat.cs:118-161）：偶数号 `Position = end`（SnakedEnd），
// 奇数号 `Position = start`（SnakedStart）。命中的 `if (IsHit) return` 停在判定那一刻（:121）；漏接的继续跟着走，直到淡完（线性，`min(300, 一程)`，
// `repeatArrowPoseInto`）。出现期延后 P / 3 不可见（`osuSliderParts.ts` 的 `delayMs`），所以下面只量收回期。
const MAP_SLIDER_THREE = MAP_SLIDER_ONE.replace('L|400:200,1,200', 'L|400:200,3,200')

/** 325：`tMs` 时刻滑条的折返箭头（按 repeatIndex）与这一帧的蛇形两端。 */
function arrowAt(renderer: OsuPlayfieldRenderer, ruleset: OsuRuleset, tMs: number, repeatIndex: number): { arrow: ArrowReading; snakeStart: number; snakeEnd: number } {
  renderer.render(ruleset, tMs)
  const sl = feedbackHook().sliders[0]!
  const arrow = sl.arrows.find((x) => x.repeatIndex === repeatIndex)
  assert.ok(arrow, `t=${tMs} 折返 ${repeatIndex} 应当在场`)
  return { arrow, snakeStart: sl.snakeStart, snakeEnd: sl.snakeEnd }
}

/** 325：路径进度 `p` 处的画布坐标。`positionAtProgress` 给的是相对滑条头的偏移（`calculatedPath[0]` 为 (0, 0)），头 = `pathPoints[0]` 减去它。 */
function pathCanvasAt(s: OsuRuleset['sliderStates'][number], transform: ReturnType<typeof createOsuPlayfieldTransform>, p: number): { x: number; y: number } {
  const c0 = s.geometry.calculatedPath[0]!
  const head = { x: s.pathPoints[0]!.x - c0.x, y: s.pathPoints[0]!.y - c0.y }
  const o = positionAtProgress(s.geometry, p)
  return transform.toCanvas(head.x + o.x, head.y + o.y)
}

test('折返箭头（325）：漏接的偶数号在尾端；最后一程（奇数，往回吃）时跟着 SnakedEnd 走', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SLIDER_TWO)
  const s = ruleset.sliderStates[0]!
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  s.head.judged = true
  s.head.result = HitResult.Great
  s.head.judgedAtMs = s.startTime
  const tail = s.nested.find((n) => n.kind === 'repeat')!
  tail.judged = true
  tail.result = HitResult.Miss
  tail.judgedAtMs = tail.time
  for (const dt of [100, 200]) {
    const { arrow, snakeEnd } = arrowAt(renderer, ruleset, tail.time + dt, 0)
    assertClose(snakeEnd, 1 - dt / s.spanDuration, `dt=${dt}：蛇形的终点是球的进度（最后一程从尾往回）`, 1e-6)
    const want = pathCanvasAt(s, transform, snakeEnd)
    assertClose(arrow.x, want.x, `dt=${dt}：漏接的偶数号 x 跟着 SnakedEnd`, 1e-6)
    assertClose(arrow.y, want.y, `dt=${dt}：漏接的偶数号 y 跟着 SnakedEnd`, 1e-6)
  }
})

test('折返箭头（325）：命中的偶数号判定后停在尾端；最后一程蛇形往回走时也不动（`if (IsHit) return`，DrawableSliderRepeat.cs:121）', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SLIDER_TWO)
  const s = ruleset.sliderStates[0]!
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  s.head.judged = true
  s.head.result = HitResult.Great
  s.head.judgedAtMs = s.startTime
  const tail = s.nested.find((n) => n.kind === 'repeat')!
  tail.judged = true
  tail.result = HitResult.LargeTickHit
  tail.judgedAtMs = tail.time
  const { arrow, snakeEnd } = arrowAt(renderer, ruleset, tail.time + 100, 0)
  assert.ok(snakeEnd < 0.9, `前提：蛇形已经往回走了（终点 ${snakeEnd}）`)
  const want = pathCanvasAt(s, transform, 1)
  assertClose(arrow.x, want.x, '命中的偶数号 x 停在尾端', 1e-6)
  assertClose(arrow.y, want.y, '命中的偶数号 y 停在尾端', 1e-6)
})

test('折返箭头（325）：漏接的奇数号在头端；最后一程（偶数，往前吃）时跟着 SnakedStart 走', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SLIDER_THREE)
  const s = ruleset.sliderStates[0]!
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  s.head.judged = true
  s.head.result = HitResult.Great
  s.head.judgedAtMs = s.startTime
  const repeats = s.nested.filter((n) => n.kind === 'repeat')
  assert.equal(repeats.length, 2, '3 程：两个折返')
  const head = repeats[1]!
  head.judged = true
  head.result = HitResult.Miss
  head.judgedAtMs = head.time
  for (const dt of [100, 200]) {
    const { arrow, snakeStart } = arrowAt(renderer, ruleset, head.time + dt, 1)
    assertClose(snakeStart, dt / s.spanDuration, `dt=${dt}：蛇形的起点是球的进度（最后一程从头往前）`, 1e-6)
    const want = pathCanvasAt(s, transform, snakeStart)
    assertClose(arrow.x, want.x, `dt=${dt}：漏接的奇数号 x 跟着 SnakedStart`, 1e-6)
    assertClose(arrow.y, want.y, `dt=${dt}：漏接的奇数号 y 跟着 SnakedStart`, 1e-6)
  }
})

test('折返箭头（325）：命中的奇数号判定后停在头端；最后一程蛇形往前吃时也不动', async (t) => {
  const { renderer, ruleset } = await setup(t, MAP_SLIDER_THREE)
  const s = ruleset.sliderStates[0]!
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  s.head.judged = true
  s.head.result = HitResult.Great
  s.head.judgedAtMs = s.startTime
  const head = s.nested.filter((n) => n.kind === 'repeat')[1]!
  head.judged = true
  head.result = HitResult.LargeTickHit
  head.judgedAtMs = head.time
  const { arrow, snakeStart } = arrowAt(renderer, ruleset, head.time + 100, 1)
  assert.ok(snakeStart > 0.1, `前提：蛇形已经往前吃了（起点 ${snakeStart}）`)
  const want = pathCanvasAt(s, transform, 0)
  assertClose(arrow.x, want.x, '命中的奇数号 x 停在头端', 1e-6)
  assertClose(arrow.y, want.y, '命中的奇数号 y 停在头端', 1e-6)
})
