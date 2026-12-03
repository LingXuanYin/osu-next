// 10b-2a：存储失败的端到端用例（只写、只过类型检查；浏览器那一段 10b-2b 放行后再跑，本段不开浏览器）。
//
// 票面验收 3：每一类一条，从真实入口触发，读屏幕上的卡片文案，逐字等于票面裁定 4 的那一句；
// 同一时刻同一类只有一张卡（`toHaveText([...])` 是按顺序、逐字、整列表比对，所以同时断言了「只有这一张」）。
// 注入方式与出处见 `helpers/storageFault10b.ts`；不改产品代码、不填磁盘。
//
// 每条用例下面的「拔线：」行写的是这条用例应该在哪一根拔线下变红（票面 2b 要逐条跑，这里只写清楚预期）：
//   M1 分类器退化成同一句（所有存储类用例红，含 E-K1）
//   M2 边界不上报（所有存储类用例红，含 E-K1）
//   M3 已删：去掉 indexedDB 预检是等价变异，不再有这一根（见 kvStore.ts 的 markOpenPhase）
//   M4 去掉导入分流（E-Q1）
//   M10 ignoreReportedStorageFailure 什么都吞（只在单测上红：kvStoreBoundary.test.mts 里「没经过边界」「非对象」「cause 包装」几条；E2E 里的错都已上报，看不出来）
//   M11 guarded 不记「已上报」（去掉 storageFailure.ts 的 reportStorageFailure 里的 markStorageErrorReported；E-D1、E-H1、E-H2 在 pageErrors 上红；同一份登记也供导入分流，E-Q1、E-Q3 同时红：卡片列表为空，未查明原因）

import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { demoOszPayload } from './helpers/demoOsz'
import { gotoSongSelect } from './helpers/navigation'
import { addStorageFault, armStorageFault } from './helpers/storageFault10b'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'

// 四句文案，逐字照抄票面裁定 4（`10b-indexeddb-failure-classification.md` 第一阶段审查 · 裁定 4）。
const COPY = {
  quota: '存储空间不足，数据没有保存下来——在选歌页选中一份不用的谱面集，打开底部「选项」点「删除整份谱面集」，然后再试。',
  readwrite: '读写本地数据时出错，刚才的数据可能没有保存或读出来——刷新页面后再试。',
  unavailable: '浏览器不让本站使用本地存储，谱面、成绩和设置都存不下来——在浏览器设置里允许本站保存数据，然后刷新页面。',
  unknown: '本地存储出了未能归类的错误，刚才的数据可能没有保存——刷新页面后再试。',
} as const

const DEMO_OSU = demoOszPayload('osu')

/** 屏幕上所有错误卡片的正文（`NotificationTray.svelte` 里 `notification-item` 下的 `p.message`）。 */
function errorMessages(page: Page) {
  return page.locator('[data-testid="notification-item"][data-kind="error"] p.message')
}

test.describe('10b 存储失败分类与提示', () => {
  test('E-Q1 导入谱面遇到配额耗尽：只出配额那一张卡，不出「不是合法的 .osz」', async ({ page }) => {
    // 拔线：M1（分类器退化成同一句）→ 红；M2（边界不上报）→ 红；M4（去掉导入分流）→ 红（会多出「不是合法的 .osz」那一张）。
    await addStorageFault(page, { kind: 'put', error: 'QuotaExceededError', db: 'osu-web-library', store: 'beatmapsets' })
    await gotoSongSelect(page)
    await armStorageFault(page)

    await page.getByTestId('osz-file-input').setInputFiles(DEMO_OSU)

    await expect(errorMessages(page)).toHaveText([COPY.quota], { timeout: 15000 })
    await expect(page.getByTestId('import-error')).toHaveCount(0)
  })

  test('E-R2 设置写回失败（读写失败）：读写卡片（防抖之后出现）', async ({ page }) => {
    // 拔线：M1 → 红；M2 → 红。
    await addStorageFault(page, { kind: 'put', error: 'UnknownError', db: 'settings', store: 'kv' })
    await gotoSongSelect(page)
    await armStorageFault(page)

    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.getByTestId('settings-fps-toggle').click()

    await expect(errorMessages(page)).toHaveText([COPY.readwrite], { timeout: 15000 })
  })
})

// -------------------- merged from tests/335-stale-bundle-refresh.spec.ts --------------------
test.describe('335-stale-bundle-refresh', () => {
  // 335：分包加载失败后整页开不了局，要提示刷新。
  //
  // 首次 goto 之前拦住 Pixi 环境分包 `browserAll-*.js`，开局必然失败（`PixiApp.ts` 的 `app.init` 动态 import 它）。期望：
  //   · 出现刷新提示（确认框：标题「游戏已更新」、正文「刷新页面后继续」、刷新钮），不再是「谱面加载失败」；
  //   · 不自动刷新：提示出现之后页面状态保持（标记还在），直到玩家点按钮；
  //   · 解除拦截、点刷新之后页面重新加载，之后能正常开局。

  const BROWSER_ALL = '**/assets/browserAll-*.js'
  const OPEN_DIALOG = '[data-testid="confirm-dialog"][data-open="true"]'
  const MARKER = '__owNoAutoReload335'

  async function startOsuDifficulty(page: Page, mods: readonly string[] = []): Promise<void> {
    await page.getByTestId('osz-file-input').setInputFiles(demoOszPayload('osu'))
    if (mods.length > 0) {
      await openSongSelectMods(page)
      for (const mod of mods) await page.getByTestId(`mod-chip-${mod.toLowerCase()}`).click()
      await closeSongSelectMods(page)
    }
    await page.getByTestId('start-difficulty').first().click()
  }

  test.describe('335：分包加载失败后提示刷新', () => {
    test('分包加载失败：提示刷新，不自动刷新，点刷新后能正常开局', async ({ page }, testInfo) => {
      // 记录一条事实：Vite 的 `vite:preloadError` 在这条失败上是否也会派发（只记录，不作断言；识别靠的是错误文字本身）。
      await page.addInitScript(() => {
        window.addEventListener('vite:preloadError', () => {
          ;(window as unknown as Record<string, unknown>).__owPreloadErrorSeen = true
        })
      })
      await page.route(BROWSER_ALL, (route) => route.abort())
      await gotoSongSelect(page)
      await startOsuDifficulty(page)

      const dialog = page.locator(OPEN_DIALOG)
      await expect(dialog).toBeVisible({ timeout: 20_000 })
      await expect(dialog).toContainText('游戏已更新')
      await expect(dialog).toContainText('刷新页面后继续')
      await expect(page.locator('[data-testid="notification-item"]')).not.toContainText('谱面加载失败')
      const preloadSeen = await page.evaluate(() => (window as unknown as Record<string, unknown>).__owPreloadErrorSeen === true)
      testInfo.annotations.push({ type: 'vite:preloadError', description: preloadSeen ? '派发了' : '没有派发' })

      // 不自动刷新：标记留在页面上，提示也一直在。
      await page.evaluate((key) => {
        ;(window as unknown as Record<string, unknown>)[key] = true
      }, MARKER)
      await page.waitForTimeout(3000)
      expect(await page.evaluate((key) => (window as unknown as Record<string, unknown>)[key] === true, MARKER)).toBe(true)
      await expect(dialog).toBeVisible()

      // 解除拦截，点刷新：页面重新加载，之后能正常开局。
      await page.unroute(BROWSER_ALL)
      const reloaded = page.waitForEvent('load')
      await dialog.getByTestId('confirm-dialog-confirm').click()
      await reloaded
      expect(await page.evaluate((key) => (window as unknown as Record<string, unknown>)[key] ?? null, MARKER)).toBeNull()

      await gotoSongSelect(page)
      await startOsuDifficulty(page)
      await waitForGameplayPlaying(page)
    })
  })
})
