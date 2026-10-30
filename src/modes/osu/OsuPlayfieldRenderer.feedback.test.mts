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
import { fakeDocument, installBrowserStubs } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { OsuFeedbackStatsSnapshot } from './osuFeedbackStats.ts'

const WIDTH = 1280
const HEIGHT = 720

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

async function setup(t: TestContext, map: string): Promise<{ stage: Container; renderer: OsuPlayfieldRenderer; ruleset: OsuRuleset }> {
  installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  // 命中圈数字与 RPM 文字是 Pixi `Text`：`canvasFontFamily()` 在有 `document` 时读 `getComputedStyle`，字体加载走 `document.fonts`。
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const stage = new Container()
  const renderer = await OsuPlayfieldRenderer.create(stage, WIDTH, HEIGHT)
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
  const container = layerNamed(layerNamed(stage, 'osu-objects'), 'osu-spinner')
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
    assertClose(shakeBoxOf(bodyContainer).position.x, bodyOsu * s, `t=${tMs} 滑条主体内层 x`, 1e-6)
    assertClose(shakeBoxOf(partsContainer).position.x, bodyOsu * s, `t=${tMs} 滑条其余部件内层 x`, 1e-6)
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

test('转盘读数：转盘贴图来自导入皮肤（spinnerdisc 有定义的缩放）时不画（门同 39d 的 getSkinTextureScale 判法）', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SPINNER)
  const spinner = ruleset.spinnerStates[0]!
  spinner.timeStartedMs = 2000
  spinner.rpm = 60
  const { number, label } = readoutAfterFirstRender(stage, renderer, ruleset, 2200)
  // 假装导入皮肤提供了 spinnerdisc：只改这一条的读数，不碰别的元素。
  const skin = currentSkin as unknown as { getTextureScale?: (name: string) => number | undefined }
  skin.getTextureScale = (name) => (name === 'spinnerdisc' ? 1 : undefined)
  t.after(() => {
    delete skin.getTextureScale
  })
  renderer.render(ruleset, 2400)
  assert.equal(number!.visible, false, '导入皮肤的转盘：不画 RPM 数字')
  assert.equal(label!.visible, false, '导入皮肤的转盘：不画标签')
  delete skin.getTextureScale
  renderer.render(ruleset, 2400)
  assert.equal(number!.visible, true, '内置外观：画')
  assert.equal(label!.visible, true)
})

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
  for (const name of ['circle', 'slider', 'spinner', 'follow'] as const) {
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
  assert.deepEqual(snap.created, { Sprite: 0, Graphics: 0, Text: 0, Container: 2 }, '构造时只建了两个层（跟随点层、物件层）')
  assert.deepEqual(snap.pools.circle, { live: 0, free: 0 })
  renderer.dispose()
  assert.equal(w.window.__owOsuFeedbackStats, undefined, 'dispose 后钩子摘掉')
})
