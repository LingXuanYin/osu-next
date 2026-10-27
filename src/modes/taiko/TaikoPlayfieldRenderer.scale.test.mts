// 18h（D258）：taiko 屏上滚速照官方 `Multiplier / timeRange`（绝对标度），渲染器级单测。
//
// 被测：真实的 `TaikoPlayfieldRenderer`（`createRenderer` → 构造、`render()`、钩子 `__owVisibility`），在 Node 里跑，读的是 Pixi 容器的真实 `position.x`。
// 期望值全部由本文件里的官方公式算出（`officialPxPerMs` / `officialTimeRangeMs` 在 `taikoRendererTestKit.mts`，手写自
// `TaikoPlayfieldAdjustmentContainer.cs` / `OverlappingScrollAlgorithm.cs`），不 import 被测常量。
//
// 官方：屏上位置 = (time − currentTime) / timeRange × Multiplier × scrollLength（`OverlappingScrollAlgorithm.cs:36-37`），
//       Multiplier = SliderMultiplier × SV × BaseBeatLength / 拍长（`MultiplierControlPoint.cs:24`，taiko 的 BaseBeatLength = 1000）。
// 本仓：屏上 px/ms = Multiplier × trackWidth / timeRange；物件的 scrollPxPerMs = Multiplier × 0.1（`convert.ts` 的 `TAIKO_BASE_SCROLL_PX_PER_MS`）。
//
// 拔线（18h 的回退）：把渲染器的基准换回「第一个物件的滚速」，下面两张只差 BPM 的谱、首物件绝对速度两条必须红。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildVisibilityConfig } from '../../mods/visibility.ts'
import { createRenderer, drumRollState, hitState, installBrowserStubs, officialPxPerMs, officialTimeRangeMs, readingOf, rulesetOf, type TaikoHook } from './taikoRendererTestKit.mts'

const S = 20_000
const W = 1280
const H = 720

/** 官方 `Multiplier` → 本仓滚速（px/ms）：× 0.1（`convert.ts` 的标度常数，此处手写一份，不 import）。 */
const pxPerMsOfMultiplier = (multiplier: number): number => multiplier * 0.1

/** 官方 `Multiplier = SM × SV × 1000 / 拍长`（`MultiplierControlPoint.cs:24`，BaseBeatLength = 1000）。 */
const officialMultiplier = (sliderMultiplier: number, sv: number, beatLength: number): number => (sliderMultiplier * sv * 1000) / beatLength

/** 时刻为 `time` 的物件在钩子里的屏上 x（真实 Pixi 容器的位置）；不在场则失败。 */
function screenX(hook: TaikoHook, time: number): number {
  const o = readingOf(hook, time)
  assert.ok(o, `时刻 ${time} 的物件应在场`)
  return o.x
}

/**
 * 屏上速度（px/ms）：同一个物件在 `S − 200` 与 `S − 400` 两个时刻的 x 之差 / 200。
 * 量测时刻取得很近（物件走完的距离在可见窗口里），保证所有被测的 Multiplier（0.5 … 5.2）此刻都在场——
 * 距离长的（`S − 2000`）在 Multiplier 2.8 以上的物件上已经出了出场窗口，读不到。只用渲染器的公开入口（`render` + 钩子）。
 */
function measuredScreenSpeed(renderer: Awaited<ReturnType<typeof createRenderer>>, readHook: () => TaikoHook, scrollPxPerMs: number): number {
  const object = hitState(S, 0, scrollPxPerMs)
  renderer.render(rulesetOf([object]), S - 200)
  const a = screenX(readHook(), S)
  renderer.render(rulesetOf([object]), S - 400)
  const b = screenX(readHook(), S)
  return (b - a) / 200
}

test('18h 手算前提：1280×720 下 timeRange ≈ 4952.38 ms、轨道宽 = 1040 px（官方 ComputeTimeRange / 判定线 256 单位）', () => {
  assert.ok(Math.abs(officialTimeRangeMs(W, H) - 4952.381) < 1e-3)
  assert.ok(Math.abs((W - 240) - 1040) < 1e-12)
})

test('18h：18f 夹具（SM 1.4、拍长 500、首物件 SV 0.5）在 1280×720 下，首物件的屏上速度 = 1.4 × 1040 / 4952 px/ms（官方绝对值，不是 0.21）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const scrollPxPerMs = pxPerMsOfMultiplier(officialMultiplier(1.4, 0.5, 500)) // = 0.14
  const measured = measuredScreenSpeed(renderer, readHook, scrollPxPerMs)
  const want = (1.4 * 1040) / officialTimeRangeMs(W, H)
  assert.ok(Math.abs(measured - want) < 1e-9, `屏上速度 ${measured} px/ms，官方算得 ${want} px/ms`)
})

test('18h：两张只差 BPM 的谱（120 与 240），同一时刻的屏上速度之比 = 2（官方 Multiplier 之比；旧式按第一个物件归一化时恒为 1）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const v120 = measuredScreenSpeed(renderer, readHook, pxPerMsOfMultiplier(officialMultiplier(1.4, 1, 500)))
  const v240 = measuredScreenSpeed(renderer, readHook, pxPerMsOfMultiplier(officialMultiplier(1.4, 1, 250)))
  const ratio = v240 / v120
  assert.ok(Math.abs(ratio - 2) < 1e-9, `屏上速度之比 ${ratio}，官方应为 2`)
})

test('18h：同一张谱，开 HR 与不开，屏上速度之比 = 1.4 × 4/3（官方 TaikoModHardRock 把 SliderMultiplier 乘这个数，TaikoModHardRock.cs:20,27）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const sm = 1.4
  const vNoHr = measuredScreenSpeed(renderer, readHook, pxPerMsOfMultiplier(officialMultiplier(sm, 1, 500)))
  const vHr = measuredScreenSpeed(renderer, readHook, pxPerMsOfMultiplier(officialMultiplier(sm * ((1.4 * 4) / 3), 1, 500)))
  const ratio = vHr / vNoHr
  assert.ok(Math.abs(ratio - (1.4 * 4) / 3) < 1e-9, `HR 屏上速度之比 ${ratio}，官方应为 ${(1.4 * 4) / 3}`)
})

test('18h：HD 的淡出起点仍 = S − preempt（preempt = timeRange / Multiplier，TaikoModHidden.cs:51）：Multiplier 2 的物件与 Multiplier 0.5 的物件，preempt 比为 4', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H, { visibility: buildVisibilityConfig('taiko', ['HD']) })
  t.after(() => renderer.dispose())
  // 出场时刻 = S − preempt × (1 + 余量/轨道宽)。两个物件的出场提前量之比 = preempt 之比（余量比例与速度无关）。
  const timeRange = officialTimeRangeMs(W, H)
  // 二分找第一次在场的时刻（只用公开入口：render + 钩子读数）。
  const firstVisible = (scrollPxPerMs: number): number => {
    const object = hitState(S, 0, scrollPxPerMs)
    let lo = S - 3 * timeRange
    let hi = S
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2
      renderer.render(rulesetOf([object]), mid)
      if (readingOf(readHook(), S)) hi = mid
      else lo = mid
    }
    return hi
  }
  const leadFast = S - firstVisible(pxPerMsOfMultiplier(2))
  const leadSlow = S - firstVisible(pxPerMsOfMultiplier(0.5))
  assert.ok(Math.abs(leadSlow / leadFast - 4) < 1e-3, `慢物件提前量 / 快物件提前量 = ${leadSlow / leadFast}，官方（preempt ∝ 1/Multiplier）应为 4`)
})

test('18h：同速物件（Multiplier 1）1280×720 下的屏上速度 = officialPxPerMs（timeRange 内走完轨道）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const measured = measuredScreenSpeed(renderer, readHook, pxPerMsOfMultiplier(1))
  assert.ok(Math.abs(measured - officialPxPerMs(W, H)) < 1e-9, `屏上速度 ${measured}，官方 ${officialPxPerMs(W, H)}`)
})

test('18h：鼓卷的头部也走同一个绝对标度（同一 Multiplier 0.5 的鼓卷，屏上速度 = 0.5 × 轨道宽 / timeRange）', async (t) => {
  const { readHook } = installBrowserStubs(t)
  const renderer = await createRenderer(W, H)
  t.after(() => renderer.dispose())
  const scrollPxPerMs = pxPerMsOfMultiplier(0.5)
  renderer.render(rulesetOf([drumRollState(S, S + 1000, 0, scrollPxPerMs)]), S - 1000)
  const a = readingOf(readHook(), S)
  assert.ok(a, '鼓卷头应在场')
  renderer.render(rulesetOf([drumRollState(S, S + 1000, 0, scrollPxPerMs)]), S - 2000)
  const b = readingOf(readHook(), S)
  assert.ok(b, '鼓卷头应在场')
  const expectPerMs = (0.5 * (W - 240)) / officialTimeRangeMs(W, H)
  assert.ok(Math.abs((b.x - a.x) / 1000 - expectPerMs) < 1e-9, `鼓卷头的屏上速度 ${(b.x - a.x) / 1000}，官方 ${expectPerMs}`)
})
