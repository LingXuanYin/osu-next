// 333 号票（计时面）：注入一帧 20 ms 的忙等，图上出现超预算柱，分段归到注入的判定推进段；叠层自身每帧成本读数。
// 计时证据只在远端 GPU 机上采信（本机软件渲染的帧率与时序不作为证据），功能面在 `333-frame-statistics.spec.ts`。
//
// 注入不进产品代码：包住游玩屏帧循环用的那个 ruleset 实例（`__owGameplayRuleset` 返回的活对象）的 `advance`，只忙等一次。
// `advance` 在判定推进段里被调用，所以忙等的时间记在 judgement。

import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForNextRenderFrame } from './helpers/gameplayReady'
import { frameStatsSnapshot, startDemoForFrameStats } from './helpers/frameStats333'
import type { FrameRecord } from '../src/perf/frameStatistics.ts'

test('注入一帧 20 ms 的忙等：超预算柱出现在图上，分段归到判定推进段；叠层自身每帧成本读数', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await startDemoForFrameStats(page)
  await page.keyboard.press('Control+F11')
  await page.keyboard.press('Control+F11')
  await expect(page.getByTestId('frame-statistics')).toHaveAttribute('data-mode', 'full')

  // 等刷新周期估出来（rAF 时间戳至少 8 个有效间隔），预算线才有。
  await expect.poll(async () => (await frameStatsSnapshot(page)).periodMs, { timeout: 15_000 }).not.toBeNull()
  const period = (await frameStatsSnapshot(page)).periodMs!

  await page.evaluate(() => {
    const host = window as unknown as {
      __owGameplayRuleset: () => { advance: (t: number) => unknown }
      __owBusyInjected?: boolean
    }
    const ruleset = host.__owGameplayRuleset()
    const original = ruleset.advance.bind(ruleset)
    ruleset.advance = (t: number) => {
      if (!host.__owBusyInjected) {
        host.__owBusyInjected = true
        const end = performance.now() + 20
        while (performance.now() < end) {
          // 忙等 20 ms
        }
      }
      return original(t)
    }
  })

  let injected: FrameRecord | undefined
  await expect
    .poll(
      async () => {
        const snap = await frameStatsSnapshot(page, 64)
        injected = snap.frames.find((f) => f.judgementMs >= 19)
        return injected !== undefined
      },
      { timeout: 15_000 },
    )
    .toBe(true)
  const frame = injected!
  test.info().annotations.push({ type: 'reading', description: `period=${period.toFixed(3)}ms injected={total:${frame.totalMs.toFixed(2)},judgement:${frame.judgementMs.toFixed(2)},pixi:${frame.pixiMs.toFixed(2)},rest:${frame.restMs.toFixed(2)},hud:${frame.hudMs.toFixed(2)}}` })

  // 归段：忙等落在判定推进，其余三段都远小于它。
  expect(frame.totalMs).toBeGreaterThanOrEqual(20)
  expect(frame.judgementMs - Math.max(frame.pixiMs, frame.restMs, frame.hudMs)).toBeGreaterThanOrEqual(15)
  // 超预算：单帧耗时超过当前刷新周期，柱顶出现红色短线。
  expect(frame.totalMs, `单帧 ${frame.totalMs.toFixed(2)} ms 应超过刷新周期 ${period.toFixed(2)} ms`).toBeGreaterThan(period)
  const redPixels = await page.evaluate(() => {
    const c = document.querySelector('[data-testid="frame-statistics-chart"]') as HTMLCanvasElement | null
    if (!c) return -1
    const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
    let n = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i]! > 230 && data[i + 1]! > 40 && data[i + 1]! < 120 && data[i + 2]! > 40 && data[i + 2]! < 120 && data[i + 3]! > 150) n++
    }
    return n
  })
  expect(redPixels, '图上应有超预算的红色柱顶').toBeGreaterThan(0)

  // 叠层自身成本（读数）：Full 开着，挂载以来的平均。
  for (let i = 0; i < 60; i++) await waitForNextRenderFrame(page)
  const cost = (await frameStatsSnapshot(page)).overlayCostMs
  test.info().annotations.push({ type: 'reading', description: `overlayCostMs=${cost.toFixed(3)}` })
  expect(cost, '叠层自身每帧成本应低于 0.3 ms').toBeLessThan(0.3)
  expect(errors).toEqual([])
})
