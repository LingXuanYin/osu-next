// 326：osu 物件层序（开始时刻早的在上；同一时刻按谱面顺序，先加入的在上）、approach circle 单独一层、approach 到物件时刻起 50 ms 淡出。
//
// 真实 `OsuPlayfieldRenderer` + 真实 `OsuRuleset`，在 Node 里渲染，断言 Pixi 场景图与读数钩子（`__owVisibility`）的状态，不读像素。
// 像素层的叠放在 `tests/326-osu-object-layering.spec.ts`。
// 期望值是手算的字面数，式子写在注释里。出处（`pinned-b11b274d`，只读）：
//   层序：`osu.Game/Rulesets/UI/HitObjectContainer.cs:184-186`（开始时刻早的在上；同一时刻 `CompareReverseChildID`，`CompositeDrawable.cs:412-420`，即加入早的在上）；
//   滑条内部：`osu.Game.Rulesets.Osu/Objects/Drawables/DrawableSlider.cs:100-128`（体 < 尾 < tick < 折返 < 头 < 球）；
//   approach：`osu.Game.Rulesets.Osu/Objects/Drawables/DrawableHitCircle.cs:195-201`（`FadeOut(50)` 在开始时刻）；
//             `osu.Game.Rulesets.Osu/UI/OsuPlayfield.cs:60-74`（approach circle 的代理层在物件层之上）。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container, RenderLayer, Sprite } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { createOsuPlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { fakeDocument, installBrowserStubs, pngOfSize, withImportedSkin } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'

const WIDTH = 1280
const HEIGHT = 720

/** AR 5：preempt 1200 ms，淡入 800 ms（`min(2 × 800, 1200) = 1200`）。 */
const MAP_HEAD = `osu file format v14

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
`

/** 一个圆，开始于 3000 ms。 */
const MAP_ONE_CIRCLE = `${MAP_HEAD}200,200,3000,1,0\n`
/** 两个相互重叠的圆：先出现的（谱面顺序 0）开始于 3000，后出现的（谱面顺序 1）开始于 3100。 */
const MAP_TWO_CIRCLES = `${MAP_HEAD}200,200,3000,1,0\n230,200,3100,1,0\n`
/** 两个开始于同一时刻 3000 ms 的圆：谱面里先写的（谱面顺序 0，即先加入）应当在上。 */
const MAP_SAME_TIME = `${MAP_HEAD}200,200,3000,1,0\n230,200,3000,1,0\n`
/** 八个圆，间隔 100 ms、横向每个错开 40 px，任意时刻都有好几个叠在一起。 */
const MAP_CHURN = `${MAP_HEAD}${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `${100 + 40 * i},150,${3000 + 100 * i},1,0`).join('\n')}\n`
/** 一条滑条（开始于 1000 ms，谱面顺序 0，头在 200,200）和一个后出现的圆（开始于 1100 ms，谱面顺序 1，在 300,300）。 */
const MAP_SLIDER_AND_CIRCLE = `${MAP_HEAD}200,200,1000,2,0,L|400:200,1,200\n300,300,1100,1,0\n`

type SkinFiles = Record<string, Uint8Array>
/** 旧版（导入皮肤）那一路：只要 `hitcircle` 与 `hitcircleoverlay` 存在，圆就走导入皮肤。 */
const IMPORTED_SKIN: SkinFiles = { 'hitcircle.png': pngOfSize(128, 128), 'hitcircleoverlay.png': pngOfSize(128, 128) }

interface SetupResult {
  readonly stage: Container
  readonly renderer: OsuPlayfieldRenderer
  readonly ruleset: OsuRuleset
}

async function setup(t: TestContext, map: string, skinFiles?: SkinFiles): Promise<SetupResult> {
  const stubs = installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const stage = new Container()
  if (skinFiles) await withImportedSkin(stubs.onCleanup, skinFiles)
  const renderer = await OsuPlayfieldRenderer.create(stage, WIDTH, HEIGHT)
  t.after(() => renderer.dispose())
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(map, { onWarning: () => {} }))
  return { stage, renderer, ruleset }
}

function assertClose(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) <= 1e-9, `${label}：期望 ${expected}，实际 ${actual}`)
}

function layerNamed(stage: Container, label: string): Container {
  const found = stage.children.find((c) => c.label === label)
  assert.ok(found, `舞台上应有 ${label}`)
  return found as Container
}

/** 圆（含滑条头）的物件容器：没有 label、可见、位置恰是 `pos`。 */
function visibleCircleAt(layer: Container, pos: { x: number; y: number }): Container {
  const hits = layer.children.filter((k) => !k.label && k.visible && k.position.x === pos.x && k.position.y === pos.y)
  assert.equal(hits.length, 1, `位置 (${pos.x}, ${pos.y}) 处应恰有一个可见的圆容器`)
  return hits[0] as Container
}

function isShown(node: Container): boolean {
  for (let k: Container | null = node; k; k = k.parent) if (!k.visible) return false
  return true
}

interface VisibilityObject {
  readonly kind: string
  readonly time: number
  readonly visible: boolean
  readonly approachVisible: boolean
  readonly approachAlpha: number
}

function visibilityObjects(): VisibilityObject[] {
  const read = (globalThis as unknown as { window: { __owVisibility?: () => { objects: VisibilityObject[] } } }).window.__owVisibility
  assert.ok(read, '渲染器应当已经装了 __owVisibility')
  return read().objects
}

const FADE_CASES: ReadonlyArray<{ name: string; skinFiles?: SkinFiles }> = [
  { name: '内置外观（Argon）' },
  { name: '导入皮肤（旧版）', skinFiles: IMPORTED_SKIN },
]

for (const { name, skinFiles } of FADE_CASES) {
  test(`approach circle（${name}）：到开始时刻 S = 3000 起 50 ms 线性淡到 0（alpha = 0.9 × (1 − dt/50)），之后一直为 0，判定前不隐藏`, async (t) => {
    const { renderer, ruleset } = await setup(t, MAP_ONE_CIRCLE, skinFiles)
    const approachAt = (tMs: number): VisibilityObject => {
      renderer.render(ruleset, tMs)
      const o = visibilityObjects().find((v) => v.kind === 'circle')
      assert.ok(o, `t=${tMs} 圆应当在场`)
      return o
    }
    // S 时刻：淡入的线性项 (3000 − 1800) / 1200 = 1，所以 alpha = 0.9。
    assertClose(approachAt(3000).approachAlpha, 0.9, 'S 时刻')
    // S+25：0.9 × (1 − 25/50) = 0.45。
    assertClose(approachAt(3025).approachAlpha, 0.45, 'S+25')
    // S+49：0.9 × (1 − 49/50) = 0.018。
    assertClose(approachAt(3049).approachAlpha, 0.018, 'S+49')
    assert.equal(approachAt(3050).approachAlpha, 0, 'S+50 为 0')
    assert.equal(approachAt(3200).approachAlpha, 0, 'S+200 仍为 0')
    assert.equal(approachAt(3200).approachVisible, true, '未判定：approach 不隐藏，只是透明度为 0')
  })
}

test('物件层序：两个重叠的圆，开始时刻早的（谱面顺序 0）在上，即它在 objectsLayer 的下标更大', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_TWO_CIRCLES)
  renderer.render(ruleset, 3150)
  const layer = layerNamed(stage, 'osu-objects')
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const early = ruleset.circleStates.find((c) => c.beatmapOrder === 0)!
  const late = ruleset.circleStates.find((c) => c.beatmapOrder === 1)!
  const earlyNode = visibleCircleAt(layer, transform.toCanvas(early.x, early.y))
  const lateNode = visibleCircleAt(layer, transform.toCanvas(late.x, late.y))
  assert.ok(layer.children.indexOf(earlyNode) > layer.children.indexOf(lateNode), '早的圆应在上（下标更大）')
})

test('物件层序：同一开始时刻的两个圆，谱面里先写的（谱面顺序 0，先加入）在上（官方 CompareReverseChildID）', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SAME_TIME)
  renderer.render(ruleset, 2950)
  const layer = layerNamed(stage, 'osu-objects')
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const first = ruleset.circleStates.find((c) => c.beatmapOrder === 0)!
  const second = ruleset.circleStates.find((c) => c.beatmapOrder === 1)!
  const firstNode = visibleCircleAt(layer, transform.toCanvas(first.x, first.y))
  const secondNode = visibleCircleAt(layer, transform.toCanvas(second.x, second.y))
  assert.ok(layer.children.indexOf(firstNode) > layer.children.indexOf(secondNode), '同一时刻：谱面里先写的应在上（下标更大）')
})

test('物件层序：池化复用、连续取出回收几轮以后，任一帧的可见圆仍按谱面顺序排（先出现的在上）', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_CHURN)
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const layer = layerNamed(stage, 'osu-objects')
  const orderAt = new Map<string, number>()
  for (const c of ruleset.circleStates) {
    const p = transform.toCanvas(c.x, c.y)
    orderAt.set(`${p.x},${p.y}`, c.beatmapOrder)
  }
  let frames = 0
  for (let tMs = 1800; tMs <= 4800; tMs += 37) {
    renderer.render(ruleset, tMs)
    // 下标从小到大（从下到上）时，谱面顺序应当从大到小：后出现的在下、早出现的在上。
    const seq = layer.children
      .filter((k) => !k.label && k.visible)
      .map((k) => orderAt.get(`${k.position.x},${k.position.y}`))
    for (let i = 0; i < seq.length; i++) assert.notEqual(seq[i], undefined, `t=${tMs} 第 ${i} 个可见圆应当能对上谱面顺序`)
    for (let i = 1; i < seq.length; i++) {
      assert.ok(seq[i - 1]! >= seq[i]!, `t=${tMs}：可见圆的谱面顺序应当从大到小排（实际 ${seq.join(',')}）`)
    }
    if (seq.length > 0) frames++
  }
  assert.ok(frames > 0, '应当有渲染到圆的帧')
})

test('物件层序：滑条（体、头、部件）整体按它的开始时刻排；它比后出现的圆早，压在圆之上；组内 体 < 头 < 部件', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_SLIDER_AND_CIRCLE)
  renderer.render(ruleset, 1150)
  const layer = layerNamed(stage, 'osu-objects')
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const circle = visibleCircleAt(layer, transform.toCanvas(300, 300))
  const head = visibleCircleAt(layer, transform.toCanvas(200, 200))
  const body = layerNamed(layer, 'osu-slider-body')
  const parts = layerNamed(layer, 'osu-slider-parts')
  const at = (k: Container): number => layer.children.indexOf(k)
  assert.ok(
    at(circle) < at(body) && at(body) < at(head) && at(head) < at(parts),
    `下标应为 圆(${at(circle)}) < 体(${at(body)}) < 头(${at(head)}) < 部件(${at(parts)})`,
  )
})

test('approach circle 单独一层：approach 的场景图父仍是圆的 shakeBox，渲染挂在 osu-approach（RenderLayer），且在判定层之上', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_ONE_CIRCLE)
  renderer.render(ruleset, 3000)
  const layer = layerNamed(stage, 'osu-objects')
  const approachLayer = layerNamed(stage, 'osu-approach')
  assert.ok(approachLayer instanceof RenderLayer, 'osu-approach 应当是 RenderLayer')
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const circle = visibleCircleAt(layer, transform.toCanvas(200, 200))
  const shakeBox = circle.children[0] as Container
  const approach = shakeBox.children[0] as Sprite
  assert.equal(approach.parent, shakeBox, 'approach 的场景图父仍是 shakeBox（摇晃、淡出、掉落照常经过圆）')
  assert.ok(approachLayer.renderLayerChildren.includes(approach), 'approach 应挂在 osu-approach 层上')
  const aboveObjects = stage.children.indexOf(approachLayer) > stage.children.indexOf(layer)
  const judgementAbove = layerNamed(stage, 'osu-judgement-above')
  assert.ok(aboveObjects && stage.children.indexOf(approachLayer) > stage.children.indexOf(judgementAbove), 'osu-approach 应在物件层与判定层之上')
})

test('approach circle 随圆一起隐藏：圆释放回池后，approach 沿场景图父链不可见', async (t) => {
  const { stage, renderer, ruleset } = await setup(t, MAP_ONE_CIRCLE)
  renderer.render(ruleset, 3000)
  const layer = layerNamed(stage, 'osu-objects')
  const transform = createOsuPlayfieldTransform(WIDTH, HEIGHT)
  const circle = visibleCircleAt(layer, transform.toCanvas(200, 200))
  const approach = (circle.children[0] as Container).children[0] as Sprite
  assert.equal(isShown(approach), true, '前置：圆在场时 approach 可见')
  renderer.render(ruleset, 4500)
  assert.equal(circle.visible, false, '前置：圆已释放回池')
  assert.equal(isShown(approach), false, '圆释放后 approach 不应可见')
})
