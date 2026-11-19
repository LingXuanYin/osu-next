// 50d：改键冲突对话框里冲突方动作显示它在改键列表里的行标签；全局快捷键的分类下拉显示官方小节名。两处都不再露出原始 id。
//
// 官方（`pinned-b11b274d`）：`KeyBindingConflictPopover.cs:221` 用 `action.GetLocalisableDescription()` 写冲突方的名字；`GlobalKeyBindingsSection.cs:27-34` 各小节标题本地化，
// General 是 `string.Empty`（本仓用下拉，需要一个名字，取本地化的「General」，已知偏离）；`InputSettingsStrings.cs:30-50`：Overlays / Audio / Song Select / In Game / Replay。
// 期望值是本文件自己写出的字面量（来源：官方英文 + 各语言译文表要写的值），不 import 产品的 `src/i18n`。
//
// 拔线：冲突对话框的 `action` 参数改回 `conflictDialog.conflict.action`（原始 id）→ 冲突两条红；分类下拉的 label 改回 `category` 字符串 → 下拉那条红；
// 某个语言缺新键 → 该语言下拉红（缺译回退英文，不会是 id，但与字面量不符）。
//
// 运行：node tools/local/e2e.mjs c-set2 42710 --gpu tests/50d-keybind-display-names.spec.ts

import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'
import { dropdownOptions } from './helpers/dropdown'

test.setTimeout(90_000)

type Lang = 'en' | 'zh' | 'ja' | 'ko'
const LOCALES: Readonly<Record<Lang, string>> = { en: 'en-US', zh: 'zh-CN', ja: 'ja-JP', ko: 'ko-KR' }

/** 下拉的六个选项（值 → 标签）。顺序是本仓现有的分类顺序。 */
const CATEGORY_LABELS: Readonly<Record<Lang, readonly (readonly [string, string])[]>> = {
  en: [['general', 'General'], ['overlays', 'Overlays'], ['inGame', 'In Game'], ['replay', 'Replay'], ['songSelect', 'Song Select'], ['audioControl', 'Audio']],
  zh: [['general', '通用'], ['overlays', '浮层'], ['inGame', '游戏内'], ['replay', '回放'], ['songSelect', '选歌'], ['audioControl', '音频']],
  ja: [['general', '一般'], ['overlays', 'オーバーレイ'], ['inGame', 'ゲーム内'], ['replay', 'リプレイ'], ['songSelect', '選曲'], ['audioControl', 'オーディオ']],
  ko: [['general', '일반'], ['overlays', '오버레이'], ['inGame', '게임 내'], ['replay', '리플레이'], ['songSelect', '곡 선택'], ['audioControl', '오디오']],
}

/** 冲突方动作的行标签：osu! 的「右键」与全局的「下一个选项」。 */
const CONFLICT_LABELS: Readonly<Record<'en' | 'zh', { ruleset: string; global: string }>> = {
  en: { ruleset: 'Right button', global: 'Next selection' },
  zh: { ruleset: '右键', global: '下一个选项' },
}

async function openPanel(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await openKeybindsSubPanel(page)
}

function rowLabel(page: Page, action: string): Promise<string> {
  return page.locator(`[data-testid="keybinds-action-row"][data-action="${action}"] .action-name`).innerText()
}

for (const lang of ['en', 'zh'] as const) {
  test.describe(`50d 改键冲突对话框 ${lang}`, () => {
    test.use({ locale: LOCALES[lang] })

    test('游玩动作（ruleset）作用域：冲突方显示行标签，不显示原始 id', async ({ page }) => {
      const errors = collectPageErrors(page)
      await openPanel(page)
      const expected = CONFLICT_LABELS[lang].ruleset
      expect(await rowLabel(page, 'rightButton'), '改键列表里这一行的标签').toBe(expected)

      // 把右键的键（X）绑给左键：冲突。
      await page.locator('[data-testid="keybinds-slot"][data-action="leftButton"][data-slot-index="0"]').click()
      await page.keyboard.press('x')
      // 253：冲突提示照官方只有一句说明加两条预览，冲突方的名字在「已有绑定」那条预览里（`KeyBindingConflictPopover.cs:69-76,219-222`）。
      await expect(page.getByTestId('keybinds-conflict-dialog')).toBeVisible()
      const text = (await page.getByTestId('keybinds-conflict-dialog').innerText()).trim()
      const existing = page.locator('[data-testid="keybinds-conflict-preview"][data-role="existing"]')
      expect((await existing.innerText()).trim(), '已有绑定那条预览里有冲突动作的行标签').toContain(expected)
      expect(text, '提示里没有原始 id').not.toContain('rightButton')
      expect(errors).toEqual([])
    })

    test('全局快捷键作用域：冲突方显示行标签，不显示原始 id', async ({ page }) => {
      const errors = collectPageErrors(page)
      await openPanel(page)
      await page.getByTestId('keybinds-tab-global').click()
      const expected = CONFLICT_LABELS[lang].global
      expect(await rowLabel(page, 'selectNext'), '改键列表里这一行的标签').toBe(expected)

      // 把「下一项」的键（↓）绑给「上一项」：冲突（general 分类缺省）。
      await page.locator('[data-testid="keybinds-slot"][data-action="selectPrevious"][data-slot-index="0"]').click()
      await page.keyboard.press('ArrowDown')
      await expect(page.getByTestId('keybinds-conflict-dialog')).toBeVisible()
      const text = (await page.getByTestId('keybinds-conflict-dialog').innerText()).trim()
      const existing = page.locator('[data-testid="keybinds-conflict-preview"][data-role="existing"]')
      expect((await existing.innerText()).trim(), '已有绑定那条预览里有冲突动作的行标签').toContain(expected)
      expect(text, '提示里没有原始 id').not.toContain('selectNext')
      expect(errors).toEqual([])
    })
  })
}

for (const lang of ['en', 'zh', 'ja', 'ko'] as const) {
  test.describe(`50d 全局快捷键分类下拉 ${lang}`, () => {
    test.use({ locale: LOCALES[lang] })

    test('六个选项的标签是官方小节名的译文，不出现原始分类 id', async ({ page }) => {
      const errors = collectPageErrors(page)
      await openPanel(page)
      await page.getByTestId('keybinds-tab-global').click()
      const trigger = page.getByTestId('keybinds-global-category-select')
      const options = await dropdownOptions(trigger)
      expect(options.map((o) => [o.value, o.label]), `${lang}：六个选项（值 → 标签）`).toEqual(CATEGORY_LABELS[lang].map(([v, l]) => [v, l]))
      for (const { value, label } of options) expect(label, `${lang}：${value} 的标签不是原始 id`).not.toBe(value)
      // 触发器上显示的当前项（general）也是标签。
      await expect(trigger.locator('.dd-value')).toHaveText(CATEGORY_LABELS[lang][0]![1])
      expect(errors).toEqual([])
    })
  })
}
