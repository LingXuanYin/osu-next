// 263：DPR 1.5 下滚动选歌页轮播，页面的帧跟得上滚动。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）：轮播的滚动位置、显示哪些面板、面板的弧形横向偏移都在同一帧里算（`Graphics/Carousel/Carousel.cs:954-973` `Update`、
// `:1010-1020` `UpdateAfterChildren`），滚动不会跑在面板前面，也不会把面板的更新挤掉。
//
// 来历（`close-2026-11-14/c-perf2.md` 的 263 一节）：Chromium 在设备像素比 ≥ 1.5 时把可滚动的列表（`.ss-list`）交给合成线程滚（DPR 1 时不交），
// 合成线程按「滚动优先」调度，主线程的帧（面板弧形偏移、虚拟化、logo）跟不上，2 s 滚轮窗口里只出 49–82 帧（DPR 1 时 120 帧），本机合成线程忙时翻倍。
// 把 DPR 1 时的 `--enable-prefer-compositing-to-lcd-text` 打开就在 DPR 1 复现；在 DPR 1.5 关掉它就消失。
//
// 读法：合成重库夹具（六个谱面集、23 个难度，每集一张 1920×1080 的照片感背景，不用真实谱面），DPR 1.5、1280×720。导入后静置，
// 先量 1000 ms 静置窗口的帧数，再把指针移到列表上、每 90 ms 一格滚轮（交替上下，共 6 格），量此后 2000 ms 的帧数。页内 rAF 只记时刻。
// 判据：滚动窗口里每 1000 ms 的帧数 ≥ 静置窗口的 `MIN_RATIO`。远端（与别的槽位同机并跑）改前 0.41–0.74（诊断与先红共十余次），
// 改后 19 次 0.836–1.0（多数 ≥ 0.95，偶有一两处 50–117 ms 的间隔）；0.80 取两簇之间。Playwright 的 trace 关掉。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { SETS, heavyLibrary } from './helpers/heavyLibrary263'

test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, trace: 'off' })
test.setTimeout(150_000)

const MIN_RATIO = 0.8

/** 页内：从现在起记 `ms` 毫秒的 rAF 时刻，返回帧数（只记时刻，不给帧添活）。 */
function countFrames(page: Page, ms: number): Promise<{ frames: number; gaps: number[] }> {
  return page.evaluate(
    (span) =>
      new Promise<{ frames: number; gaps: number[] }>((resolve) => {
        const t0 = performance.now()
        const ts: number[] = []
        const loop = (t: number): void => {
          if (t - t0 > span) {
            const gaps = ts.slice(1).map((x, i) => +(x - ts[i]!).toFixed(1))
            resolve({ frames: ts.length, gaps: gaps.sort((a, b) => b - a).slice(0, 5) })
            return
          }
          ts.push(t)
          requestAnimationFrame(loop)
        }
        requestAnimationFrame(loop)
      }),
    ms,
  )
}

test('DPR 1.5 滚轮滚动轮播：滚动 2 s 里的帧数不少于静置时的 80%（Carousel.cs:954-973、:1010-1020）', { tag: '@gpu' }, async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(heavyLibrary())
  await expect(page.getByTestId('beatmap-set').first()).toBeVisible({ timeout: 120_000 })
  await expect.poll(async () => page.getByTestId('beatmap-set').count(), { timeout: 60_000 }).toBe(SETS.length)
  await page.waitForTimeout(10_000)
  await page.mouse.move(5, 5)
  await page.waitForTimeout(500)

  const idle = await countFrames(page, 1000)
  const scrolling = countFrames(page, 2000)
  await page.mouse.move(960, 360)
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, i % 2 === 0 ? 240 : -240)
    await page.waitForTimeout(90)
  }
  const wheel = await scrolling
  const ratio = wheel.frames / 2 / idle.frames
  test.info().annotations.push({ type: '263:frames', description: JSON.stringify({ idle, wheel, ratio: +ratio.toFixed(3) }) })
  expect(idle.frames, '静置窗口采到了帧').toBeGreaterThan(20)
  expect(ratio, `滚动窗口每秒帧数 / 静置窗口每秒帧数（静置 ${idle.frames} 帧 / 1 s，滚动 ${wheel.frames} 帧 / 2 s，最长间隔 ${JSON.stringify(wheel.gaps)}）`).toBeGreaterThanOrEqual(MIN_RATIO)
  expect(errors).toEqual([])
})
