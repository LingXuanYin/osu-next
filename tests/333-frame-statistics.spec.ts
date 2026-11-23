// 333 号票：Ctrl+F11 帧统计叠层——端到端（真实入口：选歌页 → 游玩）。功能面（三态循环、游玩中可用、关闭后不记帧）；
// 计时面（注入的忙等的归段、超周期柱与掉帧柱、叠层自身成本）在 `333-frame-statistics-timing.spec.ts`，那份只投远端 GPU。

import { test, expect } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { frameStatsSnapshot, startDemoForFrameStats } from './helpers/frameStats333'
import { waitForNextRenderFrame } from './helpers/gameplayReady'
import { installTrackTimeCapture } from './helpers/trackTime'

test('Ctrl+F11 三态循环 off → Minimal → Full → off：选歌页里可用，启动时默认关闭', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await expect(page.getByTestId('frame-statistics')).toHaveCount(0)

  await page.keyboard.press('Control+F11')
  await expect(page.getByTestId('frame-statistics')).toHaveAttribute('data-mode', 'minimal')
  await expect(page.getByTestId('frame-statistics-text')).toBeHidden()

  await page.keyboard.press('Control+F11')
  await expect(page.getByTestId('frame-statistics')).toHaveAttribute('data-mode', 'full')
  await expect(page.getByTestId('frame-statistics-text')).toBeVisible()

  await page.keyboard.press('Control+F11')
  await expect(page.getByTestId('frame-statistics')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('游玩中也能开：帧循环开始写进记录器；关掉之后记录停止（计数不再增长）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await startDemoForFrameStats(page)

  await page.keyboard.press('Control+F11')
  await page.keyboard.press('Control+F11')
  await expect(page.getByTestId('frame-statistics')).toHaveAttribute('data-mode', 'full')
  await expect.poll(async () => (await frameStatsSnapshot(page)).written, { timeout: 10_000 }).toBeGreaterThan(30)

  const snap = await frameStatsSnapshot(page, 8)
  expect(snap.enabled).toBe(true)
  expect(snap.frames.length).toBeGreaterThan(0)
  for (const f of snap.frames) {
    expect(f.totalMs).toBeGreaterThanOrEqual(0)
    for (const part of [f.judgementMs, f.pixiMs, f.restMs, f.hudMs]) expect(part).toBeGreaterThanOrEqual(0)
  }
  expect(snap.gcAvailable, 'Chromium 应能读到堆读数（performance.memory）').toBe(true)

  await page.keyboard.press('Control+F11') // Full → off
  await expect(page.getByTestId('frame-statistics')).toHaveCount(0)
  const off = await frameStatsSnapshot(page)
  expect(off.enabled).toBe(false)
  const frozen = off.written
  for (let i = 0; i < 10; i++) await waitForNextRenderFrame(page)
  expect((await frameStatsSnapshot(page)).written, '关闭后游玩仍在跑，但不再记帧').toBe(frozen)
  expect(errors).toEqual([])
})
