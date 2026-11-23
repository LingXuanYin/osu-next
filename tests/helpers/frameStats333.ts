// 333：帧统计叠层（Ctrl+F11）端到端共用件。开局走真实入口（选歌页导入 demo 谱 → 点开始 → 等游玩），
// 快照读测试钩子 `window.__owFrameStats`（只读，见 `src/perf/frameStatisticsStore.ts`）。

import { expect, type Page } from '@playwright/test'
import type { FrameStatisticsSnapshot } from '../../src/perf/frameStatisticsStore.ts'
import { demoOszPayload } from './demoOsz'
import { waitForGameplayPlaying } from './gameplayReady'
import { parkPointerOffLoaderColumn } from './loaderPointer'

export async function startDemoForFrameStats(page: Page): Promise<void> {
  await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload('osu'))
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
}

export async function frameStatsSnapshot(page: Page, frames = 0): Promise<FrameStatisticsSnapshot> {
  return page.evaluate((n) => {
    const hook = (window as unknown as { __owFrameStats?: (opts: { frames: number }) => unknown }).__owFrameStats
    if (!hook) throw new Error('__owFrameStats 钩子不在')
    return hook({ frames: n })
  }, frames) as Promise<FrameStatisticsSnapshot>
}
