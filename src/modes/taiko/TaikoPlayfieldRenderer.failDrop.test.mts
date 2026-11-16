// 21e 1b-B1：taiko 渲染器的失败掉落、物件层淡出与判定文字层——真实的 `TaikoPlayfieldRenderer`，在 Node 里渲染（不读像素；断言读 Pixi 场景图与 `__owFailObjects` 的真实状态）。
//
// 桩同 `taikoRendererTestKit.mts`（三处全局）。随机源经状态簿的 `random` 注入定值（同 `CatchPlayfieldRenderer.failDrop.test.mts`）。期望值全部手算写死，不调被测函数。
//
// 官方（`pinned-b11b274d`；规则与 `shared/failDrop.ts` 相同）：
//   - 套用哪些：HitObjectContainer 里的顶层物件（打击音符、鼓卷、摇铃）；鼓卷的 tick 跟着父物件走（`FailAnimationContainer.cs:194-219`）；
//   - 枢轴：打击音符、摇铃是圆心（`DrawableTaikoHitObject.cs:129`）；鼓卷是头心（`DrawableDrumRoll.cs:177-183`，裁定 X2）；枢轴在套用那一帧冻结（`:209`），之后不随滚动、也不随判定弹跳再变；
//   - 下移 400 个官方单位（`:228`）＝ 400 × barHeight / 200 个画布像素；
//   - 物件层 1250 ms 线性淡出（`:133`）；判定文字在 `judgementContainer`（`TaikoPlayfield.cs:157`），画在所有物件之上，不随物件层淡出。
//
// 手算的几何（1280×720，`TaikoPlayfieldAdjustmentContainer`）：
//   barTop = 720 × 135/480 = 202.5；barHeight = 720 × 200/768 = 187.5；轨道中线 y = 202.5 + 93.75 = 296.25；判定线 x = 187.5 × 256/200 = 240；
//   下移 = 400 × 187.5/200 = 375 px；屏上滚速（Multiplier 1，渲染器里 0.1 px/ms）= (1280 − 240) / 4952.38 = 0.21 px/ms，
//   所以不失败时物件的 x = 240 + 0.21 · (物件时刻 − 游戏时间)；出场余量 100 单位，`appearAt` ≈ 物件时刻 − 5398.7 ms。
//
// 场景（失败开始 F = 3000）：打击音符 1 @4000、鼓卷 2 @4200–5200、摇铃 3 @4400–4800（都未判定），打击音符 4 @4150 已判定为 Great（判定文字）。
// 随机源按 `presentFailKeys` 的顺序（hit:1、hit:4、drumRoll:2、swell:3）给 0.75、0.25、0.875、0.1，θ = −90 + 180r = 45°、−45°、67.5°、−72°。
// 三帧：游戏时间 3000（p = 0）、3625（p = 0.25，物件层 0.5）、4250（p = 0.5，物件层 0）。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container, Text } from 'pixi.js'
import { HitResult } from '../../scoring/hitResult.ts'
import type { FailDropContainerReading, FailDropObjectReading, FailDropSnapshot } from '../shared/failDropHook.ts'
import { drumRollState, fakeDocument, hitState, installBrowserStubs, rulesetOf, swellState } from './taikoRendererTestKit.mts'
import { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'

const W = 1280
const H = 720
const F = 3000
/** 轨道中线 y（手算见文件头）。 */
const MID = 296.25
/** 判定线 x。 */
const HIT_X = 240
/** 屏上滚速 px/ms（Multiplier 1）。 */
const PX_PER_MS = 0.21
/** 下移 400 个官方单位的画布像素数（barHeight 187.5 → 400 × 187.5 / 200）。 */
const DROP_PX = 375
/** 物件层 barHeight / 200（画布像素 / 官方单位）。 */
const UNIT_PX = 0.9375
const TOL = 1e-3

/** 键同渲染器的 `failBook`：`<kind>:<序号>`。 */
const KEYS = ['hit:1', 'hit:4', 'drumRoll:2', 'swell:3'] as const

/** 不失败时的枢轴 x（手算：240 + 0.21·(物件时刻 − 游戏时间)），按 F、3625、4250 三帧。 */
const NATURAL_X: Record<string, readonly number[]> = {
  'hit:1': [450, 318.75, 187.5],
  'hit:4': [481.5, 350.25, 219],
  'drumRoll:2': [492, 360.75, 229.5],
  'swell:3': [534, 402.75, 271.5],
}
/** 套用那一帧（F）冻结的枢轴 x：就是 F 那一帧的不失败位置。 */
const FROZEN_X: Record<string, number> = { 'hit:1': 450, 'hit:4': 481.5, 'drumRoll:2': 492, 'swell:3': 534 }
/** 终点旋转（度），θ = −90 + 180r。 */
const THETA: Record<string, number> = { 'hit:1': 45, 'hit:4': -45, 'drumRoll:2': 67.5, 'swell:3': -72 }
/**
 * 不失败时的基数缩放，按 F、3625、4250 三帧。18b（D298）：已判定的命中音符走命中曲线（判定时刻起算）。hit:4 在夹具里没有判定时刻，取物件时刻 4150，
 * 所以前两帧还没到判定时刻（缩放 1），第三帧 τ = 100：`ScaleTo(0.8, 2·300, OutQuad)`，OutQuad(100/600) = (1/6)(2 − 1/6) = 11/36，缩放 = 1 − 0.2 × 11/36 = 0.9388889。
 */
const BASE_SCALE: Record<string, readonly number[]> = { 'hit:4': [1, 1, 0.9388889] }

interface Rig {
  readonly stage: Container
  readonly renderer: TaikoPlayfieldRenderer
  readonly objectsLayer: Container
  readonly judgementLayer: Container
  readonly hook: () => FailDropSnapshot
}

async function rig(t: TestContext, randoms: readonly number[]): Promise<Rig> {
  installBrowserStubs(t)
  // 判定文字（`Text`）要读字族与字体（`design/canvasText.ts`）：同 `CatchPlayfieldRenderer.failDrop.test.mts` 的桩。
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const stage = new Container()
  const renderer = await TaikoPlayfieldRenderer.create(stage, W, H)
  t.after(() => renderer.dispose())
  let next = 0
  ;(renderer as unknown as { failBook: { random: () => number } }).failBook.random = () => {
    const v = randoms[next++]
    if (v === undefined) throw new Error('随机源用完了')
    return v
  }
  const objectsLayer = stage.children.find((c) => c.label === 'taiko-objects') as Container | undefined
  const judgementLayer = stage.children.find((c) => c.label === 'taiko-judgement') as Container | undefined
  assert.ok(objectsLayer, '舞台上应有 taiko-objects 层')
  assert.ok(judgementLayer, '舞台上应有 taiko-judgement 层')
  const hook = (): FailDropSnapshot => {
    const fn = (globalThis as unknown as { window: { __owFailObjects?: () => FailDropSnapshot } }).window.__owFailObjects
    assert.ok(fn, '渲染器应当已经把 __owFailObjects 装到 window 上')
    return fn()
  }
  return { stage, renderer, objectsLayer, judgementLayer, hook }
}

interface RendererInternals {
  readonly hitAssigned: Map<number, { readonly container: Container }>
  readonly drumRollAssigned: Map<number, { readonly container: Container }>
  readonly swellAssigned: Map<number, { readonly container: Container }>
}

/** 在场视觉的容器（测试专用：读渲染器的私有分配表）。回池之后的物件查不到，要在释放之前取。 */
function containerOf(renderer: TaikoPlayfieldRenderer, key: string): Container {
  const internals = renderer as unknown as RendererInternals
  const sep = key.indexOf(':')
  const kind = key.slice(0, sep)
  const index = Number(key.slice(sep + 1))
  const map = kind === 'hit' ? internals.hitAssigned : kind === 'drumRoll' ? internals.drumRollAssigned : internals.swellAssigned
  const visual = map.get(index)
  assert.ok(visual, `${key} 应在场（分配着视觉）`)
  return visual.container
}

function objectOf(snap: FailDropSnapshot, key: string): FailDropObjectReading {
  const o = snap.objects.find((x) => x.key === key)
  assert.ok(o, `应有记录 ${key}（现有 ${snap.objects.map((x) => x.key).join(',')}）`)
  return o
}

function containerReadingOf(snap: FailDropSnapshot, key: string): FailDropContainerReading {
  const c = objectOf(snap, key).containers[0]
  assert.ok(c, `${key} 应是活的（有容器读数）`)
  return c
}

function close(actual: number, expected: number, label: string, tol = TOL): void {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tol}）`)
}

/** 真实 Pixi 容器读数与手算的期望：位置、旋转（度）、缩放（两轴同值）。 */
function expectContainer(c: FailDropContainerReading, want: { x: number; y: number; rotDeg: number; scale: number }, label: string, scaleTol = 1e-9): void {
  close(c.x, want.x, `${label} x`)
  close(c.y, want.y, `${label} y`)
  close(c.rotationDeg, want.rotDeg, `${label} 旋转（度）`, 1e-6)
  close(c.scaleX, want.scale, `${label} scaleX`, scaleTol)
  close(c.scaleY, want.scale, `${label} scaleY`, scaleTol)
}

function assertIdentity(c: Container, label: string): void {
  assert.equal(c.visible, false, `${label} 应已回池（visible = false）`)
  assert.equal(c.position.x, 0, `${label} 回池后 position.x`)
  assert.equal(c.position.y, 0, `${label} 回池后 position.y`)
  assert.equal(c.pivot.x, 0, `${label} 回池后 pivot.x`)
  assert.equal(c.pivot.y, 0, `${label} 回池后 pivot.y`)
  assert.equal(c.rotation, 0, `${label} 回池后 rotation`)
  assert.equal(c.scale.x, 1, `${label} 回池后 scale.x`)
  assert.equal(c.scale.y, 1, `${label} 回池后 scale.y`)
}

/** 场景的物件（顺序即 `objectStates` 顺序；hit:1 先于 hit:4 分配视觉，决定随机源的消耗顺序）。 */
function sceneObjects() {
  return rulesetOf([
    hitState(4000, 1, 0.1),
    drumRollState(4200, 5200, 2, 0.1),
    swellState(4400, 4800, 3, 0.1),
    hitState(4150, 4, 0.1, { judged: true, result: HitResult.Great }),
  ])
}

test('失败掉落（手算）：打击音符、鼓卷、摇铃各绕自己的枢轴转、缩放、下移；枢轴冻在套用那一帧；物件层 1250 ms 淡出；判定文字在判定层、不随物件层淡', async (t) => {
  const { renderer, stage, objectsLayer, judgementLayer, hook } = await rig(t, [0.75, 0.25, 0.875, 0.1])
  const ruleset = sceneObjects()
  renderer.render(ruleset, F)
  renderer.setFailDrop({ failStartTrackMs: F, terminal: false })
  // 判定文字层紧跟物件层之后（改前判定文字挂在物件层里，这里没有 Text 层）。
  assert.equal(stage.children.indexOf(judgementLayer), stage.children.indexOf(objectsLayer) + 1, '判定文字层应紧跟物件层之后')

  const frames = [
    { t: 3000, p: 0, layer: 1, textAlpha: 1 },
    { t: 3625, p: 0.25, layer: 0.5, textAlpha: 1 },
    { t: 4250, p: 0.5, layer: 0, textAlpha: Math.pow(1 - 100 / 800, 5) },
  ]
  for (const [i, f] of frames.entries()) {
    renderer.render(ruleset, f.t)
    const snap = hook()
    assert.equal(snap.mode, 'taiko')
    assert.equal(snap.trackTimeMs, f.t)
    assert.equal(snap.failStartTrackMs, F)
    assert.equal(snap.terminal, false)
    close(snap.canvasScale, UNIT_PX, '画布缩放 = barHeight / 200')
    close(objectsLayer.alpha, f.layer, `t=${f.t} 物件层 alpha（Pixi）`)
    close(snap.layerAlpha, f.layer, `t=${f.t} 物件层 alpha（钩子）`)
    close(judgementLayer.alpha, 1, `t=${f.t} 判定文字层 alpha（不淡）`)
    assert.equal(judgementLayer.children.length, 1, `t=${f.t} 判定文字层应有 1 个飘字`)
    const text = judgementLayer.children[0] as Text
    assert.ok(text instanceof Text, '判定文字层里应是 Text')
    assert.equal(text.text, 'GREAT')
    close(text.alpha, f.textAlpha, `t=${f.t} 判定文字 alpha（随自己的 800 ms OutQuint 淡出，122）`)
    assert.ok(objectsLayer.children.every((c) => !(c instanceof Text)), '物件层里不应再有判定文字')
    const texts = snap.judgementTexts ?? []
    assert.equal(texts.length, 1, `t=${f.t} 钩子应报 1 条仍在飘的判定文字`)
    close(texts[0].alpha, f.textAlpha, `t=${f.t} 判定文字自己的 alpha`)
    close(texts[0].worldAlpha, f.textAlpha, `t=${f.t} 判定文字的世界 alpha（父链连乘，不乘物件层）`)

    assert.deepEqual(snap.objects.map((o) => o.key).sort(), [...KEYS].sort())
    for (const key of KEYS) {
      const o = objectOf(snap, key)
      assert.ok(o.live, `${key} 应在场`)
      const baseScale = BASE_SCALE[key]?.[i] ?? 1
      close(o.baseScale!, baseScale, `${key} 基数缩放（未判定的命中、鼓卷与摇铃恒 1；已判定的命中取命中曲线）`, 1e-6)
      assert.equal(o.dropStartTrackMs, F, `${key} 起点是失败那一刻`)
      close(o.thetaDeg, THETA[key], `${key} θ`)
      close(o.progress, f.p, `${key} 掉落进度`)
      assert.ok(o.pivot && o.pivotFrozen, `${key} 应有枢轴读数`)
      close(o.pivotFrozen.x, FROZEN_X[key], `${key} 冻结枢轴 x`)
      close(o.pivotFrozen.y, MID, `${key} 冻结枢轴 y`)
      close(o.pivot.x, NATURAL_X[key][i], `${key} 这一帧不失败时的枢轴 x`)
      expectContainer(containerReadingOf(snap, key), { x: FROZEN_X[key], y: MID + DROP_PX * f.p, rotDeg: THETA[key] * f.p, scale: (1 - 0.5 * f.p) * baseScale }, `t=${f.t} ${key}`, 1e-6)
    }
  }
})

test('返回键之后的复原：setFailDrop(null) 物件层回到 1，套过掉落的容器回到不失败时的位置与恒等的旋转、缩放；之后的渲染不再套掉落', async (t) => {
  const { renderer, objectsLayer, hook } = await rig(t, [0.75, 0.25, 0.875, 0.1])
  const ruleset = sceneObjects()
  renderer.render(ruleset, F)
  renderer.setFailDrop({ failStartTrackMs: F, terminal: false })
  renderer.render(ruleset, F)
  renderer.render(ruleset, 4250)
  const hit1 = containerOf(renderer, 'hit:1')
  const drum2 = containerOf(renderer, 'drumRoll:2')
  close(hit1.rotation, (45 * 0.5 * Math.PI) / 180, '复原前 hit:1 已转 θ·p')
  close(objectsLayer.alpha, 0, '复原前物件层已淡到 0')

  renderer.setFailDrop(null)
  close(objectsLayer.alpha, 1, '复原后物件层透明度回到 1')
  assert.equal(hook().failStartTrackMs, null, '复原后钩子不再报失败中')
  assert.deepEqual(hook().objects, [], '复原后没有掉落记录')
  // 复原的位置是这一帧不失败时的自然位置（4250：hit:1 为 187.5、鼓卷头心为 229.5），旋转与缩放恒等。
  close(hit1.position.x, NATURAL_X['hit:1']![2]!, 'hit:1 复原后 x')
  close(hit1.position.y, MID, 'hit:1 复原后 y')
  close(drum2.position.x, NATURAL_X['drumRoll:2']![2]!, '鼓卷 复原后 x')
  assert.equal(hit1.rotation, 0, 'hit:1 复原后旋转为 0')
  assert.equal(hit1.scale.x, 1, 'hit:1 复原后缩放为 1')
  assert.equal(drum2.rotation, 0, '鼓卷 复原后旋转为 0')
  assert.equal(drum2.scale.x, 1, '鼓卷 复原后缩放为 1')

  renderer.render(ruleset, 4250)
  close(hit1.position.x, NATURAL_X['hit:1']![2]!, 'hit:1 复原后再渲染 x')
  assert.equal(hit1.rotation, 0, 'hit:1 复原后再渲染旋转仍为 0')
  assert.equal(hit1.scale.x, 1, 'hit:1 复原后再渲染缩放仍为 1')
  assert.equal(objectsLayer.alpha, 1, '复原后再渲染物件层仍为 1')
})

test('回池之后容器恒等：物件离场被释放后，位置、枢轴、旋转、缩放回到恒等；钩子里它不再在场', async (t) => {
  const { renderer, hook } = await rig(t, [0.75, 0.25, 0.875, 0.1])
  const ruleset = sceneObjects()
  renderer.render(ruleset, F)
  renderer.setFailDrop({ failStartTrackMs: F, terminal: false })
  renderer.render(ruleset, F)
  const hit1 = containerOf(renderer, 'hit:1')
  const hit4 = containerOf(renderer, 'hit:4')
  const swell3 = containerOf(renderer, 'swell:3')
  const drum2 = containerOf(renderer, 'drumRoll:2')
  renderer.render(ruleset, 4250)

  // 4400：hit:1 的可见窗口到 4360 为止，释放。
  renderer.render(ruleset, 4400)
  assertIdentity(hit1, 'hit:1')
  assert.equal(objectOf(hook(), 'hit:1').live, false, 'hit:1 释放后钩子里不在场')
  assert.deepEqual(objectOf(hook(), 'hit:1').containers, [], 'hit:1 释放后没有容器读数')
  // 18b（D298）：hit:4 判定为命中（动画开），从判定时刻起画 800 ms：判定时刻取物件时刻 4150，可见窗口到 4950 为止；4600 时它还在（代理层里）。
  renderer.render(ruleset, 4600)
  assert.equal(hit4.visible, true, '4600 时 hit:4 仍在场（判定后 800 ms 才结束）')
  renderer.render(ruleset, 5000)
  assertIdentity(hit4, 'hit:4')
  // 5200：摇铃的可见窗口到 4800 + 300 = 5100 为止。
  renderer.render(ruleset, 5200)
  assertIdentity(swell3, 'swell:3')
  // 5500：鼓卷的可见窗口到 5200 + 200 = 5400 为止。
  renderer.render(ruleset, 5500)
  assertIdentity(drum2, 'drumRoll:2')
})

test('之后才进场的顶层物件：起点是它第一次被画出来那一帧，枢轴在那一帧冻结，之后照常掉落', async (t) => {
  const { renderer, hook } = await rig(t, [0.2])
  renderer.render(rulesetOf([]), F)
  renderer.setFailDrop({ failStartTrackMs: F, terminal: false })
  const late = rulesetOf([hitState(13000, 9, 0.1)])
  // 出场余量：13000 − 5398.7 ≈ 7601，7000 时还不在场。
  renderer.render(late, 7000)
  assert.equal(hook().objects.length, 0, '7000 时还没进场，不应有记录')
  renderer.render(late, 8000)
  let snap = hook()
  let o = objectOf(snap, 'hit:9')
  assert.equal(o.dropStartTrackMs, 8000, '起点是第一次画出来的那一帧')
  close(o.thetaDeg, -54, 'θ（随机源 0.2）')
  // 枢轴 x = 240 + 0.21 · (13000 − 8000) = 1290。
  close(o.pivotFrozen!.x, 1290, '进场那一帧冻结的枢轴 x')
  close(o.pivotFrozen!.y, MID, '进场那一帧冻结的枢轴 y')
  renderer.render(late, 8500)
  snap = hook()
  // 进度 (8500 − 8000)/2500 = 0.2：下移 75，旋转 −10.8°，缩放 0.9。
  expectContainer(containerReadingOf(snap, 'hit:9'), { x: 1290, y: MID + 75, rotDeg: -10.8, scale: 0.9 }, '进场后 hit:9')
})

test('返回键（终态）：掉落直接到终点，物件层透明度直接到 0', async (t) => {
  const { renderer, objectsLayer, hook } = await rig(t, [0.75])
  const ruleset = rulesetOf([hitState(4000, 1, 0.1)])
  renderer.render(ruleset, F)
  renderer.setFailDrop({ failStartTrackMs: F, terminal: false })
  renderer.render(ruleset, F)
  renderer.render(ruleset, 3100)
  renderer.setFailDrop({ failStartTrackMs: F, terminal: true })
  renderer.render(ruleset, 3100)
  const snap = hook()
  assert.equal(snap.terminal, true)
  close(objectsLayer.alpha, 0, '终态：物件层立即为 0')
  close(objectOf(snap, 'hit:1').progress, 1, '终态：掉落进度为 1')
  // 进度 1：下移 375，旋转 45°，缩放 0.5；枢轴仍是 F 那一帧冻结的 450。
  expectContainer(containerReadingOf(snap, 'hit:1'), { x: 450, y: MID + DROP_PX, rotDeg: 45, scale: 0.5 }, '终态 hit:1')
})

test('命中弹跳中失败：枢轴冻在套用那一帧的弹跳位置（含偏移），之后弹跳不再改枢轴', async (t) => {
  const { renderer, hook } = await rig(t, [0.2])
  // 18b（D298）：命中曲线从判定时刻起算（夹具里没有判定时刻，取物件时刻 2870），F = 3000 时 τ = 130：
  //   上移：−200 × Out(130/300)，Out(p) = p(2 − p) = 0.4333333 × 1.5666667 = 0.6788889 → −135.77778 单位 × 0.9375 px = −127.29167 px，y = 296.25 − 127.29167 = 168.95833；
  //   缩放：1 − 0.2 × OutQuad(130/600)，OutQuad(p) = p(2 − p) = 0.2166667 × 1.7833333 = 0.3863889 → 0.9227222；
  //   x = 240 + 0.21·(2870 − 3000) = 212.7。
  const ruleset = rulesetOf([hitState(2870, 1, 0.1, { judged: true, result: HitResult.Great })])
  renderer.render(ruleset, F)
  renderer.setFailDrop({ failStartTrackMs: F, terminal: false })
  renderer.render(ruleset, F)
  const o = objectOf(hook(), 'hit:1')
  assert.ok(o.pivotFrozen, '应有冻结枢轴')
  close(o.pivotFrozen.x, 212.7, '冻结枢轴 x')
  close(o.pivotFrozen.y, 168.95833, '冻结枢轴 y（含命中上移 −135.78 单位）')
  close(o.baseScale!, 0.9227222, '基数缩放（命中曲线）', 1e-6)
  // 3100（τ = 230）：命中曲线还在动（缩放 1 − 0.2 × 0.3833333 × 1.6166667 = 0.8760556），但枢轴不动；
  // 位置 = 168.95833 + 375 × 0.04 = 183.95833，旋转 −54 × 0.04，缩放 = (1 − 0.5 × 0.04) × 0.8760556 = 0.8585345。
  renderer.render(ruleset, 3100)
  expectContainer(containerReadingOf(hook(), 'hit:1'), { x: 212.7, y: 168.95833 + DROP_PX * 0.04, rotDeg: -54 * 0.04, scale: 0.8585345 }, '命中曲线中 hit:1', 1e-6)
})
