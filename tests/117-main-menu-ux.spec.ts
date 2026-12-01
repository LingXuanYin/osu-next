// 117：主菜单的 UI/UX 自查条目（`.scratch/rebuild/audit-2026-11-16/findings.md` A-02、A-09、A-14）。
//
// 期望值都从官方源码（pinned-b11b274d）与 osu-framework 缓动的闭式来，不调用产品的实现：
//   OutElastic / Out / OutQuint 见下面的闭式（framework `DefaultEasingFunction.cs`）。
// 动效的逐帧采样（rAF，performance.now）与帧间隔写进 `OW_ARTIFACT_DIR`（远端 队列 拉回）或本用例的输出目录。
// 时钟：共享 logo 与主菜单的进场 / 退场读可冻结的 `__owHandoffClock`（`tests/helpers/sharedLogo05e.ts`）。
import { expect, type Page, type TestInfo } from '@playwright/test'
import { test } from './helpers/seededTest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { installHandoffClock, readLogoFrame, settleFrames } from './helpers/sharedLogo05e'

test.setTimeout(120_000)
test.use({ storageState: parallaxOffAtBoot })

const ELASTIC_K = (2 * Math.PI) / 0.3
const outElastic = (p: number): number => 2 ** (-10 * p) * Math.sin((p - 0.075) * ELASTIC_K) + 1 - 2 ** -10 * Math.sin(0.925 * ELASTIC_K) * p

function artifact(info: TestInfo, name: string, data: unknown): void {
  const dir = process.env.OW_ARTIFACT_DIR ? join(process.env.OW_ARTIFACT_DIR, '117') : info.outputPath()
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), typeof data === 'string' ? data : JSON.stringify(data, null, 1))
}

/** 帧间隔统计（p50 / p95 / 最大，> 25 ms 的帧数）。 */
function frameStats(times: readonly number[]): { frames: number; p50: number; p95: number; max: number; over25: number } {
  const d = times.slice(1).map((t, i) => t - times[i]!).sort((a, b) => a - b)
  const q = (k: number): number => d[Math.min(d.length - 1, Math.floor(k * d.length))] ?? 0
  return { frames: d.length, p50: q(0.5), p95: q(0.95), max: d[d.length - 1] ?? 0, over25: d.filter((x) => x > 25).length }
}

async function gotoMenuInitial(page: Page): Promise<void> {
  await installHandoffClock(page)
  await page.goto('/')
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible({ timeout: 15_000 })
  await expect(menu).toHaveAttribute('data-stage', 'initial')
  await page.mouse.move(5, 5)
  await expect.poll(async () => (await readLogoFrame(page)).alpha, { timeout: 5_000 }).toBeGreaterThan(0.999)
  await page.waitForSelector('[data-testid="game-wide-flash"]', { state: 'detached', timeout: 5_000 })
}

interface MotionReading {
  hoverScale: number
  bounceScale: number
  dragX: number
  dragY: number
  amplitudeScale: number
  beatScale: number
  trianglesVelocity: number
}

/** 逐帧采样 `__owLogoMotion()` 与时间戳，持续 `ms`。 */
async function sampleMotion(page: Page, ms: number): Promise<{ t: number; m: MotionReading; w: number }[]> {
  return page.evaluate(
    (dur) =>
      new Promise<{ t: number; m: MotionReading; w: number }[]>((resolve) => {
        const out: { t: number; m: MotionReading; w: number }[] = []
        const read = (window as unknown as { __owLogoMotion?: () => MotionReading }).__owLogoMotion
        const visual = document.querySelector('[data-testid="menu-logo-visual"]')
        const t0 = performance.now()
        const tick = (): void => {
          const t = performance.now()
          out.push({ t, m: read ? read() : ({} as MotionReading), w: visual?.getBoundingClientRect().width ?? NaN })
          if (t - t0 < dur) requestAnimationFrame(tick)
          else resolve(out)
        }
        requestAnimationFrame(tick)
      }),
    ms,
  )
}

test('A-02：悬停 500 ms OutElastic 放大到 1.1；按住 1000 ms Out 缩到 0.9；拖动按 len^0.6 跟手，松开 800 ms OutElastic 回原处', { tag: '@gpu' }, async ({ page }, info) => {
  const errors = collectPageErrors(page)
  await gotoMenuInitial(page)
  const ball = (await page.getByTestId('menu-logo').boundingBox())!
  const cx = ball.x + ball.width / 2
  const cy = ball.y + ball.height / 2
  const restW = (await page.getByTestId('menu-logo-visual').boundingBox())!.width

  // 悬停：逐帧采样 700 ms，与 OutElastic 闭式比对。
  // 零点取指针进入球的那一刻（页内 `pointerenter` 监听记的 performance.now()，与产品处理同一事件时读的时钟同源）。
  await page.evaluate(() => {
    const w = window as unknown as { __enterT: number | null }
    w.__enterT = null
    document.querySelector('[data-testid="menu-logo"]')!.addEventListener('pointerenter', () => (w.__enterT ??= performance.now()))
  })
  await page.mouse.move(cx, cy)
  const hover = await sampleMotion(page, 700)
  const hoverStart = await page.evaluate(() => (window as unknown as { __enterT: number }).__enterT)
  const hoverErr = hover.map((s) => Math.abs(s.m.hoverScale - (1 + 0.1 * outElastic(Math.min(1, Math.max(0, (s.t - hoverStart) / 500)))))).filter((x) => Number.isFinite(x))
  const hoveredW = (await page.getByTestId('menu-logo-visual').boundingBox())!.width
  // 按住：1000 ms。
  await page.mouse.down()
  await page.waitForTimeout(1100)
  const pressed = await page.evaluate(() => (window as unknown as { __owLogoMotion: () => MotionReading }).__owLogoMotion())
  const pressedW = (await page.getByTestId('menu-logo-visual').boundingBox())!.width
  // 拖动：按住往右下 300 / 80 px。134：球径 432.4 个屏幕单位以后，原来的 150 / 40 px 松开时仍在球上，而 logo 的拖动不挡点击
  // （`OsuLogo.cs:436` `DragBlocksClick => false`，framework `MouseButtonEventManager.cs:130`）⇒ 会点到 logo、展开菜单；拖到球外再松开才是「只拖不点」。
  const DRAG_X = 300
  const DRAG_Y = 80
  await page.mouse.move(cx + DRAG_X, cy + DRAG_Y, { steps: 6 })
  await settleFrames(page, 3)
  const dragged = (await page.getByTestId('menu-logo-visual').boundingBox())!
  const draggedMotion = await page.evaluate(() => (window as unknown as { __owLogoMotion: () => MotionReading }).__owLogoMotion())
  await page.mouse.up()
  await page.waitForTimeout(1000)
  const back = (await page.getByTestId('menu-logo-visual').boundingBox())!
  artifact(info, 'A02-logo-interaction.json', { restW, hoveredW, pressedW, pressed, dragged, draggedMotion, back, hover, hoverStats: frameStats(hover.map((s) => s.t)), hoverMaxErr: Math.max(...hoverErr) })

  // 节拍与振幅会让球在 ±1% 里起伏（静息 60 BPM），宽度比较留 1.5%。
  expect(hoveredW / restW, `悬停后宽度比 ${hoveredW / restW}`).toBeGreaterThan(1.1 * 0.985)
  expect(Math.max(...hoverErr), '悬停缩放与 OutElastic 闭式的最大偏差（采样时刻与产品时钟同为 performance.now，偏差来自一帧以内的时刻差）').toBeLessThan(0.03)
  expect(Math.abs(pressed.bounceScale - 0.9), `按住 1.1 s 后的按下缩放 ${pressed.bounceScale}`).toBeLessThan(1e-3)
  expect(pressedW / hoveredW, `按下后宽度比 ${pressedW / hoveredW}`).toBeLessThan(0.9 * 1.015)
  // 拖动：屏幕 (DRAG_X, DRAG_Y)，logo 本地单位 = 球径 / 432.4，位移 = 悬停 × 单位 × (len/单位)^0.6 的方向分量。
  const unitPx = ball.width / (460 * 0.94)
  const len = Math.hypot(DRAG_X, DRAG_Y) / unitPx
  const wantPx = draggedMotion.hoverScale * unitPx * len ** 0.6
  const gotPx = Math.hypot(dragged.x + dragged.width / 2 - cx, dragged.y + dragged.height / 2 - cy)
  expect(Math.abs(gotPx - wantPx), `拖动位移 ${gotPx} px，应为 ${wantPx} px`).toBeLessThan(1.5)
  expect(Math.hypot(back.x + back.width / 2 - cx, back.y + back.height / 2 - cy), '松开 1 s 后回到原处').toBeLessThan(1)
  expect(errors).toEqual([])
})

test('A-09 / A-14：球随节拍「快压慢弹」（60 ms 压到 1 − 0.02·adj，再两拍 OutQuint 回弹）；球面有 12 个 TrianglesV2 三角，拍上提速', { tag: '@gpu' }, async ({ page }, info) => {
  const errors = collectPageErrors(page)
  await gotoMenuInitial(page)
  // 静息：没有曲目，60 BPM 默认拍（`BeatSyncedContainer` 的 idle 拍），amp = 0.4 ⇒ 最低 0.992。
  const samples = await sampleMotion(page, 2300)
  const ballW = samples.map((s) => s.w)
  const beat = samples.map((s) => s.m.beatScale)
  const minBeat = Math.min(...beat)
  // 快压慢弹：从最近的 1 走到最低点用时约 60 ms，从最低点回弹 90% 用时远长于它（OutQuint 两拍：1 − 0.1^0.2 = 0.37 × 2000 ≈ 740 ms）。
  // 取第一个波谷的局部最低点（不取全局最低：各拍波谷随采样相位差几个万分之一，全局最低若落在窗口末尾那一拍，回弹会被窗口截断）。
  let iMin = beat.findIndex((v) => v < 1 - 0.5 * (1 - minBeat))
  while (iMin < beat.length - 1 && beat[iMin + 1]! < beat[iMin]!) iMin++
  let iStart = iMin
  while (iStart > 0 && beat[iStart - 1]! > beat[iStart]! + 1e-6) iStart--
  let iBack = iMin
  while (iBack < beat.length - 1 && beat[iBack]! < 1 - 0.1 * (1 - minBeat)) iBack++
  const attackMs = samples[iMin]!.t - samples[iStart]!.t
  const releaseMs = samples[iBack]!.t - samples[iMin]!.t
  const tri = await page.evaluate(() => {
    const host = document.querySelector('[data-testid="menu-logo-ball"] [data-triangles]') as HTMLElement | null
    if (!host) return null
    return { count: Number(host.dataset.count), thickness: host.dataset.thickness, scaleAdjust: host.dataset.scaleAdjust, rates: host.getAnimations({ subtree: true }).map((a) => a.playbackRate) }
  })
  const velocities = samples.map((s) => s.m.trianglesVelocity)
  artifact(info, 'A09-beat.json', { minBeat, attackMs, releaseMs, ballW, beat, velocities, tri, stats: frameStats(samples.map((s) => s.t)) })
  expect(Math.max(...ballW) / Math.min(...ballW), '球的屏幕宽度随拍变化（此前是空层在缩放，球恒定）').toBeGreaterThan(1.004)
  expect(Math.abs(minBeat - 0.992), `最低点 ${minBeat}`).toBeLessThan(0.002)
  expect(attackMs, `压缩用时 ${attackMs} ms`).toBeLessThan(120)
  expect(releaseMs, `回弹用时 ${releaseMs} ms`).toBeGreaterThan(300)
  expect(tri, '球里有三角纹').not.toBeNull()
  expect(tri!.count).toBe(12)
  expect(tri!.thickness).toBe('0.009')
  expect(tri!.scaleAdjust).toBe('3')
  // 没有曲目时 Damp 底数 0.9（每毫秒），提速在一帧之内就落回大半：只要求拍上看得到高出静息速度 0.5。
  expect(Math.max(...velocities), '拍上提速（+0.4×3，随即快速回落）').toBeGreaterThan(0.52)
  expect(new Set(tri!.rates.map((r) => r.toFixed(3))).size, '三角的动画速度跟着 Velocity（所有三角同一个值）').toBe(1)
  expect(errors).toEqual([])
})
