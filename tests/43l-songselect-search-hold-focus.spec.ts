// 43l 号票（DEBTS D104 + D180 + D181）：选歌页搜索框「常驻焦点」，键入在选歌页任何地方都进搜索框并筛选。
//
// 官方：`Screens/Select/FilterControl.cs:132` `HoldFocus = true`；`FocusedTextBox.cs:103` `RequestsFocus => HoldFocus`；框架每帧在没有焦点持有者时
// 把焦点交给第一个 `RequestsFocus` 的 drawable（`InputManager.cs:506-507,1085-1098`）。规则、官方出处与本仓的 DOM 差异（D-1…D-9）见
// `.scratch/rebuild/lane-reports-2026-10-01/43l-evidence/phase1-design.md` 与 `src/screens/songSelectSearchFocus.ts` 头注释；
// 官方「焦点控件只处理它自己处理的键」见 `src/screens/textBoxKeys.ts` 头注释。
//
// 断言组（每条的拔线变异写在 `.scratch/rebuild/lane-reports-2026-10-01/43l-evidence/` 的变异表里）：
//   TC1 ENTRY      有库时搜索框拿到焦点且不画环（包括刷新后）；空库时输入禁用、无焦点、无页面错误。
//   TC2 BODY       焦点在 body：从第一个字符起就进搜索框并筛选。
//   TC2b CARET     转发时光标折叠在中间 ⇒ 先带到末尾；有选区 ⇒ 选区保留（设计 D-8）。
//   TC3 PARKED     键盘把焦点停在筛选栏控件 / 行 / 页脚按钮上：打字进搜索框（下拉的字母预选不得生效）。
//   TC4 CLICK      真鼠标点这些控件（下拉用真鼠标开弹层 + 键盘选定）：落定后焦点就在搜索框，随后打字进搜索框。
//   TC5 PANELS     Options / Mods 面板开着：打字不进选歌页搜索框。
//   TC6 DIALOGS    确认框打开后焦点在框里、打字不进搜索框、Esc 取消后焦点回搜索框。
//   TC7 OTHER      页面里别的文本框 / textarea / contenteditable 有焦点：字进它们，不转发。
//   TC8 TAB        Tab 不被拉回；Tab / Shift+Tab 到搜索框时画环，静息焦点不画环。
//   TC9 SHORTCUTS  停放焦点上 Ctrl / Alt 组合键不转发；F2 不进搜索框。
//   TC10 MOD-HOTKEY mod 热键只属于 Mods 浮层（leader 裁定第 7 条）；Ctrl / Alt / 按键重复不触发。
//   TC11 IME       点击后的输入法组合落进搜索框；停放焦点上组合中的键不挪焦点、不 preventDefault；Mods 搜索框里的组合不进主搜索框。
//   TC12 SHELL     焦点在工具栏按钮上：打字进选歌页搜索框（32c 2b 审查第 3 条）；设置页开着：打字不进选歌页搜索框（32c 第二阶段）。
//   TC13 OPENER    面板关闭后的焦点（Q1）：键盘激活打开 → 页脚按钮；鼠标打开 → 搜索框；关闭方式不参与。
//   TC14 COARSE    触屏设备（`(pointer: coarse)`）入口不自动聚焦（官方 `allowImmediateFocus`）。
//   TC15 SELECTION 拖选文字后的 click 不抢焦点、选区保留。
//   TC16 DELETE    Delete / Shift+Delete 的规则（Q2）；其他文本框里 Delete 永远是原生。
//   TC17 CTRL-T    搜索框有焦点时 Ctrl+T 照常切换工具栏（D181）。
//   TC18 MODS-OPEN Mods 浮层打开时焦点进 Mods 搜索框（D180），设置关掉就不进；程序放进去的焦点不画环（官方 `FocusedTextBox.OnFocus`），
//                  玩家自己 Tab 回来 / 点进去时环照旧。
//
// 43o 改动（原因码 C1；见 `.scratch/rebuild/lane-reports-2026-10-01/43o-evidence/phase1-design.md` §5.3）：夹具是三份单难度谱面，默认结构下它们是三个集合面板，
// 只有选中展开的那一个有难度面板——库里有几份、筛选后剩几份都按 `beatmap-set` 数（TC1、TC2、`songSelectWithLibrary`）。
// TC3、TC4 的行类目标里补上 `beatmap-set`（停放焦点、真点击都要把焦点收回搜索框），`beatmap-row` 的 `nth(1)` 改点 `beatmap-set` 的 `nth(1)`
// （难度面板现在只剩一个）；分组标题 `group-header` 只在分组时才有，单独加 TC3b、TC4b 两条覆盖（按艺术家分组，三份夹具同一艺术家 ⇒ 一个分组标题）。
//
// 43m-a 改动（原因：点已选中的难度面板 = 开局，官方 `BeatmapCarousel.cs:380-385`）：TC4 的点击表里去掉 `beatmap-row`——默认结构下唯一挂载的难度面板
// 就是选中行，点它会进游玩屏；「真点难度行、焦点收回搜索框」改在同一用例末尾的平铺列表里点一个**未选中**的行来覆盖（覆盖面不变，多切一次排序）。
// TC6 的开头只要求「有选中行」，点击换成 `clickUnlessSelected`（已选中就不点），焦点收回的断言本就不在它这条上。
import { selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { setCheckboxInSettings } from './helpers/fountain05c'
import { gotoSongSelect } from './helpers/navigation'
import { openSongSelectMods, openSongSelectOptions } from './helpers/songSelect43d'
import { clickUnlessSelected, useFlatCarousel } from './helpers/songSelect43o'
import { FIXTURE_FILES, activeTestId, blurToBody, clearSearch, modSearchRingVisible, mountTemp, searchRingVisible, songSelectWithLibrary } from './helpers/songSelect43l'

test.use({ viewport: { width: 1280, height: 720 } })

const search = (page: Page) => page.getByTestId('search-input')

/** 失败信息带上实际焦点，读起来是「应在 X，实在 Y」。 */
async function expectActive(page: Page, expected: string, what: string): Promise<void> {
  await expect
    .poll(() => activeTestId(page), { message: `${what}：焦点应在 ${expected}`, timeout: 5000 })
    .toBe(expected)
}

test('TC1 ENTRY：有库时搜索框拿到焦点且不画环；刷新后同样；空库时输入禁用、无焦点、无页面错误', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await expect(search(page), '空库：输入禁用').toBeDisabled()
  expect(await activeTestId(page), '空库：搜索框不可能有焦点').not.toBe('search-input')

  await page.getByTestId('osz-file-input').setInputFiles(FIXTURE_FILES)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3, { timeout: 60_000 })
  await expectActive(page, 'search-input', '导入完成、控件第一次可用')
  expect(await searchRingVisible(page), '静息焦点不画环（官方聚焦的文本框没有环）').toBe(false)

  // 刷新：曲库已在 IndexedDB 里，没有任何交互，控件一可用就该有焦点。
  await gotoSongSelect(page)
  await expect(page.getByTestId('beatmap-set')).toHaveCount(3, { timeout: 60_000 })
  await expectActive(page, 'search-input', '刷新后控件第一次可用')
  expect(await searchRingVisible(page)).toBe(false)
  expect(errors).toEqual([])
})

test('TC2 BODY：焦点在 body，从第一个字符起打字进搜索框并筛选', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await blurToBody(page)
  await page.keyboard.type('43l focus 01')
  await expect(search(page), '第一个字符起就进搜索框，没有丢字').toHaveValue('43l focus 01')
  await expect(page.getByTestId('beatmap-set')).toHaveCount(1)
  expect(errors).toEqual([])
})

test('TC2b CARET（设计 D-8）：转发时光标折叠在中间 ⇒ 先带到末尾再输入；有选区 ⇒ 选区保留，字替换选区', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  const caret = (start: number, end: number) => search(page).evaluate((el: HTMLInputElement, [s, e]) => el.setSelectionRange(s, e), [start, end] as const)

  // 官方光标永远在末尾（`SearchTextBox.cs:27-29`）；本仓在 43m 接管方向键之前保留原生光标移动，所以只在折叠时带到末尾。
  await search(page).fill('xy')
  await caret(0, 0)
  await page.getByTestId('sort-direction').focus()
  await page.keyboard.press('z')
  await expect(search(page), '光标原在开头、折叠：字落在末尾').toHaveValue('xyz')

  await caret(0, 3)
  await page.getByTestId('sort-direction').focus()
  await page.keyboard.press('q')
  await expect(search(page), '有选区：转发不毁选区，字替换选区').toHaveValue('q')
  expect(errors).toEqual([])
})

const PARKED: [string, (page: Page) => ReturnType<Page['getByTestId']>][] = [
  ['sort-select', (p) => p.getByTestId('sort-select')],
  ['group-select', (p) => p.getByTestId('group-select')],
  ['sort-direction', (p) => p.getByTestId('sort-direction')],
  ['beatmap-set', (p) => p.getByTestId('beatmap-set').first()],
  ['beatmap-row', (p) => p.getByTestId('beatmap-row').first()],
  ['footer-back', (p) => p.getByTestId('footer-back')],
  ['footer-mods', (p) => p.getByTestId('footer-mods')],
]

test('TC3 PARKED：键盘把焦点停在筛选栏控件、行、页脚按钮上，打字进搜索框', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  const sortBefore = await page.getByTestId('sort-select').getAttribute('data-value')
  const groupBefore = await page.getByTestId('group-select').getAttribute('data-value')
  for (const [id, locate] of PARKED) {
    await clearSearch(page)
    await locate(page).focus()
    await expectActive(page, id, `前提：${id} 拿到了停放焦点`)
    await page.keyboard.type('f01')
    await expect(search(page), `${id} 上打字应进搜索框，一个字符都不丢`).toHaveValue('f01')
    await expectActive(page, 'search-input', `${id} 上打字之后`)
  }
  // 下拉的字母预选没有生效：值没变。
  expect(await page.getByTestId('sort-select').getAttribute('data-value')).toBe(sortBefore)
  expect(await page.getByTestId('group-select').getAttribute('data-value')).toBe(groupBefore)
  expect(errors).toEqual([])
})

test('TC3b PARKED（43o）：分组标题和集合面板上键盘停放焦点，打字进搜索框', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await selectOption(page.getByTestId('group-select'), 'artist')
  await expect(page.getByTestId('group-header'), '三份夹具同一艺术家 ⇒ 一个分组标题').toHaveCount(1)
  const targets: [string, (p: Page) => ReturnType<Page['getByTestId']>][] = [
    ['group-header', (p) => p.getByTestId('group-header').first()],
    ['beatmap-set', (p) => p.getByTestId('beatmap-set').first()],
  ]
  for (const [id, locate] of targets) {
    await clearSearch(page)
    await locate(page).focus()
    await expectActive(page, id, `前提：${id} 拿到了停放焦点`)
    await page.keyboard.type('f01')
    await expect(search(page), `${id} 上打字应进搜索框，一个字符都不丢`).toHaveValue('f01')
    await expectActive(page, 'search-input', `${id} 上打字之后`)
  }
  expect(errors).toEqual([])
})

test('TC4b CLICK（43o）：真鼠标点集合面板、点分组标题之后焦点就在搜索框', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await selectOption(page.getByTestId('group-select'), 'artist')
  await expect(page.getByTestId('group-header')).toHaveCount(1)
  await page.getByTestId('beatmap-set').nth(1).click()
  await expectActive(page, 'search-input', '真点击集合面板之后')
  await page.getByTestId('group-header').first().click()
  await expectActive(page, 'search-input', '真点击分组标题之后')
  await page.keyboard.type('f01')
  await expect(search(page)).toHaveValue('f01')
  expect(errors).toEqual([])
})

test('TC4 CLICK：真鼠标点控件之后焦点就在搜索框（下拉：真鼠标开弹层、键盘选定），随后打字进搜索框', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  const clickable: [string, (p: Page) => ReturnType<Page['getByTestId']>][] = [
    ['sort-direction', (p) => p.getByTestId('sort-direction')],
    ['beatmap-set', (p) => p.getByTestId('beatmap-set').nth(1)],
    // 43m-a：`beatmap-row` 不在这张表里了——默认结构下唯一挂载的难度面板就是选中的那一行，点它 = 开局（官方 `BeatmapCarousel.cs:380-385`）；
    // 「真点难度行」改在本用例末尾的平铺列表里点一个没选中的行。
  ]
  for (const [id, locate] of clickable) {
    await locate(page).click()
    await expectActive(page, 'search-input', `真点击 ${id} 之后`)
  }
  await page.keyboard.type('f01')
  await expect(search(page)).toHaveValue('f01')

  // 下拉：真鼠标点开弹层（弹层开着时页面收不到键盘事件），方向键 + Enter 在弹层里选定，`change` 之后焦点收回搜索框。
  for (const id of ['sort-select', 'group-select']) {
    const select = page.getByTestId(id)
    const before = await select.getAttribute('data-value')
    await select.click()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect.poll(() => select.getAttribute('data-value'), { message: `前提：${id} 的值真的被改了` }).not.toBe(before)
    await expectActive(page, 'search-input', `鼠标开弹层、选定 ${id} 之后`)
  }
  await clearSearch(page)
  await page.keyboard.type('x01')
  await expect(search(page)).toHaveValue('x01')

  // 真点难度行：换成平铺列表（每个难度一行、全部可见），点一个没选中的行（点它只选中；点已选中的行 = 开局，不属于这条用例）。
  await clearSearch(page) // 上一步打进去的 'x01' 把列表筛空了，先清掉
  await useFlatCarousel(page)
  const unselectedRow = page.locator('[data-testid="beatmap-row"]:not(.active)').first()
  await expect(unselectedRow, '前提：平铺列表里有没选中的难度行').toBeVisible()
  await unselectedRow.click()
  await expectActive(page, 'search-input', '真点击未选中的 beatmap-row 之后')
  await clearSearch(page)
  await page.keyboard.type('y01')
  await expect(search(page)).toHaveValue('y01')
  expect(errors).toEqual([])
})

test('TC5 PANELS：Options / Mods 面板开着时，打字不进选歌页搜索框', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  // 阳性对照：没有面板时，焦点在 body 上打字会进搜索框。没有这一步，下面的「不进」在没有常驻焦点的实现上也是空真。
  await blurToBody(page)
  await page.keyboard.type('a')
  await expect(search(page), '对照：无面板、焦点在 body，字进搜索框').toHaveValue('a')
  await clearSearch(page)
  await openSongSelectOptions(page)
  await page.keyboard.type('zzz')
  await expect(search(page), 'Options 开着：打字不进搜索框').toHaveValue('')
  await expect(page.getByTestId('options-panel')).toBeVisible()
  await page.getByTestId('footer-options-close').click()
  await expect(page.getByTestId('options-panel')).toHaveCount(0)

  await openSongSelectMods(page)
  await page.locator('[data-testid="mods-overlay"] h2').click() // 焦点离开 Mods 搜索框，落到 body
  await page.keyboard.type('zzz')
  await expect(search(page), 'Mods 开着、焦点在 body：打字不进选歌页搜索框').toHaveValue('')
  // 对照：焦点在 Mods 搜索框里时，字进它。
  await page.getByTestId('mod-panel-search').click()
  await page.keyboard.type('hard')
  await expect(page.getByTestId('mod-panel-search')).toHaveValue('hard')
  await expect(search(page)).toHaveValue('')
  expect(errors).toEqual([])
})

test('TC6 DIALOGS：确认框打开后焦点在框里、打字不进搜索框、Esc 取消后焦点回搜索框', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：唯一挂载的行是已选中的，点它 = 开局；这里只要「有选中行」，点击焦点收回的断言归 TC4
  await expectActive(page, 'search-input', '前提：焦点在搜索框')
  await page.keyboard.press('Shift+Delete')
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  await expect(page.getByTestId('confirm-dialog-cancel'), '确认框打开后焦点移进框里（落在「取消」钮上，不落在对话框容器上，见 SongSelect.svelte 的说明）').toBeFocused()
  await page.keyboard.type('qq')
  await expect(search(page), '确认框开着：打字不进搜索框').toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('confirm-dialog'), '焦点在框内，Esc 才取消得了').toHaveCount(0)
  await expectActive(page, 'search-input', '确认框取消之后')

  expect(errors).toEqual([])
})

test('TC7 OTHER：别的文本框 / textarea / contenteditable 有焦点时，字进它们，不转发给搜索框', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await mountTemp(page, 'input', 'tmp43l-input')
  await mountTemp(page, 'textarea', 'tmp43l-textarea')
  await mountTemp(page, 'contenteditable', 'tmp43l-ce')
  for (const id of ['tmp43l-input', 'tmp43l-textarea', 'tmp43l-ce']) {
    await page.locator(`#${id}`).focus()
    await page.keyboard.type('abc')
    const value = await page.evaluate((elementId) => {
      const el = document.getElementById(elementId) as HTMLInputElement | HTMLElement
      return 'value' in el ? (el as HTMLInputElement).value : el.textContent
    }, id)
    expect(value, `${id} 里应有 abc`).toBe('abc')
    expect(await activeTestId(page)).toBe(id)
    await expect(search(page), `${id} 有焦点时搜索框不该收到字`).toHaveValue('')
  }
  expect(errors).toEqual([])
})

test('TC8 TAB：Tab 不被拉回；Tab / Shift+Tab 到搜索框时画环，静息焦点不画环', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await expectActive(page, 'search-input', '前提：入口焦点')
  expect(await searchRingVisible(page), '静息焦点不画环').toBe(false)

  await page.keyboard.press('Tab')
  const next = await activeTestId(page)
  expect(next, 'Tab 离开了搜索框').not.toBe('search-input')
  await page.waitForTimeout(400)
  expect(await activeTestId(page), 'Tab 之后焦点不被拉回搜索框（绝不监听 focusout 去拉焦点）').toBe(next)

  await page.keyboard.press('Shift+Tab')
  await expectActive(page, 'search-input', 'Shift+Tab 回到搜索框')
  expect(await searchRingVisible(page), '玩家自己 Tab 进搜索框：环要显示').toBe(true)

  await page.getByTestId('sort-direction').click()
  await expectActive(page, 'search-input', '点击落定后收回焦点')
  expect(await searchRingVisible(page), '程序放回去的静息焦点不画环').toBe(false)
  expect(errors).toEqual([])
})

test('TC9 SHORTCUTS：停放焦点上 Ctrl / Alt 组合键不转发；F2 不进搜索框', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await page.getByTestId('sort-direction').focus()
  for (const combo of ['Control+a', 'Alt+x', 'Control+Backspace']) {
    await page.keyboard.press(combo)
    expect(await activeTestId(page), `${combo} 不转发，焦点不动`).toBe('sort-direction')
    await expect(search(page)).toHaveValue('')
  }
  // 对照：同一个停放焦点上，普通字符确实会转发。
  await page.keyboard.press('x')
  await expect(search(page)).toHaveValue('x')

  await clearSearch(page)
  await expectActive(page, 'search-input', '前提')
  await page.keyboard.press('F2')
  await expect(search(page), 'F2 不是文字，不进搜索框').toHaveValue('')
  expect(errors).toEqual([])
})

test('TC10 MOD-HOTKEY：mod 字母热键只属于 Mods 浮层；Ctrl / Alt / 按键重复不触发', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  const summary = page.getByTestId('footer-mods-summary-mods')

  // 空闲态：字母进搜索框，不切 mod。焦点要**停在按钮上**（不是搜索框）：焦点在搜索框里时文本框自己吃掉字母，
  // 热键处理器的「焦点控件已处理」判断会挡住它，恢复空闲态热键的变异也看不出来（43l 变异 m05 第一次跑时抓到的）。
  await page.getByTestId('sort-direction').focus()
  await page.keyboard.press('q')
  await expect(search(page), '空闲态的字母进搜索框').toHaveValue('q')
  await expect(summary, '空闲态的字母不切 mod').toHaveText('')
  await clearSearch(page)

  // Mods 浮层开着、焦点不在文本框：字母是 mod 热键（对照）。先验证带 Ctrl / Alt / 重复的都不触发。
  await openSongSelectMods(page)
  await page.getByTestId('footer-mods-close').focus()
  const activeChips = page.locator('[data-testid^="mod-chip-"].active')
  await page.keyboard.press('Control+q')
  await page.keyboard.press('Alt+q')
  await page.getByTestId('footer-mods-close').dispatchEvent('keydown', { key: 'q', code: 'KeyQ', repeat: true, bubbles: true })
  await page.waitForTimeout(200)
  await expect(activeChips, 'Ctrl / Alt / 重复的 q 不触发热键（ModColumn.cs:348-349）').toHaveCount(0)
  await page.keyboard.press('q')
  await expect(activeChips, '对照：普通 q 触发了某个 mod').toHaveCount(1)
  const afterQ = (await summary.textContent()) ?? ''
  expect(afterQ.trim(), '对照：页脚摘要里有了那个 mod').not.toBe('')

  // Mods 搜索框有焦点时字母归搜索框，不切 mod（搜索会把不匹配的卡片筛掉，所以读页脚摘要，不数 .active）。
  await page.getByTestId('mod-panel-search').click()
  await page.keyboard.type('w')
  await expect(page.getByTestId('mod-panel-search')).toHaveValue('w')
  await expect(summary, '搜索框里的字母不切 mod').toHaveText(afterQ)
  expect(errors).toEqual([])
})

test('TC11 IME：点击后的输入法组合落进搜索框；停放焦点上组合中的键不挪焦点、不 preventDefault；Mods 搜索框里的组合不进主搜索框', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  const cdp = await page.context().newCDPSession(page)

  // (a) 点一下按钮（T2 收回焦点），CDP 组合 `ni` 再提交 `你好`：落进搜索框。
  await page.getByTestId('sort-direction').click()
  await expectActive(page, 'search-input', '前提：点击后焦点收回搜索框')
  await cdp.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 })
  await cdp.send('Input.insertText', { text: '你好' })
  await expect(search(page), '输入法组合提交的文字进了搜索框').toHaveValue('你好')

  // (b) 停放焦点：组合中的 keydown（isComposing / keyCode 229）不转发、不 preventDefault。
  await search(page).fill('')
  await page.getByTestId('sort-direction').focus()
  const results = await page.evaluate(() => {
    const target = document.querySelector<HTMLElement>('[data-testid="sort-direction"]')!
    const composing = new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', isComposing: true, bubbles: true, cancelable: true })
    const processKey = new KeyboardEvent('keydown', { key: 'Process', code: 'KeyN', keyCode: 229, bubbles: true, cancelable: true })
    const a = target.dispatchEvent(composing)
    const b = target.dispatchEvent(processKey)
    return { notPrevented: a && b, active: document.activeElement?.getAttribute('data-testid') }
  })
  expect(results.notPrevented, '组合中的键没有被 preventDefault').toBe(true)
  expect(results.active, '组合中的键不挪焦点').toBe('sort-direction')

  // (c) Mods 搜索框里的组合属于 Mods 搜索框。
  await page.getByTestId('footer-mods').click()
  await expect(page.getByTestId('mod-panel-search')).toBeFocused()
  await cdp.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 })
  await cdp.send('Input.insertText', { text: '你' })
  await expect(page.getByTestId('mod-panel-search')).toHaveValue('你')
  await expect(search(page)).toHaveValue('')
  expect(errors).toEqual([])
})

test('TC12 SHELL：工具栏按钮上打字进选歌页搜索框；设置页开着时，打字不进选歌页搜索框', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  // 阳性对照：壳层没动时，焦点在 body 上打字会进搜索框（否则下面的「不进」是空真）。
  await blurToBody(page)
  await page.keyboard.type('a')
  await expect(search(page), '对照：壳层没动、焦点在 body，字进搜索框').toHaveValue('a')
  await clearSearch(page)

  // 焦点在工具栏按钮上打字：字照官方进选歌页的搜索框（工具栏按钮不持有焦点，选歌页搜索框 HoldFocus，`FilterControl.cs:132`；32c 2b 审查第 3 条）。
  await page.getByTestId('toolbar-notifications').focus()
  await page.keyboard.type('zzz')
  await expect(search(page), '焦点在工具栏按钮：照官方进搜索框（工具栏按钮不持有焦点，FilterControl.cs:132 HoldFocus；32c 2b 审查第 3 条）').toHaveValue('zzz')
  await clearSearch(page)

  // 设置开着、焦点在 body：打的字进设置的搜索框，不进选歌页的搜索框（官方 `SettingsPanel.cs:190-191` HoldFocus，32c 第二阶段）。
  // 旧断言是「不转发」（D109 之前的权宜探针）：抽屉开着时搜索框常驻焦点之后，那个结论不再成立。
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await blurToBody(page)
  await page.keyboard.type('zzz')
  await expect(page.getByTestId('settings-search'), '设置开着、焦点在 body：字进设置的搜索框').toHaveValue('zzz')
  await expect(search(page), '设置开着：选歌页的搜索框不接字').toHaveValue('')
  expect(errors).toEqual([])
})

test('TC12b SHELL：点唱机浮层开着时，打字不进选歌页搜索框', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await blurToBody(page)
  await page.keyboard.type('a')
  await expect(search(page), '对照：浮层没开、焦点在 body，字进搜索框').toHaveValue('a')
  await clearSearch(page)
  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()
  await page.keyboard.type('zzz')
  await expect(search(page), '点唱机浮层开着：不转发').toHaveValue('')
  expect(errors).toEqual([])
})

test.describe('TC13 OPENER（leader 裁定 2026-10-16 Q1）：面板关闭后的焦点', () => {
  for (const [panel, button, overlay, close] of [
    ['Mods', 'footer-mods', 'mods-overlay', 'footer-mods-close'],
    ['Options', 'footer-options', 'options-panel', 'footer-options-close'],
  ] as const) {
    test(`${panel}：鼠标打开 ⇒ 关闭后焦点在搜索框（关闭方式：关闭钮 / 页脚返回 / Esc）`, async ({ page }) => {
      const errors = collectPageErrors(page)
      await songSelectWithLibrary(page)
      for (const how of ['close-button', 'footer-back', 'escape'] as const) {
        await page.getByTestId(button).click()
        await expect(page.getByTestId(overlay)).toBeVisible()
        if (how === 'close-button') await page.getByTestId(close).click()
        else if (how === 'footer-back') await page.getByTestId('footer-back').click()
        else await page.keyboard.press('Escape')
        await expect(page.getByTestId(overlay)).toHaveCount(0)
        await expectActive(page, 'search-input', `${panel} 鼠标打开、${how} 关闭`)
      }
      expect(errors).toEqual([])
    })

    test(`${panel}：键盘激活页脚按钮打开 ⇒ 关闭后焦点还给那个按钮（关闭方式：关闭钮 / 页脚返回 / Esc）`, async ({ page }) => {
      const errors = collectPageErrors(page)
      await songSelectWithLibrary(page)
      // 对照：同一个面板鼠标打开、关闭后焦点在搜索框。判别靠的是「怎么打开的」，所以这一步放在前面：
      // 没有它，「键盘打开 ⇒ 焦点回按钮」在没有这条规则的旧实现上也成立，不能证明本条规则存在。
      await page.getByTestId(button).click()
      await expect(page.getByTestId(overlay)).toBeVisible()
      await page.getByTestId(close).click()
      await expect(page.getByTestId(overlay)).toHaveCount(0)
      await expectActive(page, 'search-input', `对照：${panel} 鼠标打开后关闭`)
      for (const how of ['close-button', 'footer-back', 'escape'] as const) {
        await page.getByTestId(button).focus()
        await page.keyboard.press('Enter')
        await expect(page.getByTestId(overlay)).toBeVisible()
        if (how === 'close-button') await page.getByTestId(close).click()
        else if (how === 'footer-back') await page.getByTestId('footer-back').click()
        else await page.keyboard.press('Escape')
        await expect(page.getByTestId(overlay)).toHaveCount(0)
        await expectActive(page, button, `${panel} 键盘打开、${how} 关闭`)
      }
      expect(errors).toEqual([])
    })
  }
})

test('TC14 COARSE：触屏设备（pointer: coarse）入口不自动聚焦搜索框；同一份曲库在桌面上下文里会聚焦（对照）', async ({ browser, baseURL }) => {
  const viewport = { width: 1280, height: 720 }
  // 对照：桌面（细指针）上下文，入口聚焦。
  const desktop = await browser.newContext({ baseURL: baseURL ?? undefined, viewport })
  try {
    const page = await desktop.newPage()
    const errors = collectPageErrors(page)
    await songSelectWithLibrary(page)
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), '前提：桌面上下文是细指针').toBe(false)
    await expectActive(page, 'search-input', '对照：桌面入口聚焦')
    expect(errors).toEqual([])
  } finally {
    await desktop.close()
  }
  const touch = await browser.newContext({ baseURL: baseURL ?? undefined, viewport, hasTouch: true, isMobile: true })
  try {
    const page = await touch.newPage()
    const errors = collectPageErrors(page)
    await songSelectWithLibrary(page)
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), '前提：这个上下文是粗指针').toBe(true)
    await page.waitForTimeout(500)
    expect(await activeTestId(page), '触屏设备不抢焦点（会弹出屏幕键盘）').not.toBe('search-input')
    expect(errors).toEqual([])
  } finally {
    await touch.close()
  }
})

test('TC15 SELECTION：拖选文字后的 click 不抢焦点、选区保留；点空白处选区消失后焦点收回', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await mountTemp(page, 'p', 'tmp43l-text', '这是一段用来拖选的文字 this is a paragraph of selectable text for the drag')
  const box = (await page.locator('#tmp43l-text').boundingBox())!
  await page.mouse.move(box.x + 12, box.y + 12)
  await page.mouse.down()
  await page.mouse.move(box.x + 260, box.y + 12, { steps: 8 })
  await page.mouse.up()
  const selected = await page.evaluate(() => getSelection()?.toString().length ?? 0)
  expect(selected, '前提：真的拖出了选区').toBeGreaterThan(0)
  await page.waitForTimeout(300)
  expect(await activeTestId(page), '有选区时 click 不抢焦点').not.toBe('search-input')
  expect(await page.evaluate(() => getSelection()?.toString().length ?? 0), '选区保留').toBe(selected)

  // 对照：在文字上点一下，选区消失，焦点收回搜索框（证明上面不是「T2 在这个环境里根本不工作」）。
  // 注意不能点按钮：点不可选中的按钮不会清掉已有的选区，T2 照样不抢。
  await page.mouse.click(box.x + 400, box.y + 12)
  expect(await page.evaluate(() => getSelection()?.toString().length ?? 0), '前提：这一下点击清掉了选区').toBe(0)
  await expectActive(page, 'search-input', '选区消失后的普通点击收回焦点')
  expect(errors).toEqual([])
})

test('TC16 DELETE（leader 裁定 Q2）：搜索框里 Shift+Delete 开确认框；无修饰 Delete 只在光标折叠且在末尾（含空框）时开；其他文本框永远是原生', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  const dialog = page.getByTestId('confirm-dialog')
  const cancelWithEscape = async () => {
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expectActive(page, 'search-input', '确认框取消后')
  }

  // 空框：光标在末尾（框空），Delete 开框。
  await expectActive(page, 'search-input', '前提')
  await page.keyboard.press('Delete')
  await expect(dialog, '空框、无修饰 Delete：开确认框').toBeVisible()
  await cancelWithEscape()

  // 有字、光标在末尾：开框。
  await search(page).fill('43l focus 01')
  await page.keyboard.press('Delete')
  await expect(dialog, '光标在末尾：开确认框').toBeVisible()
  await cancelWithEscape()
  await expect(search(page), '开框没有改文字').toHaveValue('43l focus 01')

  // 光标在中间：原生删字符，不开框。
  await search(page).evaluate((el: HTMLInputElement) => el.setSelectionRange(2, 2))
  await page.keyboard.press('Delete')
  await expect(search(page), '光标在中间：原生删掉光标后一个字符').toHaveValue('43 focus 01')
  await expect(dialog).toHaveCount(0)

  // 有选区：原生删选区，不开框。
  await search(page).evaluate((el: HTMLInputElement) => el.setSelectionRange(0, 3))
  await page.keyboard.press('Delete')
  await expect(search(page), '有选区：原生删选区').toHaveValue('focus 01')
  await expect(dialog).toHaveCount(0)

  // Shift+Delete：光标在中间也开框，且不剪切文字。
  await search(page).evaluate((el: HTMLInputElement) => el.setSelectionRange(2, 2))
  await page.keyboard.press('Shift+Delete')
  await expect(dialog, 'Shift+Delete 从搜索框触发').toBeVisible()
  await cancelWithEscape()
  await expect(search(page)).toHaveValue('focus 01')

  // 其他文本框：Delete 永远是原生，Shift+Delete 是剪切，都不开框。
  await mountTemp(page, 'input', 'tmp43l-input')
  await page.locator('#tmp43l-input').focus()
  await page.keyboard.type('abc')
  await page.keyboard.press('Delete')
  await page.keyboard.press('Shift+Delete')
  await page.waitForTimeout(200)
  await expect(dialog, '其他文本框里的 Delete / Shift+Delete 不开确认框').toHaveCount(0)
  expect(errors).toEqual([])
})

test('TC17 CTRL-T（D181）：搜索框有焦点时 Ctrl+T 照常切换工具栏；Ctrl+A 仍是搜索框自己的全选', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)
  await expectActive(page, 'search-input', '前提')
  const toolbar = page.getByTestId('toolbar')
  await expect(toolbar).toBeVisible()
  await page.keyboard.press('Control+t')
  await expect(toolbar, '搜索框有焦点时 Ctrl+T 隐藏工具栏').not.toBeVisible()
  await page.keyboard.press('Control+t')
  await expect(toolbar).toBeVisible()
  await expectActive(page, 'search-input', 'Ctrl+T 不动焦点')

  // 搜索框自己处理的键不进全局快捷键：Ctrl+A 全选它的文字，工具栏不动。
  await search(page).fill('abc')
  await page.keyboard.press('Control+a')
  expect(await search(page).evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 3])
  await expect(toolbar).toBeVisible()
  expect(errors).toEqual([])
})

test('TC18 MODS-OPEN（D180）：Mods 浮层打开时焦点进 Mods 搜索框（鼠标、键盘激活都一样）；设置关掉后不进', async ({ page }) => {
  const errors = collectPageErrors(page)
  await songSelectWithLibrary(page)

  await page.getByTestId('footer-mods').click()
  await expect(page.getByTestId('mods-overlay')).toBeVisible()
  await expectActive(page, 'mod-panel-search', '鼠标打开 Mods')
  expect(await modSearchRingVisible(page), '鼠标打开 Mods：D180 程序放入的焦点不画环（官方 FocusedTextBox.OnFocus 把 BorderThickness 设为 0）').toBe(false)
  await page.keyboard.type('hard')
  await expect(page.getByTestId('mod-panel-search')).toHaveValue('hard')
  await expect(search(page)).toHaveValue('')
  await page.keyboard.press('Escape') // 先清空 Mods 搜索框
  await page.keyboard.press('Escape') // 再关面板
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)

  await page.getByTestId('footer-mods').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('mods-overlay')).toBeVisible()
  await expectActive(page, 'mod-panel-search', '键盘激活打开 Mods')
  expect(await modSearchRingVisible(page), '键盘激活打开 Mods：同样不画环').toBe(false)

  // 玩家自己 Tab 走开再 Shift+Tab 回来：环照旧显示。
  await page.keyboard.press('Tab')
  expect(await activeTestId(page), 'Tab 离开了 Mods 搜索框').not.toBe('mod-panel-search')
  await page.keyboard.press('Shift+Tab')
  await expectActive(page, 'mod-panel-search', 'Shift+Tab 回到 Mods 搜索框')
  expect(await modSearchRingVisible(page), '玩家自己 Tab 回到 Mods 搜索框：环要显示').toBe(true)

  // 点进去也一样：重新打开（静息、无环），再点一下搜索框，环显示。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)
  await page.getByTestId('footer-mods').click()
  await expectActive(page, 'mod-panel-search', '鼠标重新打开 Mods')
  expect(await modSearchRingVisible(page), '重新打开后又回到静息：不画环').toBe(false)
  await page.getByTestId('mod-panel-search').click()
  await expectActive(page, 'mod-panel-search', '点进 Mods 搜索框')
  expect(await modSearchRingVisible(page), '玩家自己点进 Mods 搜索框：环要显示').toBe(true)

  // 设置关掉（打开时自动聚焦搜索框 = 否；43u 起它只管聚焦，搜索框本身常显）：重开后焦点在关闭钮，不进搜索框。
  // 51 R2：这项设置在设置页里改（用户界面 → 选歌），Mods 面板里不再内嵌复选框。
  await page.getByTestId('footer-mods-close').click()
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)
  await setCheckboxInSettings(page, 'settings-mod-select-text-search-starts-active-toggle', false)
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  await page.getByTestId('footer-mods').click()
  await expect(page.getByTestId('mods-overlay')).toBeVisible()
  await expectActive(page, 'footer-mods-close', '设置关掉之后重开 Mods')
  // 还原设置（持久化在 IndexedDB 里，别影响同一浏览器上下文里的后续步骤）。
  await page.getByTestId('footer-mods-close').click()
  await expect(page.getByTestId('mods-overlay')).toHaveCount(0)
  await setCheckboxInSettings(page, 'settings-mod-select-text-search-starts-active-toggle', true)
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  expect(errors).toEqual([])
})
