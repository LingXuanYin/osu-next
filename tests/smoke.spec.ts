// Headless-browser smoke test (SPEC.md 阶段9 集成验收的自动化替代手段). Runs against the
// production build (`vite preview`, see playwright.config.ts) rather than relying on
// tsc/svelte-check/vite build alone, which only prove the code compiles — not that it actually
// mounts and runs in a real browser.
//
// Every test collects console 'error' messages and uncaught page errors and fails if either
// fired, per the explicit requirement that nothing gets silently ignored.
import { test, expect, type Page } from '@playwright/test'

function collectPageErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`[console.error] ${msg.text()}`)
  })
  page.on('pageerror', (err) => {
    errors.push(`[pageerror] ${err.stack ?? err.message}`)
  })
  return errors
}

test.describe('osu!web smoke', () => {
  test('MainMenu renders with no console errors', async ({ page }) => {
    const errors = collectPageErrors(page)

    await page.goto('/')

    await expect(page.getByRole('heading', { name: /osu!web/i })).toBeVisible()
    // MainMenu now opens showing only the idle logo (Initial -> TopLevel, matching real
    // osu!lazer main-menu behaviour) — Play/Edit/History only appear after clicking it. Settings
    // is not gated by this, but click the logo anyway so all three assertions below are exercised
    // the same way a real user reaches them.
    await expect(page.getByRole('button', { name: '开始游玩' })).not.toBeVisible()
    await page.getByRole('button', { name: '展开菜单' }).click()
    await expect(page.getByRole('button', { name: '开始游玩' })).toBeVisible()
    await expect(page.getByRole('button', { name: '谱面编辑器' })).toBeVisible()
    await expect(page.getByRole('button', { name: '设置' })).toBeVisible()

    expect(errors, errors.join('\n')).toEqual([])
  })

  test('MainMenu -> Settings -> back, controls are interactive', async ({ page }) => {
    const errors = collectPageErrors(page)

    await page.goto('/')
    await page.getByRole('button', { name: '设置' }).click()
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()

    // Audio offset: number input drives the same debounced-save path as the range slider
    // (Settings.svelte's setAudioOffset). Assert the full round trip (Saved -> Saving… -> Saved)
    // rather than just reading the initial "Saved" text, which is already true before any input.
    const offsetInput = page.locator('input[type="number"]')
    await offsetInput.fill('42')
    await expect(page.getByText('Saving…')).toBeVisible()
    await expect(page.getByText('Saved')).toBeVisible({ timeout: 2000 })
    await expect(offsetInput).toHaveValue('42')

    // Key binding rebind: switch to the "操作" category (Settings is now a left category-nav +
    // right content-pane layout — key bindings live in their own category, not stacked below
    // audio offset), then click osu!standard's "Key 1" binding (default Z), press a new key,
    // verify the displayed binding updates to the new key.
    await page.getByRole('button', { name: '操作', exact: true }).click()
    const osuGroup = page.locator('.keymap-group', { hasText: 'osu!standard' })
    await osuGroup.getByRole('button', { name: 'Z', exact: true }).click()
    await expect(osuGroup.getByRole('button', { name: 'Press a key…' })).toBeVisible()
    await page.keyboard.press('KeyQ')
    await expect(osuGroup.getByRole('button', { name: 'Q', exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Back' }).click()
    // MainMenu remounts fresh on returning to it (App.svelte's screen switch), so the expansion
    // gate is back to idle — click the logo again before the button is reachable.
    await page.getByRole('button', { name: '展开菜单' }).click()
    await expect(page.getByRole('button', { name: '开始游玩' })).toBeVisible()

    expect(errors, errors.join('\n')).toEqual([])
  })

  test('MainMenu -> Play -> SongSelect renders (empty library)', async ({ page }) => {
    const errors = collectPageErrors(page)

    await page.goto('/')
    await page.getByRole('button', { name: '展开菜单' }).click()
    await page.getByRole('button', { name: '开始游玩' }).click()

    await expect(page.getByPlaceholder('搜索标题 / 艺术家 / 谱师 / 标签…')).toBeVisible()
    await expect(page.getByRole('button', { name: '＋ 导入 .osz' })).toBeVisible()
    await expect(page.getByText('谱面库是空的')).toBeVisible()

    await page.getByRole('button', { name: '‹ 主菜单' }).click()
    await page.getByRole('button', { name: '展开菜单' }).click()
    await expect(page.getByRole('button', { name: '开始游玩' })).toBeVisible()

    expect(errors, errors.join('\n')).toEqual([])
  })
})
