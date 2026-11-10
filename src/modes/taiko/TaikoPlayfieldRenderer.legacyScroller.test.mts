// 39j：导入皮肤的旧版卷轴（`LegacyTaikoScroller`，门 `taiko-slider`，`TaikoLegacySkinTransformer.cs:200-204`）接进渲染器。Node 里跑真实的渲染器，读钩子里的真实 Pixi 状态（`scroller`：瓦片数、偏移、两张图的透明度）与 stage 的层序。
//
// 官方（`LegacyTaikoScroller.cs`、`DrawableTaikoRuleset.cs:55-66`、`UpdateAfterChildren`，`pinned-b11b274d`）：
//   - 铺在所有东西最底下（`FrameStableComponents` 里先于 playfield 加入）；带高 = 画布顶边到播放场顶边再往下 1/20 播放场高，宽铺满；每块瓦片按带高等比缩放，总宽至少 2 倍带宽；
//   - 每帧向左 `帧时间 × 0.1`，滚出一端整串平移补位；
//   - 看最近一次影响连击的判定（打击音符的 Great / Ok / Miss）：命中或还没有判定画 `taiko-slider`，未命中画 `taiko-slider-fail`，各 200 ms 淡入淡出；
//   - 故事板里非 Overlay 层的精灵（按贴图路径去重）≥ 10 个时不挂。
// 回落（票面 Agent Brief 的已知偏离）：门不满足整个不画（内置外观没有卷轴）；缺 `taiko-slider-fail` 时失败那张内置里没有对应零件，不画（失败期间通过图 200 ms 后消失）。
//
// **预期值纪律**：期望值全部是官方公式的字面结果（0.1、200 ms、1/20、2 倍），不 import 渲染器里的常量。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { HitResult } from '../../scoring/hitResult.ts'
import type { Storyboard, StoryboardElement } from '../../storyboard/types.ts'
import { NO_VISIBILITY } from '../shared/visibilityWiring.ts'
import type { TaikoLegacyScrollerReading } from '../shared/visibilityHook.ts'
import { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'
import { fakeDocument, hitState, installBrowserStubs, officialBarHeight, officialBarTop, pngOfSize, rulesetOf, swellState, withImportedSkin, type TaikoHook } from './taikoRendererTestKit.mts'

const W = 1280
const H = 720

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol

function sprite(path: string, layer = 'Background'): StoryboardElement {
  return { kind: 'sprite', layer, origin: 'Centre', path, initialPosition: { x: 0, y: 0 }, commands: {} as never, loops: [], frameCount: 1, frameDelayMs: 0, loopType: 'LoopForever' } as unknown as StoryboardElement
}
function board(count: number): Pick<Storyboard, 'layers'> {
  return { layers: [{ name: 'Background', depth: 0, visibleWhenPassing: true, visibleWhenFailing: true, elements: Array.from({ length: count }, (_, i) => sprite(`img${i}.png`)) }] }
}

/** 通过图 400 × 100（宽高比 4），失败图 200 × 100（宽高比 2）：瓦片宽取两者里宽的那个。 */
const SLIDER_FILES = { 'taiko-slider.png': pngOfSize(400, 100), 'taiko-slider-fail.png': pngOfSize(200, 100) }

interface Setup {
  readonly stage: Container
  readonly renderer: TaikoPlayfieldRenderer
  readonly readHook: () => TaikoHook
}

async function setup(t: TestContext, files: Record<string, Uint8Array>, storyboard: Pick<Storyboard, 'layers'> | null = null): Promise<Setup> {
  const { readHook, onCleanup } = installBrowserStubs(t)
  // 已判定的音符会生成判定文字（`Text`），要读字族与字体：同 `TaikoPlayfieldRenderer.effects.test.mts` 的桩。
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  if (Object.keys(files).length > 0) await withImportedSkin(onCleanup, files, '39j-scroller')
  const stage = new Container()
  const renderer = await TaikoPlayfieldRenderer.create(stage, W, H, { visibility: NO_VISIBILITY, storyboard })
  t.after(() => renderer.dispose())
  return { stage, renderer, readHook }
}

const scrollerOf = (readHook: () => TaikoHook): TaikoLegacyScrollerReading | null => (readHook() as TaikoHook & { scroller: TaikoLegacyScrollerReading | null }).scroller

function mustScroller(readHook: () => TaikoHook): TaikoLegacyScrollerReading {
  const s = scrollerOf(readHook)
  assert.ok(s, '旧版卷轴应当挂上')
  return s
}

test('39j 卷轴门：没有 taiko-slider ⇒ 不挂卷轴（内置外观没有卷轴）', async (t) => {
  const { renderer, readHook, stage } = await setup(t, {})
  renderer.render(rulesetOf([]), 0)
  assert.equal(scrollerOf(readHook), null)
  assert.equal(stage.children.some((c) => c.label === 'taiko-legacy-scroller'), false)
})

test('39j 卷轴：门满足 ⇒ 在 stage 的最底层；带高 = 播放场顶边 + 1/20 播放场高；瓦片宽 = 带高 × 贴图宽高比（取通过 / 失败两张里宽的），总宽 ≥ 2 倍带宽', async (t) => {
  const { renderer, readHook, stage } = await setup(t, SLIDER_FILES)
  renderer.render(rulesetOf([]), 0)
  assert.equal(stage.children[0]!.label, 'taiko-legacy-scroller', '最底层')
  const s = mustScroller(readHook)
  const band = officialBarTop(H) + officialBarHeight(W, H) / 20
  assert.ok(near(s.bandHeight, band, 1e-6), `带高 ${s.bandHeight}，应为 ${band}`)
  assert.ok(near(s.tileWidth, band * 4, 1e-6), `瓦片宽 ${s.tileWidth}，应为带高 × 4 = ${band * 4}`)
  assert.equal(s.tileCount, Math.ceil((2 * W) / (band * 4)))
  assert.ok(s.tileCount * s.tileWidth >= 2 * W)
})

test('39j 卷轴挂载：故事板非 Overlay 层 9 个不同贴图路径挂', async (t) => {
  const nine = await setup(t, SLIDER_FILES, board(9))
  nine.renderer.render(rulesetOf([]), 0)
  assert.ok(scrollerOf(nine.readHook), '9 个：挂')
})

test('39j 卷轴挂载：10 个不同贴图路径不挂', async (t) => {
  const ten = await setup(t, SLIDER_FILES, board(10))
  ten.renderer.render(rulesetOf([]), 0)
  assert.equal(scrollerOf(ten.readHook), null)
  assert.equal(ten.stage.children.some((c) => c.label === 'taiko-legacy-scroller'), false)
})

test('39j 卷轴滚动：每帧向左帧时间 × 0.1；暂停（同一时刻重复渲染）不动；回退时反向；倍速（帧间时刻差 1.5 倍）位移 1.5 倍', async (t) => {
  const { renderer, readHook } = await setup(t, SLIDER_FILES)
  const at = (time: number): number => {
    renderer.render(rulesetOf([]), time)
    return mustScroller(readHook).offset
  }
  assert.equal(at(1000), 0)
  assert.ok(near(at(1100), -10), '100 ms ⇒ −10')
  assert.ok(near(at(1100), -10), '同一时刻再渲染：暂停不动')
  assert.ok(near(at(1250), -25), '再 150 ms（1.5 倍）⇒ 再 −15')
  assert.ok(near(at(1150), -15), '回退 100 ms：反向滚动，回到 −15')
})

test('39j 卷轴滚动：滚出一端时整串平移补位，偏移始终在 (−瓦片宽, 0]', async (t) => {
  const { renderer, readHook } = await setup(t, SLIDER_FILES)
  renderer.render(rulesetOf([]), 0)
  const { tileWidth } = mustScroller(readHook)
  for (let time = 16; time < 60_000; time += 16 * 37) {
    renderer.render(rulesetOf([]), time)
    const o = mustScroller(readHook).offset
    assert.ok(o > -tileWidth - 1e-9 && o <= 1e-9, `t = ${time}：偏移 ${o}`)
  }
})

test('39j 卷轴 通过 / 失败：打击音符的未命中后失败图 200 ms 线性淡入、通过图延迟 200 ms 消失；再命中一次切回通过', async (t) => {
  const { renderer, readHook } = await setup(t, SLIDER_FILES)
  const miss = hitState(900, 0, 0.1, { judged: true, result: HitResult.Miss, judgedAtMs: 1000 })
  const hit = hitState(1500, 1, 0.1, { judged: true, result: HitResult.Great, judgedAtMs: 3000 })
  const at = (time: number, withHit = false): TaikoLegacyScrollerReading => {
    renderer.render(rulesetOf(withHit ? [miss, hit] : [miss]), time)
    return mustScroller(readHook)
  }
  const early = at(950)
  assert.ok(early.passAlpha === 1 && early.failAlpha === 0, '还没有判定：通过')
  at(1000)
  const mid = at(1100)
  assert.ok(near(mid.failAlpha!, 0.5) && mid.passAlpha === 1, JSON.stringify(mid))
  const done = at(1200)
  assert.ok(near(done.failAlpha!, 1) && done.passAlpha === 0, JSON.stringify(done))
  at(3000, true)
  const back = at(3100, true)
  assert.ok(back.passAlpha === 1 && near(back.failAlpha!, 0.5), `再命中一次：通过图立即显示，失败图淡出 ${JSON.stringify(back)}`)
  assert.ok(near(at(3200, true).failAlpha!, 0))
})

test('39j 卷轴 通过 / 失败：摇铃与鼓卷的判定不影响连击，不参与切换（失败后摇铃打满不切回通过；通过时摇铃失败不切到失败）', async (t) => {
  const { renderer, readHook } = await setup(t, SLIDER_FILES)
  const miss = hitState(900, 0, 0.1, { judged: true, result: HitResult.Miss, judgedAtMs: 1000 })
  const swellDone = { ...swellState(1200, 2000, 1, 0.1), hitsSoFar: 10, judged: true, result: HitResult.LargeBonus, pressLog: [{ timeMs: 1500, deliveredAtMs: 1500, isCentre: true }] }
  renderer.render(rulesetOf([miss, swellDone]), 1000)
  renderer.render(rulesetOf([miss, swellDone]), 1300)
  renderer.render(rulesetOf([miss, swellDone]), 1700)
  const failing = mustScroller(readHook)
  assert.ok(failing.failAlpha === 1 && failing.passAlpha === 0, `Miss 之后摇铃的命中不改变失败：${JSON.stringify(failing)}`)
  const great = hitState(900, 0, 0.1, { judged: true, result: HitResult.Great, judgedAtMs: 1000 })
  const swellFailed = { ...swellState(1200, 2000, 1, 0.1), judged: true, result: HitResult.IgnoreMiss }
  renderer.render(rulesetOf([great, swellFailed]), 2500)
  const passing = mustScroller(readHook)
  assert.ok(passing.passAlpha === 1, `命中之后摇铃失败不切到失败：${JSON.stringify(passing)}`)
})

test('39j 卷轴 缺 taiko-slider-fail：失败那张内置里没有对应零件，不画（没有失败图读数）；通过图照常', async (t) => {
  const { renderer, readHook } = await setup(t, { 'taiko-slider.png': pngOfSize(400, 100) })
  renderer.render(rulesetOf([]), 0)
  const s = mustScroller(readHook)
  assert.equal(s.failAlpha, null)
  assert.equal(s.passAlpha, 1)
})
