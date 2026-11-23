// 21e 1b-A2：osu 渲染器的失败掉落与物件层淡出——真实 `OsuPlayfieldRenderer` + 真实 `OsuRuleset`，在 Node 里渲染（不读像素，断言读 Pixi 场景图的真实状态）。
//
// 三处桩同 taiko 的渲染器单测（`taikoRendererTestKit.mts`：Image / window / document），另把 `document` 换成带 `fonts` 与 `documentElement` 的版本、补 `getComputedStyle`
// （命中圈数字是 Pixi `Text`，构造时要读字体族）。随机源经渲染器的状态簿注入定值。
//
// 期望值全是手算的字面数字，式子写在注释里；画布像素的换算用 `createOsuPlayfieldTransform`（全仓唯一的 osu pixel ↔ 画布像素换算点）。
// 出处：`FailAnimationContainer.cs`（`pinned-b11b274d`）`:133`（物件层淡出 1250）、`:194-229`（顶层物件、2500 ms、0.5 倍、下移 400、线性）、`:213-215`（状态变化后重套）；
// `DrawableHitCircle.cs:56`（圆绕圆心）、`DrawableSlider.cs:273-274`（滑条绕头）、`DrawableSpinner.cs:86-87`（转盘绕中心）。
//
// 拔线（在 mut-copy 副本里做，见 21e 1b-A2 报告）：u2 渲染器回池不复原（`release*` 去掉 `resetFailDropTarget`）→ 「回池复原」红。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container, Mesh, Sprite, Text } from 'pixi.js'
import { ClippedSprite, SmoothShapes } from '../../engine/smoothShapesView.ts'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { createOsuPlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import type { FailDropSnapshot } from '../shared/failDropHook.ts'
import { fakeDocument, installBrowserStubs, pngOfSize, withImportedSkin } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'

const WIDTH = 1280
const HEIGHT = 720

/** AR 5（预出现 1200 ms）。五个物件：圆 A@3000、圆 B@3200、滑条@3400、转盘@3500–8000、圆 C@4000（t = 2500 时 C 还没出现，是「失败之后才进场」的那个）。 */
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
100,100,3000,5,0,0:0:0:0:
300,200,3200,1,0,0:0:0:0:
200,300,3400,2,0,L|300:300,1,100
256,192,3500,12,0,8000,0:0:0:0:
400,100,4000,1,0,0:0:0:0:
`

interface Setup {
  readonly stage: Container
  readonly renderer: OsuPlayfieldRenderer
  readonly ruleset: OsuRuleset
  readonly hook: () => FailDropSnapshot
  readonly layer: Container
}

/** 装桩、造渲染器与真实 ruleset。`randoms` 依次作为状态簿的随机源（用完就抛，防止悄悄多抽）。`skinFiles`：把这组「文件名 → 字节」当导入皮肤装上（必须在渲染器构造之前）。 */
async function setup(t: TestContext, randoms: readonly number[], skinFiles?: Record<string, Uint8Array>): Promise<Setup> {
  const stubs = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  // 命中圈数字是 Pixi `Text`：`canvasFontFamily()` 在有 `document` 时读 `getComputedStyle`，字体加载走 `document.fonts`。
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const stage = new Container()
  if (skinFiles) await withImportedSkin(stubs.onCleanup, skinFiles)
  const renderer = await OsuPlayfieldRenderer.create(stage, WIDTH, HEIGHT)
  t.after(() => renderer.dispose())
  let i = 0
  ;(renderer as unknown as { failBook: { random: () => number } }).failBook.random = () => {
    const v = randoms[i++]
    if (v === undefined) throw new Error('随机源用完了')
    return v
  }
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP, { onWarning: () => {} }))
  const hook = (globalThis as unknown as { window: { __owFailObjects?: () => FailDropSnapshot } }).window.__owFailObjects
  assert.ok(hook, '渲染器应当已经把 __owFailObjects 装到 window 上')
  const layer = stage.children.find((c) => c.label === 'osu-objects')
  assert.ok(layer, '舞台上应有物件层')
  return { stage, renderer, ruleset, hook, layer }
}

function assertClose(actual: number, expected: number, label: string, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tolerance}）`)
}

/** 深度优先展开成叶子（不是 Container 的节点；Pixi 的 `Text`、`Sprite`、`Graphics` 都没有子节点，这里只展开有孩子的 Container）。 */
function leavesOf(node: Container): Container[] {
  if (node.children.length === 0) return [node]
  return node.children.flatMap((c) => leavesOf(c as Container))
}

/** 物件层里的圆容器（没有 label 的），按谱面顺序（先出现的在前）。326 起物件层按 zIndex 排、先出现的在上，所以倒序取回谱面顺序；不再靠子节点下标找。 */
function circleContainersOf(layer: Container): Container[] {
  return (layer.children.filter((c) => !c.label) as Container[]).sort((a, b) => b.zIndex - a.zIndex)
}

test('层序：物件层展开成叶子的绘制顺序（326：早的在上；approach 在 approach 层；330：转盘在转盘层）', async (t) => {
  const { stage, renderer, ruleset, layer } = await setup(t, [])
  renderer.render(ruleset, 2500)

  // 17b S2b 结构钉子的改动（只改这里，掉落的断言一条没动）：
  //   (1) 内置那一路的圆拆成 Argon 的分层：叶子由 [approach, body, overlay, number] 变成 [approach, outerFill, outerGradient, inner, kiai, number, flash, border, borderFade]
  //       （`ArgonMainCirclePiece.cs:62-111`，number 是 Text），理由：命中圈拆层是 S2b 要做的事；
  //   (2) 滑条的球与跟随圈移出摇晃内层、排到折返箭头之上（官方 `Ball` 在 `shakeContainer` 外，`DrawableSlider.cs:103-122`），理由：S2a 审查裁定 2。
  // 17f 的改动（同样只改这里）：
  //   (3) 滑条的层序照官方 `DrawableSlider.cs:100-128`：体 < 尾 < tick < 折返 < 头 < 球 < 跟随圈。头是物件层里独立的圆，所以尾、tick、折返移进最底的身体容器（与体同层、在头之下）：
  //       身体容器 = [身体内层(body), 部件内层(tail, tailOverlay, ticks, 折返箭头 × 4 槽)]，部件容器 = [导入球, Argon 球, 跟随圈]。每个折返槽的叶子 = [胶囊, 图标, 边饰, 导入箭头]（Argon 根容器 [主体 [胶囊, 图标], 边饰] + 一张导入皮肤的精灵），
  //       Argon 球 = [填充, 方向箭头, 边框]（`ArgonSliderBall.cs`）。理由：17f 验收「层序：滑条体 < 尾 < tick < 折返 < 滑条头 < 滑条球」。missArrow 取消（每个折返各占一个箭头槽，判定后的淡出在槽里走完）。
  //   (4) 转盘容器里内置那一路画 Argon（17f）：[glow, disc, ring（导入皮肤那一路，内置时隐藏）, Argon 根容器, RPM 两段文字]；
  //       Argon 根容器 = [盘(填充圆, 25 根刻度, 环弧, 进度弧辉光, 进度弧), 中心环, bonus 读数文字]（185 起盘没有模板遮罩：每个元素在着色器里按到圆边的距离抹边）。
  //   (5) 39f：导入皮肤的转盘改画官方的新式 / 旧式（`LegacySpinnerView`，只在皮肤带 spinner-top / spinner-background 时建），旧的三张写死比例的图 glow / disc / ring 拿掉，
  //       内置转盘的叶子就是 Argon 根容器 + RPM 两段文字（本用例没有导入皮肤）。
  // 改前（`addChildAt(body, 0)` + `addChild(ticks, tail, tailOverlay, ball, follow, arrow)` + `addChild(glow, disc, ring)`，圆是 `[approach, body, overlay, number]` 一个容器）的叶子顺序：
  //   Graphics(滑条 body)
  //   圆 A、圆 B、滑条头圈各 [Sprite, Sprite, Sprite, Text]
  //   Graphics(ticks), Sprite(tail), Sprite(tailOverlay), Sprite(ball), Sprite(follow), Sprite(arrow)
  //   Sprite(glow), Sprite(disc), Sprite(ring)
  //   (6) 173：滑条体从 Graphics 描边换成官方的平滑路径（`engine/smoothPathView.ts`）：身体内层里是挂着着色趟滤镜的容器，叶子是预备趟的网格；
  //       tick 圈与 Argon 转盘的弧、中心环换成带抗锯齿的图元（`engine/smoothShapesView.ts`），盘的遮罩仍是 Graphics。
  // 326 的改动（只改这里）：物件层按开始时刻排，早的在上（官方 `HitObjectContainer.Compare`，`:184-186`）；转盘照官方 `spinnerProxies` 在最底（`Drawable.CreateProxy` 让原件不再渲染）。
  //   approach 的圈在 approach 层里画，但它仍是圆的子节点（`RenderLayer.attach` 不改逻辑父子），所以圆的叶子数不变（9 张）。
  //   2500 ms 时在场的是 A、B、滑条、转盘（C 在 2800 才进场，不在这一条里）。新顺序：转盘 → 滑条身体容器 → 滑条头圈 → 滑条球容器 → B → A。
  //   旧值（改前，按创建顺序）：滑条身体容器、A、B、滑条头圈、滑条球容器、转盘容器。
  // 330 的改动（只改这里）：转盘移到转盘层（`osu-spinner-layer`，在跟随点层之下，官方 `spinnerProxies`）。物件层里不再有转盘的叶子：
  //   2500 ms 时物件层的顺序是 滑条身体容器 → 滑条头圈 → 滑条球容器 → B → A；转盘的叶子在转盘层里（下面单独断言）。
  //   330 之前（326 之后）的物件层顺序是 转盘、滑条身体容器、滑条头圈、滑条球容器、B、A（转盘在物件层最底，`SPINNER_LAYER_Z`，已删）。
  const CIRCLE_LEAVES = [Sprite, Sprite, Sprite, Sprite, Sprite, Text, Sprite, Sprite, Sprite] // 内置圆：[approach, 外填充, 外渐变, 内层, kiai, 数字, 闪光, 边框, 边框渐隐]
  const SPINNER_LEAVES = [ClippedSprite, ...Array.from({ length: 25 }, () => ClippedSprite), SmoothShapes, SmoothShapes, SmoothShapes, SmoothShapes, Text, Text, Text]
  const want = [
    Mesh, // 滑条体（平滑路径的预备趟网格）
    Sprite, // 尾
    Sprite, // 尾 overlay
    Sprite, // 尾 kiai 闪（39m）
    SmoothShapes, // ticks（173：带抗锯齿的环）
    ...[0, 1, 2, 3].flatMap(() => [Sprite, Sprite, Sprite, Sprite]), // 折返箭头槽：胶囊、图标、边饰、导入箭头
    ...CIRCLE_LEAVES, // 滑条头圈
    Sprite, // 导入的球
    Sprite, // Argon 球：填充
    Sprite, // Argon 球：方向箭头
    Sprite, // Argon 球：边框
    Sprite, // 跟随圈
    ...CIRCLE_LEAVES, // B（3200）
    ...CIRCLE_LEAVES, // A（3000）
  ]
  const leaves = leavesOf(layer)
  assert.deepEqual(
    leaves.map((n) => n.constructor.name),
    want.map((c) => c.name),
    '叶子类型序列',
  )

  // 330 之后的物件层直接孩子（下标小的在下）：滑条身体容器、滑条头圈、滑条球容器、B、A。转盘在转盘层里（下面）。
  // 17b S2a：每个圆、滑条的两个逐物件容器里多套了一层摇晃用的内层（shakeBox / bodyShake / partsShake）。
  assert.deepEqual(
    layer.children.map((c) => (c as Container).label || 'circle'),
    ['osu-slider-body', 'circle', 'osu-slider-parts', 'circle', 'circle'],
  )
  const body = layer.children.find((c) => c.label === 'osu-slider-body') as Container
  const parts = layer.children.find((c) => c.label === 'osu-slider-parts') as Container
  // 330：转盘层（在跟随点层之下）的叶子，与原先物件层里转盘的叶子同序；转盘容器只有一个，挂在转盘层里。
  const spinnerLayer = stage.children.find((c) => c.label === 'osu-spinner-layer') as Container
  assert.deepEqual(
    leavesOf(spinnerLayer).map((n) => n.constructor.name),
    SPINNER_LEAVES.map((c) => c.name),
    '转盘层的叶子：填充圆（185：被盘的圆边按距离抹边的贴图精灵）、25 根刻度、环弧、进度弧辉光、进度弧、中心环（173：抗锯齿的图元）、bonus 读数、RPM 数字、RPM 标签',
  )
  assert.equal(spinnerLayer.children.length, 1, '转盘层里只有一个转盘容器')
  const spinner = spinnerLayer.children[0] as Container
  assert.equal(spinner.label, 'osu-spinner')
  // 17f：身体容器 = [身体内层, 部件内层]；部件内层 = [尾, 尾 overlay, （39m）尾 kiai 闪, ticks, 4 个折返箭头槽 × （Argon 根容器, 导入精灵）]；部件容器 = [导入球, Argon 球, 跟随圈]。
  assert.equal(body!.children.length, 2)
  const bodyShake = body!.children[0] as Container
  assert.equal(bodyShake.children.length, 1)
  assert.equal((bodyShake.children[0] as Container).label, 'smooth-path', '173：身体内层里是平滑路径的根容器')
  const partsShake = body!.children[1] as Container
  assert.deepEqual(
    partsShake.children.map((c) => c.constructor.name),
    ['Sprite', 'Sprite', 'Sprite', 'SmoothShapes', ...[0, 1, 2, 3].flatMap(() => ['Container', 'Sprite'])], // 39m：尾 overlay 之后多一个尾的 kiai 闪
  )
  assert.deepEqual(
    parts!.children.map((c) => c.constructor.name),
    ['Sprite', 'Container', 'Sprite'],
  )
  assert.equal(spinner!.children.length, 3) // Argon 根容器、RPM 数字、RPM 标签（39f：不再有导入皮肤那三张图；本用例没有导入皮肤，也就没有旧版转盘的根容器）
  // 失败前所有逐物件容器都是恒等（不在失败里就不碰）。
  for (const c of layer.children as Container[]) {
    assert.equal(c.rotation, 0)
    assert.equal(c.scale.x, 1)
    assert.equal(c.scale.y, 1)
    assert.equal(c.pivot.x, 0)
    assert.equal(c.pivot.y, 0)
  }
  assert.equal(layer.alpha, 1)
})

test('掉落：失败那一刻在场的顶层物件各按自己的 θ 与枢轴转、缩、下移；滑条的两个容器与头圈同一组值；物件层淡出', async (t) => {
  // 随机源依次给：圆 A、圆 B、滑条（头圈用它的）、转盘 → θ = −90 + 180 × [0, 0.25, 0.875, 0.75] = [−90, −45, 67.5, 45]；之后进场的圆 C 取 0.625 → 22.5。
  // 17b S2b-F1：这条测试要读滑条尾的全局位置，而内置（Argon）下尾不再画圆（官方 `DrawableSliderTail.cs:65` 给 `Empty()`），读不到；所以这一条用导入皮肤（有 hitcircle，尾的圆照旧画）。
  // 掉落作用在逐物件容器上，与皮肤无关；圆与滑条头的容器在两种皮肤下是同一个。
  const { stage, renderer, ruleset, hook, layer } = await setup(t, [0, 0.25, 0.875, 0.75, 0.625], {
    'hitcircle.png': pngOfSize(128, 128),
    'hitcircleoverlay.png': pngOfSize(128, 128),
  })
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  renderer.render(ruleset, 2500)
  assert.equal(hook().failStartTrackMs, null, '失败前钩子读不到起点')
  assert.deepEqual(hook().objects, [], '失败前钩子没有任何记录')

  renderer.setFailDrop({ failStartTrackMs: 2500, terminal: false })
  // 失败后 625 ms（游戏时间）：进度 625/2500 = 0.25；缩放 1 − 0.5 × 0.25 = 0.875；物件层 alpha 1 − 625/1250 = 0.5。
  renderer.render(ruleset, 3125)
  const snap = hook()
  assert.equal(snap.failStartTrackMs, 2500)
  assert.equal(snap.terminal, false)
  assertClose(snap.layerAlpha, 0.5, '钩子里的物件层透明度')
  assertClose(layer.alpha, 0.5, '物件层真实透明度')
  assert.equal(snap.canvasScale, transform.scale)

  const byKey = new Map(snap.objects.map((o) => [o.key, o]))
  // 序号：圆状态数组里依次是 A(0)、B(1)、滑条头(2)、C(3)。
  const circles = ruleset.circleStates
  const sliders = ruleset.sliderStates
  const spinners = ruleset.spinnerStates
  assert.equal(circles.length, 4)
  const thetas: Array<[string, number]> = [
    [`circle:${circles[0]!.index}`, -90],
    [`circle:${circles[1]!.index}`, -45],
    [`slider:${sliders[0]!.index}`, 67.5],
    [`spinner:${spinners[0]!.index}`, 45],
    [`circle:${circles[3]!.index}`, 22.5],
  ]
  assert.equal(snap.objects.length, thetas.length, `记录的键 ${[...byKey.keys()].join(',')}`)
  const dropPx = 400 * transform.scale
  const p = 0.25
  for (const [key, theta] of thetas) {
    const o = byKey.get(key)
    assert.ok(o, `应有记录 ${key}`)
    assert.equal(o.thetaDeg, theta, `${key} 的 θ`)
  }
  // 失败那一刻在场的四个物件：起点 2500，进度 0.25。
  for (const [key] of thetas.slice(0, 4)) {
    const o = byKey.get(key)!
    assert.equal(o.dropStartTrackMs, 2500, `${key} 的起点`)
    assertClose(o.progress, p, `${key} 的进度`)
    assert.equal(o.live, true)
  }
  // 圆 C（失败之后才进场）：起点是它第一次被渲染的那一帧（3125），进度 0。
  const c = byKey.get(`circle:${circles[3]!.index}`)!
  assert.equal(c.dropStartTrackMs, 3125)
  assertClose(c.progress, 0, '圆 C 的进度')

  // 圆 A、B：绕圆心——position = 圆心 + (0, 400 × 缩放 × 0.25)，pivot 0，旋转 θ × 0.25，缩放 0.875。
  for (const [i, theta] of [[0, -90], [1, -45]] as const) {
    const state = circles[i]!
    const centre = transform.toCanvas(state.x, state.y)
    const container = circleContainersOf(layer)[i]!
    assertClose(container.position.x, centre.x, `圆 ${i} 的 x`)
    assertClose(container.position.y, centre.y + dropPx * p, `圆 ${i} 的 y`)
    assert.equal(container.pivot.x, 0)
    assert.equal(container.pivot.y, 0)
    assertClose(container.rotation, (theta * p * Math.PI) / 180, `圆 ${i} 的旋转`)
    assertClose(container.scale.x, 1 - 0.5 * p, `圆 ${i} 的缩放`)
    const reading = byKey.get(`circle:${state.index}`)!
    assertClose(reading.pivot!.x, centre.x, `圆 ${i} 钩子里的枢轴 x`)
    assertClose(reading.pivot!.y, centre.y, `圆 ${i} 钩子里的枢轴 y`)
  }

  // 滑条：枢轴是头在画布上的位置；主体容器、其余部件容器、头圈三个容器同一组值（θ = 67.5）。
  const slider = sliders[0]!
  const head = transform.toCanvas(slider.head.x, slider.head.y)
  const sliderReading = byKey.get(`slider:${slider.index}`)!
  assert.deepEqual(
    sliderReading.containers.map((x) => x.name),
    ['body', 'parts', 'head'],
  )
  assertClose(sliderReading.pivot!.x, head.x, '滑条枢轴 x')
  assertClose(sliderReading.pivot!.y, head.y, '滑条枢轴 y')
  for (const reading of sliderReading.containers) {
    assertClose(reading.rotationDeg, 67.5 * p, `滑条 ${reading.name} 的旋转（度）`, 1e-9)
    assertClose(reading.scaleX, 1 - 0.5 * p, `滑条 ${reading.name} 的缩放`)
    assertClose(reading.x, head.x, `滑条 ${reading.name} 的 x`)
    assertClose(reading.y, head.y + dropPx * p, `滑条 ${reading.name} 的 y`)
    // 头圈本来就摆在头上、pivot 为 0；主体与其余部件的 pivot 在头上。
    assertClose(reading.pivotX, reading.name === 'head' ? 0 : head.x, `滑条 ${reading.name} 的 pivot x`)
    assertClose(reading.pivotY, reading.name === 'head' ? 0 : head.y, `滑条 ${reading.name} 的 pivot y`)
  }
  // 滑条尾（其余部件容器里的第二个孩子）的全局位置：枢轴 + (0, 下移) + s·R(θp)·(尾 − 枢轴)。
  const sliderBody = layer.children.find((n) => (n as Container).label === 'osu-slider-body') as Container
  const tail = (sliderBody.children[1] as Container).children[0]! // 17f：尾在身体容器的部件内层 partsShake 里，是它的第一个（尾、尾 overlay、ticks…）。
  const tailEvent = slider.nested.find((n) => n.kind === 'tail')!
  const tailCanvas = transform.toCanvas(tailEvent.x, tailEvent.y)
  const rot = (67.5 * p * Math.PI) / 180
  const s = 1 - 0.5 * p
  const dx = tailCanvas.x - head.x
  const dy = tailCanvas.y - head.y
  const wantTailX = head.x + s * (Math.cos(rot) * dx - Math.sin(rot) * dy)
  const wantTailY = head.y + dropPx * p + s * (Math.sin(rot) * dx + Math.cos(rot) * dy)
  const tailGlobal = tail.toGlobal({ x: 0, y: 0 })
  assertClose(tailGlobal.x, wantTailX, '滑条尾的全局 x', 1e-6)
  assertClose(tailGlobal.y, wantTailY, '滑条尾的全局 y', 1e-6)

  // 转盘：绕转盘中心。
  const spinner = spinners[0]!
  const centre = transform.toCanvas(spinner.x, spinner.y)
  const spinnerReading = byKey.get(`spinner:${spinner.index}`)!
  assert.equal(spinnerReading.containers.length, 1)
  const sr = spinnerReading.containers[0]!
  assertClose(sr.rotationDeg, 45 * p, '转盘旋转（度）')
  assertClose(sr.scaleX, 1 - 0.5 * p, '转盘缩放')
  assertClose(sr.pivotX, centre.x, '转盘 pivot x')
  assertClose(sr.pivotY, centre.y, '转盘 pivot y')
  assertClose(sr.x, centre.x, '转盘 x')
  assertClose(sr.y, centre.y + dropPx * p, '转盘 y')

  // 再走 625 ms：失败后 1250 ms（游戏时间）——失败那一刻在场的物件进度 0.5，物件层 alpha 0（自然结束时的读数）。
  renderer.render(ruleset, 3750)
  const later = hook()
  assertClose(layer.alpha, 0, '1250 ms 后物件层 alpha')
  for (const key of thetas.slice(0, 4).map(([k]) => k)) {
    const o = later.objects.find((x) => x.key === key)!
    assertClose(o.progress, 0.5, `${key} 在 1250 ms 后的进度`)
  }
  // 圆 C 起点 3125：3750 − 3125 = 625 → 0.25。
  assertClose(later.objects.find((x) => x.key === c.key)!.progress, 0.25, '圆 C 的进度')
  void stage
})

test('返回键：terminal 之后所有物件（含之后才进场的）进度 1：旋转 θ、缩放 0.5、下移 400；物件层 alpha 0', async (t) => {
  const { renderer, ruleset, hook, layer } = await setup(t, [0, 0.25, 0.875, 0.75, 0.625])
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  renderer.render(ruleset, 2500)
  renderer.setFailDrop({ failStartTrackMs: 2500, terminal: false })
  renderer.render(ruleset, 2900)
  // 同一个起点，terminal: true。
  renderer.setFailDrop({ failStartTrackMs: 2500, terminal: true })
  renderer.render(ruleset, 2916)
  const snap = hook()
  assert.equal(snap.terminal, true)
  assert.equal(snap.failStartTrackMs, 2500)
  assert.equal(layer.alpha, 0)
  for (const o of snap.objects) assert.equal(o.progress, 1, `${o.key} 的进度`)
  const dropPx = 400 * transform.scale
  const circleA = ruleset.circleStates[0]!
  const centre = transform.toCanvas(circleA.x, circleA.y)
  const container = circleContainersOf(layer)[0]!
  assertClose(container.position.y, centre.y + dropPx, '圆 A 终点 y')
  assertClose(container.rotation, (-90 * Math.PI) / 180, '圆 A 终点旋转')
  assertClose(container.scale.x, 0.5, '圆 A 终点缩放')

  // 之后才进场的圆 C（出现在 2800）：已在 2900 那一帧进场、起点 2900，terminal 之后直接是终点。
  const c = snap.objects.find((o) => o.key === `circle:${ruleset.circleStates[3]!.index}`)!
  assert.equal(c.progress, 1)
  assert.equal(c.dropStartTrackMs, 2900)
})

test('回池复原：物件出窗回池后，圆、滑条、转盘的逐物件容器回恒等（pivot / position / rotation / scale），再取出时不带着失败姿态', async (t) => {
  const { stage, renderer, ruleset, layer } = await setup(t, [0, 0.25, 0.875, 0.75, 0.625, 0.5])
  renderer.render(ruleset, 2500)
  renderer.setFailDrop({ failStartTrackMs: 2500, terminal: false })
  renderer.render(ruleset, 3125)
  // 出窗：转盘 8000 + 200、滑条 end 之后 200、圆 C 4000 + 200 之后都该回池。取 9000，全部出窗。
  renderer.render(ruleset, 9000)
  // 330：转盘的容器在转盘层里（不在物件层），回池不销毁，同样要回恒等。
  const spinnerLayer = stage.children.find((c) => c.label === 'osu-spinner-layer') as Container
  const containers = layer.children as Container[]
  assert.equal(containers.length, 6, '池里的容器还在物件层上（回池不销毁）：滑条主体、圆 A、圆 B、滑条头圈、滑条其余部件，加后来进场的圆 C')
  assert.equal(spinnerLayer.children.length, 1, '池里的转盘容器还在转盘层上（回池不销毁）')
  for (const c of [...containers, ...(spinnerLayer.children as Container[])]) {
    // 圆的容器回池时被藏起来；滑条与转盘的容器不藏（里面的部件各自藏）。
    assert.equal(c.rotation, 0, `${c.label || 'circle'} 的旋转`)
    assert.equal(c.scale.x, 1, `${c.label || 'circle'} 的缩放`)
    assert.equal(c.scale.y, 1)
    assert.equal(c.pivot.x, 0, `${c.label || 'circle'} 的 pivot x`)
    assert.equal(c.pivot.y, 0)
    assert.equal(c.position.x, 0, `${c.label || 'circle'} 的 x`)
    assert.equal(c.position.y, 0, `${c.label || 'circle'} 的 y`)
  }
})

test('setFailDrop(null)：在场物件的容器当场复原（圆回到圆心），物件层透明度回到 1，钩子没有记录；再开始时重新抽 θ', async (t) => {
  const { renderer, ruleset, hook, layer } = await setup(t, [0, 0.25, 0.875, 0.75, 0.5, 0.5, 0.5, 0.5, 0.5])
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  renderer.render(ruleset, 2500)
  renderer.setFailDrop({ failStartTrackMs: 2500, terminal: false })
  renderer.render(ruleset, 3125)
  assert.equal(layer.alpha, 0.5)
  renderer.setFailDrop(null)
  assert.equal(layer.alpha, 1)
  assert.equal(hook().failStartTrackMs, null)
  assert.deepEqual(hook().objects, [])
  const circleA = ruleset.circleStates[0]!
  const centre = transform.toCanvas(circleA.x, circleA.y)
  const container = circleContainersOf(layer)[0]!
  assert.equal(container.rotation, 0)
  assert.equal(container.scale.x, 1)
  assert.equal(container.position.x, centre.x)
  assert.equal(container.position.y, centre.y)
  for (const c of layer.children as Container[]) {
    assert.equal(c.rotation, 0)
    assert.equal(c.scale.x, 1)
  }
  // 复原之后下一帧渲染不再套掉落（物件层 alpha 保持 1）。
  renderer.render(ruleset, 3200)
  assert.equal(layer.alpha, 1)
  assert.equal(container.rotation, 0)
})

test('钩子：构造时装、dispose 时摘（成对）', async (t) => {
  installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const w = (globalThis as unknown as { window: { __owFailObjects?: unknown } }).window
  const renderer = await OsuPlayfieldRenderer.create(new Container(), WIDTH, HEIGHT)
  assert.equal(typeof w.__owFailObjects, 'function')
  renderer.dispose()
  assert.equal(w.__owFailObjects, undefined)
})
