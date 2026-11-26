// 122：视觉验证用的元件级截图（deviceScaleFactor 2），不下结论、不断言观感；PNG 写进 `OW_ARTIFACT_DIR/shots/<阶段>-<名字>.png`，由人（或有读图能力的模型）去看。
// 阶段名取环境变量 `OW_SHOT_PHASE`（`before` / `after1` …）；同一份 spec 在旧代码与新代码上各跑一遍，文件名一一对应。
// 不依赖新钩子（旧代码上也要能跑）：时间只读 `__owGameplayTrackTimeMs`，血条读 DOM。

import { mkdirSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { openWatch, evenTimes, pressFrames, type WatchFixture } from './helpers/watch27'

test.setTimeout(240_000)
test.use({ deviceScaleFactor: 2 })

const PHASE = process.env.OW_SHOT_PHASE ?? 'run'
const DIR = `${process.env.OW_ARTIFACT_DIR ?? '.tmp/c-ux-hud-art'}/shots`
mkdirSync(DIR, { recursive: true })
const out = (name: string): string => `${DIR}/${PHASE}-${name}.png`

const fixture = (mode: WatchFixture['mode'], setId: number, label: string, times: readonly number[]): WatchFixture => ({ mode, setId, label, objectTimes: times, audioMs: 16000 })
const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 1024, height: 768 },
  { width: 1920, height: 1080 },
] as const

const track = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { __owGameplayTrackTimeMs: () => number }).__owGameplayTrackTimeMs())

/** 等谱面时钟走到 `ms` 之后立刻暂停（Space 切回放暂停），暂停之后画面冻在那一帧。 */
async function pauseAfter(page: Page, ms: number): Promise<void> {
  await page.waitForFunction((t) => (window as unknown as { __owGameplayTrackTimeMs: () => number }).__owGameplayTrackTimeMs() >= t, ms, { polling: 'raf', timeout: 60_000 })
  await page.keyboard.press('Space')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'replayPaused')
}

async function clipAround(page: Page, box: { x: number; y: number; width: number; height: number }, pad: number, path: string): Promise<void> {
  await page.screenshot({ path, clip: { x: Math.max(box.x - pad, 0), y: Math.max(box.y - pad, 0), width: box.width + 2 * pad, height: box.height + 2 * pad } })
}

test('截图：按键计数器（回放，默认设置）（osu / mania），三个视口', async ({ page }) => {
  const times = evenTimes(1500, 300, 30)
  await openWatch(page, fixture('mania', 812301, '122 shots mania', times), pressFrames('mania', times))
  await pauseAfter(page, 3500)
  for (const vp of VIEWPORTS) {
    await page.setViewportSize(vp)
    await page.waitForTimeout(500)
    const stage = await page.getByTestId('playfield-stage').boundingBox()
    expect(stage).toBeTruthy()
    const kc = await page.getByTestId('key-counter').count()
    if (kc > 0) await clipAround(page, (await page.getByTestId('key-counter').boundingBox())!, 16, out(`keycounter-mania-${vp.width}x${vp.height}`))
  }
})

test('截图：taiko 判定字（Great 与 Miss），暂停在判定后 60 / 250 / 500 ms；三个视口', async ({ page }) => {
  const times = evenTimes(2000, 1500, 6)
  // 偶数序号命中，奇数序号漏判：第 0 个 Great @2000，第 1 个 Miss @3500（Miss 的判定时刻 = 物件时刻 + 命中窗，约 +80 ms）。
  await openWatch(page, fixture('taiko', 812302, '122 shots taiko', times), pressFrames('taiko', times.filter((_, i) => i % 2 === 0)))
  for (const after of [60, 250, 500]) {
    await pauseAfter(page, 2000 + after)
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp)
      await page.waitForTimeout(400)
      const stage = await page.getByTestId('playfield-stage').boundingBox()
      expect(stage).toBeTruthy()
      // 判定线在画布 x = 240 / 1280 的比例位置附近（官方 hitTarget 在输入鼓右侧），取左 40% 的上半部分
      await page.screenshot({ path: out(`taiko-great-${after}ms-${vp.width}x${vp.height}`), clip: { x: stage!.x, y: stage!.y, width: stage!.width * 0.45, height: stage!.height * 0.6 } })
    }
    await page.keyboard.press('Space')
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing')
    await page.setViewportSize(VIEWPORTS[0])
  }
})

test('截图：taiko Miss 判定字（判定后约 60 / 250 / 500 ms）', async ({ page }) => {
  const times = evenTimes(2000, 1500, 6)
  await openWatch(page, fixture('taiko', 812303, '122 shots taiko miss', times), [])
  // 全部漏判：第一个 Miss 在 2000 + 命中窗（OD5 的 Ok 窗 ±80 → 判在约 2080 ms 之后）
  for (const after of [2160, 2330, 2580]) {
    await pauseAfter(page, after)
    const stage = await page.getByTestId('playfield-stage').boundingBox()
    await page.screenshot({ path: out(`taiko-miss-${after}ms`), clip: { x: stage!.x, y: stage!.y, width: stage!.width * 0.45, height: stage!.height * 0.6 } })
    await page.keyboard.press('Space')
    await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing')
  }
})

test('截图：血条开局充满（挂载后约 0.6 / 1.5 / 2.6 / 3.8 s）、命中闪光、失误损伤段', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __healthT0?: number }
    const tick = (now: number): void => {
      if (w.__healthT0 === undefined && document.querySelector('[data-testid="hud-health"]')) w.__healthT0 = now
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  const times = evenTimes(6000, 400, 8)
  // 前 3 个命中，之后漏判：6000 起是第一个物件，开局动画 3 s 内血量不变。
  await openWatch(page, fixture('osu', 812304, '122 shots health', times), pressFrames('osu', times.slice(0, 3)))
  const healthAt = async (ms: number): Promise<void> => {
    await page.waitForFunction((t) => {
      const w = window as unknown as { __healthT0?: number }
      return w.__healthT0 !== undefined && performance.now() - w.__healthT0 >= t
    }, ms, { polling: 'raf', timeout: 60_000 })
  }
  const healthBox = async (): Promise<{ x: number; y: number; width: number; height: number }> => (await page.getByTestId('hud-health').boundingBox())!
  for (const ms of [600, 1500, 2600, 3800]) {
    await healthAt(ms)
    await clipAround(page, await healthBox(), 36, out(`health-fill-${ms}ms`))
  }
  // 失误：第 4 个物件（6000 + 3 × 400 = 7200）漏判，命中窗之后 missing 为真；连拍几张
  await page.waitForFunction(() => document.querySelector('[data-testid="hud-health"]')?.getAttribute('data-missing') === 'true', undefined, { polling: 'raf', timeout: 60_000 })
  for (const tag of ['miss-0', 'miss-1', 'miss-2']) {
    await clipAround(page, await healthBox(), 36, out(`health-${tag}`))
    await page.waitForTimeout(120)
  }
  expect(await track(page)).toBeGreaterThan(0)
})
