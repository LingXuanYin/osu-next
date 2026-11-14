// 49x：从其它屏返回主菜单时，按钮系统直接处于展开态（TopLevel），照官方的 resuming 处理。
//
// 运行：node tools/local/e2e.mjs c-menu 42700 --gpu tests/49x-menu-resume-toplevel.spec.ts
//
// 官方（`pinned-b11b274d`）：`MainMenu.cs:278-297` `LogoArriving(logo, resuming)`：`if (resuming) { Buttons.State = ButtonSystemState.TopLevel; this.FadeIn(FADE_IN_DURATION, OutQuint);
// buttonsContainer.MoveTo(0, FADE_IN_DURATION, OutQuint); sideFlashes.Delay(FADE_IN_DURATION).FadeIn(64, InQuint) }`，`FADE_IN_DURATION = 300`（`:52`）；
// 冷启动（Intro → 主菜单，`OnEntering`）不是 resuming，按钮系统停在 Initial。之后的闲置收起（6000 ms，`OsuGame.cs:1088` `GameIdleTracker(6000)`）照旧。
//
// 本仓主菜单每次进入都是重新挂载（`App.svelte` 的 `menuInstance`），「是不是返回」就是 `mainMenuEntry.arrive()`（现在也用来决定响不响重现音）。
//
// 拔线（先红后绿由本文件满足）：`MainMenu.svelte` 把初始状态改回 `INITIAL_MENU_STATE` ⇒ X2 红；把「是不是返回」恒当成假 ⇒ X2 红；恒当成真 ⇒ X1 红。

import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { waitForLogoSettled } from './helpers/sharedLogo05e'

/** 官方 `GameIdleTracker(6000)`（`OsuGame.cs:1088`）。 */
const IDLE_MS = 6000

test('X1 冷启动经 Intro 第一次到达主菜单：仍是 Initial，只有 logo', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await expect(page.getByTestId('shared-logo')).toHaveAttribute('data-logo-owner', 'menu')
  await waitForLogoSettled(page)
  await page.waitForTimeout(600)
  await expect(page.getByTestId('main-menu'), '停稳之后仍是 Initial').toHaveAttribute('data-stage', 'initial')
  const collapsed = await page.getByTestId('menu-button-play').boundingBox()
  expect(collapsed === null || collapsed.width < 2, `Initial 态的按钮是收起的（宽 ${collapsed?.width}）`).toBe(true)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('X2 主菜单 → 选歌页 → Esc 返回：交接走完后是 TopLevel，主按钮可见，点「开始游玩」直接进选歌页，中间不需要按键或点 logo', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await expect(page.getByTestId('shared-logo')).toHaveAttribute('data-logo-owner', 'menu')
  await waitForLogoSettled(page)

  await expect(page.getByTestId('main-menu'), '返回后按钮系统是 TopLevel').toHaveAttribute('data-stage', 'topLevel')
  const play = page.getByTestId('menu-button-play')
  await expect(play, '「开始游玩」可见').toBeVisible()
  await play.click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('X3 返回后不操作 6000 ms：收回 Initial', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  const backAt = Date.now()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial', { timeout: IDLE_MS + 4000 })
  const waited = Date.now() - backAt
  expect(waited, `收起发生在返回之后约 ${IDLE_MS} ms（实际 ${waited} ms），不是立刻`).toBeGreaterThan(IDLE_MS - 1500)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('X4 返回后 Esc 照旧收起到 Initial（logo 拿到焦点），再点 logo 重新展开', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
