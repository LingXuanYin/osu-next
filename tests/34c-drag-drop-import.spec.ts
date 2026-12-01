// 34c 段 B + 段 C：把 .osz / .osk 拖进窗口——从真实入口出发的端到端。
//
// 官方（`../ppy-osu-ref/osu` @ pinned-b11b274d）与票面「第一阶段审查」裁定：
//   - 拖放是全窗口的：`OsuGame.cs:370`、`:374-406`；按扩展名分发，没人认领的静默忽略（`OsuGameBase.Importing.cs:28-43`，不通知）；
//   - 皮肤（段 C，裁定 5）：`.osk` 另成一批进皮肤库（`importFlow.ts` → `currentSkin.ts` 的 `importSkin`，设置页同一条路径），多个全部进库；导入不切换，点完成通知才切；`.zip` 静默忽略； // zip-negative
//     官方导入不切换当前皮肤，完成通知被点了才切到第一个（`RealmArchiveModelImporter.cs:181-188`、`OsuGame.cs:1069`、`:677-688`）；
//
// 拖放事件怎么派发见 `tests/helpers/dragDrop34c.ts` 头注释：主路径是 CDP `Input.dispatchDragEvent`（可信事件、磁盘上的真实文件与目录，
// drop 没被 preventDefault 时浏览器真的会导航走）；文字拖动与子元素之间的 dragenter / dragleave 成对计数用脚本合成的 DragEvent。
// 夹具全部是本文件现造的合成 `.osz`，生成在 `.tmp/34c-fixtures/` 下，用完删掉；不用社区谱面。
//
// 先红后绿：分类、通知文案的先红证据在单测接缝上（`src/storage/importFlow.test.mts`、`importSources.test.mts`、
// `importGate.test.mts`、`src/shell/fileDrag.test.mts`）；本文件守接线：`window` 的监听、覆盖层、选歌页的两个文件输入。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import fs from 'node:fs'
import path from 'node:path'
import { zipSync } from 'fflate'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'
import { dropdownLabels, selectedLabelOf } from './helpers/dropdown'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsu, buildMenuTestOsz, buildSolidColorPng, toneWav } from './helpers/menu05b'
import {
  cdpDropPaths,
  readLibrary,
} from './helpers/dragDrop34c'

const FIXTURE_ROOT = path.resolve('.tmp/34c-fixtures')

function osuText(setId: number, version: string, title: string): string {
  return buildMenuTestOsu({ setId, version, title, previewTimeMs: 0, lastObjectTimeMs: 1500 })
}

/** 一份合成 .osz（一个难度，难度文件名 = 去掉扩展名的文件名 + .osu）。`setId`、标题互异，入库后是互不替换的独立集合。 */
function oszFile(name: string, setId: number, title: string): { name: string; buffer: Buffer } {
  const stem = name.replace(/\.[^.]+$/, '')
  return { name, buffer: buildMenuTestOsz({ [`${stem}.osu`]: osuText(setId, `v${setId}`, title) }, toneWav(2)) }
}

/** 把文件写到 `.tmp/34c-fixtures/<group>/`，返回绝对路径（CDP 拖放要磁盘上的真实路径）。 */
function writeFixtures(group: string, files: readonly { name: string; buffer: Buffer }[]): string[] {
  const dir = path.join(FIXTURE_ROOT, group)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  return files.map((f) => {
    fs.writeFileSync(path.join(dir, f.name), f.buffer)
    return path.join(dir, f.name)
  })
}

const notificationCards = (page: Page) => page.getByTestId('notification-item')

/** 一份合成的皮肤包（skin.ini + 一张 16×16 的 hitcircle），名字、文件名同源：文件名去掉扩展名 = skin.ini 的名字 = 皮肤库里的名字（显示名另带作者，见 `shown`）。
 */
function oskFile(name: string, combo: string): { name: string; buffer: Buffer } {
  const ini = `[General]\nName: ${name}\nAuthor: 34c-tester\n\n[Colours]\nCombo1: ${combo}\n`
  const zip = zipSync({ 'skin.ini': new TextEncoder().encode(ini), 'hitcircle.png': buildSolidColorPng(16, 16, [255, 255, 255]) })
  return { name: `${name}.osk`, buffer: Buffer.from(zip) }
}

/** 48x：设置页下拉的条目与只导入一套时的完成通知用显示名 = 官方 `SkinInfo.ToString`「名字 (作者)」（SkinSection.cs:134、RealmArchiveModelImporter.cs:179）；
 *  `__owSkinProbe` 的 `list` / `appliedName` 与多套时「点击使用「…」」里的仍是名字。夹具的作者都是 `34c-tester`。 */
const shown = (name: string): string => `${name} (34c-tester)`

interface SkinProbe {
  selectedId: string
  appliedName: string | null
  list: string[]
}
/** `App.svelte` 的 `window.__owSkinProbe`：游玩画面真正取皮肤的那个对象与皮肤库列表（内存里的，不是设置页的状态）。 */
const skinProbe = (page: Page): Promise<SkinProbe> => page.evaluate(() => (window as unknown as { __owSkinProbe: () => SkinProbe }).__owSkinProbe())

/** 设置里存下来的当前皮肤 id（真实 IndexedDB `settings/kv`，由 `bindPersistence` 防抖写回；同 `tests/39l-skin-library.spec.ts` 的 `storedSkinId`）。 */
const storedSkinId = (page: Page): Promise<unknown> =>
  page.evaluate(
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

async function openSettingsDrawer(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
}
/** 设置页「当前皮肤」下拉（46i 起是共用下拉组件，读法见 `tests/helpers/dropdown.ts`）里的各项文字与当前显示的那一项（读界面上的下拉，不读存储）。 */
const skinSelect = (page: Page) => page.getByTestId('settings-skin-select')
const skinListTexts = (page: Page): Promise<string[]> => dropdownLabels(skinSelect(page))
const selectedSkinText = async (page: Page): Promise<string> => ((await selectedLabelOf(skinSelect(page)).textContent()) ?? '').trim()

test.describe('34c 窗口级拖放（整窗接受，.osz / .olz 进库）', () => {
  test('E1 选歌页：拖入一份 .osz → 进库（重载仍在）、进度卡走到完成；dragenter / dragover / drop 都被 preventDefault', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    expect(await readLibrary(page), '前提：库是空的').toEqual([])
    await page.evaluate(() => ((window as unknown as { __ow34cMarker?: string }).__ow34cMarker = 'still-here'))

    await cdpDropPaths(page, writeFixtures('e1', [oszFile('e1.osz', 934_101, '34c E1 set')]))

    const done = notificationCards(page).filter({ hasText: '导入完成' })
    await expect(done, '进度卡走到完成').toHaveCount(1, { timeout: 20_000 })
    expect(await readLibrary(page)).toEqual([{ filename: 'e1.osz', difficulties: ['e1.osu'] }])
    await expect(page.getByTestId('beatmap-sets'), '选歌页此刻挂着，订阅了导入结果：列表直接刷新').toContainText('34c E1 set', { timeout: 10_000 })
    expect(await page.evaluate(() => (window as unknown as { __ow34cMarker?: string }).__ow34cMarker), '页面没有被导航走（标记还在）：drop 被 preventDefault，浏览器没去打开那个文件').toBe('still-here')

    await page.reload()
    expect(await readLibrary(page), '重载之后谱面还在库里').toEqual([{ filename: 'e1.osz', difficulties: ['e1.osu'] }])
    expect(errors).toEqual([])
    // 拔线：`FileDropOverlay.svelte` 去掉 `drop` 的监听 ⇒ 谱面不进库，这一条红；`onDrop` 里去掉 `event.preventDefault()` ⇒ 浏览器把 .osz 当文件打开 / 下载，页面标记没了（可信事件才有这个默认动作）。
  })

})

test.afterAll(() => {
  fs.rmSync(FIXTURE_ROOT, { recursive: true, force: true })
})

test.describe('34c 皮肤拖入（.osk 进皮肤库；导入不切换，点完成通知才切到成功导入的第一个）', () => {
  test('E9 拖入一份 .osk：出现在设置页「当前皮肤」列表里；不点完成卡仍是内置皮肤；点卡才切到它（重载仍在）', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    expect((await skinProbe(page)).list, '前提：皮肤库里没有用户皮肤').toEqual(['内置默认外观', '随机皮肤'])

    await cdpDropPaths(page, writeFixtures('e9', [oskFile('34c Alpha', '200,40,40')]))
    const card = notificationCards(page).filter({ hasText: `已导入皮肤「${shown('34c Alpha')}」` })
    await expect(card, '完成通知写明显示名「名字 (作者)」（48x）').toHaveCount(1, { timeout: 20_000 })
    await expect(card).toContainText('点击使用')

    await openSettingsDrawer(page)
    expect(await skinListTexts(page), '设置页的列表里有它（读界面上的下拉，不读存储）').toEqual(['内置默认外观', '随机皮肤', shown('34c Alpha')])
    await page.waitForTimeout(500)
    expect(await selectedSkinText(page), '没点完成卡：下拉仍是内置皮肤（官方：导入不切换）').toBe('内置默认外观')
    expect((await skinProbe(page)).appliedName, '没点完成卡：游玩画面用的也不是它').not.toBe('34c Alpha')

    await card.click()
    await expect.poll(() => selectedSkinText(page), '点了完成卡：下拉切到它').toBe(shown('34c Alpha'))
    await expect.poll(async () => (await skinProbe(page)).appliedName, '游玩画面用的皮肤也是它').toBe('34c Alpha')

    await expect.poll(() => storedSkinId(page), '选中的皮肤 id 落了盘（设置的持久化有防抖，重载前要等它）').toBe((await skinProbe(page)).selectedId)
    await reloadToSongSelect(page)
    await openSettingsDrawer(page)
    expect(await skinListTexts(page), '重载之后列表还在').toEqual(['内置默认外观', '随机皮肤', shown('34c Alpha')])
    expect(await selectedSkinText(page)).toBe(shown('34c Alpha'))
    expect(errors).toEqual([])
    // 拔线：`FileDropOverlay` / `importDroppedFiles` 不认 `.osk`（`classifyImportName` 回到 null、或分发里去掉皮肤批）⇒ 通知不出、列表里没有它，第一条断言红；
    // `runSkins` 批末又调 `presentSkin` ⇒ 没点卡时下拉就已是 34c Alpha，「没点完成卡：下拉仍是内置皮肤」红。
  })

})
