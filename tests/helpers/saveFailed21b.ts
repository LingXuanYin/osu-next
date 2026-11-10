import { expect, type Page } from '@playwright/test'
import { createOsuPlayfieldTransform } from '../../src/engine/PlayfieldTransform.ts'

// 21b-2：失败的一局怎么到结算页（F）。21b-1 之后失败的一局停在失败层、不进结算页；官方到 F 的结算页的路径是
// 「保存 → 观看保存下来的失败成绩 → 回放到失败时刻出现失败指示器 → 前往结算」（`ReplayPlayer.cs:132-141`、`ReplayFailIndicator.cs`）。
// 46a、46e 里原来走「失败 → 结算页」的用例改走这条路，用这里的两个函数。

/**
 * 在空处点一下（离 osu! 圆心很远的 (50,50) 一带，不判定任何圆）：录下 down / up 两帧。
 * 没有帧的回放永不失败（`src/replay/failGate.ts`，官方 `ReplayPlayer.cs:66`）：一个输入都没有的失败局，保存下来再看是看不到失败的。
 * 前置：osu! 模式的游玩屏已经开始（`waitForGameplayPlaying` 之后）。
 */
export async function clickEmptySpotOnce(page: Page): Promise<void> {
  const box = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const at = createOsuPlayfieldTransform(box.width, box.height).toCanvas(50, 50)
  await page.mouse.click(box.left + at.x, box.top + at.y)
}

/** 等回放走到失败时刻：指示器出现；点「前往结算」，等结算页。前置：已经在看这一局的回放。 */
export async function watchToFailureAndGoToResults(page: Page): Promise<void> {
  await expect(page.getByTestId('replay-fail-indicator')).toBeVisible({ timeout: 40_000 })
  await page.getByTestId('replay-fail-goto-results').click()
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 20_000 })
}

/**
 * 结算页的评级字母要等圆环动画（JS 按时间推进，不是 CSS 动画）走到它才露出：字母外层 `.letter` 透明度到 1、`.letter-text` 的缩放回到 1。
 * 没等就截图或量色，看到的是空圆环、量到的是背景色（46e 的 F 取证图曾经就是这样，字母还没出来）。
 */
export async function waitForRankLetterRevealed(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.getByTestId('results-rank').evaluate((el) => {
          const letter = el.closest('.letter') as HTMLElement
          const text = el.closest('.letter-text') as HTMLElement
          const transform = getComputedStyle(text).transform
          return `${getComputedStyle(letter).opacity},${transform === 'none' || transform === 'matrix(1, 0, 0, 1, 0, 0)'}`
        }),
      { timeout: 30_000, message: '评级字母没有露出（透明度到 1、缩放回到 1）' },
    )
    .toBe('1,true')
  await page.waitForTimeout(600) // 露出时的闪光（`.flash`、`.super-flash`）走完
}

/**
 * 前置：失败层已经露出，这一局录下了至少一帧（先 `clickEmptySpotOnce`）。
 * 点保存、等到已保存、点观看回放、等回放到失败时刻、前往结算，返回时结算页可见。
 * `beforeWatch`：点观看之前要做的事——观看是新的一局，装了音轨时间捕获（`installTrackTimeCapture`）的用例要在这里重置它（跨局边界，见 `trackTime.ts` K1）。
 */
export async function saveFailureWatchAndGoToResults(page: Page, beforeWatch?: () => Promise<void>): Promise<void> {
  const button = page.getByTestId('fail-save-button')
  await button.click()
  await expect(button).toHaveAttribute('data-state', 'saved')
  await beforeWatch?.()
  await button.click()
  await expect(page.getByTestId('watch-banner')).toBeVisible({ timeout: 30_000 })
  await watchToFailureAndGoToResults(page)
}
