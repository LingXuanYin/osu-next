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
