// #13（结算页键盘）：官方 `ResultsScreen.cs:493-514` 的 `OnPressed`：
//   - `Select`（缺省 Space / Enter / 小键盘 Enter）在页面任何位置都切换统计面板，不要求成绩卡有焦点，且走改键表；
//   - `QuickExit`（缺省 Ctrl+`）一按就退出结算页（回选歌页），也走改键表。
// 这里不碰成绩卡位置（#49）与统计面板版式（#67）：只读成绩卡的 `aria-expanded` 和统计面板是否可见。
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/seededTest'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { selectOption } from './helpers/dropdown'
import { openKeybindsSubPanel, closeKeybindsSubPanel } from './helpers/keybindsSubPanel32d'
import { buildOsz22h4 } from './helpers/visibility22h4-fixtures'

const NOTE_TIMES_MS = [3000, 3400, 3800, 4200] as const

function mapOsz(setId: number): Buffer {
  const text = [
    'osu file format v14',
    '',
    '[General]',
    'AudioFilename: audio.wav',
    'Mode: 0',
    'StackLeniency: 0',
    '',
    '[Metadata]',
    'Title:13rk results keys',
    'TitleUnicode:13rk results keys',
    'Artist:13rk',
    'ArtistUnicode:13rk',
    'Creator:13rk',
    'Version:Fixture',
    'Tags:',
    'BeatmapID:0',
    `BeatmapSetID:${setId}`,
    '',
    '[Difficulty]',
    'HPDrainRate:0',
    'CircleSize:4',
    'OverallDifficulty:5',
    'ApproachRate:9',
    'SliderMultiplier:1.4',
    'SliderTickRate:1',
    '',
    '[TimingPoints]',
    '0,500,4,1,0,100,1,0',
    '',
    '[HitObjects]',
    ...NOTE_TIMES_MS.map((t, i) => `${i % 2 === 0 ? 120 : 392},${i % 3 === 0 ? 120 : 264},${t},1,0,0:0:0:0:`),
    '',
  ].join('\n')
  return buildOsz22h4('13rk-keys', text, 6000)
}

/** 经设置抽屉把 Select 的第一个槽改成 F7（缺省三个槽：Space、Enter、小键盘 Enter）。在结算页上改，所以也验证结算页每次按键现读改键表。 */
async function rebindSelectToF7(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await openKeybindsSubPanel(page)
  await page.getByTestId('keybinds-tab-global').click()
  await selectOption(page.getByTestId('keybinds-global-category-select'), 'general')
  const slot = page.locator('[data-testid="keybinds-slot"][data-action="select"][data-slot-index="0"]')
  await slot.click()
  await page.keyboard.press('F7')
  await expect(slot).toHaveText('F7')
  await closeKeybindsSubPanel(page)
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()
}

async function autoplayToResults(page: Page): Promise<void> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '13rk-keys.osz', mimeType: 'application/octet-stream', buffer: mapOsz(1301) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.keyboard.press('Control+Enter')
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 120_000 })
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
}

const card = (page: Page) => page.getByTestId('results-card')

test('结算页：Space 与 Enter 不用先聚焦成绩卡就切换统计面板', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await autoplayToResults(page)
  await expect(card(page)).toHaveAttribute('aria-expanded', 'false')
  expect(await page.evaluate(() => document.activeElement === document.body), '起点：焦点不在成绩卡上').toBe(true)

  await page.keyboard.press('Space')
  await expect(card(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId('results-statistics')).toBeVisible()
  await page.keyboard.press('Space')
  await expect(card(page)).toHaveAttribute('aria-expanded', 'false')

  await page.keyboard.press('Enter')
  await expect(card(page)).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('NumpadEnter')
  await expect(card(page)).toHaveAttribute('aria-expanded', 'false')
  expect(errors).toEqual([])
})

test('结算页：改键后新的 Select 键切换统计面板，旧键不再响应', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await autoplayToResults(page)
  await rebindSelectToF7(page)
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))

  await page.keyboard.press('Space')
  await page.waitForTimeout(400)
  await expect(card(page), '槽 0 已改成 F7，Space 不再是 Select').toHaveAttribute('aria-expanded', 'false')

  await page.keyboard.press('F7')
  await expect(card(page)).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('F7')
  await expect(card(page)).toHaveAttribute('aria-expanded', 'false')

  await page.keyboard.press('Enter') // 槽 1 没动，仍然有效
  await expect(card(page)).toHaveAttribute('aria-expanded', 'true')
  expect(errors).toEqual([])
})

test('结算页：文本框里敲的空格与回车不被 Select 截走', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await autoplayToResults(page)
  // 本屏没有文本框；插一个临时的，验证「焦点在文本框时按键归文本框」这道让路。
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'text'
    input.id = 'rk-probe'
    document.body.appendChild(input)
    input.focus()
  })
  await page.keyboard.type('a b')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  expect(await page.locator('#rk-probe').inputValue()).toBe('a b')
  await expect(card(page)).toHaveAttribute('aria-expanded', 'false')
  expect(errors).toEqual([])
})

test('结算页：QuickExit（Ctrl+`）按一下就回选歌页，统计面板开着也一样', async ({ page }) => {
  test.setTimeout(300_000)
  const errors = collectPageErrors(page)
  await autoplayToResults(page)
  await page.keyboard.press('Space')
  await expect(card(page)).toHaveAttribute('aria-expanded', 'true')

  await page.keyboard.press('Control+Backquote')
  await expect(page.getByTestId('results')).toHaveCount(0, { timeout: 5000 })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible()
  expect(errors).toEqual([])
})
