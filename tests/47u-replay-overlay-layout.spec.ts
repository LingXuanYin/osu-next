// 47u：回放界面的叠放。票面 `.scratch/rebuild/issues/47u-replay-overlay-layout.md` 的 Agent Brief 四条判据：
//   1. 过渡屏可见、还没放行时，看不到游玩屏的观看浮层（横幅、齿轮、面板），——官方的回放浮层属于 `ReplayPlayer`，`PlayerLoader` 是当前屏时它不在屏上；
//   2. （判据 2 空缺，编号不顺延。）
//   3. 横幅照官方（TopCentre、Y = 96、占满整宽、画在面板下面、右缘被截断）：这一条不改，只在这里看一眼没被动过（横幅顶 = 96·u、占满整宽）；
//   4. 按键计数器的底边在 HUD 底边之上 (10 × 2 + 36 + 10) 单位、右边距 = 误差条宽 + 10；歌曲进度条在 −10、缩放 (0.9, 1)（`ArgonSkin.cs:228-242`）；
//      回放中进度条处在最展开的状态时，也不和按键计数器相交。
//
// 入口：1 用两个过渡屏入口（选歌页 Ctrl+Enter 的自动游玩、排行榜点开的回放）+ 手动过渡屏时钟，停在「装配完成、还没放行」；2–4 用排行榜点开的回放 + 默认快进时钟，在三个视口里读 DOM 盒子。
// 预期值手写：u = min(宽 / 1024, 高 / 768)（不 import 产品里的 `hudUnit`），官方单位数写在用例里。每个状态各截一张图，给视觉验证循环看（`OW_47U_PHASE` 是这一轮的名字）。
//
// 运行：OW_47U_PHASE=after1 node tools/local/e2e.mjs c-watch 42615 --gpu tests/47u-replay-overlay-layout.spec.ts

import { appendFileSync, mkdirSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { advanceToAssembled, advanceToRelease, installFocusStub, installLoaderClock, loaderRoot, reloadAndSelectFirst, startReplayFromRanking } from './helpers/loader16b'
import { enableKeyCounter, importMap25e, mapOsz25e } from './helpers/input25e'
import { evenTimes, importWatchFixture, pressFrames, seedWatchReplay, type WatchFixture } from './helpers/watch27'

test.setTimeout(240_000)

const PHASE = process.env.OW_47U_PHASE ?? 'run'
const SHOT_DIR = `.tmp/c-watch-shots/47u`

async function shoot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOT_DIR, { recursive: true })
  await page.screenshot({ path: `${SHOT_DIR}/${PHASE}-${name}.png` })
}

type Box = { x: number; y: number; width: number; height: number }

async function box(page: Page, testid: string): Promise<Box> {
  const b = await page.getByTestId(testid).first().boundingBox()
  if (!b) throw new Error(`${testid} 取不到盒子`)
  return b
}

/** 两个盒子的相交面积（0 = 不相交，贴边不算）。 */
function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

const unitOf = (vp: { width: number; height: number }): number => Math.min(vp.width / 1024, vp.height / 768)

const circle = (x: number, y: number, t: number): string => `${x},${y},${t},1,0,0:0:0:0:`
const CIRCLES_OSZ = (setId: number): Buffer => mapOsz25e({ mode: 0, setId, objects: [2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000].map((t, i) => circle(i % 2 === 0 ? 128 : 384, 192, t)), audioMs: 11_000 })

const TIMES = evenTimes(1000, 200, 60)
const FIXTURE = (setId: number, label: string): WatchFixture => ({ mode: 'osu', setId, label, objectTimes: TIMES, audioMs: 16000 })

/** 判据 1：装配完成、还没放行时，观看浮层不在屏上（不可见：没有挂着、或者 `visibility: hidden`）。 */
async function expectWatchUiHidden(page: Page): Promise<void> {
  await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'waiting')
  await expect(page.getByTestId('watch-cog'), '齿轮').toBeHidden()
  await expect(page.getByTestId('watch-banner'), '横幅').toBeHidden()
  await expect(page.getByTestId('watch-overlay'), '观看浮层这一层本身').toHaveAttribute('data-visible', 'false')
}

async function expectWatchUiShown(page: Page): Promise<void> {
  await expect(page.getByTestId('watch-overlay')).toHaveAttribute('data-visible', 'true')
  await expect(page.getByTestId('watch-cog'), '放行之后齿轮出现').toBeVisible()
  await expect(page.getByTestId('watch-banner'), '放行之后横幅出现').toBeVisible()
}

test.describe('47u 判据 1：过渡屏上看不到观看浮层', () => {
  test('自动游玩入口（选歌页 Ctrl+Enter）：放行之前都不可见，放行之后出现', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installLoaderClock(page)
    await installFocusStub(page)
    await gotoSongSelect(page)
    await importMap25e(page, CIRCLES_OSZ(474101))
    await page.keyboard.press('Control+Enter')
    await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })
    await advanceToAssembled(page)
    await shoot(page, 'loader-autoplay-waiting')
    await expectWatchUiHidden(page)

    await advanceToRelease(page)
    await waitForGameplayPlaying(page)
    await expectWatchUiShown(page)
    expect(errors).toEqual([])
  })

  test('回放入口（排行榜点开的回放）：放行之前都不可见，放行之后出现', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installLoaderClock(page)
    await installFocusStub(page)
    await gotoSongSelect(page)
    await importWatchFixture(page, FIXTURE(474102, '47u loader replay'))
    await seedWatchReplay(page, pressFrames('osu', TIMES), [])
    await reloadAndSelectFirst(page)
    await startReplayFromRanking(page)
    await expect(loaderRoot(page)).toBeVisible({ timeout: 15_000 })
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-entry', 'replay')
    await advanceToAssembled(page)
    await shoot(page, 'loader-replay-waiting')
    await expectWatchUiHidden(page)

    await advanceToRelease(page)
    await waitForGameplayPlaying(page)
    await expectWatchUiShown(page)
    expect(errors).toEqual([])
  })
})

const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 1024, height: 768 },
  { width: 1920, height: 1080 },
] as const

test('判据 3–4：回放界面的几何（三个视口）——横幅顶 = 96·u；按键计数器与进度条照官方；展开的进度条不碰按键计数器', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await enableKeyCounter(page)
  await importWatchFixture(page, FIXTURE(474103, '47u geometry'))
  await seedWatchReplay(page, pressFrames('osu', TIMES), [])
  await reloadAndSelectFirst(page)
  await startReplayFromRanking(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await page.keyboard.press('Space')
  await expect(page.getByTestId('key-counter'), '按键计数器已打开').toBeVisible()

  const readings: string[] = []
  for (const vp of VIEWPORTS) {
    const u = unitOf(vp)
    const tag = `${vp.width}x${vp.height}（u = ${u.toFixed(4)}）`
    await page.setViewportSize(vp)
    await page.mouse.move(8, vp.height - 8)
    await expect(page.getByTestId('watch-controls')).toHaveAttribute('data-expanded', 'false')
    await page.waitForTimeout(900)
    const hud = await box(page, 'hud-root')
    // 227：窗口缩小之后 HUD 仍铺满窗口（挂起的选歌页冻住的宽高曾把游玩屏撑得比窗口宽，右缘的面板落到窗口之外）。
    expect(hud.width, `${tag} HUD 宽 = 窗口宽`).toBeCloseTo(vp.width, 0)
    expect(hud.height, `${tag} HUD 高 = 窗口高`).toBeCloseTo(vp.height, 0)

    // 判据 3（不改，只看没被动过）：横幅顶 = 96·u，占满整宽。
    const banner = await box(page, 'watch-banner')
    expect(banner.y - hud.y, `${tag} 横幅顶 96·u`).toBeCloseTo(96 * u, 0)
    expect(banner.width, `${tag} 横幅占满整宽`).toBeCloseTo(hud.width, 0)

    await shoot(page, `geometry-${vp.width}x${vp.height}-1-collapsed`)

    // 判据 4：位置照官方。
    const kc = await box(page, 'key-counter')
    const progress = await box(page, 'hud-song-progress')
    expect(hud.y + hud.height - (kc.y + kc.height), `${tag} 按键计数器底边在 HUD 底边之上 66·u`).toBeCloseTo(66 * u, 0)
    expect(hud.x + hud.width - (kc.x + kc.width), `${tag} 按键计数器右边距 36·u（误差条宽 26 + 10）`).toBeCloseTo(36 * u, 0)
    expect(hud.y + hud.height - (progress.y + progress.height), `${tag} 歌曲进度条在底边之上 10·u`).toBeCloseTo(10 * u, 0)
    expect(progress.width, `${tag} 歌曲进度条宽 = 0.9 × HUD 宽`).toBeCloseTo(hud.width * 0.9, 0)
    expect(progress.x + progress.width / 2, `${tag} 歌曲进度条水平居中`).toBeCloseTo(hud.x + hud.width / 2, 0)

    // 展开态（指针移到右缘）。
    await page.mouse.move(vp.width - 4, vp.height / 2)
    await expect(page.getByTestId('watch-controls')).toHaveAttribute('data-expanded', 'true')
    // 面板的宽度（270 + 20 官方单位）是 50a 的事，这里只等展开动画（500 ms）走完：宽度连续两次读数相同。
    let lastWidth = -1
    await expect
      .poll(async () => {
        const w = (await box(page, 'watch-controls')).width
        const stable = Math.abs(w - lastWidth) < 0.1 && w > 200
        lastWidth = w
        return stable
      }, { timeout: 5000 })
      .toBe(true)
    await shoot(page, `geometry-${vp.width}x${vp.height}-2-panel`)

    // 判据 4：把指针放到进度条上，展开到最高（35·u，200 ms 缓动之后）。
    await page.mouse.move(vp.width / 2, hud.y + hud.height - 10 * u - 2)
    await expect.poll(async () => (await box(page, 'watch-progress')).height, { timeout: 5000 }).toBeCloseTo(35 * u, 0)
    const bar = await box(page, 'watch-progress')
    const block = await box(page, 'hud-song-progress')
    const kcNow = await box(page, 'key-counter')
    expect(overlapArea(bar, kcNow), `${tag} 展开到最高的进度条不与按键计数器相交`).toBe(0)
    const blockOverlap = overlapArea(block, kcNow)
    const reading = `${tag}：进度条展开后顶 ${((hud.y + hud.height - bar.y) / u).toFixed(1)}u，整块（含时间行）顶 ${((hud.y + hud.height - block.y) / u).toFixed(1)}u，按键计数器 ${((hud.y + hud.height - (kcNow.y + kcNow.height)) / u).toFixed(1)}u–${((hud.y + hud.height - kcNow.y) / u).toFixed(1)}u、宽 ${(kcNow.width / u).toFixed(1)}u，整块与按键计数器相交面积 ${blockOverlap.toFixed(1)} px²`
    readings.push(reading)
    test.info().annotations.push({ type: 'reading', description: reading })
    mkdirSync(SHOT_DIR, { recursive: true })
    appendFileSync(`${SHOT_DIR}/${PHASE}-readings.txt`, `${reading}\n`)
    // 整块（含上面的时间行）只记读数不断言：官方的整块展开后高度 = 35（条）+ 10 + 时间行高 ≥ 63，加上离底的 10，顶在 73 以上，本来就高过按键计数器的底边 66
    // （`ArgonSongProgress.cs:128` 的 `content.Height = bar.Height + bar_height + info.Height`，`ArgonSkin.cs:228-242` 的 `song_progress_offset_height = 36 + padding`），
    // 展开时时间行的右端与按键计数器的底沿会碰到几个单位：这是官方的算术，不是本仓多出来的。判据 4 说的「进度条」是条本身（`watch-progress`），上面已断言。
    await shoot(page, `geometry-${vp.width}x${vp.height}-3-progress-hover`)
  }
  expect(readings.length, '三个视口都量到了').toBe(VIEWPORTS.length)
  expect(errors).toEqual([])
})
