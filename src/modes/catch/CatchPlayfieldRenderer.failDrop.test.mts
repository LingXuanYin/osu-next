// 21e 1b-A2：catch 渲染器的失败掉落与物件层淡出——真实 `CatchPlayfieldRenderer` + 真实 `CatchRuleset`，在 Node 里渲染（不读像素，断言读 Pixi 场景图的真实状态）。
//
// 桩同 taiko 的渲染器单测（`taikoRendererTestKit.mts`：Image / window / indexedDB / document）。随机源经渲染器的状态簿注入定值。
//
// 官方（`pinned-b11b274d`）：
//   - 顶层物件 = 单个果实 / 整条果实串 / 整场香蕉雨（`FailAnimationContainer.cs:194-219`，嵌套物件跟着父物件走）；
//   - 单个果实绕自己的中心（`DrawablePalpableCatchHitObject.cs:49`）；串绕物件区左边缘、开始时刻那一高度（`DrawableJuiceStream.cs:22-23`、`DrawableCatchHitObject.cs:32`、`ScrollingHitObjectContainer.cs:262-268`）；
//   - 有下移 400，且套用之后物件不再随滚动下落：滚动容器每帧先写 Y（`CompositeDrawable.cs:920`），物件自己的 `MoveTo` 变换（`FailAnimationContainer.cs:227`）后写整个 Position（`:936` 之后的 `UpdateTransforms`）。
//     所以位置 = 套用那一帧冻结的枢轴 + (0, 400·画布缩放·p) + s·R(θp)·(部件位置 − 这一帧按滚动算出的枢轴)。
//
// 谱面：AR 5（下落时长 T = 1200 ms，存活起点 S − 1472.7）。顶层序号 0：单个果实 @3000（osu x = 100）；序号 1：果实串 @3400 起（头果实 x = 200，一串水滴、小水滴，尾果实 @4114 x = 400）；序号 2：单个果实 @5000。
// 期望值里的画布位置按手写式 `y = 340 − 440·(time − t)/1200`（osu pixel，`catchFall.ts` 的线性下落）再经 `computeTransform` 换算。
//
// 拔线（在 mut-copy 副本里做，见 21e 1b-A2 报告）：u3 catch 不分组（`failGroupInfo` 恒按单个果实）→ 「串」几条红。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { FailDropObjectReading, FailDropSnapshot } from '../shared/failDropHook.ts'
import { fakeDocument, installBrowserStubs } from '../taiko/taikoRendererTestKit.mts'
import { CatchPlayfieldRenderer, computeTransform } from './CatchPlayfieldRenderer.ts'
import { CatchRuleset } from './CatchRuleset.ts'

const WIDTH = 1280
const HEIGHT = 720

const MAP = `osu file format v14

[General]
Mode: 2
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
200,300,3400,2,0,L|400:300,1,200
300,100,5000,1,0,0:0:0:0:
`

/** 下落时长 T（AR 5）。 */
const T_MS = 1200
const transform = computeTransform(WIDTH, HEIGHT)

/** 一个物件在 `trackMs` 时刻、不失败时的画布位置：手写下落式 `y = 340 − 440·(time − t)/T`。 */
function naturalCanvas(osuX: number, timeMs: number, trackMs: number): { x: number; y: number } {
  const y = 340 - (440 * (timeMs - trackMs)) / T_MS
  return { x: transform.originX + osuX * transform.scale, y: transform.originY + y * transform.scale }
}

function assertClose(actual: number, expected: number, label: string, tolerance = 1e-6): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tolerance}）`)
}

interface Setup {
  readonly stage: Container
  readonly renderer: CatchPlayfieldRenderer
  readonly ruleset: CatchRuleset
  readonly hook: () => FailDropSnapshot
  readonly layerOf: (label: string) => Container
}

async function setup(t: TestContext, randoms: readonly number[]): Promise<Setup> {
  installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const stage = new Container()
  const renderer = await CatchPlayfieldRenderer.create(stage, WIDTH, HEIGHT)
  t.after(() => renderer.dispose())
  let i = 0
  ;(renderer as unknown as { failBook: { random: () => number } }).failBook.random = () => {
    const v = randoms[i++]
    if (v === undefined) throw new Error('随机源用完了')
    return v
  }
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP, { onWarning: () => {} }))
  const hook = (globalThis as unknown as { window: { __owFailObjects?: () => FailDropSnapshot } }).window.__owFailObjects
  assert.ok(hook, '渲染器应当已经把 __owFailObjects 装到 window 上')
  const visibleArea = stage.children.find((c) => c.label === 'visible-area') as Container
  assert.ok(visibleArea, '舞台上应有 visible-area')
  const layerOf = (label: string): Container => {
    const layer = visibleArea.children.find((c) => c.label === label)
    assert.ok(layer, `应有层 ${label}`)
    return layer as Container
  }
  return { stage, renderer, ruleset, hook, layerOf }
}

function objectOf(snap: FailDropSnapshot, key: string): FailDropObjectReading {
  const o = snap.objects.find((x) => x.key === key)
  assert.ok(o, `应有记录 ${key}（现有 ${snap.objects.map((x) => x.key).join(',')}）`)
  return o
}

test('分组与 θ：单个果实各自一条（fruit:<序号>），串里的所有部件共一条（group:<序号>）；失败那一刻在场的起点是失败那一刻，之后才进场的单个果实起点是它第一次被画出来的那一帧', async (t) => {
  // 随机源依次给：果实 0、串 1、之后进场的果实 2 → θ = −90 + 180 × [0.875, 0.25, 0.75] = [67.5, −45, 45]。
  const { renderer, ruleset, hook } = await setup(t, [0.875, 0.25, 0.75])
  renderer.render(ruleset, 2500)
  assert.equal(hook().failStartTrackMs, null)
  assert.deepEqual(hook().objects, [])
  renderer.setFailDrop({ failStartTrackMs: 2500, terminal: false })
  renderer.render(ruleset, 2516)
  let snap = hook()
  assert.equal(snap.failStartTrackMs, 2500)
  assert.deepEqual(
    snap.objects.map((o) => o.key).sort(),
    ['fruit:0', 'group:1'],
  )
  assert.equal(objectOf(snap, 'fruit:0').thetaDeg, 67.5)
  assert.equal(objectOf(snap, 'group:1').thetaDeg, -45)
  assert.equal(objectOf(snap, 'fruit:0').dropStartTrackMs, 2500)
  assert.equal(objectOf(snap, 'group:1').dropStartTrackMs, 2500)
  assert.equal(objectOf(snap, 'fruit:0').kind, 'fruit')
  assert.equal(objectOf(snap, 'group:1').kind, 'group')
  // 串里的部件在 2516 时已出现的：头果实 3400、小水滴 3463…3838、水滴 3900（4114 的尾果实和 3989 的小水滴要到 2641 / 2516 才出现）。
  const stream = objectOf(snap, 'group:1')
  assert.ok(stream.parts.length >= 8, `串里应有多个部件，实际 ${stream.parts.length}`)
  assert.ok(stream.parts.every((p) => p.kind !== 'banana'))

  // 之后才进场的单个果实 2（@5000，3527 起存活）：3600 那一帧第一次被画出来，起点 3600。
  renderer.render(ruleset, 3600)
  snap = hook()
  const late = objectOf(snap, 'fruit:2')
  assert.equal(late.dropStartTrackMs, 3600)
  assert.equal(late.thetaDeg, 45)
  assertClose(late.progress, 0, '进场那一帧的进度')
  // 串里后来才出现的部件（尾果实 4114，2641 起存活）并入同一个组，不另开一条记录。
  assert.equal(snap.objects.filter((o) => o.key.startsWith('group:')).length, 1)
})

test('单个果实：绕自己的中心转、缩，位置冻结在套用那一帧、只按 p 下移 400（不再随滚动下落）', async (t) => {
  const { renderer, ruleset, hook } = await setup(t, [0.875, 0.25, 0.75])
  renderer.render(ruleset, 2500)
  renderer.setFailDrop({ failStartTrackMs: 2500, terminal: false })
  renderer.render(ruleset, 2516) // 第一次套用的这一帧：冻结枢轴
  renderer.render(ruleset, 3125) // 失败后 625 ms：p = 0.25
  const fruit = objectOf(hook(), 'fruit:0')
  const p = 0.25
  const s = 1 - 0.5 * p
  assertClose(fruit.progress, p, '进度', 1e-12)
  // 冻结的枢轴：2516 时果实 0 的中心，手写式 y = 340 − 440 × (3000 − 2516)/1200 = 162.5333…（osu pixel）。
  const frozen = naturalCanvas(100, 3000, 2516)
  assertClose(fruit.pivotFrozen!.x, frozen.x, '冻结枢轴 x')
  assertClose(fruit.pivotFrozen!.y, frozen.y, '冻结枢轴 y')
  // 这一帧按滚动算出的中心（不失败时的位置）。
  const now = naturalCanvas(100, 3000, 3125)
  assertClose(fruit.pivot!.x, now.x, '这一帧中心 x')
  assertClose(fruit.pivot!.y, now.y, '这一帧中心 y')
  assert.ok(Math.abs(now.y - frozen.y) > 10, '滚动已经走远，冻结与不冻结要分得开')
  assert.equal(fruit.parts.length, 1)
  for (const c of fruit.parts[0]!.containers) {
    // 位置 = 冻结枢轴 + (0, 400·画布缩放·p)；单个果实相对枢轴的偏移是 0，所以不受转与缩影响。
    assertClose(c.x, frozen.x, `${c.name} 链 x`)
    assertClose(c.y, frozen.y + 400 * transform.scale * p, `${c.name} 链 y`)
    assertClose(c.rotationDeg, 67.5 * p, `${c.name} 链旋转（度）`)
    assertClose(c.scaleX, transform.scale * s, `${c.name} 链缩放`)
    assert.equal(c.pivotX, 0)
    assert.equal(c.pivotY, 0)
  }
})

test('果实串：整串绕物件区左边缘、开始时刻那一高度转；部件到枢轴的距离乘 s、夹角转 θp；枢轴冻结在套用那一帧，只按 400·p 下移', async (t) => {
  const { renderer, ruleset, hook } = await setup(t, [0.875, 0.25, 0.75])
  renderer.render(ruleset, 2500)
  renderer.setFailDrop({ failStartTrackMs: 2500, terminal: false })
  renderer.render(ruleset, 2516)
  renderer.render(ruleset, 3125)
  const stream = objectOf(hook(), 'group:1')
  const theta = -45
  const p = 0.25
  const s = 1 - 0.5 * p
  const rot = (theta * p * Math.PI) / 180
  const drop = 400 * transform.scale * p
  // 枢轴 x = 物件区左边缘（osu x = 0）。冻结的枢轴 y：串开始（头果实 @3400）在 2516 时的高度；这一帧的：在 3125 时的高度。
  const frozen = naturalCanvas(0, 3400, 2516)
  const now = naturalCanvas(0, 3400, 3125)
  assertClose(stream.pivotFrozen!.x, transform.originX, '冻结枢轴 x（物件区左边缘）')
  assertClose(stream.pivotFrozen!.y, frozen.y, '冻结枢轴 y')
  assertClose(stream.pivot!.x, transform.originX, '枢轴 x（物件区左边缘）')
  assertClose(stream.pivot!.y, now.y, '这一帧的枢轴 y')

  assert.ok(stream.parts.length >= 8)
  for (const part of stream.parts) {
    // 部件不失败时的位置（手写）：x 取它的 osu x，y 按它自己的 time。
    const o = ruleset.objectStates.find((x) => x.time === part.timeMs && x.kind === part.kind)!
    const natural = naturalCanvas(o.x, o.time, 3125)
    assertClose(part.naturalX, natural.x, `${part.kind}@${part.timeMs} 自然 x`)
    assertClose(part.naturalY, natural.y, `${part.kind}@${part.timeMs} 自然 y`)
    // 期望位置 = 冻结枢轴 + (0, 下移) + s·R(θp)·(自然位置 − 这一帧的枢轴)。
    const dx = natural.x - now.x
    const dy = natural.y - now.y
    const wantX = frozen.x + s * (Math.cos(rot) * dx - Math.sin(rot) * dy)
    const wantY = frozen.y + drop + s * (Math.sin(rot) * dx + Math.cos(rot) * dy)
    for (const c of part.containers) {
      assertClose(c.x, wantX, `${part.kind}@${part.timeMs} ${c.name} 链 x`)
      assertClose(c.y, wantY, `${part.kind}@${part.timeMs} ${c.name} 链 y`)
      assertClose(c.rotationDeg, theta * p, `${part.kind}@${part.timeMs} ${c.name} 链旋转（度）`)
      assertClose(c.scaleX, transform.scale * s, `${part.kind}@${part.timeMs} ${c.name} 链缩放`)
    }
  }
  // 整串是刚体：两个部件之间的距离乘 s、夹角转 θp（用 Pixi 读回来的位置，不用上面的期望式）。
  const a = stream.parts[0]!
  const b = stream.parts[stream.parts.length - 1]!
  const naturalA = naturalCanvas(ruleset.objectStates.find((x) => x.time === a.timeMs && x.kind === a.kind)!.x, a.timeMs, 3125)
  const naturalB = naturalCanvas(ruleset.objectStates.find((x) => x.time === b.timeMs && x.kind === b.kind)!.x, b.timeMs, 3125)
  const before = { x: naturalB.x - naturalA.x, y: naturalB.y - naturalA.y }
  const after = { x: b.containers[0]!.x - a.containers[0]!.x, y: b.containers[0]!.y - a.containers[0]!.y }
  assertClose(Math.hypot(after.x, after.y), s * Math.hypot(before.x, before.y), '两个部件的距离')
  const angleBefore = Math.atan2(before.y, before.x)
  const angleAfter = Math.atan2(after.y, after.x)
  assertClose(angleAfter - angleBefore, rot, '两个部件连线转过的角度（弧度）')

  // 枢轴冻结：再走一帧 3250（p = 0.3），冻结枢轴不变，只按 400·p 的增量下移（相邻两帧枢轴的像之差 = 400·画布缩放·Δp）；而这一帧的枢轴继续随滚动变。
  const before2 = hook()
  renderer.render(ruleset, 3250)
  const after2 = hook()
  const s1 = objectOf(before2, 'group:1')
  const s2 = objectOf(after2, 'group:1')
  assert.equal(s2.pivotFrozen!.y, s1.pivotFrozen!.y, '冻结枢轴 y 不随帧变')
  assert.equal(s2.pivotFrozen!.x, s1.pivotFrozen!.x)
  assert.ok(s2.pivot!.y > s1.pivot!.y, '这一帧的枢轴仍随滚动下行')
  const head2 = s2.parts.find((x) => x.kind === 'fruit' && x.timeMs === 3400)!
  const head1 = s1.parts.find((x) => x.kind === 'fruit' && x.timeMs === 3400)!
  // 头果实在串的开始时刻，自然位置与枢轴同一高度（dy = 0），所以它的 y 就是 冻结枢轴 y + 下移 + s·(sin·dx)。
  // 相邻两帧 y 之差里，下移项增量 = 400·画布缩放·(0.3 − 0.25)；其余项只随 s、θp 变，不含滚动。用「减掉旋转缩放项」的剩余量来验。
  const dx2 = head2.naturalX - s2.pivot!.x
  const rot2 = (theta * 0.3 * Math.PI) / 180
  const s2f = 1 - 0.5 * 0.3
  const residual2 = head2.containers[0]!.y - (s2.pivotFrozen!.y + s2f * Math.sin(rot2) * dx2)
  assertClose(residual2, 400 * transform.scale * 0.3, '第二帧：头果实 y 减去枢轴冻结值与旋转缩放项，剩下的是 400·画布缩放·p')
  void head1
})

test('物件层淡出：只淡下落中的物件（objectsLayer），接盘、盘上的果实、掉落的果实、打击发光、残影都不淡；自然结束（1250 ms）时 alpha 0', async (t) => {
  const { renderer, ruleset, hook, layerOf } = await setup(t, [0.875, 0.25, 0.75])
  renderer.render(ruleset, 2500)
  const labels = ['catch-dropped', 'catch-plateStack', 'catch-objects', 'catch-catcher', 'catch-hitExplosion', 'catch-trails']
  for (const label of labels) assert.equal(layerOf(label).alpha, 1, `${label} 失败前 alpha 1`)
  renderer.setFailDrop({ failStartTrackMs: 2500, terminal: false })
  // 失败后 625 ms：1 − 625/1250 = 0.5。
  renderer.render(ruleset, 3125)
  assertClose(layerOf('catch-objects').alpha, 0.5, '物件层 alpha')
  assertClose(hook().layerAlpha, 0.5, '钩子里的物件层 alpha')
  for (const label of labels.filter((l) => l !== 'catch-objects')) assert.equal(layerOf(label).alpha, 1, `${label} 不淡`)
  // 失败后 1250 ms：0。
  renderer.render(ruleset, 3750)
  assertClose(layerOf('catch-objects').alpha, 0, '1250 ms 后物件层 alpha')
  for (const label of labels.filter((l) => l !== 'catch-objects')) assert.equal(layerOf(label).alpha, 1, `${label} 不淡`)
  // 进度：失败那一刻在场的组 1250/2500 = 0.5。
  assertClose(objectOf(hook(), 'group:1').progress, 0.5, '串在 1250 ms 后的进度')
})

test('返回键：terminal 之后进度 1——旋转 θ、缩放 0.5、枢轴下移 400；物件层 alpha 0', async (t) => {
  const { renderer, ruleset, hook, layerOf } = await setup(t, [0.875, 0.25, 0.75])
  renderer.render(ruleset, 2500)
  renderer.setFailDrop({ failStartTrackMs: 2500, terminal: false })
  renderer.render(ruleset, 2516)
  renderer.setFailDrop({ failStartTrackMs: 2500, terminal: true })
  renderer.render(ruleset, 2532)
  assert.equal(layerOf('catch-objects').alpha, 0)
  const snap = hook()
  assert.equal(snap.terminal, true)
  const fruit = objectOf(snap, 'fruit:0')
  assert.equal(fruit.progress, 1)
  const frozen = naturalCanvas(100, 3000, 2516)
  const c = fruit.parts[0]!.containers[0]!
  assertClose(c.x, frozen.x, '终点 x')
  assertClose(c.y, frozen.y + 400 * transform.scale, '终点 y')
  assertClose(c.rotationDeg, 67.5, '终点旋转（度）')
  assertClose(c.scaleX, transform.scale * 0.5, '终点缩放')
  const stream = objectOf(snap, 'group:1')
  assert.equal(stream.progress, 1)
  assertClose(stream.parts[0]!.containers[0]!.rotationDeg, -45, '串终点旋转（度）')
})

test('回池复原与 setFailDrop(null)：出窗的部件容器回恒等；在场部件的位置、缩放、旋转当场回到 placeVisual 写的值；物件层 alpha 回到 1；钩子没有记录', async (t) => {
  const { renderer, ruleset, hook, layerOf } = await setup(t, [0.875, 0.25, 0.75, 0.5, 0.5])
  renderer.render(ruleset, 2500)
  renderer.setFailDrop({ failStartTrackMs: 2500, terminal: false })
  renderer.render(ruleset, 2516)
  renderer.render(ruleset, 3125)
  // 3750：单个果实 0（@3000，漏接淡出 250 ms 后不再渲染）出窗回池。回池的容器：不可见、位置 (0,0)、缩放 1、旋转 0。
  renderer.render(ruleset, 3750)
  const normal = layerOf('catch-objects').children[0] as Container
  const hidden = (normal.children as Container[]).filter((c) => !c.visible)
  assert.ok(hidden.length >= 1, '应有回池的容器')
  for (const c of hidden) {
    assert.equal(c.position.x, 0)
    assert.equal(c.position.y, 0)
    assert.equal(c.scale.x, 1)
    assert.equal(c.rotation, 0)
  }
  // setFailDrop(null)：在场部件当场回到自然位置、画布缩放、旋转 0。
  renderer.setFailDrop(null)
  assert.equal(layerOf('catch-objects').alpha, 1)
  assert.equal(hook().failStartTrackMs, null)
  assert.deepEqual(hook().objects, [])
  const shown = (normal.children as Container[]).filter((c) => c.visible)
  assert.ok(shown.length >= 8)
  for (const c of shown) {
    assert.equal(c.rotation, 0)
    assert.equal(c.scale.x, transform.scale)
  }
  // 复原之后下一帧不再套掉落：位置是不失败时的位置（头果实 3400 在 3300 时，还没到接盘线，画面上一定有它）。
  renderer.render(ruleset, 3300)
  assert.equal(layerOf('catch-objects').alpha, 1)
  const head = naturalCanvas(200, 3400, 3300)
  const shownNow = (normal.children as Container[]).filter((c) => c.visible)
  assert.ok(
    shownNow.some((c) => Math.abs(c.position.x - head.x) < 1e-6 && Math.abs(c.position.y - head.y) < 1e-6),
    `头果实回到不失败时的位置（期望 ${head.x}, ${head.y}）；在场容器位置 ${shownNow.map((c) => `(${c.position.x.toFixed(2)},${c.position.y.toFixed(2)})`).join(' ')}`,
  )
  for (const c of shownNow) {
    assert.equal(c.rotation, 0)
    assert.equal(c.scale.x, transform.scale)
  }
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
  const renderer = await CatchPlayfieldRenderer.create(new Container(), WIDTH, HEIGHT)
  assert.equal(typeof w.__owFailObjects, 'function')
  renderer.dispose()
  assert.equal(w.__owFailObjects, undefined)
})
