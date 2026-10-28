// 18c（DEBTS D219）：taiko 的轨道宽度随画布，不再恒为 800——端到端 spec（钩子读数，不开像素）。
//
// 契约：官方 `TaikoPlayfieldAdjustmentContainer.cs:58-59` 缩放之后 `Width = 1 / Scale.X`，playfield 在父级空间里正好是满宽；物件在 `time − current = timeRange` 处落在满宽的右缘
// （`OverlappingScrollAlgorithm.cs:36-37`）。所以：轨道条一直画到画布右缘，物件从画布右缘进场。修前 `layoutStatic()` 把 `bar.width` 当画布宽、首次布局落到占位值 800、`resize()` 从不更新它，
// 轨道右缘与进场位置恒为 x = 800（22h-2 在 1280×720 下读到边缘 800，见 `22h-evidence/22h-2/delivery-report.md` ⑨ 第 1 条）。
//
// 测量（19g 仪器不变式，同 `22h2-taiko-preempt.spec.ts`）：
//   * 期望的画布宽度**从页面读**（`playfield-stage` 的 `clientWidth`，即 `Gameplay.svelte` 传给渲染器的那个数，另与 Pixi canvas 元素的真实宽度对一次）；断言里没有 800 / 1280 / 1920 这类写死的预期值。
//     视口尺寸只是测试的输入（用例标题与 `setViewportSize`），前置自检要求画布宽 = 这个输入，保证用例真的跑在目标视口里。
//   * 四个读数各自独立：
//       A. `trackRightEdgePx`：渲染器摆放音符用的轨道右缘（钩子读数）；
//       B. `barRightEdgePx`：轨道条图形**实际画出**的右缘（`Graphics.getLocalBounds().maxX`，真实 Pixi 几何，不是 A 的副本）；
//       C. 新物件第一次可见时的 x：暂停态 seek 二分「物件第一次在场」的时刻（分辨率 1 ms），读此刻容器的真实 `position.x`；它要落在**页面读到的画布宽**上，不拿钩子的 A 当期望（否则循环论证）。
//   * C 的容差同 22h-2：`W + margin − v·(1 + SEEK_TOL_MS) − ε ≤ x ≤ W + margin + ε`，`v` 是该物件自己的屏上速度（由 t* 与 t*+40 两次读数量出），ε = 0.05 px。
//     物件选夹具里的慢物件（SV 0.5，走得最慢，`v` 最小，容差最紧）；旧实现在这里 x = 800，偏离画布宽几百 px，远大于容差。
//     **18d（D225）的改写**：原 `W − v(1+tol) − ε ≤ x ≤ W + ε`（第一次在场时中心恰在画布右缘）→ 新 `… W + margin …`，`margin = barHeight/2`（官方保守包围盒 `Inflate(100)` 的 100 局部单位，
//     `ScrollingHitObjectContainer.cs:208-235`；本文件手写的 `officialBarHeight` 算 barHeight）。理由：官方让物件在中心离右缘还有一个余量时就已在场、从画外滑进来，不是在右缘整块出现。
//     18c 要证的性质（物件的进场位置跟着**画布宽**，而不是写死 800）原样保留：期望值仍由页面读到的 `canvasWidth` 加一个与画布高相关的余量算出，容差一个字没放宽；旧实现的 800 仍然红。
//
//   * D. 判定线 `hitTargetX`（裁定第 3 条，18c 并入）：官方判定线在 playfield 局部单位 256 处（`TaikoPlayfield.cs:32,95` 鼓面 180 + `:57-58,138` 物件容器左缘 200/2 − 24 = 76），
//     一个局部单位 = barHeight / 200 像素。期望值由本文件独立算：用页面读到的画布宽高，按官方 `TaikoPlayfieldAdjustmentContainer.cs:32-56` 的宽高比夹紧与 1/3 封顶算 barHeight，再乘 256/200，
//     不 import `layout.ts`；钩子读到的 `hitTargetX` 与它相差不超过 0.5 px。手算：1280×720 → 240，1920×1080 → 360，1024×768 → 256（修前 196.875 / 295.3 / 210）。
//
// 修前（HEAD）必须红：A、B、C 在 1280×720 与 1920×1080 下都读到 800（B 在 HEAD 里没有这个字段，读不到也算红），D 读到旧的 1.05 × barHeight。
// 拔线（`.tmp/18c-tmp/unplug.tmp.mjs`，恢复读 `bar.width`、判定线换回 `drumWidth + barHeight * 0.15`）必须红。
//
// 第三条用例是同一个页面里连续改窗口大小（真实的 `ResizeObserver → renderer.resize` 链路）：1280×720 → 1920×1080 → 1024×768，每次 A、B、D 都跟着新的画布尺寸，
// 最后在 4:3 下再做一次 C（时间范围随宽高比变短，进场仍在右缘）。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { getStageBox, importOszAndStart, pauseOnce, saveJson } from './helpers/catch19f-page'
import { SEEK_TOL_MS, TAIKO22H, buildFixtureTaiko22hOsz, findFirstVisible, readVisibility, type FirstVisible, type TaikoVisibilitySnapshot } from './helpers/visibility22h'

/** 18c 在 taiko 钩子上新增的读数：轨道条图形实际画出的右缘。 */
type Taiko18cSnapshot = TaikoVisibilitySnapshot & { readonly barRightEdgePx: number }

/** 亚像素量化与浮点的余量（px），同 22h-2。 */
const EPS_PX = 0.05
/** D 的容差（px）：裁定第 3 条。 */
const HIT_TARGET_TOL_PX = 0.5

/** 官方判定线 x（画布像素）：`TaikoPlayfieldAdjustmentContainer.cs:36-56` 的相对高度（宽高比夹紧、1/3 封顶）× 画布高 = barHeight，再 × 256/200（`TaikoPlayfield.cs:32,95,57-58,138`）。 */
function officialHitTargetX(canvasWidth: number, canvasHeight: number): number {
  return (officialBarHeight(canvasWidth, canvasHeight) * 256) / 200
}

/** `TaikoPlayfieldAdjustmentContainer.cs:36-56`：相对高度（宽高比夹紧、封顶 1/3）× 画布高 = barHeight（= 200 个局部单位）。 */
function officialBarHeight(canvasWidth: number, canvasHeight: number): number {
  let relativeHeight = 200 / 768
  const aspect = canvasWidth / canvasHeight
  if (aspect > 16 / 9) relativeHeight *= aspect / (16 / 9)
  else if (aspect < 5 / 4) relativeHeight *= aspect / (5 / 4)
  relativeHeight = Math.min(relativeHeight, 1 / 3)
  return canvasHeight * relativeHeight
}

/** 官方保守包围盒 `Inflate(100)`（`ScrollingHitObjectContainer.cs:208`）的 100 局部单位；1 局部单位 = barHeight/200 px，所以是 barHeight/2（18d，D225）。 */
function officialEntryMarginPx(canvasWidth: number, canvasHeight: number): number {
  return officialBarHeight(canvasWidth, canvasHeight) / 2
}

interface Edges {
  /** `playfield-stage` 的 clientWidth：`Gameplay.svelte` 传给渲染器的画布宽。 */
  readonly stageWidth: number
  readonly stageHeight: number
  /** Pixi canvas 元素在页面上的真实宽度（找不到 canvas 时为 null）。 */
  readonly canvasWidth: number | null
  readonly trackRightEdgePx: number
  readonly barRightEdgePx: number
  readonly hitTargetX: number
}

async function readEdges(page: Page): Promise<Edges> {
  const stage = await getStageBox(page)
  const canvasWidth = await page.evaluate(() => {
    const c = document.querySelector('[data-testid="playfield-stage"] canvas')
    return c ? c.getBoundingClientRect().width : null
  })
  const snap = await readVisibility<Taiko18cSnapshot>(page)
  expect(snap, '钩子 __owVisibility 应存在').not.toBeNull()
  return { stageWidth: stage.width, stageHeight: stage.height, canvasWidth, trackRightEdgePx: snap!.trackRightEdgePx, barRightEdgePx: snap!.barRightEdgePx, hitTargetX: snap!.hitTargetX }
}

/** 断言 A、B 都等于页面读到的画布宽（并把 canvas 元素的真实宽度与它对一次：前置，渲染坐标系 = canvas 的 CSS 像素），再断言 D。 */
function expectEdgesAndHitTarget(e: Edges, label: string): void {
  expect(e.canvasWidth, `${label}：Pixi canvas 元素应存在`).not.toBeNull()
  expect(Math.abs(e.canvasWidth! - e.stageWidth), `${label}：canvas 元素宽 ${e.canvasWidth} 应等于舞台 clientWidth ${e.stageWidth}`).toBeLessThan(0.5)
  expect(e.trackRightEdgePx, `${label}：A 轨道右缘（渲染器摆音符用）应等于画布宽 ${e.stageWidth}（修前恒为占位值）`).toBe(e.stageWidth)
  expect(e.barRightEdgePx, `${label}：B 轨道条图形实际画出的右缘应等于画布宽 ${e.stageWidth}`).toBe(e.stageWidth)
  expectHitTargetOfficial(e, label)
}

/** D：钩子的 `hitTargetX` 等于独立算出的官方值（用页面读到的画布宽高）。 */
function expectHitTargetOfficial(e: Edges, label: string): void {
  const want = officialHitTargetX(e.stageWidth, e.stageHeight)
  expect(Math.abs(e.hitTargetX - want), `${label}：D 判定线 hitTargetX=${e.hitTargetX}，官方（barHeight × 256/200，画布 ${e.stageWidth}×${e.stageHeight}）应为 ${want.toFixed(3)}（容差 ${HIT_TARGET_TOL_PX} px）`).toBeLessThanOrEqual(HIT_TARGET_TOL_PX)
}

/** C：慢物件第一次在场时的 x 落在画布右缘（页面读到的 `canvasWidth`）之外一个出场余量处（18d 之前：落在右缘上）。返回读数，供留档。 */
async function checkFirstVisibleAtEdge(page: Page, canvasWidth: number, canvasHeight: number, label: string, bad: string[]): Promise<Record<string, unknown>> {
  const margin = officialEntryMarginPx(canvasWidth, canvasHeight)
  const c = TAIKO22H
  // 慢物件（SV 0.5，滚动速度是基准物件的 1/2，见 22h-2 的夹具）：S − preempt·(1 + 余量/轨道宽) 处进场，preempt = timeRange / Multiplier（18h 之后；旧注释的 timeRange/0.25 是 18f 之前的平方律，早已不对）。lo = 0 不在场，hi = S − 500 在场。
  const f: FirstVisible = await findFirstVisible(page, c.slowMs, 0, c.slowMs - 500)
  const rec: Record<string, unknown> = { label, canvasWidth, marginPx: margin, objectMs: c.slowMs, firstVisibleMs: f.tMs, note: f.note, probes: f.probes, atFirst: f.atFirst, later: f.later }
  if (f.tMs === null || !f.atFirst || !f.later || f.atFirst.x === null || f.later.x === null) {
    bad.push(`${label}：二分前提不成立：${f.note}`)
    return rec
  }
  const v = (f.atFirst.x - f.later.x) / (f.later.trackTimeMs - f.atFirst.trackTimeMs) // px/ms，物件向左走
  rec.speedPxPerMs = v
  if (!(v > 0)) {
    bad.push(`${label}：物件没有向左走（v=${v}）`)
    return rec
  }
  const want = canvasWidth + margin
  const lower = want - v * (1 + SEEK_TOL_MS) - EPS_PX
  const upper = want + EPS_PX
  if (!(f.atFirst.x >= lower && f.atFirst.x <= upper)) {
    bad.push(`${label}：C 慢物件第一次出现（t=${f.tMs} ms）时 x=${f.atFirst.x.toFixed(3)}，应在画布右缘之外一个余量 ${want}（画布宽 ${canvasWidth} + barHeight/2 ${margin}；允许 [${lower.toFixed(3)}, ${upper.toFixed(3)}]）；偏离 ${(want - f.atFirst.x).toFixed(1)} px（正 = 比出场边缘更靠里）`)
  }
  return rec
}

const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
] as const

VIEWPORTS.forEach((vp, idx) => {
  test(`18c：${vp.width}×${vp.height} 下轨道铺满画布宽，物件从画布右缘进场`, async ({ page }, testInfo) => {
    test.setTimeout(240_000)
    const errors = collectPageErrors(page)
    await page.setViewportSize({ width: vp.width, height: vp.height })
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importOszAndStart(page, buildFixtureTaiko22hOsz(-18300 - idx), 'fixture-taiko22h-d207')
    await pauseOnce(page)

    const edges = await readEdges(page)
    expect(edges.stageWidth, '前置：画布宽应随视口（用例真的跑在目标视口里）').toBe(vp.width)
    const bad: string[] = []
    const rec: Record<string, unknown> = { viewport: vp, edges }

    // A、B：软断言留给后面的 C 也能跑完，读数一起报出来。
    expect.soft(edges.trackRightEdgePx, `A 轨道右缘 ${edges.trackRightEdgePx} 应等于画布宽 ${edges.stageWidth}（修前恒为占位值）`).toBe(edges.stageWidth)
    expect.soft(edges.barRightEdgePx, `B 轨道条实际画出的右缘 ${edges.barRightEdgePx} 应等于画布宽 ${edges.stageWidth}`).toBe(edges.stageWidth)
    {
      const want = officialHitTargetX(edges.stageWidth, edges.stageHeight)
      rec.officialHitTargetX = want
      expect.soft(Math.abs(edges.hitTargetX - want), `D 判定线 hitTargetX=${edges.hitTargetX}，官方（barHeight × 256/200，画布 ${edges.stageWidth}×${edges.stageHeight}）应为 ${want.toFixed(3)}（容差 ${HIT_TARGET_TOL_PX} px）`).toBeLessThanOrEqual(HIT_TARGET_TOL_PX)
    }
    expect.soft(edges.canvasWidth, 'Pixi canvas 元素应存在').not.toBeNull()
    if (edges.canvasWidth !== null) expect.soft(Math.abs(edges.canvasWidth - edges.stageWidth), `canvas 元素宽 ${edges.canvasWidth} 应等于舞台 clientWidth ${edges.stageWidth}`).toBeLessThan(0.5)

    rec.firstVisible = await checkFirstVisibleAtEdge(page, edges.stageWidth, edges.stageHeight, `${vp.width}×${vp.height}`, bad)

    testInfo.annotations.push({ type: '18c-readings', description: JSON.stringify(rec) })
    await saveJson(testInfo, `18c-readings-${vp.width}x${vp.height}.json`, rec)
    expect(bad, bad.join('\n')).toEqual([])
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})

test('18c：游玩中改变窗口大小，轨道右缘与轨道条右缘跟着新的画布宽，物件仍从新的右缘进场', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await importOszAndStart(page, buildFixtureTaiko22hOsz(-18310), 'fixture-taiko22h-d207')
  await pauseOnce(page)

  const rec: Record<string, unknown> = {}
  const bad: string[] = []
  const first = await readEdges(page)
  rec.start = first
  expectEdgesAndHitTarget(first, '起始 1280×720')

  for (const next of [
    { width: 1920, height: 1080 },
    { width: 1024, height: 768 },
  ]) {
    await page.setViewportSize(next)
    // `ResizeObserver` 回调在布局之后、下一次绘制之前跑，读到新的 clientWidth 的那一刻渲染器未必已经 `resize()` 过：轮询到 A 追上画布宽（没追上时读数是 NaN 或差值，随失败信息一起报出）。
    await expect
      .poll(
        async () => {
          const e = await readEdges(page)
          return e.stageWidth === next.width ? e.trackRightEdgePx - e.stageWidth : Number.NaN
        },
        { timeout: 10_000, message: `视口改到 ${next.width}×${next.height} 后，A 轨道右缘应追上新的画布宽（差值应为 0；NaN = 舞台还没变成新宽度）` },
      )
      .toBe(0)
    const e = await readEdges(page)
    rec[`resized-${next.width}x${next.height}`] = e
    expectEdgesAndHitTarget(e, `改到 ${next.width}×${next.height} 之后`)
  }

  // 最后停在 4:3：时间范围比 16:9 短，物件仍应在新的右缘第一次出现。
  const last = await readEdges(page)
  rec.firstVisibleAfterResize = await checkFirstVisibleAtEdge(page, last.stageWidth, last.stageHeight, '改到 4:3 之后', bad)

  testInfo.annotations.push({ type: '18c-readings', description: JSON.stringify(rec) })
  await saveJson(testInfo, '18c-readings-resize.json', rec)
  expect(bad, bad.join('\n')).toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
