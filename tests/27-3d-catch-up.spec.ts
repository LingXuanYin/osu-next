// 27-3d：seek 之后的追帧摊到每帧（E2E）。真实入口同 27-3（选歌页 → 本地成绩 → 观看），真实输入（点进度条、把进度条拖到最右）。
//
// 运行：node tools/local/e2e.mjs 27 42107 --gpu --global-timeout <毫秒> tests/27-3d-catch-up.spec.ts
//
// 谱面是 27-3c 量到「seek 里一次追完 199.9 ms」的那张 taiko 5 分钟高密度谱（`tests/helpers/watch27.ts` 的 `denseTimes`）。
//   1. 回放暂停中把进度条拖到最右（最大前跳）：追帧断成多帧，每帧主线程追帧用时在 10 ms 量级（官方 `max_catchup_milliseconds = 10`，
//      `FrameStabilityContainer.cs:34`；每走一步之后才查预算，所以是 10 ms 加最后一步，这里断言不到 20 ms）。
//   2. 追帧期间进度条两层分开：音轨层比 playfield 层长、在下面（`ArgonSongProgressBar.cs:137-140`）；追上后两层合拢。
//   3. 追上后的成绩与经 `__owRequestSeek` 一次追完的相同（判定逐位相同，血量是逐步累加的浮点数，按 9 位比）。
//   4. 在走的时候点进度条前跳：同样摊成多帧、每帧不到 20 ms。
//
// 拔线由先红后绿满足（`src/screens/gameplaySeek.catchUp.test.mts`、`gameplaySeek.test.mts` 的前跳用例、`watchProgress.test.mts` 的两层用例），
// 本文件写在接线之后，端到端这一层没有接线前的红。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import {
  denseFixture,
  denseFrames,
  denseTimes,
  dragProgressToEnd,
  openWatch,
  playState,
  progressPointFor,
  readScore,
  readWatchProbe,
  requestSeekHook,
  waitCaughtUp,
} from './helpers/watch27'

/** 每帧追帧用时的上限：预算 10 ms 加最后一步的耗时（一步是一次 `ReplayPlayer.advanceTo`，远小于 10 ms）。 */
const PER_FRAME_LIMIT_MS = 20

interface BarSample {
  playfieldMs: number
  trackMs: number
  audioW: number
  fillW: number
  audioOnTop: boolean
}

/** 每个 rAF 记一次两层的宽度与两个时刻，直到音轨跳过 `jumpedPastMs` 且 playfield 追上之后再记 `settleFrames` 帧（等长度的平滑走完）。 */
function sampleBar(page: Page, jumpedPastMs: number, settleFrames: number): Promise<BarSample[]> {
  return page.evaluate(
    ({ jumpedPastMs, settleFrames }) =>
      new Promise<BarSample[]>((resolve) => {
        const out: BarSample[] = []
        let settled = 0
        const frame = (): void => {
          const p = (window as unknown as { __owWatchProbe: () => { trackTimeMs: number; playfieldTimeMs: number } }).__owWatchProbe()
          const audio = document.querySelector<HTMLElement>('[data-testid="watch-progress-audio"]')!
          const fill = document.querySelector<HTMLElement>('[data-testid="watch-progress-fill"]')!
          out.push({
            playfieldMs: p.playfieldTimeMs,
            trackMs: p.trackTimeMs,
            audioW: audio.getBoundingClientRect().width,
            fillW: fill.getBoundingClientRect().width,
            audioOnTop: audio.dataset.onTop === 'true',
          })
          if (p.trackTimeMs > jumpedPastMs && p.playfieldTimeMs === p.trackTimeMs) settled++
          if (settled >= settleFrames || out.length > 5000) resolve(out)
          else requestAnimationFrame(frame)
        }
        requestAnimationFrame(frame)
      }),
    { jumpedPastMs, settleFrames },
  )
}

test('taiko 5 分钟高密度：进度条拖到最右（最大前跳）后追帧摊成多帧、每帧不到 20 ms；追帧中进度条两层分开，追上后合拢；成绩与一次追完相同', async ({ page }) => {
  test.setTimeout(240_000)
  const errors = collectPageErrors(page)
  const ts = denseTimes('taiko')
  await openWatch(page, denseFixture('taiko', 273111, ts), denseFrames('taiko', ts))
  await page.keyboard.press('Space')
  await expect.poll(() => playState(page)).toBe('replayPaused')
  const firstMs = ts[0]!
  const endMs = ts[ts.length - 1]!

  // 1、2：暂停中把进度条拖到最右。采样先挂上，再拖，追帧的每一帧都看得到。
  const since = await page.evaluate(() => performance.now())
  const sampling = sampleBar(page, endMs - 1, 40)
  await dragProgressToEnd(page)
  const samples = await sampling
  const catchUps = (await readWatchProbe(page)).catchUps.filter((c) => c.atMs > since)
  expect(await playState(page)).toBe('replayPaused')

  expect(catchUps.length, '追帧断成了多帧').toBeGreaterThan(1)
  for (const c of catchUps) expect(c.elapsedMs).toBeLessThan(PER_FRAME_LIMIT_MS)
  const elapsed = catchUps.map((c) => c.elapsedMs).sort((a, b) => a - b)

  const apart = samples.filter((s) => s.playfieldMs < s.trackMs && s.audioW - s.fillW > 5)
  expect(apart.length, '追帧中有音轨层明显长于 playfield 层的帧').toBeGreaterThan(0)
  for (const s of apart) expect(s.audioOnTop, 'playfield 落后时音轨层在下面').toBe(false)
  const last = samples[samples.length - 1]!
  expect(last.playfieldMs).toBe(last.trackMs)
  expect(Math.abs(last.audioW - last.fillW), '追上后两层合拢').toBeLessThan(1)
  expect(last.fillW).toBeGreaterThan(0)

  // 3：与一次追完相同。
  const spread = await readScore(page)
  await requestSeekHook(page, 0)
  await requestSeekHook(page, endMs)
  const once = await readScore(page)
  expect({ ...spread, health: 0 }).toEqual({ ...once, health: 0 })
  expect(spread.health).toBeCloseTo(once.health, 9)
  expect(spread.judgedCount).toBeGreaterThan(ts.length / 2)

  // 4：在走的时候点进度条前跳（帧循环的播放分支）。
  await requestSeekHook(page, 0)
  await page.keyboard.press('Space')
  await expect.poll(() => playState(page)).toBe('playing')
  const sincePlaying = await page.evaluate(() => performance.now())
  const at = await progressPointFor(page, 150_000, firstMs, endMs)
  await page.mouse.click(at.x, at.y)
  // 进度条的点击在下一个 rAF 才 seek：先等音轨跳过去，再等追上。
  await expect.poll(async () => (await readWatchProbe(page)).trackTimeMs).toBeGreaterThan(140_000)
  await waitCaughtUp(page, 30_000)
  const playingCatchUps = (await readWatchProbe(page)).catchUps.filter((c) => c.atMs > sincePlaying && c.behindMs > 1000)
  expect(playingCatchUps.length, '在走时的前跳也断成多帧').toBeGreaterThan(1)
  for (const c of playingCatchUps) expect(c.elapsedMs).toBeLessThan(PER_FRAME_LIMIT_MS)

  test.info().annotations.push({
    type: 'reading',
    description:
      `暂停中把进度条拖到最右（0 → ${endMs} ms 的前跳，自暂停处起）：追 ${catchUps.length} 帧，每帧中位 ${elapsed[Math.floor(elapsed.length / 2)]!.toFixed(1)} ms、` +
      `最大 ${elapsed[elapsed.length - 1]!.toFixed(1)} ms；两层分开的采样 ${apart.length} 帧；` +
      `在走时点到 150 s：追 ${playingCatchUps.length} 帧，每帧最大 ${Math.max(...playingCatchUps.map((c) => c.elapsedMs)).toFixed(1)} ms`,
  })
  expect(errors).toEqual([])
})
