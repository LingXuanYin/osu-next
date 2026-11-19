// 257：暂停时设置抽屉与工具栏快捷键可用（官方暂停时 OverlayActivationMode 为 UserTriggered）。
// 官方：`osu.Game/Screens/Play/Player.cs:547-559`（`updateGameplayState`）——只有 `playingState == Playing` 才是 `Disabled`，暂停 / 休息 / 失败 / 通过 / 看回放都是 `UserTriggered`；
// `OsuGame.cs:1299-1302`：模式一变成非 All 就 `CloseAllOverlays()`（含收起工具栏）；`Toolbar.cs:303`：只有 `Disabled` 才不处理 ToggleToolbar；
// `OsuFocusedOverlayContainer.cs:109-111`：Back 收浮层；浮层挡住它下面的非位置输入（`:26`），所以抽屉开着时暂停菜单拿不到 Esc。
// 合同：`.scratch/rebuild/issues/257-paused-overlay-activation.md` 的 Agent Brief。
//
// 运行：node tools/local/e2e.mjs c-pauseov 42660 --gpu tests/257-paused-overlay-activation.spec.ts

import { mkdirSync, writeFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { importMap25e, mapOsz25e } from './helpers/input25e'
import { closeSettings, openSettings } from './helpers/skin39c-manage'
import { fitCurve, startSampler, stopSampler, values } from './helpers/motion118'
import { expectToolbarHidden } from './helpers/toolbarHidden'

test.setTimeout(180_000)

const ART_DIR = process.env.OW_ARTIFACT_DIR ?? '.tmp/c-pauseov-art'
function artifact(name: string, data: unknown): void {
  mkdirSync(ART_DIR, { recursive: true })
  writeFileSync(`${ART_DIR}/${name}`, JSON.stringify(data, null, 1))
}

const COUNTER = '[data-testid="key-counter"]'
const DRAWER = '[data-testid="settings-screen"]'
const FADE_MS = 100
const linear = (t: number): number => t

/** 进入一局：计数器按 `counterOn` 预先设好，开局后等到本地游玩状态真的是 playing（不是开场的 break）。 */
async function startPlay(page: Page, setId: number, counterOn: boolean): Promise<void> {
  await gotoSongSelect(page)
  if (counterOn) {
    await openSettings(page)
    await page.getByTestId('settings-key-counter-toggle').check()
    await closeSettings(page)
  }
  await importMap25e(page, mapOsz25e({ mode: 0, setId, objects: [2000, 3000, 4000, 5000].map((t) => `256,192,${t},1,0,0:0:0:0:`), audioMs: 20_000 }))
  await page.getByTestId('start-difficulty').first().click()
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
}

async function pauseNow(page: Page): Promise<void> {
  await page.waitForTimeout(500) // 让判定时钟先跑一小段，避开「刚起播」那一帧
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await expect(page.locator('[data-play-state="paused"]')).toHaveCount(1)
}

async function drawerOpenAndSettled(page: Page): Promise<void> {
  await expect(page.locator(DRAWER)).toBeVisible()
  await expect(page.locator('.settings-overlay'), '抽屉滑入停稳').toHaveCSS('transform', 'none')
}

test('257：暂停中 Ctrl+O 打开设置抽屉，Ctrl+T 唤出工具栏', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startPlay(page, 825701, false)
  await pauseNow(page)

  // 游玩判定中工具栏收着；暂停并不自动把它放出来（官方：`Toolbar` 只在进屏时 `Show()`，暂停只是不再拦）。
  await expectToolbarHidden(page)

  await page.keyboard.press('Control+o')
  await drawerOpenAndSettled(page)
  await expect(page.getByTestId('pause-menu'), '抽屉开着时暂停菜单仍在').toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator(DRAWER)).toBeHidden()

  await page.keyboard.press('Control+t')
  await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
  await page.keyboard.press('Control+t')
  await expectToolbarHidden(page)

  expect(errors).toEqual([])
})

test('257：暂停中改按键计数器开关，计数器照 255 的 100 ms 线性淡出', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startPlay(page, 825702, true)
  await expect(page.locator(COUNTER), '开局时计数器在场').toBeVisible()
  await pauseNow(page)

  await page.keyboard.press('Control+o')
  await drawerOpenAndSettled(page)
  const toggle = page.getByTestId('settings-key-counter-toggle')
  await toggle.scrollIntoViewIfNeeded()
  await expect(toggle).toBeChecked()

  await startSampler(page, { kc: COUNTER }, { afterFrame: true })
  await page.waitForTimeout(150)
  await toggle.uncheck()
  await page.waitForTimeout(500)
  const res = await stopSampler(page)
  const series = res.series.kc ?? []

  // 起点：不透明度第一次离开 1 的前一帧。
  const lastFull = (() => {
    let idx = -1
    for (let i = 0; i < series.length; i++) {
      if (series[i]!.present && series[i]!.opacity >= 0.99) idx = i
      else if (idx >= 0) break
    }
    return idx
  })()
  expect(lastFull, '关掉前计数器应满不透明').toBeGreaterThanOrEqual(0)
  const after = series.slice(lastFull + 1)
  const vals = values(after.filter((s) => s.present), (s) => s.opacity)
  expect(vals.length, '淡出期间计数器应在 DOM 里').toBeGreaterThanOrEqual(3)
  expect(vals.filter((p) => p.v > 0.05 && p.v < 0.95).length, `淡出应有中间值：${JSON.stringify(vals.slice(0, 8))}`).toBeGreaterThanOrEqual(2)
  const startAt = series[lastFull]!.t
  const fit = fitCurve(vals, { startAt, durationMs: FADE_MS, from: 1, to: 0, easing: linear })
  expect(fit.maxError, `对官方线性 100 ms 淡出的最大误差：${JSON.stringify(fit)}`).toBeLessThanOrEqual(0.12)
  artifact('257-paused-fade-out.json', { startAt, fit, vals })

  expect(errors).toEqual([])
})

test('257：抽屉与暂停菜单同时开着，Esc 先关抽屉，第二下才轮到暂停菜单', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startPlay(page, 825703, false)
  await pauseNow(page)

  await page.keyboard.press('Control+o')
  await drawerOpenAndSettled(page)

  await page.keyboard.press('Escape')
  await expect(page.locator(DRAWER)).toBeHidden()
  await page.waitForTimeout(300)
  await expect(page.getByTestId('pause-menu'), '第一下 Esc 只关抽屉，暂停菜单还在').toBeVisible()
  await expect(page.locator('[data-play-state="paused"]')).toHaveCount(1)

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu'), '第二下 Esc 才继续').toBeHidden()
  await expect(page.locator('[data-play-state="paused"]')).toHaveCount(0)

  expect(errors).toEqual([])
})

test('257：判定中（playing）照旧挡：Ctrl+O 打不开抽屉，Ctrl+T 不动工具栏', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startPlay(page, 825704, false)
  await expect(page.locator('[data-playing-state="playing"]')).toHaveCount(1, { timeout: 10_000 })

  await page.keyboard.press('Control+o')
  await page.keyboard.press('Control+t')
  await page.waitForTimeout(600)
  await expect(page.locator(DRAWER)).toBeHidden()
  await expectToolbarHidden(page)
  await expect(page.locator('[data-playing-state="playing"]')).toHaveCount(1)

  expect(errors).toEqual([])
})
