// 10c 段 2b：悬空 Promise 接上 `.catch(ignoreReportedStorageFailure)` 之后的两处端到端（票面「段 2b」）。
//
// 本段是 10c 的浏览器段（票面见 .scratch/rebuild/issues/10c-floating-promises.md「段 2b」）。
// 注入方式与出处：E-S1 用 10b 的 `addReadFault10b`（Blob.arrayBuffer 对一个文件名拒绝，照 10b E-F1）；
// E-S2 用本票的 `helpers/storageFault10c.ts`（meta 写入提交之后，刷新读库的第一笔 raw 读失败，只一次）。
// 夹具都是仓库自造的合成件：谱面 `buildSetOsz`（10b），皮肤 `buildManageFixtureOsk`（39c）。
//
// 每条用例下面的「拔线：」行写的是这条用例应该在哪一根拔线下变红（变异只在副本上做，见 tools/local/mut-copy.mjs）：
//   M1 去掉 SettingsScreen.svelte 的 handleSkinFileChange 里的 try/catch → E-S1 红：卡片不出，读失败原样抛给
//      `.catch(ignoreReportedStorageFailure)`，它对非存储错误重新抛出，成为 pageerror。
//   M2 把 SongSelect.svelte 的 `onchange={(e) => handleFiles(e).catch(…)}` 改回 `onchange={handleFiles}` → E-S2 红在
//      pageErrors 上：分类器在抛出前已经上报，卡片照出；未处理的拒绝进 pageerror。

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildManageFixtureOsk } from './helpers/skin39c-manage'
import { addReadFault10b, buildSetOsz } from './helpers/storageFault10b'
import { addReadFaultAfterWrite10c, readFaultFiredCount10c } from './helpers/storageFault10c'

// 文案逐字照票面与源码：皮肤读失败照 SettingsScreen.svelte 的 pushError；读写类照 storageFailure.ts 的 STORAGE_FAILURE_COPY.readwrite。
const SKIN_READ_COPY = '皮肤加载失败：无法读取这个文件（选了之后被移走或改动过），请重新选择。'
const READWRITE_COPY = '读写本地数据时出错，刚才的数据可能没有保存或读出来——刷新页面后再试。'

const SKIN_FILE = 'readfail-10c-skin.osk'
const SET_FILE = 'refresh-10c.osz'
const SET_ID = 910302

/** 屏幕上所有错误卡片的正文（`NotificationTray.svelte` 里 `notification-item` 下的 `p.message`）。 */
function errorMessages(page: Page) {
  return page.locator('[data-testid="notification-item"][data-kind="error"] p.message')
}

test.describe('10c 段 2b：悬空 Promise 接住之后的端到端', () => {
  test('E-S1 皮肤读文件失败（选了之后文件被移走或改动）：设置页出且只出一张错误卡，不留未处理的拒绝', async ({ page }) => {
    // 拔线：M1（去掉 handleSkinFileChange 的 try/catch）→ 红：卡片不出（toHaveText 失败），pageerror 出现。
    const errors = collectPageErrors(page)
    await addReadFault10b(page, SKIN_FILE)
    await gotoSongSelect(page)

    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.getByTestId('settings-skin-import').setInputFiles({
      name: SKIN_FILE,
      mimeType: 'application/octet-stream',
      buffer: buildManageFixtureOsk(),
    })

    await expect(errorMessages(page)).toHaveText([SKIN_READ_COPY], { timeout: 15000 })
    // 负向断言：给未处理的拒绝留出上报时间（pageerror 经 CDP 异步到达）。
    await page.waitForTimeout(1000)
    expect(errors).toEqual([])
  })

  test('E-S2 导入之后 refresh() 读库时存储被拒：导入本身成功，之后只出 10b 的读写卡片，不留未处理的拒绝', async ({ page }) => {
    // 拔线：M2（onchange 改回 onchange={handleFiles}）→ 红在 pageErrors 上：卡片照出，未处理的拒绝进 pageerror。
    const errors = collectPageErrors(page)
    await addReadFaultAfterWrite10c(page, {
      write: { db: 'osu-web-library-meta', store: 'meta' },
      read: { db: 'osu-web-library', store: 'beatmapsets' },
      error: 'UnknownError',
    })
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles({
      name: SET_FILE,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildSetOsz(SET_ID, '10c 刷新读库验收谱面', 'Easy')),
    })

    // 导入本身成功（进度卡走到「导入完成」，没有「不是合法的 .osz」）；注入只发生在它之后的 refresh 里。
    // 118 E-16：完成文案带上谱面集名（官方 RealmArchiveModelImporter.cs:174-183「Imported {name}!」），原值整串「导入完成」→ 以「导入完成：」开头。
    await expect(page.locator('[data-testid="notification-item"][data-kind="progress"] p.message')).toHaveText([/^导入完成：/], {
      timeout: 15000,
    })
    await expect(errorMessages(page)).toHaveText([READWRITE_COPY], { timeout: 15000 })
    expect(await readFaultFiredCount10c(page)).toBe(1)
    // 负向断言：给未处理的拒绝留出上报时间（pageerror 经 CDP 异步到达）。
    await page.waitForTimeout(1000)
    expect(errors).toEqual([])
  })
})
