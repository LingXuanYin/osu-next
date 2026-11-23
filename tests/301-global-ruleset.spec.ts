// 301：全局模式（ruleset）与工具栏的模式选择器。官方 `Toolbar.cs:116-141`（选择器在左侧设置、主菜单之后）、`ToolbarRulesetSelector.cs:156-168`（Ctrl+1–9）、
// `OsuGame.cs:420-436`（模式持久化）、`OsuGame.cs:751-757`（呈现别的模式的谱面时切模式）、`BeatmapCarouselFilterMatching.cs:56`（选歌页只列当前模式）。

import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { gotoMainMenuInitial, gotoSongSelect, revealToolbar } from './helpers/navigation'
import { setPanel } from './helpers/songSelect43o'

const AUDIO = toneWav(1)

const activeMode = (page: Page) => page.locator('[data-testid^="toolbar-ruleset-"][aria-pressed="true"]')

/** 全局选中（测试钩子 `__ow301GlobalSelection`，`SongSelect.svelte`）；没有选中时为 null。 */
async function selectionOf(page: Page): Promise<{ mode: string; difficultyFilename: string; setId: string } | null> {
  return page.evaluate(() => {
    const hook = (window as unknown as { __ow301GlobalSelection?: () => unknown }).__ow301GlobalSelection
    return hook ? (hook() as { mode: string; difficultyFilename: string; setId: string } | null) : null
  })
}

/** 线的中心与当前模式按钮的中心相差多少像素（线在动画之后落在按钮下面）。 */
async function lineOffsetFromActive(page: Page): Promise<number> {
  return page.evaluate(() => {
    const line = document.querySelector<HTMLElement>('.ruleset-line')
    const active = document.querySelector<HTMLElement>('[data-testid^="toolbar-ruleset-"][aria-pressed="true"]')
    if (!line || !active) return Number.POSITIVE_INFINITY
    const l = line.getBoundingClientRect()
    const a = active.getBoundingClientRect()
    return Math.abs(l.left + l.width / 2 - (a.left + a.width / 2))
  })
}

/** 一份只含一个难度的 .osz：`mode` 是官方 `[General] Mode`（0 osu、1 taiko、2 catch、3 mania）。夹具的 .osu 由 `buildMenuTestOsu` 写成 osu!standard，这里只改模式那一行。 */
function oszOf(mode: 0 | 1 | 2 | 3, setId: number, title: string, version: string): { name: string; mimeType: string; buffer: Buffer } {
  const osu = buildMenuTestOsu({ setId, version, previewTimeMs: 0, lastObjectTimeMs: 2000, title }).replace('Mode: 0', `Mode: ${mode}`)
  return {
    name: `${version.toLowerCase()}.osz`,
    mimeType: 'application/octet-stream',
    buffer: buildMenuTestOsz({ [`${version}.osu`]: osu }, AUDIO),
  }
}

test('工具栏左侧有四个模式按钮，缺省 osu! 为当前模式，线落在它下面', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await revealToolbar(page)

  const group = page.getByTestId('toolbar-rulesets')
  await expect(group).toBeVisible()
  await expect(group.locator('[data-testid^="toolbar-ruleset-"]')).toHaveCount(4)
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'osu')
  await expect.poll(() => lineOffsetFromActive(page)).toBeLessThan(2)

  expect(errors).toEqual([])
})

test('点击模式按钮即切换，线滑到新按钮下面，刷新之后仍是这个模式', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await revealToolbar(page)

  await page.getByTestId('toolbar-ruleset-taiko').click()
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')
  await expect.poll(() => lineOffsetFromActive(page), { timeout: 2000 }).toBeLessThan(2)

  await page.reload()
  await gotoMainMenuInitial(page)
  await revealToolbar(page)
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')

  expect(errors).toEqual([])
})

test('Ctrl+1..4 切到对应模式；Ctrl+5 没有对应模式，当前模式不动', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await revealToolbar(page)

  await page.keyboard.press('Control+3')
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'catch')
  await page.keyboard.press('Control+5')
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'catch')
  await page.keyboard.press('Control+4')
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'mania')
  await page.keyboard.press('Control+1')
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'osu')

  expect(errors).toEqual([])
})

test('导入别的模式的谱面：列表自动切到那个模式；切回原模式这份谱面不列出，切回来又出现', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'osu')

  await page.getByTestId('osz-file-input').setInputFiles(oszOf(1, 301001, 'Ruleset Taiko Only', 'TaikoOnly'))
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')
  await expect(setPanel(page, 'Ruleset Taiko Only')).toBeVisible()

  await page.getByTestId('toolbar-ruleset-osu').click()
  await expect(setPanel(page, 'Ruleset Taiko Only')).toHaveCount(0)
  await page.getByTestId('toolbar-ruleset-taiko').click()
  await expect(setPanel(page, 'Ruleset Taiko Only')).toBeVisible()

  expect(errors).toEqual([])
})

test('全局模式切换后，选中项不在新模式里就落到新模式的谱面上（导入也会切到它的模式）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles(oszOf(0, 301101, 'Ruleset Osu Only', 'OsuOnly'))
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu' })

  await page.getByTestId('osz-file-input').setInputFiles(oszOf(1, 301102, 'Ruleset Taiko Only', 'TaikoOnly'))
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'taiko' })

  await page.getByTestId('toolbar-ruleset-osu').click()
  await expect.poll(() => selectionOf(page)).toMatchObject({ mode: 'osu' })
  await expect(setPanel(page, 'Ruleset Taiko Only')).toHaveCount(0)

  expect(errors).toEqual([])
})

test('当前模式没有谱面、库里有别的模式：无结果占位给一条「切换模式」，点它切到有谱面的那个模式', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  await page.getByTestId('osz-file-input').setInputFiles(oszOf(1, 301201, 'Switch Hint Taiko', 'HintTaiko'))
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')

  await page.getByTestId('toolbar-ruleset-osu').click()
  await expect(page.getByTestId('no-results-switch-mode')).toBeVisible()
  await page.getByTestId('no-results-switch-mode').click()
  await expect(activeMode(page)).toHaveAttribute('data-mode', 'taiko')
  await expect(setPanel(page, 'Switch Hint Taiko')).toBeVisible()

  expect(errors).toEqual([])
})
