// 39l：多套皮肤的库——列表、切换、改名、删除（确认框）、迁移，与随机 / 上一个 / 下一个三个快捷键的端到端。合同是票面 `39l-skin-library-and-cycle.md`。
//
// 官方出处与规则在单测里：`skinLibrary.test.mts`（列表顺序、随机、循环、名字规则、判重的键）、`currentSkin.library.test.mts`
// （库在状态机里的整体行为：导入、复用、替换、迁移、选中、挂起）、`globalActions.test.mts` / `globalHandlers.test.mts`（分发表）、`osd.test.mts`（提示条）。
// 本文件只跑真实浏览器里才能证明的事：真实 IndexedDB 里的读写与刷新、设置页的 DOM、真实按键经分发表、游玩画面真的换了皮肤。
//
// 「读游玩画面用的皮肤」的两种读法（票面验收 3：不只读设置状态）：
//   · `window.__owSkinProbe()`（`App.svelte`）读的是渲染器与纹理桥真正取皮肤的那个对象（`currentSkin`）的连击色与套用的名字，不是设置页状态；
//   · T3 在游玩画面里真实截图取像素（与 39c 同一手法）：命中圈像素 = 白色贴图 × 当前皮肤的 Combo1。
// 每条用例末尾的「拔线」注释写明：改掉哪一处，哪一句断言会红。

import { dropdownLabels, selectedLabelOf, selectOption } from './helpers/dropdown'
import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { zipSync } from 'fflate'
import { collectPageErrors } from './helpers/pageErrors'
import { activateImportResultCard, importSkinFileInSettings, importSkinFileInSettingsNoSwitch } from './helpers/skinImport'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'
import {
  MANAGE_CIRCLE,
  buildSolidColorPng,
  closeSettings,
  openSettings,
  prepareManageFixtureStartButton,
  seekAndSampleRingBeforeJudged,
} from './helpers/skin39c-manage'
import { createOsuPlayfieldTransform } from '../src/engine/PlayfieldTransform.ts'
import { normaliseComboColour } from '../src/skin/import/hspaColour.ts'
import { DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT } from '../src/skin/import/ComposedSkin.ts'
import { BUILTIN_SKIN_ID, RANDOM_SKIN_ID } from '../src/skin/skinLibrary.ts'
import { SETTINGS_SCHEMA } from '../src/settings/schema.ts'

type Rgb = [number, number, number]
type Px = [number, number, number, number]

/** 两套夹具皮肤：名字刻意一个小写开头、一个大写开头——不区分大小写的排序里 alpha 在前，按码点排序则 Beta 在前。
 *  文件名 = `名字.osk`，所以显示名就是 skin.ini 里的名字（官方名字规则：文件名与名字相同不加 ` [文件名]`）。连击色互不相同，也都不同于内置色表。 */
const SKIN_A = { name: 'alpha 39l', author: 'tester-a', combo: [200, 40, 40] as Rgb }
const SKIN_B = { name: 'Beta 39l', author: 'tester-b', combo: [40, 90, 220] as Rgb }
const SKIN_LEGACY = { name: 'Legacy 39l', author: 'old-author', combo: [10, 200, 200] as Rgb }

/** 48x：下拉条目与切换皮肤的提示条用显示名 = 官方 `SkinInfo.ToString`（SkinInfo.cs:87-91）「名字 (作者)」（SkinSection.cs:134、OsuGameBase.cs:439）；
 *  删除确认框、改名输入框、`__owSkinProbe` 的 `list` / `appliedName` 仍是名字（SkinSection.cs:247）。字面量写死，不调被测的拼接函数。 */
const A_SHOWN = 'alpha 39l (tester-a)'
const B_SHOWN = 'Beta 39l (tester-b)'
const B_RENAMED_SHOWN = 'Aardvark 39l (tester-b)'

const HITCIRCLE_NATIVE_SIZE = 128 // 与 39c 夹具同一取值（见 `tests/helpers/skin39c-manage.ts`）

function buildSkinOsk(skin: { name: string; author: string; combo: Rgb }): Buffer {
  const skinIni = `[General]\nName: ${skin.name}\nAuthor: ${skin.author}\n\n[Colours]\nCombo1: ${skin.combo.join(',')}\n`
  return Buffer.from(
    zipSync({
      'skin.ini': new TextEncoder().encode(skinIni),
      'hitcircle.png': buildSolidColorPng(HITCIRCLE_NATIVE_SIZE, HITCIRCLE_NATIVE_SIZE, [255, 255, 255, 255]),
      'hitcircleoverlay.png': buildSolidColorPng(HITCIRCLE_NATIVE_SIZE, HITCIRCLE_NATIVE_SIZE, [0, 0, 0, 0]),
      'approachcircle.png': buildSolidColorPng(HITCIRCLE_NATIVE_SIZE, HITCIRCLE_NATIVE_SIZE, [0, 0, 0, 0]),
    }),
  )
}

const normalised = (c: Rgb): { r: number; g: number; b: number } => normaliseComboColour({ r: c[0], g: c[1], b: c[2] }, DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT)

interface SkinProbe {
  selectedId: string
  appliedName: string | null
  comboColour0: { r: number; g: number; b: number } | null
  list: string[]
}

async function probe(page: Page): Promise<SkinProbe> {
  const result = await page.evaluate(() => (window as unknown as { __owSkinProbe?: () => unknown }).__owSkinProbe?.() ?? null)
  expect(result, '前置：__owSkinProbe 钩子存在').not.toBeNull()
  return result as SkinProbe
}

async function waitSkinRestored(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const w = window as unknown as { __owSkinRestored?: () => boolean }
    return typeof w.__owSkinRestored === 'function' && w.__owSkinRestored()
  }, undefined, { timeout: 10000 })
}

const skinSelect = (page: Page): Locator => page.getByTestId('settings-skin-select')
const currentOption = (page: Page): Locator => selectedLabelOf(skinSelect(page))
const optionTexts = async (page: Page): Promise<string[]> => dropdownLabels(skinSelect(page))

/** 设置页里导入一套（抽屉已开）并点完成通知（导入只进库，点通知才切），等下拉里选中的变成它。`shown` 是它在下拉里的显示名。 */
async function importSkin(page: Page, skin: { name: string; author: string; combo: Rgb }, shown: string): Promise<void> {
  await importSkinFileInSettings(page, buildSkinOsk(skin), `${skin.name}.osk`)
  await expect(currentOption(page)).toHaveText(shown)
}

/** 提示条（OSD）：标题与值。 */
async function expectOsd(page: Page, value: string): Promise<void> {
  await expect(page.getByTestId('osd-toast-title')).toHaveText('皮肤')
  await expect(page.getByTestId('osd-toast-value')).toHaveText(value)
}

/** 设置里存下来的当前皮肤 id（真实 IndexedDB `settings/kv`，由 `bindPersistence` 防抖 100 ms 写回）。键名经 schema 取，不写字面量。 */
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

/** 经设置抽屉把某个全局动作的第 0 个槽位改成 `key`（照 `tests/38f-global-actions.spec.ts` 的同名做法）。改完收起抽屉。 */
async function rebindGlobal(page: Page, category: string, action: string, key: string): Promise<void> {
  await openSettings(page)
  await openKeybindsSubPanel(page)
  await page.getByTestId('keybinds-tab-global').click()
  await selectOption(page.getByTestId('keybinds-global-category-select'), category)
  const slot = page.locator(`[data-testid="keybinds-slot"][data-action="${action}"][data-slot-index="0"]`)
  await slot.click()
  await page.keyboard.press(key)
  await expect(slot).toHaveText(key)
  await page.getByTestId('settings-keybinds-subpanel-back').click()
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
}

const NEXT_SKIN_KEY = 'Control+Shift+KeyT'
const PREVIOUS_SKIN_KEY = 'Control+Shift+KeyE'
const RANDOM_SKIN_KEY = 'Control+Shift+KeyR'

test.describe('39l：多套皮肤的库与切皮肤的快捷键', () => {
  test('T1 设置页：导入两套、下拉切换、随机、改名、重复导入复用、删除（确认框）、刷新后仍在；每一步读游玩用的皮肤', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await waitSkinRestored(page)

    // 初始：只有内置与「随机」两项；内置不能改名也不能删（官方 SkinSection.cs:160-161、:232，按钮禁用）。
    const baseline = await probe(page)
    expect(baseline.list).toEqual(['内置默认外观', '随机皮肤'])
    expect(baseline.selectedId).toBe(BUILTIN_SKIN_ID)
    expect(baseline.appliedName).toBeNull()
    await openSettings(page)
    await expect(currentOption(page)).toHaveText('内置默认外观')
    await expect(page.getByTestId('settings-skin-rename')).toBeDisabled()
    await expect(page.getByTestId('settings-skin-restore-default')).toBeDisabled()

    // 导入两套：列表按名字不区分大小写排序（alpha 在 Beta 前）；每套导入后点完成通知切过去，游玩用的皮肤随之换成它。
    await importSkin(page, SKIN_A, A_SHOWN)
    expect((await probe(page)).comboColour0, '导入 A 之后游玩取到的连击色是 A 的').toEqual(normalised(SKIN_A.combo))
    await importSkin(page, SKIN_B, B_SHOWN)
    expect(await optionTexts(page), '48x：下拉条目是「名字 (作者)」，仍按名字排序').toEqual(['内置默认外观', '随机皮肤', A_SHOWN, B_SHOWN])
    const afterB = await probe(page)
    expect(afterB.appliedName).toBe('Beta 39l')
    expect(afterB.list, '名字本身不带作者').toEqual(['内置默认外观', '随机皮肤', 'alpha 39l', 'Beta 39l'])
    expect(afterB.comboColour0, '导入 B 之后游玩取到的连击色是 B 的').toEqual(normalised(SKIN_B.combo))
    const betaId = afterB.selectedId
    await expect(page.getByTestId('settings-skin-restore-default')).toBeEnabled()

    // 同样的 .osk 再导入一次：复用库里那条，列表不增；导入不切换（当前仍是 B），再点那张完成卡才切到 A。
    await importSkinFileInSettingsNoSwitch(page, buildSkinOsk(SKIN_A), `${SKIN_A.name}.osk`)
    await expect(currentOption(page), '复用不切换，当前仍是 B').toHaveText(B_SHOWN)
    expect(await optionTexts(page), '重复导入不新增').toEqual(['内置默认外观', '随机皮肤', A_SHOWN, B_SHOWN])
    await activateImportResultCard(page)
    await expect(currentOption(page), '点完成卡才切到 A').toHaveText(A_SHOWN)
    const alphaId = (await probe(page)).selectedId

    // 下拉切换：切到 B，游玩用的皮肤真的换了；提示条出「皮肤」与新皮肤的显示名（48x，OsuGameBase.cs:439），额外行是随机皮肤的键位（官方 OsuConfigManager.cs:292-306）。
    await selectOption(skinSelect(page), { label: B_SHOWN })
    await expect.poll(async () => (await probe(page)).comboColour0).toEqual(normalised(SKIN_B.combo))
    expect((await probe(page)).selectedId).toBe(betaId)
    await expectOsd(page, B_SHOWN)
    await expect(page.getByTestId('osd-toast-shortcut')).toHaveText('随机皮肤：Ctrl-Shift-R')
    await selectOption(skinSelect(page), { label: A_SHOWN })
    await expect.poll(async () => (await probe(page)).comboColour0).toEqual(normalised(SKIN_A.combo))
    await expectOsd(page, A_SHOWN)

    // 选「随机皮肤」：下拉退回原来的一项再随机选一套，「随机」这一项从不成为当前皮肤；随机不选当前这套。
    for (let i = 0; i < 4; i++) {
      const before = (await probe(page)).selectedId
      await selectOption(skinSelect(page), { label: '随机皮肤' })
      await expect.poll(async () => (await probe(page)).selectedId, { message: `第 ${i + 1} 次随机：选中变了` }).not.toBe(before)
      const after = await probe(page)
      expect(after.selectedId).not.toBe(RANDOM_SKIN_ID)
      await expect(currentOption(page)).not.toHaveText('随机皮肤')
      expect(await optionTexts(page)).toEqual(['内置默认外观', '随机皮肤', A_SHOWN, B_SHOWN])
    }
    await selectOption(skinSelect(page), { label: B_SHOWN })
    await expect.poll(async () => (await probe(page)).selectedId).toBe(betaId)

    // 改名：点「改名」展开一行，输入框已填入当前名并全选；Esc 只收这一行不关抽屉；回车提交，下拉里是新名字并重新排序。
    await page.getByTestId('settings-skin-rename').click()
    const renameInput = page.getByTestId('settings-skin-rename-input')
    await expect(renameInput).toBeFocused()
    await expect(renameInput).toHaveValue('Beta 39l')
    await page.keyboard.press('Escape')
    await expect(renameInput).toHaveCount(0)
    await expect(page.getByTestId('settings-screen'), 'Esc 只收改名那一行').toBeVisible()
    await expect(page.getByTestId('settings-skin-rename')).toBeFocused()
    await page.getByTestId('settings-skin-rename').click()
    await renameInput.fill('Aardvark 39l')
    await page.keyboard.press('Enter')
    await expect(renameInput).toHaveCount(0)
    await expect(currentOption(page)).toHaveText(B_RENAMED_SHOWN)
    expect(await optionTexts(page)).toEqual(['内置默认外观', '随机皮肤', B_RENAMED_SHOWN, A_SHOWN])
    expect((await probe(page)).appliedName).toBe('Aardvark 39l')

    // 刷新：选中、列表、新名字都还在（真实 IndexedDB）；游玩用的皮肤是刷新前选中的那一套。先等设置里的选中写回（防抖 100 ms）。
    await expect.poll(() => storedSkinId(page), { message: '设置里存下了当前皮肤 id' }).toBe(betaId)
    await reloadToSongSelect(page)
    await waitSkinRestored(page)
    const afterReload = await probe(page)
    expect(afterReload.list).toEqual(['内置默认外观', '随机皮肤', 'Aardvark 39l', 'alpha 39l'])
    expect(afterReload.selectedId).toBe(betaId)
    expect(afterReload.appliedName).toBe('Aardvark 39l')
    expect(afterReload.comboColour0, '刷新之后游玩取到的连击色仍是 B 的').toEqual(normalised(SKIN_B.combo))
    await openSettings(page)
    await expect(currentOption(page)).toHaveText(B_RENAMED_SHOWN)

    // 删除当前这套：先弹确认框（取消不删），按住确认才删；删后回到内置，下拉里少一条，游玩用的皮肤回到内置色。
    // 48x：确认框正文只有名字，不带作者（官方 SkinDeleteDialog 的 BodyText = SkinInfo.Name，SkinSection.cs:247）。
    await page.getByTestId('settings-skin-restore-default').click()
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await expect(page.getByTestId('confirm-dialog').locator('p')).toHaveText('「Aardvark 39l」将被删除，删除后回到默认皮肤。')
    await page.getByTestId('confirm-dialog-cancel').click()
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
    expect(await optionTexts(page), '取消：什么都没删').toEqual(['内置默认外观', '随机皮肤', B_RENAMED_SHOWN, A_SHOWN])
    await page.getByTestId('settings-skin-restore-default').click()
    await page.getByTestId('confirm-dialog-confirm').click({ delay: 650 })
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
    await expect(currentOption(page)).toHaveText('内置默认外观')
    expect(await optionTexts(page)).toEqual(['内置默认外观', '随机皮肤', A_SHOWN])
    await expect(page.getByTestId('settings-skin-restore-default')).toBeDisabled()
    const afterDelete = await probe(page)
    expect(afterDelete.selectedId).toBe(BUILTIN_SKIN_ID)
    expect(afterDelete.appliedName).toBeNull()
    expect(afterDelete.comboColour0, '删除之后游玩取到的连击色回到内置色').toEqual(baseline.comboColour0)

    // 刷新：被删的不回来，选中仍是内置；另一套还在。
    await expect.poll(() => storedSkinId(page), { message: '删除之后设置里存的是内置的 id' }).toBe(BUILTIN_SKIN_ID)
    await reloadToSongSelect(page)
    await waitSkinRestored(page)
    const afterDeleteReload = await probe(page)
    expect(afterDeleteReload.list).toEqual(['内置默认外观', '随机皮肤', 'alpha 39l'])
    expect(afterDeleteReload.appliedName).toBeNull()
    expect(alphaId, '前置：alpha 的 id 没丢').toBeTruthy()

    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`currentSkin.ts` 的 `selectSkin` 去掉 `applyUserSkin` 那一行（只改选中不套用）→ 「游玩取到的连击色」几处 poll 红；
    //       设置页删除钮 `onclick` 直接调 `handleDeleteCurrentSkin`、不开确认框 → 「确认框 toBeVisible」红；
    //       `renameSkin` 不写 `meta` 存储 → 刷新后 `list` 里是旧名字，红；
    //       `listSkins` 的排序不区分大小写改成按码点 → `['内置默认外观', '随机皮肤', A_SHOWN, B_SHOWN]` 的顺序红；
    //       48x：下拉条目改回读 `entry.name` → 下拉的几处 `A_SHOWN` / `B_SHOWN` 红；`getSkinDisplayName` 改回只返回名字 → `expectOsd(page, B_SHOWN)` 红；
    //       确认框改读显示名 → 「将被删除」那句红；
    //       `importSkin` 的判重改成一律新增 → 「重复导入不新增」红；
    //       `onSkinSelectChange` 不拦截「随机」→ 选中变成「随机」，`not.toBe(RANDOM_SKIN_ID)` 与 `not.toHaveText('随机皮肤')` 红。
  })

  test('T2 快捷键：下一个 / 上一个跳过「随机」且两端绕回、随机不选当前、提示条出皮肤名；先重绑再按（新键生效、旧键失效）', async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await waitSkinRestored(page)
    await openSettings(page)
    await importSkin(page, SKIN_A, A_SHOWN)
    await importSkin(page, SKIN_B, B_SHOWN)
    await selectOption(skinSelect(page), { label: '内置默认外观' })
    await expect.poll(async () => (await probe(page)).appliedName).toBeNull()
    await closeSettings(page)

    const expectApplied = async (name: string | null, colour: Rgb | null): Promise<void> => {
      await expect.poll(async () => (await probe(page)).appliedName).toBe(name)
      const p = await probe(page)
      if (colour) expect(p.comboColour0, `${name} 的连击色`).toEqual(normalised(colour))
    }

    // 列表：内置、随机、alpha、Beta。从内置往后 → alpha → Beta → 绕回内置（跳过「随机」）；往前 → Beta → alpha → 内置。
    // 提示条的值是显示名「名字 (作者)」（48x，OsuGameBase.cs:439 LookupSkinName = ToString），内置仍是文案表的名字。
    await page.keyboard.press(NEXT_SKIN_KEY)
    await expectApplied('alpha 39l', SKIN_A.combo)
    await expectOsd(page, A_SHOWN)
    await expect(page.getByTestId('osd-toast-shortcut')).toHaveText('随机皮肤：Ctrl-Shift-R')
    await page.keyboard.press(NEXT_SKIN_KEY)
    await expectApplied('Beta 39l', SKIN_B.combo)
    await expectOsd(page, B_SHOWN)
    await page.keyboard.press(NEXT_SKIN_KEY)
    await expectApplied(null, null)
    await expectOsd(page, '内置默认外观')
    await page.keyboard.press(PREVIOUS_SKIN_KEY)
    await expectApplied('Beta 39l', SKIN_B.combo)
    await page.keyboard.press(PREVIOUS_SKIN_KEY)
    await expectApplied('alpha 39l', SKIN_A.combo)
    await page.keyboard.press(PREVIOUS_SKIN_KEY)
    await expectApplied(null, null)
    expect((await probe(page)).selectedId).not.toBe(RANDOM_SKIN_ID)

    // 随机：每一下都换到另一套（候选含内置、不含当前），也从不落在「随机」上。三套里随机，十二下全都不重复当前的概率约 99%（拔线时用）。
    for (let i = 0; i < 12; i++) {
      const before = (await probe(page)).selectedId
      await page.keyboard.press(RANDOM_SKIN_KEY)
      await expect.poll(async () => (await probe(page)).selectedId, { message: `第 ${i + 1} 下随机：选中变了（不选当前）` }).not.toBe(before)
      expect((await probe(page)).selectedId).not.toBe(RANDOM_SKIN_ID)
    }
    const afterRandom = await probe(page)
    await expect.poll(async () => {
      const p = await probe(page)
      return p.appliedName
    }, { message: '随机之后游玩取到的皮肤就是选中的那一套' }).toBe(afterRandom.appliedName)

    // 先重绑再按：把「下一个」改成 F8。新键生效，旧键 Ctrl+Shift+T 不再有反应（读的是改键之后的绑定）。
    await page.keyboard.press(PREVIOUS_SKIN_KEY) // 先挪到一个确定的位置再比较
    await rebindGlobal(page, 'general', 'nextSkin', 'F8')
    const beforeOld = await probe(page)
    await page.keyboard.press(NEXT_SKIN_KEY)
    await page.waitForTimeout(400) // 负向断言：给旧键留出（本不该有的）反应时间
    expect((await probe(page)).selectedId, '旧键 Ctrl+Shift+T 改键后不再切皮肤').toBe(beforeOld.selectedId)
    await page.keyboard.press('F8')
    await expect.poll(async () => (await probe(page)).selectedId, { message: '新键 F8 切到下一个' }).not.toBe(beforeOld.selectedId)
    // 随机键没改：提示条额外行仍是 Ctrl+Shift+R；改了「随机」之后额外行跟着变见单测 `osd.test.mts`。
    await expect(page.getByTestId('osd-toast-shortcut')).toHaveText('随机皮肤：Ctrl-Shift-R')

    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`App.svelte` 的 `resolveDispatchBindings(overrides)` 改成 `resolveDispatchBindings({})`（不读改键）→ 「旧键不再切皮肤」红（旧键仍在、F8 不响应）；
    //       `globalHandlers.ts` 的 `nextSkin` 处理函数不调 `cycle` → 第一下 `expectApplied('alpha 39l')` 红；
    //       `cycleSkinId` 不跳过「随机」→ 选中落在「随机」上，`not.toBe(RANDOM_SKIN_ID)` 红；
    //       `selectRandomSkin` 候选含当前 → 十二下里有一下选中没变，poll 红（概率性，单测 `currentSkin.library.test.mts` 的随机用例是确定性的）；
    //       `App.svelte` 不传 `skins` 依赖（或不挂 `valueLabel`）→ 提示条的值是 id 而不是皮肤名，`expectOsd` 红。
  })

  test('T3 游玩画面：快捷键切到的皮肤真的用在游玩里；游玩中按皮肤键只改选中并出提示，画面离开游玩时才套用', async ({ page }, testInfo) => {
    test.setTimeout(150_000)
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await waitSkinRestored(page)
    await openSettings(page)
    await importSkin(page, SKIN_A, A_SHOWN)
    await importSkin(page, SKIN_B, B_SHOWN)
    await selectOption(skinSelect(page), { label: '内置默认外观' })
    await expect.poll(async () => (await probe(page)).appliedName).toBeNull()
    await closeSettings(page)

    // 选歌页上按「下一个」：内置 → alpha。
    await page.keyboard.press(NEXT_SKIN_KEY)
    await expect.poll(async () => (await probe(page)).appliedName).toBe('alpha 39l')

    const sampleCircle = async (info: TestInfo): Promise<Px> => {
      const stageBox = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
        return { width: el.clientWidth, height: el.clientHeight }
      })
      const transform = createOsuPlayfieldTransform(stageBox.width, stageBox.height)
      const [circle] = await seekAndSampleRingBeforeJudged(page, transform, MANAGE_CIRCLE.timeMs - 150, [20], info)
      return circle!
    }
    const near = (px: Px, c: { r: number; g: number; b: number }, tol = 6): boolean => Math.abs(px[0] - c.r) <= tol && Math.abs(px[1] - c.g) <= tol && Math.abs(px[2] - c.b) <= tol
    const startPlay = async (): Promise<void> => {
      const startButton = await prepareManageFixtureStartButton(page)
      await startButton.click()
      await page.getByTestId('playfield-stage').waitFor({ state: 'visible', timeout: 20000 })
      await waitForGameplayPlaying(page)
    }
    const leavePlay = async (): Promise<void> => {
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('pause-menu')).toBeVisible({ timeout: 10000 })
      await page.getByTestId('pause-quit').click()
      await expect(page.getByTestId('song-select')).toBeVisible({ timeout: 10000 })
    }

    // 第一局：快捷键选的 alpha，游玩画面里命中圈像素就是 alpha 的色（白色贴图 × Combo1）。
    await startPlay()
    const first = await sampleCircle(testInfo)
    expect(near(first, normalised(SKIN_A.combo)), `第一局命中圈像素应是 alpha 的色 ${JSON.stringify(normalised(SKIN_A.combo))}，实际 ${JSON.stringify(first)}`).toBe(true)

    // 游玩中按「下一个」（alpha → Beta）：选中立即变、提示条出 Beta；游玩用的皮肤（连击色与命中圈像素）仍是 alpha——挂起到离开游玩时才套用（票面裁定 5）。
    await page.keyboard.press(NEXT_SKIN_KEY)
    await expectOsd(page, B_SHOWN)
    const during = await probe(page)
    expect(during.appliedName, '游玩中套用的皮肤没换').toBe('alpha 39l')
    expect(during.comboColour0, '游玩中连击色没换').toEqual(normalised(SKIN_A.combo))
    const duringPx = await sampleCircle(testInfo)
    expect(near(duringPx, normalised(SKIN_A.combo)), `游玩中命中圈像素仍是 alpha 的色，实际 ${JSON.stringify(duringPx)}`).toBe(true)
    expect(errors, `游玩中切皮肤不应有页面错误:\n${errors.join('\n')}`).toEqual([])

    // 离开游玩：挂起的选择这时套用，游玩用的皮肤换成 Beta。
    await leavePlay()
    await expect.poll(async () => (await probe(page)).appliedName).toBe('Beta 39l')
    expect((await probe(page)).comboColour0).toEqual(normalised(SKIN_B.combo))

    // 第二局：游玩画面里命中圈像素是 Beta 的色。
    await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
    await startPlay()
    const second = await sampleCircle(testInfo)
    expect(near(second, normalised(SKIN_B.combo)), `第二局命中圈像素应是 Beta 的色 ${JSON.stringify(normalised(SKIN_B.combo))}，实际 ${JSON.stringify(second)}`).toBe(true)
    await leavePlay()

    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`currentSkin.ts` 的 `applyUserSkin` 去掉挂起（游玩中也 `setUserSkinNow`）→ 游玩中 `appliedName` 变成 Beta，「游玩中套用的皮肤没换」红
    //       （游玩中清纹理缓存还可能抛 not preloaded，`errors` 也红）；
    //       `selectSkin` 去掉 `applyUserSkin` → 第一局像素不是 alpha 的色，红；
    //       `setSkinApplyDeferred(false)` 不套用挂起的 `pendingUserSkin` → 离开游玩后 `appliedName` 仍是 alpha，红。
  })

  test('T4 迁移：旧版本的单条导入皮肤（真实 IndexedDB 里的旧记录）刷新后成为库里的一条、被选中、旧记录被删', async ({ page }) => {
    test.setTimeout(60_000)
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await waitSkinRestored(page) // 应用启动时的恢复已经跑过一遍，旧记录的库与 store 已经建好

    // 造一份旧版本的记录：`osu-web-skin/imported` 的键 `current`，值 `{ data, name, importedAt }`。
    const bytes = [...buildSkinOsk(SKIN_LEGACY)]
    await page.evaluate(
      ({ arr, name }) =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open('osu-web-skin')
          open.onerror = () => reject(open.error)
          open.onsuccess = () => {
            const db = open.result
            const tx = db.transaction('imported', 'readwrite')
            tx.objectStore('imported').put({ data: new Uint8Array(arr).buffer, name, importedAt: 111 }, 'current')
            tx.oncomplete = () => {
              db.close()
              resolve()
            }
            tx.onerror = () => reject(tx.error)
          }
        }),
      { arr: bytes, name: SKIN_LEGACY.name },
    )
    const legacyCount = (): Promise<number> =>
      page.evaluate(
        () =>
          new Promise<number>((resolve, reject) => {
            const open = indexedDB.open('osu-web-skin')
            open.onerror = () => reject(open.error)
            open.onsuccess = () => {
              const db = open.result
              const req = db.transaction('imported', 'readonly').objectStore('imported').count()
              req.onsuccess = () => {
                db.close()
                resolve(req.result)
              }
              req.onerror = () => reject(req.error)
            }
          }),
      )
    expect(await legacyCount(), '前置：旧记录已写入').toBe(1)

    await reloadToSongSelect(page)
    await waitSkinRestored(page)
    const migrated = await probe(page)
    expect(migrated.list, '旧的那一套成了库里的一条').toEqual(['内置默认外观', '随机皮肤', 'Legacy 39l'])
    expect(migrated.appliedName).toBe('Legacy 39l')
    expect(migrated.comboColour0, '游玩取到的连击色是旧皮肤的').toEqual(normalised(SKIN_LEGACY.combo))
    expect(migrated.selectedId).not.toBe(BUILTIN_SKIN_ID)
    await expect.poll(legacyCount, { message: '旧记录最后被删' }).toBe(0)

    // 再刷新一次：没有旧记录可迁了，库里那一条与选中都还在（选中经设置写回，防抖 100 ms 之后）。
    await expect.poll(() => storedSkinId(page), { message: '迁移设的选中写回了设置' }).toBe(migrated.selectedId)
    await reloadToSongSelect(page)
    await waitSkinRestored(page)
    const again = await probe(page)
    expect(again.list).toEqual(['内置默认外观', '随机皮肤', 'Legacy 39l'])
    expect(again.selectedId).toBe(migrated.selectedId)
    expect(again.appliedName).toBe('Legacy 39l')

    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
    // 拔线：`restoreCurrentSkin` 去掉 `await migrateLegacyRecord()` → 刷新后 `list` 里没有 Legacy 39l，红；
    //       迁移的 `deleteLegacy` 提前（写库之后立刻删）不影响本条，由单测 `currentSkin.library.test.mts` 的顺序断言覆盖；
    //       迁移不设选中 → `appliedName` 是 null，红。
  })
})
