// 47e：经设置页导入 `.osk`，并等到「导入真的完成」的共用 helper（取代 tests/ 里各 spec 与各 helper 的本地拷贝）。
//
// 为什么不再等 `settings-skin-import-label`：39l 起它是「当前皮肤」下拉的常驻标签（`SettingsScreen.svelte` 的 `skin-current` 项），打开设置页就可见，
// 导入还没开始就成立——`setInputFiles` 之后等它等于没等，导入流程（解析、起名、判重、写库、回读、选中、套用）还在跑，测试就已经关设置页、开局或刷新。
//
// 完成信号：设置页导入处理函数（`handleSkinFileChange`）的最后一步，`importSkin` 整条流程走完才弹出的成功通知（「已导入皮肤「…」，点击使用」，`pushInfo` 带点击动作）；
// 失败时同一处弹的是错误通知（读不出文件 `skinReadFailed`、解析失败 `skinLoadFailed`），helper 带着通知文字立即抛出，不等到超时。
// 只读产品现有的可观测状态（通知卡的 `data-kind`、下拉 `settings-skin-select` 的 `data-value`、设置存储），不新增产品钩子，testid 不改名。
//
// 不按通知文字匹配：文字里有皮肤名（48x 之后会是「名字 (作者)」），也随语言变。改认「导入开始之前页面上没有的新通知卡」：
// 开始前给页面上已有的通知卡打上 `data-ow-seen`，之后新出现的卡（`:not([data-ow-seen])`）里 `data-kind` 是 info / error 的第一张就是这次导入的结果。
// （两次导入间隔不到 12 s 时，上一次的成功卡还在托盘里，不打标记就会被当成这次的。）
//
// 导入只进库、不切换（官方：点完成通知才切）。`importSkinFileInSettings` 在看到成功卡之后点这张卡（玩家的真实路径）再等下拉切到它；
// 要「这张卡一直在」的用例（造一张 12 秒的 info 卡）用 `importSkinFileInSettingsNoSwitch`：只等到成功卡出现，不点、不要求切换。

import { expect, type Page } from '@playwright/test'
import { BUILTIN_SKIN_ID } from '../../src/skin/skinLibrary.ts'
import { SETTINGS_SCHEMA } from '../../src/settings/schema.ts'

const NOTIFICATION_CARD = '[data-testid="notification-item"]'
const SEEN_ATTRIBUTE = 'data-ow-seen'
/** 本次导入的成功卡由等待函数打上这个标记，点它时按标记找（页面上可能同时有别的 info 卡）。 */
const RESULT_ATTRIBUTE = 'data-ow-import-result'

/** 默认的导入文件名。皮肤名不在 skin.ini 里写时由它派生（`skinImportName`），各夹具都在 ini 里写了名字，文件名只影响名字后面的 ` [文件名]`。 */
export const DEFAULT_SKIN_FILE_NAME = 'fixture-skin.osk'

/** 整条导入流程的等待上限。导入在毫秒级完成；留足余量给慢时段（02k），到点还没有结果就带着现场报错。 */
const IMPORT_TIMEOUT_MS = 20_000

interface ImportOutcome {
  kind: 'info' | 'error'
  message: string
}

/** 页面上此刻所有通知卡的「类别：文字」，超时报错时带上，免得只看到一句超时。 */
async function describeNotificationCards(page: Page): Promise<string> {
  const cards = await page.locator(NOTIFICATION_CARD).evaluateAll((els) => els.map((el) => `${el.getAttribute('data-kind')}：${el.querySelector('.message')?.textContent ?? ''}`))
  return cards.length === 0 ? '（页面上没有通知卡）' : cards.join(' | ')
}

/** 选一份 `.osk` 文件导入，等到本次导入的成功卡出现（卡上打 `RESULT_ATTRIBUTE`）。导入失败（产品弹了错误通知）立即抛，消息里带产品的错误文字；超时也抛，消息里带当时页面上的通知卡。 */
async function importSkinFileAwaitCard(page: Page, osk: Buffer, fileName: string): Promise<void> {
  await page.evaluate(
    ([cards, attribute, result]) =>
      document.querySelectorAll(cards!).forEach((el) => {
        el.setAttribute(attribute!, '')
        el.removeAttribute(result!) // 上一次留在托盘里没点的成功卡不再是「本次导入的结果」
      }),
    [NOTIFICATION_CARD, SEEN_ATTRIBUTE, RESULT_ATTRIBUTE] as const,
  )
  await page.getByTestId('settings-skin-import').setInputFiles({ name: fileName, mimeType: 'application/octet-stream', buffer: osk })

  let outcome: ImportOutcome
  try {
    const handle = await page.waitForFunction(
      ([cards, attribute, result]) => {
        const fresh = [...document.querySelectorAll(`${cards}:not([${attribute}])`)].find((el) => el.getAttribute('data-kind') === 'info' || el.getAttribute('data-kind') === 'error')
        if (!fresh) return false
        if (fresh.getAttribute('data-kind') === 'info') fresh.setAttribute(result!, '')
        return { kind: fresh.getAttribute('data-kind'), message: fresh.querySelector('.message')?.textContent ?? '' }
      },
      [NOTIFICATION_CARD, SEEN_ATTRIBUTE, RESULT_ATTRIBUTE] as const,
      { timeout: IMPORT_TIMEOUT_MS, polling: 50 },
    )
    outcome = (await handle.jsonValue()) as ImportOutcome
  } catch (err) {
    throw new Error(`经设置页导入皮肤「${fileName}」：${IMPORT_TIMEOUT_MS} ms 内没有等到成功或失败通知（导入流程没走完，或通知托盘被收起）。页面上的通知卡：${await describeNotificationCards(page)}`, { cause: err })
  }
  if (outcome.kind === 'error') throw new Error(`经设置页导入皮肤「${fileName}」失败，产品弹出的错误通知：${outcome.message}`)
}

/**
 * 设置页已经打开时：选一份 `.osk` 文件导入，等到成功卡出现，点这张卡（用户的真实路径：完成通知点了才切换），等下拉 `settings-skin-select` 切到导入的那一套；
 * 返回此刻选中的皮肤 id（下拉的 `data-value`）。导入失败 / 超时的报错见 `importSkinFileAwaitCard`。
 */
export async function importSkinFileInSettings(page: Page, osk: Buffer, fileName: string = DEFAULT_SKIN_FILE_NAME): Promise<string> {
  await importSkinFileAwaitCard(page, osk, fileName)
  return activateImportResultCard(page)
}

/** 点 `importSkinFileInSettingsNoSwitch` 等到的那张成功卡（用户的真实路径），等下拉切到导入的那一套，返回选中的皮肤 id。 */
export async function activateImportResultCard(page: Page): Promise<string> {
  const select = page.getByTestId('settings-skin-select')
  await page.locator(`${NOTIFICATION_CARD}[${RESULT_ATTRIBUTE}] .message`).click()
  await expect(select, '点了完成通知之后选中的应是导入的那一套，不是内置皮肤').not.toHaveAttribute('data-value', BUILTIN_SKIN_ID)
  return (await select.getAttribute('data-value'))!
}

/** 同上，但不点成功卡、不要求切换：导入只进库，当前皮肤不变，那张 12 秒的成功卡留在托盘里（38b、49u、43g 要的就是「这张卡一直在」）。 */
export async function importSkinFileInSettingsNoSwitch(page: Page, osk: Buffer, fileName: string = DEFAULT_SKIN_FILE_NAME): Promise<void> {
  await importSkinFileAwaitCard(page, osk, fileName)
}

async function closeSettings(page: Page): Promise<void> {
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
}

/** 选歌页上经工具栏打开设置页、导入一份 `.osk`（等到导入完成）、关上设置页。返回选中的皮肤 id。 */
export async function importSkinViaSettings(page: Page, osk: Buffer, fileName: string = DEFAULT_SKIN_FILE_NAME): Promise<string> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  const id = await importSkinFileInSettings(page, osk, fileName)
  await closeSettings(page)
  return id
}

/** 设置里存下来的当前皮肤 id（真实 IndexedDB `settings/kv`；同 39l 的 `storedSkinId`）。键名经 schema 取。 */
async function storedSkinId(page: Page): Promise<unknown> {
  return page.evaluate(
    (key) =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open('settings')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          if (!db.objectStoreNames.contains('kv')) {
            db.close()
            resolve(undefined)
            return
          }
          const req = db.transaction('kv', 'readonly').objectStore('kv').get(key)
          req.onsuccess = () => {
            db.close()
            resolve(req.result)
          }
          req.onerror = () => {
            db.close()
            reject(req.error)
          }
        }
      }),
    SETTINGS_SCHEMA.currentSkinId.key,
  )
}

/**
 * 导入之后要刷新页面的用例，刷新前再等这一步：选中已写回设置。
 * 选中存在设置 `currentSkinId` 里，由 `bindPersistence` 按键防抖 100 ms 才写回 IndexedDB（`src/settings/store.ts`）；刷新落在防抖之内，
 * 防抖定时器随页面一起没了，刷新后恢复出来的是内置皮肤。判据：存下的 `currentSkinId` 等于游玩取皮肤的那个对象此刻的选中（`__owSkinProbe`，App.svelte），且不是内置皮肤。
 */
export async function waitSkinSelectionPersisted(page: Page): Promise<string> {
  let selected = ''
  await expect
    .poll(
      async () => {
        const probed = await page.evaluate(() => (window as unknown as { __owSkinProbe?: () => { selectedId: string } }).__owSkinProbe?.().selectedId)
        if (probed === undefined || probed === BUILTIN_SKIN_ID) return false
        selected = probed
        return (await storedSkinId(page)) === probed
      },
      { message: '导入的皮肤已选中，且选中已写回设置（刷新之后才恢复得出来）' },
    )
    .toBe(true)
  return selected
}
