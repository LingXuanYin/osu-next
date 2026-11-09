// 18c（DEBTS D219）：taiko 的轨道宽度随画布，不再恒为 800。
//
// 现象（修前）：`layoutStatic()` 把 `bar` 图形的宽度当画布宽度——首次布局时图形为空、宽 0，落到占位值 800；之后 `resize()` 传进来的宽度从没被用来画轨道。
// 轨道条只画到 x = 800，音符的进场位置（`render()` 里 `trackWidth = 画布宽 − hitTargetX`）也读同一个 800。
//
// **测的是哪一层**：真实的 `TaikoPlayfieldRenderer`（`create()` → 真实的构造函数、`resize()`、`render()`、测试钩子 `__owVisibility`），在 Node 里跑。
// 三处桩，其余全是产品代码：
//   1. `globalThis.Image` / `HTMLImageElement`：皮肤纹理桥 `decodeImage` 要 `new Image()`，Node 没有；桩只负责触发 `onload`，纹理尺寸无关紧要。
//   2. `globalThis.window = {}`：`installVisibilityHook` 在没有 `window` 时什么也不装；桩让钩子装到这个对象上，下面直接读 `window.__owVisibility()`。
//   3. `render()` 的 ruleset：只读 `objectStates`，用最小的 `TaikoHitState` 数组代替真实的 `TaikoRuleset`。
// 没有 WebGL：所有断言读的是 Pixi 场景图的几何（容器 `position`、`Graphics.getLocalBounds()`），不读像素。像素与整条页面链路由 `tests/18c-taiko-track-width.spec.ts` 覆盖。
//
// 预测值纪律：期望由本文件自己的公式算（`officialTimeRangeMs` 从官方 `ComputeTimeRange` 手写，不 import `layout.ts`）。
//
// 18d（D225）：物件第一次在场的时刻不再是「中心到右缘」的 `S − timeRange`，而是官方保守包围盒 `Inflate(100)` 的出场余量
// （`ScrollingHitObjectContainer.cs:208-235` + `OverlappingScrollAlgorithm.cs:21-27`）：物件中心离右缘还有 100 局部单位 = `barHeight/2` 像素时就已在场。
// 下面三个进场用例随之改写，每处的「原值 → 新值」见各自注释。`officialBarHeight` / `officialHitTargetX` 同样是本文件手写的官方公式。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'
import type { TaikoHitState, TaikoRuleset } from './TaikoRuleset.ts'
import { fakeDocument } from './taikoRendererTestKit.mts'
import { ControlPointInfo } from '../../beatmap/controlPoints.ts'

class FakeImage {
  width = 64
  height = 64
  naturalWidth = 64
  naturalHeight = 64
  complete = true
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  set src(_url: string) {
    queueMicrotask(() => this.onload?.())
  }
}

interface TaikoHookReading {
  readonly trackRightEdgePx: number
  readonly barRightEdgePx: number
  readonly hitTargetX: number
  readonly objects: readonly { readonly time: number; readonly x: number }[]
}

type StubbedGlobals = { Image?: unknown; HTMLImageElement?: unknown; window?: unknown; document?: unknown }

/** 装四处桩（第四处 `document` 见 `taikoRendererTestKit.mts` 的 `fakeDocument`：18e（D250）鼓面的渐变填充要建 canvas 纹理），`t.after` 里还原。 */
function installBrowserStubs(t: TestContext): { readHook: () => TaikoHookReading } {
  const g = globalThis as StubbedGlobals
  const saved: StubbedGlobals = { Image: g.Image, HTMLImageElement: g.HTMLImageElement, window: g.window, document: g.document }
  const had = { Image: 'Image' in g, HTMLImageElement: 'HTMLImageElement' in g, window: 'window' in g, document: 'document' in g }
  const fakeWindow: { __owVisibility?: () => TaikoHookReading } = {}
  g.Image = FakeImage
  g.HTMLImageElement = FakeImage
  g.window = fakeWindow
  g.document = fakeDocument
  t.after(() => {
    for (const k of ['Image', 'HTMLImageElement', 'window', 'document'] as const) {
      if (had[k]) g[k] = saved[k]
      else delete g[k]
    }
  })
  return {
    readHook: () => {
      const fn = fakeWindow.__owVisibility
      assert.ok(fn, '渲染器应当已经把 __owVisibility 装到 window 上')
      return fn()
    },
  }
}

/** 官方 `TaikoPlayfieldAdjustmentContainer.ComputeTimeRange`（:62-90），按 `pinned-b11b274d` 手写。
 *  `VELOCITY_MULTIPLIER` 在官方是 `float 1.4f`，与 double 相除时提升成 1.39999997615814…（`convert.ts` 里 22c / D113 的说明），所以这里取 `Math.fround(1.4)`。 */
function officialTimeRangeMs(width: number, height: number): number {
  const aspect = Math.min(16 / 9, Math.max(5 / 4, width / height))
  const inLength = aspect * 480 - 160
  return ((inLength / 100) * 1000) / Math.fround(1.4)
}

/** 官方 `TaikoPlayfieldAdjustmentContainer.cs:36-56`：相对高度（宽高比夹紧、封顶 1/3）× 画布高 = barHeight（= 200 个局部单位）。 */
function officialBarHeight(width: number, height: number): number {
  let relativeHeight = 200 / 768
  const aspect = width / height
  if (aspect > 16 / 9) relativeHeight *= aspect / (16 / 9)
  else if (aspect < 5 / 4) relativeHeight *= aspect / (5 / 4)
  return height * Math.min(relativeHeight, 1 / 3)
}

/** 官方判定线 x = 256 个局部单位（`TaikoPlayfield.cs:32,95,57-58,138`），1 单位 = barHeight/200 px。 */
function officialHitTargetX(width: number, height: number): number {
  return (officialBarHeight(width, height) * 256) / 200
}

/** 出场余量（px）：保守包围盒 `Inflate(100)` 的 100 个局部单位 = barHeight/2。 */
function officialEntryMarginPx(width: number, height: number): number {
  return officialBarHeight(width, height) / 2
}

/** 同速物件第一次在场比物件时刻早多少 ms：`timeRange·(1 + 余量/轨道宽)`，轨道宽 = 画布宽 − 判定线 x（`OverlappingScrollAlgorithm.cs:21-27`）。 */
function officialAppearLeadMs(width: number, height: number): number {
  const trackWidth = width - officialHitTargetX(width, height)
  return officialTimeRangeMs(width, height) * (1 + officialEntryMarginPx(width, height) / trackWidth)
}

function hit(time: number, index: number, scrollPxPerMs: number): TaikoHitState {
  return {
    kind: 'hit',
    index,
    time,
    hitType: 'centre',
    isStrong: false,
    scrollPxPerMs,
    judged: false,
    result: null,
    strongJudged: false,
    strongResult: null,
    heldAction: null,
    firstHitTimeMs: null,
    samples: [],
  }
}

function rulesetOf(objects: readonly TaikoHitState[]): TaikoRuleset {
  return { objectStates: objects, barLineStates: [], controlPointInfo: new ControlPointInfo(), getGameplayRate: () => 1 } as unknown as TaikoRuleset
}

async function create(width: number, height: number): Promise<TaikoPlayfieldRenderer> {
  return TaikoPlayfieldRenderer.create(new Container(), width, height)
}

const SIZES = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 640, height: 480 }, // 窄于旧占位值 800
  { width: 800, height: 600 }, // 恰等于旧占位值（对旧实现没有判别力，作为「相等时也对」的对照）
  { width: 1024, height: 768 },
  { width: 2560, height: 1080 }, // 比 16:9 更宽
] as const

for (const { width, height } of SIZES) {
  test(`18c：${width}×${height} 构造后，轨道右缘（钩子读数）与轨道条实际画出的右缘都等于画布宽`, async (t) => {
    const { readHook } = installBrowserStubs(t)
    const renderer = await create(width, height)
    t.after(() => renderer.dispose())
    const snap = readHook()
    assert.equal(snap.trackRightEdgePx, width, '轨道右缘（render 用来摆音符的那个量）应等于画布宽')
    assert.equal(snap.barRightEdgePx, width, '轨道条图形实际画出的右缘应等于画布宽')
  })
}

test('18c：resize 之后轨道右缘与轨道条右缘跟着变（放大、缩小、回到原值）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await create(1280, 720)
  t.after(() => renderer.dispose())
  for (const { width, height } of [
    { width: 1920, height: 1080 },
    { width: 640, height: 360 },
    { width: 1280, height: 720 },
    { width: 1000, height: 1000 }, // 竖向更高的窗口：宽高比越界，轨道仍铺满画布宽
  ]) {
    renderer.resize(width, height)
    const snap = readHook()
    assert.equal(snap.trackRightEdgePx, width, `resize(${width}, ${height}) 之后轨道右缘`)
    assert.equal(snap.barRightEdgePx, width, `resize(${width}, ${height}) 之后轨道条右缘`)
  }
})

test('18c：轨道条从画布左缘铺起（左缘 0），resize 不留旧宽度的残影', async (t) => {
  installBrowserStubs(t)
  const renderer = await create(1920, 1080)
  t.after(() => renderer.dispose())
  const bar = (renderer as unknown as { bar: { getLocalBounds(): { minX: number; maxX: number } } }).bar
  assert.equal(bar.getLocalBounds().minX, 0)
  assert.equal(bar.getLocalBounds().maxX, 1920)
  renderer.resize(640, 360)
  assert.equal(bar.getLocalBounds().minX, 0)
  assert.equal(bar.getLocalBounds().maxX, 640, 'resize 缩小后，旧的 1920 宽矩形应已清掉（`bar.clear()`）')
})

/** 取时间为 `time` 的那个物件在钩子里的 x；不在场返回 null。 */
function xOf(snap: TaikoHookReading, time: number): number | null {
  const o = snap.objects.find((e) => e.time === time)
  return o ? o.x : null
}

for (const { width, height } of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 640, height: 480 },
]) {
  test(`18c：${width}×${height} 下，物件在画布右缘之外一个出场余量处出现，走到右缘（x = 画布宽）、判定线（x = hitTargetX），中点在两者之间`, async (t) => {
    const { readHook } = installBrowserStubs(t)
    const renderer = await create(width, height)
    t.after(() => renderer.dispose())
    const timeRange = officialTimeRangeMs(width, height)
    const lead = officialAppearLeadMs(width, height)
    const margin = officialEntryMarginPx(width, height)
    const S = 20_000
    const ruleset = rulesetOf([hit(S, 0, 0.1)]) // 18h（D258）：Multiplier 1，preempt = timeRange（绝对标度，不由第一个物件归一化）

    // 原值：S − timeRange − 1 不在场、S − timeRange 在场且 x = 画布宽（物件中心到右缘的时刻）。
    // 新值：不在场 / 在场的分界前移到 S − lead（官方 `LifetimeStart`），此刻 x = 画布宽 + 余量（画外）；
    // 理由：官方出场看保守包围盒的外沿，不是物件中心（D225）。「走到右缘时 x = 画布宽」那条原样保留在下面（物件此时已在场）。
    renderer.render(ruleset, S - lead - 1)
    assert.equal(xOf(readHook(), S), null, '出场前 1 ms：不在场')

    renderer.render(ruleset, S - lead)
    const atAppear = readHook()
    assert.ok(Math.abs(xOf(atAppear, S)! - (width + margin)) < 1e-6, `刚出场：x=${xOf(atAppear, S)}，应在画布右缘之外一个余量 ${width + margin}`)
    assert.ok(xOf(atAppear, S)! > width, '刚出场时物件整个在画布之外（x > 画布宽）')

    renderer.render(ruleset, S - timeRange)
    const atEntry = readHook()
    assert.ok(Math.abs(xOf(atEntry, S)! - width) < 1e-6, `走到右缘：x=${xOf(atEntry, S)}，应在画布右缘 ${width}，且此时早已在场`)

    renderer.render(ruleset, S - timeRange / 2)
    const mid = readHook()
    assert.ok(Math.abs(xOf(mid, S)! - (mid.hitTargetX + (width - mid.hitTargetX) / 2)) < 1e-6, `走一半：x=${xOf(mid, S)}，应在判定线与右缘的中点`)

    renderer.render(ruleset, S)
    const atTarget = readHook()
    assert.ok(Math.abs(xOf(atTarget, S)! - atTarget.hitTargetX) < 1e-6, `命中时刻：x=${xOf(atTarget, S)}，应在判定线 ${atTarget.hitTargetX}`)
  })
}

test('18c：resize 之后音符的出场位置与右缘位置跟着新宽度（同一个渲染器实例，先 1280 后 1920 再 640）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await create(1280, 720)
  t.after(() => renderer.dispose())
  const S = 20_000
  const ruleset = rulesetOf([hit(S, 0, 0.1)])
  for (const { width, height } of [
    { width: 1280, height: 720 },
    { width: 1920, height: 1080 },
    { width: 640, height: 360 },
  ]) {
    renderer.resize(width, height)
    // 原值：S − timeRange 时「刚进场」x = 画布宽。新值：该时刻物件已在场（x 仍恰为画布宽，断言原样保留，改称「走到右缘」），
    // 另加 S − lead（官方出场时刻）时 x = 画布宽 + 余量；理由同上（D225）。
    renderer.render(ruleset, S - officialTimeRangeMs(width, height))
    const x = xOf(readHook(), S)
    assert.ok(x !== null && Math.abs(x - width) < 1e-6, `resize(${width}, ${height}) 后，走到右缘的物件 x=${x}，应在 ${width}`)
    renderer.render(ruleset, S - officialAppearLeadMs(width, height))
    const xAppear = xOf(readHook(), S)
    const want = width + officialEntryMarginPx(width, height)
    assert.ok(xAppear !== null && Math.abs(xAppear - want) < 1e-6, `resize(${width}, ${height}) 后，刚出场的物件 x=${xAppear}，应在 ${want}`)
  }
})

test('18c：慢物件（SV 0.5）按自己的滚速出场：提前量 = 2×timeRange×(1 + 余量/轨道宽)，出场时与同速物件在画布外同样的余量处——D207 的 preempt 公式 + D225 的出场余量', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const width = 1920
  const height = 1080
  const renderer = await create(width, height)
  t.after(() => renderer.dispose())
  const timeRange = officialTimeRangeMs(width, height)
  // 18h（D258）：滚速是绝对标度，第一个物件不再定基准；第二个（Multiplier 0.5）慢一倍，走完轨道要 2×timeRange。
  const ruleset = rulesetOf([hit(1000, 0, 0.1), hit(30_000, 1, 0.05)])
  // 原值：S − 2·timeRange 时「刚进场」x = 画布宽。新值：该时刻慢物件已在场、x 仍恰为画布宽（原样保留，改称走到右缘）；出场时刻前移到
  // S − 2·timeRange·(1 + 比例)，x = 画布宽 + 余量——余量按像素固定，不随 SV 变。理由：D225。
  renderer.render(ruleset, 30_000 - 2 * timeRange)
  const x = xOf(readHook(), 30_000)
  assert.ok(x !== null && Math.abs(x - width) < 1e-6, `慢物件走到右缘 x=${x}，应在 ${width}`)

  const trackWidth = width - officialHitTargetX(width, height)
  const margin = officialEntryMarginPx(width, height)
  const slowLead = 2 * timeRange * (1 + margin / trackWidth)
  renderer.render(ruleset, 30_000 - slowLead - 1)
  assert.equal(xOf(readHook(), 30_000), null, '慢物件出场前 1 ms：不在场')
  renderer.render(ruleset, 30_000 - slowLead)
  const xAppear = xOf(readHook(), 30_000)
  assert.ok(xAppear !== null && Math.abs(xAppear - (width + margin)) < 1e-6, `慢物件刚出场 x=${xAppear}，应在 ${width + margin}`)
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 18c（裁定第 3 条）：判定线照官方放在 256 个局部单位（`TaikoPlayfield.cs:32,95,57-58,138`），即 `barHeight × 256/200`，且**只有一个来源**：
// 判定线图形、物件摆放、钩子读数用的是同一个 `layout.hitTargetX`。
// 18e（D230）改写——原值：读私有字段 `hitTargetLine`（一根 4 px 宽的通高竖线）的局部包围盒 → 新值：读判定圈容器 `hitTarget` 的局部包围盒。理由：18e 把竖线换成官方 Argon 判定圈
// （外圈 / 内圈 / 上下短条，整体左右对称于判定线 x，`ArgonHitTarget.cs`），竖线这个字段不再存在；被断言的性质不变——判定线图形的中心 = `hitTargetX`（容差 1e-9 原样保留）。
// 期望值手算：1280×720 → barHeight 187.5 → 240；1920×1080 → 281.25 → 360；1024×768 → 200 → 256（官方 barHeight 公式见 `layout.test.mts`）。
// ---------------------------------------------------------------------------------------------------------------------------------

type Bounds = { readonly minX: number; readonly maxX: number }
const lineBounds = (r: TaikoPlayfieldRenderer): Bounds => (r as unknown as { hitTarget: { getLocalBounds(): Bounds } }).hitTarget.getLocalBounds()

for (const { width, height, want } of [
  { width: 1280, height: 720, want: 240 },
  { width: 1920, height: 1080, want: 360 },
  { width: 1024, height: 768, want: 256 },
] as const) {
  test(`18c：${width}×${height} 下钩子的 hitTargetX = ${want}，判定线图形的中心 = hitTargetX`, async (t) => {
    const { readHook } = installBrowserStubs(t)
    const renderer = await create(width, height)
    t.after(() => renderer.dispose())
    const snap = readHook()
    assert.ok(Math.abs(snap.hitTargetX - want) < 1e-9, `hitTargetX=${snap.hitTargetX}，应为手算的 ${want}`)
    const b = lineBounds(renderer)
    assert.ok(Math.abs((b.minX + b.maxX) / 2 - snap.hitTargetX) < 1e-9, `判定线图形中心 ${(b.minX + b.maxX) / 2} 应等于 hitTargetX ${snap.hitTargetX}`)
    // 18e（D230）改写——原值 `b.maxX − b.minX = 4`（旧竖线宽 4 px）→ 新值 = 判定圈外圈直径 = barHeight × 0.475（官方 `TaikoHitObject.DEFAULT_SIZE`，`ArgonHitTarget.cs:45`；
    // 容器的包围盒宽由外圈撑开，两条 4 单位宽的短条更窄）。1280×720 / 1920×1080 / 1024×768 的 barHeight 都是 画布高 × 200/768。
    const bar = (height * 200) / 768
    assert.ok(Math.abs(b.maxX - b.minX - bar * 0.475) < 1e-9, `判定圈宽 ${b.maxX - b.minX}，应为外圈直径 barHeight ${bar} × 0.475 = ${bar * 0.475}（旧竖线是 4）`)
  })
}

test('18c：resize 之后判定线图形的中心跟着新的 hitTargetX（1280×720 → 1920×1080 → 1024×768 → 1280×720）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await create(1280, 720)
  t.after(() => renderer.dispose())
  for (const { width, height, want } of [
    { width: 1920, height: 1080, want: 360 },
    { width: 1024, height: 768, want: 256 },
    { width: 1280, height: 720, want: 240 },
  ]) {
    renderer.resize(width, height)
    const snap = readHook()
    const b = lineBounds(renderer)
    assert.ok(Math.abs(snap.hitTargetX - want) < 1e-9, `resize(${width}, ${height}) 后 hitTargetX=${snap.hitTargetX}，应为 ${want}`)
    assert.ok(Math.abs((b.minX + b.maxX) / 2 - want) < 1e-9, `resize(${width}, ${height}) 后判定线图形中心 ${(b.minX + b.maxX) / 2}，应为 ${want}`)
  }
})

test('18c：物件命中时刻的 x = 判定线图形的中心（物件摆放与判定线画的是同一个位置）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await create(1920, 1080)
  t.after(() => renderer.dispose())
  const S = 20_000
  renderer.render(rulesetOf([hit(S, 0, 0.1)]), S)
  const x = xOf(readHook(), S)
  const b = lineBounds(renderer)
  assert.ok(x !== null && Math.abs(x - (b.minX + b.maxX) / 2) < 1e-9, `命中时刻物件 x=${x}，判定线图形中心 ${(b.minX + b.maxX) / 2}`)
})
