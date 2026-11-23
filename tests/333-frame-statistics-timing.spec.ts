// 333 号票（计时面）：注入一帧 20 ms 的忙等，图上出现超预算柱，分段归到注入的判定推进段；叠层自身每帧成本读数。
// 计时证据只在远端 GPU 机上采信（本机软件渲染的帧率与时序不作为证据），功能面在 `333-frame-statistics.spec.ts`。
//
// 注入不进产品代码：包住游玩屏帧循环用的那个 ruleset 实例（`__owGameplayRuleset` 返回的活对象）的 `advance`，只忙等一次。
// `advance` 在判定推进段里被调用，所以忙等的时间记在 judgement。

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForNextRenderFrame } from './helpers/gameplayReady'
import { installTrackTimeCapture } from './helpers/trackTime'
import { frameStatsSnapshot, startDemoForFrameStats } from './helpers/frameStats333'
import type { FrameRecord } from '../src/perf/frameStatistics.ts'

/** 读数先落盘再断言：断言失败时也留得下数字。远端门禁设了 OW_ARTIFACT_DIR，本机落在 .tmp 下。 */
function writeReading(data: object): void {
  const dir = process.env.OW_ARTIFACT_DIR ?? join(process.cwd(), '.tmp', 'c-stats333-timing')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '333-timing-reading.json'), JSON.stringify(data, null, 2))
}

test('注入一帧 20 ms 的忙等：超预算柱出现在图上，分段归到判定推进段；叠层自身每帧成本读数', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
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
      __owInjectedAt?: number
    }
    const ruleset = host.__owGameplayRuleset()
    const original = ruleset.advance.bind(ruleset)
    ruleset.advance = (t: number) => {
      if (!host.__owBusyInjected) {
        host.__owBusyInjected = true
        host.__owInjectedAt = performance.now()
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
        // 注入的那一帧：rAF 时间戳落在注入时刻之前不远（同一帧内）、判定推进 ≥ 19 ms。注入前的卡顿不会被当成它。
        const injectedAt = await page.evaluate(
          () => (window as unknown as { __owInjectedAt?: number }).__owInjectedAt ?? Number.POSITIVE_INFINITY,
        )
        const snap = await frameStatsSnapshot(page, 64)
        injected = snap.frames.find((f) => f.judgementMs >= 19 && f.atMs >= injectedAt - 100)
        return injected !== undefined
      },
      { timeout: 15_000 },
    )
    .toBe(true)
  const frame = injected!
  writeReading({ periodMs: period, injected: frame })
  test.info().annotations.push({ type: 'reading', description: `period=${period.toFixed(3)}ms injected={total:${frame.totalMs.toFixed(2)},judgement:${frame.judgementMs.toFixed(2)},pixi:${frame.pixiMs.toFixed(2)},rest:${frame.restMs.toFixed(2)},hud:${frame.hudMs.toFixed(2)}}` })

  // 归段：忙等落在判定推进，所以判定推进比注入前的常态（判定推进 < 19 ms 的那些帧的中位数）高出 15 ms 以上。
  // 不要求其余三段接近零：游玩里偶尔会有绘制停顿（实测同一帧里渲染段到过 23 ms），那是另一回事，读数里照实记。
  expect(frame.totalMs).toBeGreaterThanOrEqual(20)
  const calm = (await frameStatsSnapshot(page, 64)).frames
    .filter((f) => f.judgementMs < 19)
    .map((f) => f.judgementMs)
    .sort((a, b) => a - b)
  const baselineJudgement = calm.length > 0 ? calm[Math.floor(calm.length / 2)]! : Number.NaN
  expect(frame.judgementMs - baselineJudgement, '判定推进应比常态高出约 20 ms').toBeGreaterThanOrEqual(15)
  // 超预算：单帧耗时超过当前刷新周期，柱顶出现红色短线。
  expect(frame.totalMs, `单帧 ${frame.totalMs.toFixed(2)} ms 应超过刷新周期 ${period.toFixed(2)} ms`).toBeGreaterThan(period)
  // 超预算红线的颜色是 OVER_BUDGET_COLOR = rgb(255,77,79)；另外记下画布上最常见的颜色，断言失败时看得出画了什么。
  const pixels = await page.evaluate(() => {
    const c = document.querySelector('[data-testid="frame-statistics-chart"]') as HTMLCanvasElement | null
    if (!c) return null
    const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
    let red = 0
    let lit = 0
    const hist = new Map<string, number>()
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! === 0) continue
      lit++
      const key = `${data[i]},${data[i + 1]},${data[i + 2]},${data[i + 3]}`
      hist.set(key, (hist.get(key) ?? 0) + 1)
      if (data[i] === 255 && data[i + 1] === 77 && data[i + 2] === 79 && data[i + 3] === 255) red++
    }
    // 最高的那一列：看它顶上几行的颜色（红帽应当在 y=0..1）。
    let tallestX = 0
    let tallestLit = -1
    for (let x = 0; x < c.width; x++) {
      let n = 0
      for (let y = 0; y < c.height; y++) if (data[(y * c.width + x) * 4 + 3]! > 0) n++
      if (n > tallestLit) {
        tallestLit = n
        tallestX = x
      }
    }
    const topRows = [0, 1, 2, 3].map((y) => Array.from(data.slice((y * c.width + tallestX) * 4, (y * c.width + tallestX) * 4 + 4)).join(','))
    return {
      red,
      lit,
      canvases: document.querySelectorAll('[data-testid="frame-statistics-chart"]').length,
      tallest: { x: tallestX, lit: tallestLit, topRows },
      top: [...hist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
    }
  })
  const redPixels = pixels?.red ?? -1
  // 诊断：连续 20 帧里，最高那一列顶上三行的颜色（看红帽是否画上、会不会被别的颜色盖掉）。
  const series = await page.evaluate(async () => {
    const c = document.querySelector('[data-testid="frame-statistics-chart"]') as HTMLCanvasElement | null
    if (!c) return null
    const ctx = c.getContext('2d')!
    const out: string[] = []
    for (let f = 0; f < 20; f++) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      const { data } = ctx.getImageData(0, 0, c.width, c.height)
      let bestX = 0
      let bestN = -1
      for (let x = 0; x < c.width; x++) {
        let n = 0
        for (let y = 0; y < c.height; y++) if (data[(y * c.width + x) * 4 + 3]! > 0) n++
        if (n > bestN) {
          bestN = n
          bestX = x
        }
      }
      const top = [0, 1, 2].map((y) => Array.from(data.slice((y * c.width + bestX) * 4, (y * c.width + bestX) * 4 + 3)).join(','))
      out.push(`x=${bestX} lit=${bestN} top=${top.join(' | ')}`)
    }
    return out
  })
  writeReading({ periodMs: period, injected: frame, pixels, series })
  expect(redPixels, '图上应有超预算的红色柱顶').toBeGreaterThan(0)

  // 柱图不残留：最近 40 帧里，每一帧所在的那一列，亮像素数应当等于它自己的柱高 min(总耗时, 20 ms) × 5 px（±2）。
  // 残留的旧柱会让矮帧那一列也亮到很高。最近一两帧可能还没被画进去，所以允许整体错开 0 到 3 列，取吻合最多的那个。
  const columns = await page.evaluate(() => {
    const host = window as unknown as {
      __owFrameStats: (o: { frames: number }) => { frames: Array<{ totalMs: number; gc: boolean }> }
    }
    const c = document.querySelector('[data-testid="frame-statistics-chart"]') as HTMLCanvasElement | null
    if (!c) return null
    const snap = host.__owFrameStats({ frames: 40 })
    const ctx = c.getContext('2d')!
    const lit: number[] = []
    for (let x = c.width - 1; x >= c.width - 60; x--) {
      const { data } = ctx.getImageData(x, 0, 1, c.height)
      let n = 0
      for (let y = 0; y < c.height; y++) if (data[y * 4 + 3]! > 0) n++
      lit.push(n)
    }
    const framesNewestFirst = snap.frames.slice().reverse()
    let best = { shift: 0, matched: -1, checked: 0 }
    for (let shift = 0; shift <= 3; shift++) {
      let matched = 0
      let checked = 0
      for (let age = 0; age < framesNewestFirst.length; age++) {
        const f = framesNewestFirst[age]!
        const got = lit[age + shift]
        if (f.gc || got === undefined) continue
        checked++
        if (Math.abs(got - Math.min(f.totalMs, 20) * 5) <= 2) matched++
      }
      if (matched > best.matched) best = { shift, matched, checked }
    }
    return best
  })
  expect(columns, '柱图应可读到').not.toBeNull()
  test.info().annotations.push({ type: 'reading', description: `column-match=${columns!.matched}/${columns!.checked} shift=${columns!.shift}` })
  expect(columns!.matched / columns!.checked, '柱图每列的亮像素数应与它自己的柱高吻合（不残留旧柱）').toBeGreaterThanOrEqual(0.9)

  // 叠层自身成本（读数）：Full 开着，挂载以来的平均。
  for (let i = 0; i < 60; i++) await waitForNextRenderFrame(page)
  const cost = (await frameStatsSnapshot(page)).overlayCostMs
  test.info().annotations.push({ type: 'reading', description: `overlayCostMs=${cost.toFixed(3)}` })
  // 游玩期间环里被标 gc 的帧数（近似标记：堆读数回落超过 256 KiB 的那一帧）。
  const ring = await frameStatsSnapshot(page, 1024)
  const gcMarkedFrames = ring.frames.filter((f) => f.gc).length
  writeReading({ periodMs: period, injected: frame, pixels, columns, overlayCostMs: cost, ringFrames: ring.frames.length, gcMarkedFrames })
  expect(cost, '叠层自身每帧成本应低于 0.3 ms').toBeLessThan(0.3)
  expect(errors).toEqual([])
})
