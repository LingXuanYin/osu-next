// 22j：mod 预设的端到端，从真实入口进：首页 → 选歌页 → 导入夹具 → Mods 浮层选 mod、调设置 → 「+」保存预设 → 清空选中 → 点预设应用 → 开局，
// 读游玩里真实的物件状态（钩子 `__owGameplayRuleset()` 的 `circleStates`：渲染器读的就是它），不是只读面板。
//
// 契约（票面 `.scratch/rebuild/issues/22j-mod-presets.md`「验收条件」3、4）：
//   · 应用后游玩中实际消费的设置值等于保存时的值（DA 的 CS 7、AR 9.3 ⇒ 局内半径与 preempt 是改后的值）；
//   · 删掉一个预设后它不再出现在列表里，刷新页面也不回来，没有任何撤销入口。
// 期望值是本文件自己的公式（从官方出处重写，出处写在用到的地方），不 import 产品里的计算函数。
//
// 拔线（按代码推出，没有另建变异副本；先红后绿由 `src/mods/modPresets.test.mts` 承担）：
//   · `modPresets.ts` 的 `applyPreset` 不把设置值交给 `setActiveMods`（只传 acronym）⇒ 应用后 DA 的 CS / AR 回到谱面值，局内半径与 preempt 对不上，第一条红；
//   · `ModPresetColumn.svelte` 的 `confirmDelete` 不调 `deleteModPreset` ⇒ 删除之后卡片还在 / 刷新后回来，删除用例红；
//   · `deleteModPreset` 改成只打删除标记（回收站）⇒ 单测里 `store.keys()` 不空，红。

import { test, expect, type Page, type Locator } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, reloadToSongSelect } from './helpers/navigation'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { buildRateFixtureOsz, type CircleFixture } from './helpers/failFixtures'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

// 夹具（`buildRateFixtureOsu`）：CS 4、AR 9、OD 0、HP 5，四个圆圈。
const CIRCLES: CircleFixture[] = [
  { x: 100, y: 100, timeMs: 1000 },
  { x: 400, y: 100, timeMs: 1600 },
  { x: 100, y: 300, timeMs: 2200 },
  { x: 400, y: 300, timeMs: 2800 },
]

/** 官方 `OsuHitObject.OBJECT_RADIUS = 64`（`OsuHitObject.cs:22`）；`Scale = (1 − 0.7 × (CS − 5) / 5) / 2 × 1.00041`（`LegacyRulesetExtensions.cs:56-58`）。 */
const radiusOfCs = (cs: number): number => 64 * (((1 - (0.7 * (cs - 5)) / 5) / 2) * 1.00041)
/** 官方 `TimePreempt = DifficultyRangeInt(AR, (1800, 1200, 450))`（`OsuHitObject.cs:174`），AR 是 float，结果截断成 int。 */
const preemptOfAr = (ar: number): number => {
  const f = Math.fround(ar)
  return Math.trunc(f > 5 ? 1200 + ((450 - 1200) * (f - 5)) / 5 : f < 5 ? 1200 + ((1800 - 1200) * (5 - f)) / 5 : 1200)
}

const card = (page: Page, name: string): Locator => page.locator(`[data-testid="mod-preset-card"][data-preset-name="${name}"]`)
const chip = (page: Page, acronym: string): Locator => page.getByTestId(`mod-chip-${acronym}`)

async function importFixture(page: Page, name: string): Promise<void> {
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${name}.osz`, mimeType: 'application/octet-stream', buffer: buildRateFixtureOsz(CIRCLES, name) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
}

async function pick(page: Page, ...acronyms: string[]): Promise<void> {
  for (const acronym of acronyms) {
    await chip(page, acronym).click()
    await expect(chip(page, acronym)).toHaveClass(/active/)
  }
}

/** 点「+」、填名字（与可选描述）、点「添加预设」；等弹层收起、卡片出现。 */
async function savePreset(page: Page, name: string, description = ''): Promise<void> {
  await page.getByTestId('mod-preset-add').click()
  await expect(page.getByTestId('mod-preset-popover')).toBeVisible()
  await page.getByTestId('mod-preset-name').fill(name)
  if (description !== '') await page.getByTestId('mod-preset-description').fill(description)
  await page.getByTestId('mod-preset-submit').click()
  await expect(page.getByTestId('mod-preset-popover')).toHaveCount(0)
  await expect(card(page, name)).toBeVisible()
}

async function clearSelection(page: Page): Promise<void> {
  await page.getByTestId('mod-deselect-all').click()
  await expect(page.locator('.ss-mod-chip.active')).toHaveCount(0)
}

async function expandCustomisation(page: Page): Promise<void> {
  await page.getByTestId('mod-customisation-header').hover()
  await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'true')
  await expect(page.getByTestId('mod-customisation-content')).toBeVisible()
}

async function readFirstCircle(page: Page): Promise<{ radius: number; preemptMs: number }> {
  return page.evaluate(() => {
    const rs = (window as unknown as { __owGameplayRuleset?: () => { circleStates: readonly { radius: number; preemptMs: number }[] } | null }).__owGameplayRuleset?.()
    if (!rs) throw new Error('没有 __owGameplayRuleset 钩子')
    const first = rs.circleStates[0]!
    return { radius: first.radius, preemptMs: first.preemptMs }
  })
}

/** 右键预设卡 → 点菜单项。 */
async function menuAction(page: Page, name: string, id: 'edit' | 'delete'): Promise<void> {
  await card(page, name).click({ button: 'right' })
  await expect(page.getByTestId('context-menu')).toBeVisible()
  await page.getByTestId(`context-menu-item-${id}`).click()
}

test.describe('22j mod 预设（端到端）', () => {
  test.setTimeout(180_000)

  test('保存带设置值的预设 → 清空选中 → 点预设应用 → 开局：局内消费的 DA 半径与 preempt 是保存时的值', async ({ page }) => {
    const errors = collectPageErrors(page)
    await installTrackTimeCapture(page)
    await gotoSongSelect(page)
    await importFixture(page, 'preset-play-22j')
    await openSongSelectMods(page)

    // 没有预设时：列在、收窄、「+」不可用（选中为空）。
    const column = page.getByTestId('mod-preset-column')
    await expect(column).toBeVisible()
    await expect(column).toHaveAttribute('data-count', '0')
    await expect(page.getByTestId('mod-preset-add')).toBeDisabled()

    // HD + DA；DA 选中时定制区自动展开（22f），设 CS 7、AR 9.3。
    await pick(page, 'hd', 'da')
    await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'true')
    await page.getByTestId('mod-setting-da-circle_size').fill('7')
    await page.getByTestId('mod-setting-da-approach_rate').fill('9.3')
    await expect(page.getByTestId('mod-setting-da-circle_size-value')).toHaveText('7')
    await expect(page.getByTestId('mod-setting-da-approach_rate-value')).toHaveText('9.3')
    // 展开着时整列变暗、不接收输入；点定制区以外先收起它。
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'false')

    await savePreset(page, '日常 DA', '我的 DA 设置')
    await expect(column).toHaveAttribute('data-count', '1')
    // 刚保存的预设与当前选中一致 ⇒ 已亮。
    await expect(card(page, '日常 DA')).toHaveAttribute('aria-pressed', 'true')

    // 清空选中：预设不再亮，「+」又不可用。
    await clearSelection(page)
    await expect(card(page, '日常 DA')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('mod-preset-add')).toBeDisabled()

    // 应用：整份覆盖，HD、DA 都选回来，DA 的值是保存时的值。
    await card(page, '日常 DA').click()
    await expect(chip(page, 'hd')).toHaveClass(/active/)
    await expect(chip(page, 'da')).toHaveClass(/active/)
    await expect(card(page, '日常 DA')).toHaveAttribute('aria-pressed', 'true')

    // 开局，读局内真实状态。
    await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
    await closeSongSelectMods(page)
    await page.getByTestId('start-difficulty').first().click()
    await parkPointerOffLoaderColumn(page)
    await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
    await waitForGameplayPlaying(page)
    const first = await readFirstCircle(page)
    expect(first.radius, 'CS 7 的半径（不是夹具原值 CS 4）').toBeCloseTo(radiusOfCs(7), 3)
    expect(first.preemptMs, 'AR 9.3 的 preempt（不是夹具原值 AR 9）').toBe(preemptOfAr(9.3))
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('应用是覆盖：原来选中的 mod 被换掉；再点一下已亮的预设取消应用；预设跟着 IndexedDB 走（刷新后还在）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importFixture(page, 'preset-overwrite-22j')
    await openSongSelectMods(page)

    await pick(page, 'hd', 'dt')
    await savePreset(page, 'HD+DT')
    await clearSelection(page)
    await pick(page, 'ez', 'nf')
    await expect(card(page, 'HD+DT')).toHaveAttribute('aria-pressed', 'false')

    await card(page, 'HD+DT').click()
    await expect(chip(page, 'hd')).toHaveClass(/active/)
    await expect(chip(page, 'dt')).toHaveClass(/active/)
    await expect(chip(page, 'ez'), '覆盖而不是合并：原来的 EZ 没了').not.toHaveClass(/active/)
    await expect(chip(page, 'nf')).not.toHaveClass(/active/)

    // 再点一下：取消应用，预设里的 mod 拿掉。
    await card(page, 'HD+DT').click()
    await expect(page.locator('.ss-mod-chip.active')).toHaveCount(0)
    await expect(card(page, 'HD+DT')).toHaveAttribute('aria-pressed', 'false')

    // 刷新：选中不在了，预设还在（IndexedDB）。
    await reloadToSongSelect(page)
    await openSongSelectMods(page)
    await expect(card(page, 'HD+DT')).toBeVisible()
    await card(page, 'HD+DT').click()
    await expect(chip(page, 'hd')).toHaveClass(/active/)
    await expect(chip(page, 'dt')).toHaveClass(/active/)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('删除：右键 → 删除 → 确认框（正文是预设名）→ 确认即删；取消不删；刷新后不回来；没有撤销入口', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importFixture(page, 'preset-delete-22j')
    await openSongSelectMods(page)

    await pick(page, 'hd')
    await savePreset(page, 'alpha')
    await clearSelection(page)
    await pick(page, 'hr')
    await savePreset(page, 'beta')
    await expect(page.getByTestId('mod-preset-card')).toHaveCount(2)
    // 列表按名字升序。
    await expect(page.getByTestId('mod-preset-card').first()).toHaveAttribute('data-preset-name', 'alpha')

    // Mods 搜索框同样过滤预设列（官方 `ModPresetPanel.FilterTerms`）：搜 alp 只剩 alpha；搜 hard（beta 里 HR 的名字）只剩 beta（预设里的 mod 名参与匹配）。
    await page.getByTestId('mod-panel-search').fill('alp')
    await expect(card(page, 'alpha')).toBeVisible()
    await expect(card(page, 'beta')).toBeHidden()
    await page.getByTestId('mod-panel-search').fill('hard')
    await expect(card(page, 'beta')).toBeVisible()
    await expect(card(page, 'alpha')).toBeHidden()
    await page.getByTestId('mod-panel-search').fill('')
    await expect(card(page, 'alpha')).toBeVisible()
    await expect(card(page, 'beta')).toBeVisible()

    // 取消：不删。
    await menuAction(page, 'alpha', 'delete')
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await expect(page.getByTestId('confirm-dialog')).toContainText('alpha')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
    await expect(page.getByTestId('mod-preset-card')).toHaveCount(2)

    // 确认（官方的按住确认框；数字键 1 = 第一颗按钮，危险钮，立即确认）：删掉。
    await menuAction(page, 'alpha', 'delete')
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await page.keyboard.press('Digit1')
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
    await expect(card(page, 'alpha')).toHaveCount(0)
    await expect(page.getByTestId('mod-preset-card')).toHaveCount(1)

    // 没有回收站、没有撤销：浮层里没有这类入口，右键菜单只有编辑与删除。
    await expect(page.getByTestId('mods-overlay').getByText(/撤销|恢复|回收/)).toHaveCount(0)
    await card(page, 'beta').click({ button: 'right' })
    await expect(page.locator('[data-testid^="context-menu-item-"]')).toHaveCount(2)
    await page.keyboard.press('Escape')

    // 刷新：删掉的不回来。
    await reloadToSongSelect(page)
    await openSongSelectMods(page)
    await expect(page.getByTestId('mod-preset-card')).toHaveCount(1)
    await expect(card(page, 'alpha')).toHaveCount(0)
    await expect(card(page, 'beta')).toBeVisible()
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('新建弹层：名字全是空白不能保存、Esc 只收弹层、框里 Backspace 是删字不是取消全部 mod；悬停提示列出描述与 mod 行（含非默认设置）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importFixture(page, 'preset-popover-22j')
    await openSongSelectMods(page)

    await pick(page, 'hd', 'dt')
    await expandCustomisation(page)
    await page.getByTestId('mod-setting-dt-speed_change').fill('1.35')
    await expect(page.getByTestId('mod-setting-dt-speed_change-value')).toHaveText('1.35x')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('mod-customisation')).toHaveAttribute('data-expanded', 'false')

    await page.getByTestId('mod-preset-add').click()
    const popover = page.getByTestId('mod-preset-popover')
    await expect(popover).toBeVisible()
    await expect(page.getByTestId('mod-preset-name'), '打开时焦点在名字框').toBeFocused()
    await expect(page.getByTestId('mod-preset-submit')).toBeDisabled()
    await page.getByTestId('mod-preset-name').fill('   ')
    await expect(page.getByTestId('mod-preset-submit'), '全是空白不能保存').toBeDisabled()
    await page.getByTestId('mod-preset-name').fill('ab')
    await page.getByTestId('mod-preset-name').press('Backspace')
    await expect(page.getByTestId('mod-preset-name')).toHaveValue('a')
    await expect(chip(page, 'hd'), 'Backspace 只删字').toHaveClass(/active/)
    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)
    await expect(page.getByTestId('mods-overlay'), 'Esc 只收弹层，浮层还开着').toBeVisible()
    // 再点「+」开、再点「+」收（切换钮）。
    await page.getByTestId('mod-preset-add').click()
    await expect(popover).toBeVisible()
    await page.getByTestId('mod-preset-add').click()
    await expect(popover).toHaveCount(0)

    // Enter 等同点「添加预设」。
    await page.getByTestId('mod-preset-add').click()
    await page.getByTestId('mod-preset-name').fill('快速')
    await page.getByTestId('mod-preset-description').fill('一句描述')
    await page.getByTestId('mod-preset-description').press('Enter')
    await expect(popover).toHaveCount(0)
    await expect(card(page, '快速')).toBeVisible()
    await expect(card(page, '快速')).toContainText('一句描述')

    // 悬停提示。
    await card(page, '快速').hover()
    const tip = page.getByTestId('mod-preset-tooltip')
    await expect(tip).toBeVisible()
    await expect(page.getByTestId('mod-preset-tooltip-description')).toHaveText('一句描述')
    await expect(tip.getByTestId('mod-preset-row-dt')).toContainText('Double Time')
    await expect(tip.getByTestId('mod-preset-row-dt-value')).toHaveText('1.35')
    await expect(tip.getByTestId('mod-preset-row-hd')).toContainText('Hidden')
    await page.mouse.move(5, 5)
    await expect(tip).toHaveCount(0)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  test('编辑：重命名；「使用当前 mods」只在选中与已存的不同时可用，保存后预设换成新的 mod；数字键 1 切换第一个预设', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importFixture(page, 'preset-edit-22j')
    await openSongSelectMods(page)

    await pick(page, 'hd')
    await savePreset(page, 'old')
    // 当前选中与预设一致：「使用当前 mods」不可用。
    await menuAction(page, 'old', 'edit')
    const popover = page.getByTestId('mod-preset-popover')
    await expect(popover).toHaveAttribute('data-kind', 'edit')
    await expect(page.getByTestId('mod-preset-name')).toHaveValue('old')
    await expect(page.getByTestId('mod-preset-row-hd')).toBeVisible()
    await expect(page.getByTestId('mod-preset-use-current')).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)

    // 换选中为 EZ，再编辑：可用；点它，列表换成 EZ；保存。
    await clearSelection(page)
    await pick(page, 'ez')
    await menuAction(page, 'old', 'edit')
    await expect(page.getByTestId('mod-preset-use-current')).toBeEnabled()
    await page.getByTestId('mod-preset-use-current').click()
    await expect(page.getByTestId('mod-preset-row-ez')).toBeVisible()
    await expect(page.getByTestId('mod-preset-row-hd')).toHaveCount(0)
    await expect(page.getByTestId('mod-preset-use-current'), '换过之后与当前选中一致，又不可用').toBeDisabled()
    await page.getByTestId('mod-preset-name').fill('renamed')
    await page.getByTestId('mod-preset-name').press('Enter')
    await expect(popover).toHaveCount(0)
    await expect(card(page, 'old')).toHaveCount(0)
    await expect(card(page, 'renamed')).toBeVisible()
    await expect(card(page, 'renamed'), '预设的 mod 换成了 EZ，与当前选中一致，亮着').toHaveAttribute('aria-pressed', 'true')

    // 编辑落了盘：刷新后还是新名字、新的 mod（IndexedDB 里写的是新值）。
    await reloadToSongSelect(page)
    await openSongSelectMods(page)
    await expect(card(page, 'old')).toHaveCount(0)
    await card(page, 'renamed').click()
    await expect(chip(page, 'ez')).toHaveClass(/active/)
    await expect(chip(page, 'hd'), '预设的 mod 列表已换成 EZ，没有 HD').not.toHaveClass(/active/)
    await expect(card(page, 'renamed')).toHaveAttribute('aria-pressed', 'true')

    // 数字键 1：焦点不在文本框时切换第一个预设（官方 `ModPresetColumn.OnKeyDown`）。
    await page.getByTestId('footer-mods-close').focus()
    await page.keyboard.press('Digit1')
    await expect(page.locator('.ss-mod-chip.active')).toHaveCount(0)
    await page.keyboard.press('Digit1')
    await expect(chip(page, 'ez')).toHaveClass(/active/)
    await closeSongSelectMods(page)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })

  // 门禁修复（S9c / 本机）：删除用例在「取消」之后马上第二次右键，菜单有概率一直 hidden。官方每次右键都是重新 `menu.Open()`（framework `ContextMenuContainer.cs:68-91`，按下时开），
  // 上一个菜单还在淡出也不影响；本仓 `ContextMenu.svelte` 在淡出的 370 ms 里被再次打开时，生命周期 effect 把自己写的 `closing` 当依赖、被自己的写入再触发一次，
  // 第二次的 `placement = null` 抹掉了落点 effect 刚算好的位置，菜单卡在 `visibility: hidden`。这条用例用真实输入把「收起 → 马上再右键」连做几遍，不靠谁快谁慢碰运气。
  test('右键菜单收起（Esc）的淡出还在播时马上再右键：菜单照样打开，不卡在 hidden', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importFixture(page, 'preset-menu-reopen-22j')
    await openSongSelectMods(page)

    await pick(page, 'hd')
    await savePreset(page, 'alpha')
    for (let round = 1; round <= 4; round++) {
      await card(page, 'alpha').click({ button: 'right' })
      await expect(page.getByTestId('context-menu'), `第 ${round} 次右键：菜单应可见（上一次 Esc 收起后的淡出里再开）`).toBeVisible()
      await expect(page.locator('[data-testid^="context-menu-item-"]')).toHaveCount(2)
      await page.keyboard.press('Escape')
    }
    await expect(page.getByTestId('context-menu')).toHaveCount(0)
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
})
