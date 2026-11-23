// 333 号票（计时面）：两种注入，都只投远端 GPU 机采信（本机软件渲染的帧率与时序不作为证据），功能面在 `333-frame-statistics.spec.ts`。
//   A. 脚本注入：包住游玩屏用的 ruleset 的 `advance`，忙等 20 ms。忙等记在判定推进段：超周期柱、红线、归到判定推进。
//   B. 渲染注入：另起一个 rAF 回调忙等 2.5 倍周期。游玩屏的脚本段不动；掉帧占比上升，图上出现掉帧的柱（脚本栈之上的紫色段）。
// 注入不进产品代码。

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { waitForNextRenderFrame } from './helpers/gameplayReady'
import { installTrackTimeCapture } from './helpers/trackTime'
import { frameStatsSnapshot, startDemoForFrameStats } from './helpers/frameStats333'
import { isDroppedFrame, type FrameRecord } from '../src/perf/frameStatistics.ts'

/** 读数先落盘再断言：断言失败时也留得下数字。远端门禁设了 OW_ARTIFACT_DIR，本机落在 .tmp 下。 */
function writeReading(name: string, data: object): void {
  const dir = process.env.OW_ARTIFACT_DIR ?? join(process.cwd(), '.tmp', 'c-stats333-timing')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), JSON.stringify(data, null, 2))
}

async function openFullAndWaitForPeriod(page: import('@playwright/test').Page): Promise<number> {
  await gotoSongSelect(page)
  await startDemoForFrameStats(page)
  await page.keyboard.press('Control+F11')
  await page.keyboard.press('Control+F11')
  await expect(page.getByTestId('frame-statistics')).toHaveAttribute('data-mode', 'full')
  // 等刷新周期估出来（rAF 时间戳至少 8 个有效间隔），预算线才有。
  await expect.poll(async () => (await frameStatsSnapshot(page)).periodMs, { timeout: 15_000 }).not.toBeNull()
  return (await frameStatsSnapshot(page)).periodMs!
}

test('脚本注入一帧 20 ms 的忙等：超周期柱与红线出现，分段归到判定推进段；叠层自身每帧成本读数', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  const period = await openFullAndWaitForPeriod(page)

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
        // 注入的那一帧：时间戳落在注入时刻之前不远（同一帧内）、判定推进 ≥ 19 ms。注入前的卡顿不会被当成它。
        const injectedAt = await page.evaluate(
          () => (window as unknown as { __owInjectedAt?: number }).__owInjectedAt ?? Number.POSITIVE_INFINITY,
        )
        const snap = await frameStatsSnapshot(page, 64)
        injected = snap.frames.find((f) => f.judgementMs >= 19 && f.frameMs >= injectedAt - 100)
        return injected !== undefined
      },
      { timeout: 15_000 },
    )
    .toBe(true)
  const frame = injected!
  writeReading('333-timing-reading.json', { periodMs: period, injected: frame })
  test.info().annotations.push({
    type: 'reading',
    description: `period=${period.toFixed(3)}ms injected={total:${frame.totalMs.toFixed(2)},judgement:${frame.judgementMs.toFixed(2)},pixi:${frame.pixiMs.toFixed(2)},rest:${frame.restMs.toFixed(2)},hud:${frame.hudMs.toFixed(2)},interval:${frame.intervalMs.toFixed(2)}}`,
  })

  // 归段：忙等落在判定推进，所以判定推进比注入前的常态（判定推进 < 19 ms 的那些帧的中位数）高出 15 ms 以上。
  // 不要求其余三段接近零：游玩里偶尔会有绘制停顿，那是另一回事，读数里照实记。
  expect(frame.totalMs).toBeGreaterThanOrEqual(20)
  const calm = (await frameStatsSnapshot(page, 64)).frames
    .filter((f) => f.judgementMs < 19)
    .map((f) => f.judgementMs)
    .sort((a, b) => a - b)
  const baselineJudgement = calm.length > 0 ? calm[Math.floor(calm.length / 2)]! : Number.NaN
  expect(frame.judgementMs - baselineJudgement, '判定推进应比常态高出约 20 ms').toBeGreaterThanOrEqual(15)
  // 超周期：脚本耗时超过刷新周期，柱顶出现红色短线。
  expect(frame.totalMs, `脚本耗时 ${frame.totalMs.toFixed(2)} ms 应超过刷新周期 ${period.toFixed(2)} ms`).toBeGreaterThan(period)
  // 这一帧的时长（它的 rAF 到下一帧的 rAF）只记在读数与注解里，不在这里断言：rAF 时间戳对略超一个周期的停顿不敏感。
  // 本机 20 ms 忙等（约 1.2 个周期）得到的时长是 16.7 ms，没有计为掉帧；超周期柱（红帽）照常画出它。掉帧的断言在渲染注入那一例里（2.5 倍周期）。
  test.info().annotations.push({
    type: 'reading',
    description: `injected interval=${frame.intervalMs.toFixed(2)}ms dropped=${isDroppedFrame(frame.intervalMs, period)}`,
  })

  // 红线与紫色掉帧柱的颜色：画布上数一数。
  const pixels = await page.evaluate(() => {
    const c = document.querySelector('[data-testid="frame-statistics-chart"]') as HTMLCanvasElement | null
    if (!c) return null
    const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
    let red = 0
    let violet = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! === 0) continue
      if (data[i] === 255 && data[i + 1] === 77 && data[i + 2] === 79 && data[i + 3] === 255) red++
      if (data[i] === 178 && data[i + 1] === 126 && data[i + 2] === 255 && data[i + 3] === 255) violet++
    }
    return { red, violet, width: c.width }
  })
  expect(pixels?.red ?? -1, '图上应有超周期的红色柱顶').toBeGreaterThan(0)

  // 柱图不残留：最近 40 帧里，每一帧所在的那一列，亮像素数应当等于它自己的柱高（脚本栈与掉帧柱中较高的一个，夹到 20 ms）× 5 px（±2）。
  // 残留的旧柱会让矮帧那一列也亮到很高。最近一两帧可能还没被画进去，所以允许整体错开 0 到 3 列，取吻合最多的那个。
  const columns = await page.evaluate((periodMs) => {
    const host = window as unknown as {
      __owFrameStats: (o: { frames: number }) => { frames: Array<{ totalMs: number; intervalMs: number; gc: boolean }> }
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
        const dropped = f.intervalMs > 1.5 * periodMs && f.intervalMs <= 1000
        const want = Math.min(Math.max(f.totalMs, dropped ? f.intervalMs : 0), 20) * 5
        if (Math.abs(got - want) <= 2) matched++
      }
      if (matched > best.matched) best = { shift, matched, checked }
    }
    return best
  }, period)
  expect(columns, '柱图应可读到').not.toBeNull()
  test.info().annotations.push({ type: 'reading', description: `column-match=${columns!.matched}/${columns!.checked} shift=${columns!.shift}` })
  expect(columns!.matched / columns!.checked, '柱图每列的亮像素数应与它自己的柱高吻合（不残留旧柱）').toBeGreaterThanOrEqual(0.9)

  // 叠层自身成本（读数）：Full 开着，挂载以来的平均，含记录器各入口与收尾的堆读数。
  for (let i = 0; i < 60; i++) await waitForNextRenderFrame(page)
  const cost = (await frameStatsSnapshot(page)).overlayCostMs
  test.info().annotations.push({ type: 'reading', description: `overlayCostMs=${cost.toFixed(3)}` })
  // 游玩期间环里被标 gc 的帧数（近似标记：堆读数回落超过 256 KiB 的那一帧）。
  const ring = await frameStatsSnapshot(page, 1024)
  const gcMarkedFrames = ring.frames.filter((f) => f.gc).length
  writeReading('333-timing-reading.json', { periodMs: period, injected: frame, pixels, columns, overlayCostMs: cost, ringFrames: ring.frames.length, gcMarkedFrames })
  expect(cost, '叠层自身每帧脚本侧成本应低于 0.3 ms').toBeLessThan(0.3)
  expect(errors).toEqual([])
})

test('渲染注入：另一个 rAF 回调忙等 2.5 倍周期（脚本段不动）：掉帧占比上升，脚本超周期不升，图上有掉帧的柱', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  const period = await openFullAndWaitForPeriod(page)
  const busyMs = 2.5 * period
  const before = await frameStatsSnapshot(page, 1024)
  const droppedBefore = before.frames.filter((f) => isDroppedFrame(f.intervalMs, period)).length
  const overBefore = before.frames.filter((f) => f.totalMs > period).length

  // 每次在一个单独的 rAF 回调里忙等；回调拿到的时间戳就是这一帧的，用来精确找到游玩屏里同一帧的记录。
  const K = 5
  const injections: Array<{ frameMs: number; interval: number; total: number; judgement: number; dropped: boolean }> = []
  for (let i = 0; i < K; i++) {
    const frameMs = await page.evaluate(
      (ms) =>
        new Promise<number>((resolve) =>
          requestAnimationFrame((ts) => {
            const end = performance.now() + ms
            while (performance.now() < end) {
              // 忙等
            }
            resolve(ts)
          }),
        ),
      busyMs,
    )
    // 记录在下一帧开始时才进环（时长要等下一帧的时间戳），所以等它出现、时长有限。
    let found: FrameRecord | undefined
    await expect
      .poll(
        async () => {
          found = (await frameStatsSnapshot(page, 1024)).frames.find((f) => f.frameMs === frameMs)
          return found !== undefined && Number.isFinite(found.intervalMs)
        },
        { timeout: 5_000 },
      )
      .toBe(true)
    injections.push({
      frameMs,
      interval: found!.intervalMs,
      total: found!.totalMs,
      judgement: found!.judgementMs,
      dropped: isDroppedFrame(found!.intervalMs, period),
    })
    for (let j = 0; j < 4; j++) await waitForNextRenderFrame(page)
  }

  const after = await frameStatsSnapshot(page, 1024)
  const droppedAfter = after.frames.filter((f) => isDroppedFrame(f.intervalMs, period)).length
  const overAfter = after.frames.filter((f) => f.totalMs > period).length
  // 注入的帧的脚本段：应与常态一致（不超过周期）。
  const calm = after.frames.filter((f) => !injections.some((x) => x.frameMs === f.frameMs)).map((f) => f.judgementMs).sort((a, b) => a - b)
  const baselineJudgement = calm.length > 0 ? calm[Math.floor(calm.length / 2)]! : Number.NaN

  // 图上紫色掉帧柱的列数（画布最右边的 800 列里）。
  const violetColumns = await page.evaluate(() => {
    const c = document.querySelector('[data-testid="frame-statistics-chart"]') as HTMLCanvasElement | null
    if (!c) return null
    const { data, width, height } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
    let columns = 0
    for (let x = 0; x < width; x++) {
      let hit = false
      for (let y = 0; y < height && !hit; y++) {
        const k = (y * width + x) * 4
        if (data[k] === 178 && data[k + 1] === 126 && data[k + 2] === 255 && data[k + 3] === 255) hit = true
      }
      if (hit) columns++
    }
    return columns
  })

  writeReading('333-render-injection-reading.json', {
    periodMs: period,
    busyMs,
    injections,
    droppedBefore,
    droppedAfter,
    overBefore,
    overAfter,
    baselineJudgement,
    violetColumns,
    windowBefore: before.window,
    windowAfter: after.window,
    overlayCostMs: after.overlayCostMs,
  })
  test.info().annotations.push({
    type: 'reading',
    description: `dropped ${droppedBefore}->${droppedAfter}, over-period ${overBefore}->${overAfter}, injected=${injections.filter((x) => x.dropped).length}/${K}`,
  })

  expect(injections.filter((x) => x.dropped).length, `${K} 次注入里至少 ${K - 1} 次应记为掉帧`).toBeGreaterThanOrEqual(K - 1)
  expect(droppedAfter - droppedBefore, '掉帧的帧数应上升').toBeGreaterThanOrEqual(K - 1)
  for (const x of injections.filter((y) => y.dropped)) {
    expect(x.total, '注入的那一帧脚本段应仍在周期以内（脚本没有变慢）').toBeLessThan(period)
    expect(x.judgement - baselineJudgement, '注入的那一帧判定推进应与常态相当').toBeLessThan(5)
  }
  // 脚本超周期的整体计数会被随机的脚本尖峰扰动，所以只断言注入的那几帧（见上面的循环），整体计数只记在读数里。
  expect(violetColumns ?? 0, '图上应有掉帧的紫色柱').toBeGreaterThanOrEqual(K - 1)
  expect(after.overlayCostMs, '叠层自身每帧脚本侧成本应低于 0.3 ms').toBeLessThan(0.3)
  expect(errors).toEqual([])
})
