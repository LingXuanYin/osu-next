// 327：快进追帧的 e2e 共用入口。真实入口：选歌页导入一张合成谱、勾 AT（Autoplay）mod、开始，等到 playing；再暂停，
// 之后的前跳与回放暂停中的前跳一样走 `FrameStabilityContainer` 式的追帧（`gameplaySeek.ts` 的 `catchUp`）。
import { expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './navigation'
import { waitForGameplayPlaying } from './gameplayReady'
import { closeSongSelectMods, openSongSelectMods } from './songSelect43d'
import { importWatchFixture, playState, readScore, type WatchFixture } from './watch27'

/** 导入谱面，勾 AT（`mod-chip-at`，`SongSelect.svelte` 按 mod 的 acronym 生成），开始，等到 playing。 */
export async function startAutoplay(page: Page, f: WatchFixture): Promise<void> {
  await gotoSongSelect(page)
  await importWatchFixture(page, f)
  await openSongSelectMods(page)
  const chip = page.getByTestId('mod-chip-at')
  if (!(await chip.getAttribute('class'))?.includes('active')) await chip.click()
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 30_000 })
  await waitForGameplayPlaying(page)
}

/** 暂停，并确认此刻还没有判定：两段比较的平均箭头要从同一个起点算。 */
export async function pauseBeforeFirstJudgement(page: Page): Promise<void> {
  await page.keyboard.press('Space')
  await expect.poll(() => playState(page), { timeout: 10_000 }).toBe('replayPaused')
  const score = await readScore(page)
  expect(score.judgedCount, '暂停时已有判定，两段的平均箭头起点不同').toBe(0)
}

export interface HitMeterReading {
  /** 左侧误差条的平均箭头（`data-y`，4 位小数：DOM 里的精度）。 */
  readonly avgY: string | null
  /** 左侧误差条的线（不含快淡中的线）：`data-result` 与 `data-y`，按 DOM 顺序（即创建顺序）。 */
  readonly lines: readonly (readonly [string, string])[]
}

export async function readHitMeter(page: Page): Promise<HitMeterReading> {
  return page.evaluate(() => {
    const avg = document.querySelector<HTMLElement>('[data-testid="hud-hit-error-left-average"]')
    const lines = [...document.querySelectorAll<HTMLElement>('[data-testid="hud-hit-error-left-lines"] [data-testid="hit-error-line"]:not(.quick)')].map(
      (el) => [el.getAttribute('data-result') ?? '', el.getAttribute('data-y') ?? ''] as const,
    )
    return { avgY: avg?.getAttribute('data-y') ?? null, lines }
  })
}

/** 等 `ms` 毫秒（页内计时，不占 Node 侧）。 */
export function pageWait(page: Page, ms: number): Promise<void> {
  return page.evaluate((t) => new Promise<void>((resolve) => setTimeout(resolve, t)), ms)
}
