// 05b 号追加票修复轮 1（leader 裁定 2026-09-23 item 5）：主菜单背景接皮肤 `menu-background`
// 贴图——官方默认 `MenuBackgroundSource = Skin`（`OsuConfigManager.cs:195`），
// `SkinBackground.cs:22` 的 `skin.GetTexture('menu-background') ?? 内置默认`。
//
// 只做「皮肤有就用，没有就退回本屏原有的 token 渐变兜底」这一层——不做 `MenuBackgroundSource`
// 设置项、不做谱面/季节背景来源（leader 裁定范围外）。
import { selectedLabelOf } from './helpers/dropdown'
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { importSkinFileInSettings } from './helpers/skinImport'
import { buildMenuBackgroundOsk, buildSolidColorPng } from './helpers/menu05b'

test('导入带 menu-background 的皮肤后主菜单背景真的换成皮肤贴图（逐字节比对，不只是挂了个 DOM 节点）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })

  // 导入前：没有皮肤背景层，主菜单退回默认的 token 渐变。
  await expect(page.getByTestId('menu-skin-background')).toHaveCount(0)

  await page.getByTestId('menu-logo').click()
  await page.getByTestId('menu-button-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()

  const rgb: [number, number, number] = [220, 40, 120]
  const png = buildSolidColorPng(8, 8, rgb)
  const osk = buildMenuBackgroundOsk(rgb)
  const expectedDataUri = `data:image/png;base64,${Buffer.from(png).toString('base64')}`

  await importSkinFileInSettings(page, osk, 'menu-bg.osk')
  // 下拉条目是显示名「名字 (作者)」（48x，SkinSection.cs:134）；这份 .osk 没有 skin.ini，作者是 Unknown（SkinImporter.cs:47）。
  await expect(selectedLabelOf(page.getByTestId('settings-skin-select'))).toHaveText('menu-bg (Unknown)')

  await page.getByTestId('settings-close').click()

  const bg = page.getByTestId('menu-skin-background')
  await expect(bg).toBeVisible()
  // 逐字节比对：不是「随便一张图」，是我们塞进 .osk 的那份 PNG 本体经 base64 原样透出。
  const backgroundImage = await bg.evaluate((el) => getComputedStyle(el).backgroundImage)
  expect(backgroundImage).toContain(expectedDataUri)

  // 恢复默认外观，不留副作用给同一浏览器上下文里的其它用例。菜单从上一次展开后一直是
  // topLevel（关闭设置弹层不收起菜单）——不能再点一次 logo：修复轮 1 之后再点展开态的 logo
  // 会直接触发「开始游玩」（见 mainMenuState.ts 头注释），不是收起，`menu-button-settings`
  // 早已可见可点，不需要重新展开。
  await page.getByTestId('menu-button-settings').click()
  await page.getByTestId('settings-skin-restore-default').click()
  // 42 第二段：「删除」先开确认框，危险钮按住 500 ms 才确认（`click({ delay })` 按住 650 ms 再松开）。
  await page.getByTestId('confirm-dialog-confirm').click({ delay: 650 })
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('menu-skin-background')).toHaveCount(0)

  expect(errors).toEqual([])
})
