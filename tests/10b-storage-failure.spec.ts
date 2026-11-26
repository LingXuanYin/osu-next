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
//   M5 打开阶段不单独判（E-U1、E-U3）
//   M6 导入改回先删旧（E-Q3）
//   M7 读文件不逐个捕获，整批一次读失败就抛出（E-F1）
//   M8 去掉主菜单两处 attemptAutoplay 的 .catch（E-D1 在 pageErrors 上红）
//   M9 去掉选歌页收藏开关（在难度面板右键菜单里）的 .catch（E-H1、E-H2 在 pageErrors 上红）
//   M10 ignoreReportedStorageFailure 什么都吞（只在单测上红：kvStoreBoundary.test.mts 里「没经过边界」「非对象」「cause 包装」几条；E2E 里的错都已上报，看不出来）
//   M11 guarded 不记「已上报」（去掉 storageFailure.ts 的 reportStorageFailure 里的 markStorageErrorReported；E-D1、E-H1、E-H2 在 pageErrors 上红；同一份登记也供导入分流，E-Q1、E-Q3 同时红：卡片列表为空，未查明原因）

import { test, expect, type Page } from '@playwright/test'
import { demoOszPayload } from './helpers/demoOsz'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { buildManageFixtureOsk } from './helpers/skin39c-manage'
import { difficultyRow, selectDifficulty, setPanel } from './helpers/songSelect43o'
import { addReadFault10b, addStorageFault, armStorageFault, buildSetOsz } from './helpers/storageFault10b'
import { siteStorageDenied, withPersistentPage } from './helpers/persistentPage'
import { rowMenuIds, toggleFavouriteViaMenu } from './helpers/panelMenu293'

// 四句文案，逐字照抄票面裁定 4（`10b-indexeddb-failure-classification.md` 第一阶段审查 · 裁定 4）。
const COPY = {
  quota: '存储空间不足，数据没有保存下来——在选歌页选中一份不用的谱面集，打开底部「选项」点「删除整份谱面集」，然后再试。',
  readwrite: '读写本地数据时出错，刚才的数据可能没有保存或读出来——刷新页面后再试。',
  unavailable: '浏览器不让本站使用本地存储，谱面、成绩和设置都存不下来——在浏览器设置里允许本站保存数据，然后刷新页面。',
  unknown: '本地存储出了未能归类的错误，刚才的数据可能没有保存——刷新页面后再试。',
} as const

const DEMO_OSU = demoOszPayload('osu')
const DEMO_SET_TITLE = 'su!webo Demo Track — osu!standard'
const DEMO_VERSION = 'Easy'
const REPLACE_TITLE = '10b 替换验收谱面'
const REPLACE_SET_ID = 910301
const READFAIL_NAME = 'readfail-10b.osz'
const READFAIL_BATCH_SET_ID = 910302
const REPLACE_V1 = 'set-10b-v1.osz'
const REPLACE_V2 = 'set-10b-v2.osz'

/** 屏幕上所有错误卡片的正文（`NotificationTray.svelte` 里 `notification-item` 下的 `p.message`）。 */
function errorMessages(page: Page) {
  return page.locator('[data-testid="notification-item"][data-kind="error"] p.message')
}

/** 库里现有记录的文件名，直接读 IndexedDB（不经界面）：raw 是 `osu-web-library/beatmapsets`，meta 是 `osu-web-library-meta/meta`。
 *  库是空的时两边都是空数组；调用时数据库已经由应用建好（这里只读，不创建）。 */
async function storedFileNames(page: Page): Promise<{ raw: string[]; meta: string[] }> {
  return page.evaluate(async () => {
    const names = (dbName: string, storeName: string): Promise<string[]> =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open(dbName)
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          if (!db.objectStoreNames.contains(storeName)) {
            db.close()
            resolve([])
            return
          }
          const req = db.transaction(storeName, 'readonly').objectStore(storeName).getAll()
          req.onsuccess = () => {
            db.close()
            resolve((req.result as { filename: string }[]).map((r) => r.filename))
          }
          req.onerror = () => {
            db.close()
            reject(req.error)
          }
        }
      })
    return { raw: await names('osu-web-library', 'beatmapsets'), meta: await names('osu-web-library-meta', 'meta') }
  })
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

  test('E-Q2 导入皮肤遇到配额耗尽：配额卡片；「点击使用」的完成卡照常显示', async ({ page }) => {
    // 拔线：M1 → 红；M2 → 红。
    await addStorageFault(page, { kind: 'put', error: 'QuotaExceededError', db: 'osu-web-skin-library', store: 'skins' })
    await gotoSongSelect(page)
    await armStorageFault(page)

    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.getByTestId('settings-skin-import').setInputFiles({
      name: 'fixture-10b-storage.osk',
      mimeType: 'application/octet-stream',
      buffer: buildManageFixtureOsk(),
    })

    await expect(errorMessages(page)).toHaveText([COPY.quota], { timeout: 15000 })
    await expect(page.locator('[data-testid="notification-item"][data-kind="info"]')).toContainText('点击使用')
  })

  test('E-R1 收藏写入失败（读写失败）：读写卡片', async ({ page }) => {
    // 拔线：M1 → 红；M2 → 红。
    await addStorageFault(page, { kind: 'put', error: 'UnknownError', db: 'osu-web-favorites', store: 'favorites' })
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(DEMO_OSU)
    await expect(setPanel(page, DEMO_SET_TITLE).first()).toBeVisible({ timeout: 15000 })
    await selectDifficulty(page, { set: DEMO_SET_TITLE, version: DEMO_VERSION })
    await armStorageFault(page)

    await toggleFavouriteViaMenu(page, DEMO_VERSION) // 收藏开关在难度面板的右键菜单里

    await expect(errorMessages(page)).toHaveText([COPY.readwrite], { timeout: 15000 })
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

  test('E-K1 收藏写入时 put 同步抛 DataCloneError（未知类）：卡片逐字是未知那一句，不是读写文案', async ({ page }) => {
    // 拔线：M1（文案退化成同一句）→ 红；M2（边界不上报）→ 红。
    // DataCloneError 是 put 同步抛的，说明的是我们自己的代码写错了（裁定 3 / D4），玩家清理空间、刷新都没用，所以归未知，不归读写失败。
    await addStorageFault(page, { kind: 'put-throw', error: 'DataCloneError', db: 'osu-web-favorites', store: 'favorites' })
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(DEMO_OSU)
    await expect(setPanel(page, DEMO_SET_TITLE).first()).toBeVisible({ timeout: 15000 })
    await selectDifficulty(page, { set: DEMO_SET_TITLE, version: DEMO_VERSION })
    await armStorageFault(page)

    await toggleFavouriteViaMenu(page, DEMO_VERSION) // 收藏开关在难度面板的右键菜单里

    await expect(errorMessages(page)).toHaveText([COPY.unknown], { timeout: 15000 })
  })

  test('E-H1 收藏写入遇到配额耗尽：配额卡片；收藏状态不变；不留未处理的拒绝', async ({ page }) => {
    // 拔线：M9（去掉收藏开关的 .catch）→ 红：pageErrors 出现（handleToggleFavorite 的拒绝没人接）。
    // M11（guarded 不记已上报）→ 红：ignoreReportedStorageFailure 重新抛出，同样出 pageerror。
    // 收藏状态来自 toggleFavorite 之后的 refreshFavorites；写失败时它不执行，所以收藏状态保持原样（从菜单读：重开菜单仍是「收藏」）。
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(String(err.message)))
    await addStorageFault(page, { kind: 'put', error: 'QuotaExceededError', db: 'osu-web-favorites', store: 'favorites' })
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(DEMO_OSU)
    await expect(setPanel(page, DEMO_SET_TITLE).first()).toBeVisible({ timeout: 15000 })
    await selectDifficulty(page, { set: DEMO_SET_TITLE, version: DEMO_VERSION })
    expect(await rowMenuIds(page, DEMO_VERSION), '前提：没收藏（菜单里是「收藏」）').toContain('favourite')
    await armStorageFault(page)

    await toggleFavouriteViaMenu(page, DEMO_VERSION) // 收藏开关在难度面板的右键菜单里

    await expect(errorMessages(page)).toHaveText([COPY.quota], { timeout: 15000 })
    // 收藏状态不变：重开菜单仍是「收藏」，不是「取消收藏」。
    const after = await rowMenuIds(page, DEMO_VERSION)
    expect(after).toContain('favourite')
    expect(after).not.toContain('unfavourite')
    // 负向断言：给未处理的拒绝留出上报时间（pageerror 经 CDP 异步到达）。
    await page.waitForTimeout(1000)
    expect(pageErrors).toEqual([])
  })

  test('E-H2 收藏写入时 put 同步抛 DataCloneError：未知卡片；收藏状态不变；不留未处理的拒绝', async ({ page }) => {
    // 拔线：M9（去掉收藏开关的 .catch）→ 红：pageErrors 出现。M11（guarded 不记已上报）→ 红：同样出 pageerror。
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(String(err.message)))
    await addStorageFault(page, { kind: 'put-throw', error: 'DataCloneError', db: 'osu-web-favorites', store: 'favorites' })
    await gotoSongSelect(page)
    await page.getByTestId('osz-file-input').setInputFiles(DEMO_OSU)
    await expect(setPanel(page, DEMO_SET_TITLE).first()).toBeVisible({ timeout: 15000 })
    await selectDifficulty(page, { set: DEMO_SET_TITLE, version: DEMO_VERSION })
    expect(await rowMenuIds(page, DEMO_VERSION), '前提：没收藏（菜单里是「收藏」）').toContain('favourite')
    await armStorageFault(page)

    await toggleFavouriteViaMenu(page, DEMO_VERSION) // 收藏开关在难度面板的右键菜单里

    await expect(errorMessages(page)).toHaveText([COPY.unknown], { timeout: 15000 })
    // 收藏状态不变：重开菜单仍是「收藏」，不是「取消收藏」。
    const after = await rowMenuIds(page, DEMO_VERSION)
    expect(after).toContain('favourite')
    expect(after).not.toContain('unfavourite')
    // 负向断言：给未处理的拒绝留出上报时间（pageerror 经 CDP 异步到达）。
    await page.waitForTimeout(1000)
    expect(pageErrors).toEqual([])
  })

  test('E-U1 启动前 indexedDB 不存在：主菜单上出不可用卡片（特征检测路径）', async ({ page }) => {
    // 拔线：M1 → 红；M2 → 红；M5（打开阶段不单独判）→ 预期红：缺 indexedDB 时 idb-keyval 抛的 TypeError 会按名字归成未知。
    // 本条证明的是「缺 indexedDB 走打开阶段的路径」（已没有 indexedDB 预检，见 kvStore.ts 的 markOpenPhase）。
    // 单测层已证：kvStoreBoundary.test.mts 的两条「indexedDB 缺失」用例在 M5 下变红（实得 unknown）；浏览器里未跑。
    await addStorageFault(page, { kind: 'no-indexeddb' })
    await page.goto('/')

    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15000 })
    await expect(errorMessages(page)).toHaveText([COPY.unavailable], { timeout: 10000 })
  })

  test('E-U2 indexedDB.open 同步抛 SecurityError：不可用卡片（打开阶段，不按名字判成读写失败）', async ({ page }) => {
    // 拔线：M1 → 红；M2 → 红。
    await addStorageFault(page, { kind: 'open-sync', error: 'SecurityError' })
    await page.goto('/')

    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15000 })
    await expect(errorMessages(page)).toHaveText([COPY.unavailable], { timeout: 10000 })
  })

  test('E-U3 打开请求异步失败（UnknownError）：归不可用，不归读写失败（裁定 2）', async ({ page }) => {
    // 拔线：M1 → 红；M2 → 红；M5（打开阶段不单独判）→ 红（按名字 UnknownError 会被归成读写失败）。
    await addStorageFault(page, { kind: 'open-async', error: 'UnknownError' })
    await page.goto('/')

    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15000 })
    await expect(errorMessages(page)).toHaveText([COPY.unavailable], { timeout: 10000 })
  })

  test('E-D1 站点存储被拒（浏览器设置里本站 cookies 为阻止）：载入主菜单只出一张不可用卡片，不留未处理的拒绝', async ({
    baseURL,
  }, testInfo) => {
    // 拔线：M8（去掉主菜单两处 attemptAutoplay 的 .catch）→ 红：pageErrors 出现（载入时的 attemptAutoplay 拒绝没人接）。
    // M11（guarded 不记已上报）→ 红：ignoreReportedStorageFailure 重新抛出，同样出 pageerror。
    // 拒绝写进 profile 的 Preferences（siteStorageDenied，与 probe-storage-block 同一造法）：必须是落盘的持久化上下文，incognito 里不生效。
    if (!baseURL) throw new Error('E-D1 需要 baseURL（playwright 配置的 use.baseURL）')
    await withPersistentPage(
      testInfo,
      async (page) => {
        const pageErrors: string[] = []
        page.on('pageerror', (err) => pageErrors.push(String(err.message)))
        await page.goto('/')

        // 前提：这个 profile 里 indexedDB 真的被拒（不是应用碰巧没去开库）。
        const denial = await page.evaluate(
          () =>
            new Promise<string>((resolve) => {
              const req = indexedDB.open('10b-denial-probe')
              req.onsuccess = () => {
                req.result.close()
                resolve('opened')
              }
              req.onerror = () => resolve(`${req.error?.name}: ${req.error?.message}`)
            }),
        )
        expect(denial).toMatch(/denied/)

        await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15000 })
        await expect(errorMessages(page)).toHaveText([COPY.unavailable], { timeout: 10000 })
        // 负向断言：给未处理的拒绝留出上报时间（pageerror 经 CDP 异步到达）。
        await page.waitForTimeout(1000)
        expect(pageErrors).toEqual([])
      },
      // 41：存储被拒，预置的「已走完向导」写不进去（首次运行向导会弹出，但本条只看主菜单与不可用卡片，不受影响）。
      { prepareProfile: siteStorageDenied(new URL(baseURL).origin), seedFirstRunDismissed: false },
    )
  })

  test('E-N1 坏 .osz 仍报「不是合法的 .osz」，不出存储卡片（非存储失败不得变成存储文案）', async ({ page }) => {
    // 拔线：M4（去掉导入分流）对本条不红（本条没有存储失败）；M1/M2 对本条也不红——它是回归保护，防止分流把坏文件误归成存储。
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles({
      name: 'broken-10b-storage.osz',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('this is not a valid zip file at all'),
    })

    await expect(errorMessages(page)).toHaveText(['1 个文件导入失败（无法读取、不是合法的 .osz，或没有可解析的难度）'], { timeout: 15000 })
  })

  test('E-F1 读文件失败（选了之后文件被移走或改动）：计进「N 个文件导入失败」与进度卡的失败数，输入框清空，不留未处理的拒绝', async ({
    page,
  }) => {
    // 拔线：M7（去掉逐个捕获，整批 `Promise.all` 无捕获）→ 红：错误卡与进度卡都不出现，输入框没清空，pageerror 出现。
    // 38h：原值 只选 1 个读失败的文件、期望进度卡「导入完成，1 个失败」→ 新值 另带一份能导入的谱面集。理由：只有读失败的文件时零成功、没取消，
    // 进度卡是取消态外观「导入失败」（官方 RealmArchiveModelImporter.cs:166-170，见 E-F2）；「导入完成，M 个失败」要有成功（官方 :172-191），
    // 本条要验的是读失败计进进度卡的失败数，所以让批里有一份成功的。
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(String(err.message)))
    await addReadFault10b(page, READFAIL_NAME)
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles([
      {
        name: 'ok-10b-readfail-batch.osz',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from(buildSetOsz(READFAIL_BATCH_SET_ID, '10b 读失败批里的好谱面', 'OK')),
      },
      {
        name: READFAIL_NAME,
        mimeType: 'application/octet-stream',
        buffer: Buffer.from('readfail 10b placeholder'),
      },
    ])

    await expect(errorMessages(page)).toHaveText(['1 个文件导入失败（无法读取、不是合法的 .osz，或没有可解析的难度）'], { timeout: 15000 })
    // 118 E-16：完成卡可点（跳到导入的谱面集）时文案末尾加「，点击查看」（官方 `CompletionText += " Click to view."`，`RealmArchiveModelImporter.cs:181-183`，部分成功同样加）。原值「…」→ 新值「…，点击查看」。
    await expect(page.locator('[data-testid="notification-item"][data-kind="progress"] p.message')).toHaveText(['导入完成，1 个失败，点击查看'], {
      timeout: 15000,
    })
    await expect
      .poll(() => page.getByTestId('osz-file-input').evaluate((el) => (el as HTMLInputElement).files?.length ?? -1))
      .toBe(0)
    expect(pageErrors).toEqual([])
  })

  test('E-F2 只有读失败的文件：零成功、没取消，进度卡是取消态外观「导入失败」，错误卡照出，输入框清空', async ({ page }) => {
    // 官方 RealmArchiveModelImporter.cs:166-170：imported 为空且令牌没取消 ⇒ 文案「import failed!」、State = Cancelled；本站文案「导入失败」，取消态外观（38h 裁定 R3）。
    // 拔线：`handleFiles` 的失败分支改回 `completeProgress(..., '导入完成，N 个失败')` ⇒ data-state 是 done、文案不是「导入失败」，这一条红（38h 的全部失败用例同时红）。
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(String(err.message)))
    await addReadFault10b(page, READFAIL_NAME)
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles({
      name: READFAIL_NAME,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('readfail 10b placeholder'),
    })

    const progress = page.locator('[data-testid="notification-item"][data-kind="progress"]')
    await expect(errorMessages(page)).toHaveText(['1 个文件导入失败（无法读取、不是合法的 .osz，或没有可解析的难度）'], { timeout: 15000 })
    await expect(progress.locator('p.message')).toHaveText(['导入失败'], { timeout: 15000 })
    await expect(progress).toHaveAttribute('data-state', 'cancelled')
    await expect
      .poll(() => page.getByTestId('osz-file-input').evaluate((el) => (el as HTMLInputElement).files?.length ?? -1))
      .toBe(0)
    expect(pageErrors).toEqual([])
  })

  test('E-Q3 替换导入遇到配额耗尽：旧版本原样保留；配额恢复后重导入，新版本写成之后旧版本才删', async ({ page }) => {
    // 拔线：M6（导入改回先删旧）→ 红在第一条记录断言上：配额失败时旧版本的 raw 已经删掉，断言的是「库里还有 V1」，不是超时。
    // M1 → 红；M2 → 红。
    await addStorageFault(page, { kind: 'put', error: 'QuotaExceededError', db: 'osu-web-library', store: 'beatmapsets' })
    await gotoSongSelect(page)

    await page.getByTestId('osz-file-input').setInputFiles({
      name: REPLACE_V1,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildSetOsz(REPLACE_SET_ID, REPLACE_TITLE, 'V1')),
    })
    await expect(setPanel(page, REPLACE_TITLE).first()).toBeVisible({ timeout: 15000 })
    await armStorageFault(page)

    await page.getByTestId('osz-file-input').setInputFiles({
      name: REPLACE_V2,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildSetOsz(REPLACE_SET_ID, REPLACE_TITLE, 'V2')),
    })
    await expect(errorMessages(page)).toHaveText([COPY.quota], { timeout: 15000 })

    // 配额失败之后直接看库（IndexedDB，不经界面）：新版本没有写进去，旧版本必须原样还在，raw 与 meta 两个库都是。
    expect(await storedFileNames(page)).toEqual({ raw: [REPLACE_V1], meta: [REPLACE_V1] })

    // 刷新之后（注入在新页面里默认不生效）：旧版本仍可以选中。
    await reloadToSongSelect(page)
    await selectDifficulty(page, { set: REPLACE_TITLE, version: 'V1' })
    await expect(difficultyRow(page, 'V1').first()).toBeVisible()

    // 新页面没有注入，重导入 V2：新版本写成之后，旧版本才被删掉。
    await page.getByTestId('osz-file-input').setInputFiles({
      name: REPLACE_V2,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildSetOsz(REPLACE_SET_ID, REPLACE_TITLE, 'V2')),
    })
    await expect.poll(() => storedFileNames(page), { timeout: 15000 }).toEqual({ raw: [REPLACE_V2], meta: [REPLACE_V2] })
  })
})
