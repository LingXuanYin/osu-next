// 05b 修复轮 3 item 1（leader 裁定 2026-09-23，核实方证伪第 2 轮生产缺陷）：设置浮层打开时，
// 背后的主菜单必须完全停摆——不处理键盘、不计闲置、不抢焦点。官方设置面板是
// `OsuFocusedOverlayContainer`（`FocusedOverlayContainer.cs:13-15`），打开时独占输入焦点，
// `ButtonSystem`/`GameIdleTracker` 根本收不到事件；本项目没有 osu!framework 那套输入焦点树，
// `svelte:window onkeydown` 与 `setInterval` 闲置计时器都是全局的，不会因为一个 DOM 覆盖层的
// 存在而自动停摆——这正是核实方证伪第 2 轮抓到的生产缺陷（Q1/Q2/Q3 三个场景）。
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { collapseMainMenu, gotoMainMenuInitial, gotoSongSelect, revealToolbar } from './helpers/navigation'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { clickUnlessSelected } from './helpers/songSelect43o'
import { waitForLogoSettled } from './helpers/sharedLogo05e'
import { openJukeboxPlaylist } from './helpers/jukeboxPlaylist'
import { expectToolbarHidden } from './helpers/toolbarHidden'
import { closeJukeboxPopover } from './helpers/jukeboxFlow'

test('Q2：Initial 态打开设置、聚焦音量滑块按方向键——滑块正常响应，背后主菜单不展开、不抢焦点', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await revealToolbar(page) // 118 A-03：Initial 态工具栏照官方收着（ButtonSystem.cs:462-475），先 Ctrl+T 叫出来（Toolbar.cs:44-45 收着也接收按键）

  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()

  const slider = page.getByTestId('settings-volume-master')
  await slider.focus()
  const valueBefore = await slider.inputValue()
  await page.keyboard.press('ArrowLeft')
  const valueAfter = await slider.inputValue()
  // 修复前：`isExpandTriggerKey()` 会把这个 ArrowLeft 当成"Initial 态任意键展开"命中，
  // `e.preventDefault()` 挡掉了浏览器对 range input 的原生方向键响应，滑块纹丝不动。
  expect(valueAfter).not.toBe(valueBefore)

  // 背后主菜单：没有展开、焦点没被抢到「开始游玩」上。
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await expect(slider).toBeFocused()

  await page.getByTestId('settings-close').click()
  expect(errors).toEqual([])
})

test('Q1：展开态打开设置，方向键/回车不会穿透到背后主菜单', async ({ page }) => {
  const errors = collectPageErrors(page)
  // 修复轮 5 item 6（核实第 4 轮一·5 次要缺口）：改走 gotoSongSelect + toolbar-home，与本文件
  // 其余用例一致，不再直接 page.goto('/') 裸等主菜单——SHARED-RULES §2.3.a 的字面要求。
  await gotoMainMenuInitial(page)

  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await page.getByTestId('menu-button-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()

  // 展开态下，方向键在设置浮层打开时不该再让背后的「设置/开始游玩」按钮移动焦点、也不该让
  // 主菜单収起（Esc 分支同样受 `overlayOpen` 门槛保护）。
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowLeft')
  // 第一下 Esc 归焦点浮层（`OsuFocusedOverlayContainer.cs:102-117`，收到 Back 就 Hide()，屏幕收不到这一下）：只关抽屉，背后的主菜单不动。
  // 第二下 Esc 才轮到主菜单（topLevel 收回 initial）。旧断言是「Esc 没有关设置」，那是整页设置的行为（32c 第二阶段改）。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  expect(errors).toEqual([])
})

test('Q1 附带：设置里用空格勾选复选框不会被背后主菜单截走（触发展开）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await revealToolbar(page) // 118 A-03：Initial 态工具栏照官方收着（ButtonSystem.cs:462-475），先 Ctrl+T 叫出来（Toolbar.cs:44-45 收着也接收按键）

  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()

  const toggle = page.getByTestId('settings-menu-tips-toggle')
  await toggle.focus()
  const checkedBefore = await toggle.isChecked()
  await page.keyboard.press('Space')
  const checkedAfter = await toggle.isChecked()
  expect(checkedAfter).toBe(!checkedBefore)

  // 修复前：Space 会被 `isExpandTriggerKey()` 当成"任意键展开"命中，主菜单会展开。
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')

  await page.getByTestId('settings-close').click()
  expect(errors).toEqual([])
})

test('Q3：展开态打开设置后静置超过闲置阈值，背后主菜单不会闲置收起/抢焦点', async ({ page }) => {
  test.setTimeout(20000) // IDLE_COLLAPSE_MS=6000，真实静置等待。
  const errors = collectPageErrors(page)
  // 修复轮 5 item 6（核实第 4 轮一·5 次要缺口）：改走 gotoSongSelect + toolbar-home，与本文件
  // 其余用例一致，不再直接 page.goto('/') 裸等主菜单——SHARED-RULES §2.3.a 的字面要求。
  await gotoMainMenuInitial(page)

  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await page.getByTestId('menu-button-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()

  await page.waitForTimeout(6800) // > IDLE_COLLAPSE_MS(6000) + 余量

  // 修复前：闲置计时器不看 `overlayOpen`，背后主菜单会被强行收起并把焦点抢到 logo。
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await expect(page.getByTestId('settings-screen')).toBeVisible()

  await page.getByTestId('settings-close').click()
  expect(errors).toEqual([])
})

test('Q1 焦点在按钮上（不是可编辑控件）：设置抽屉开着时 Esc 只关抽屉，主菜单的键盘由三层挡住（浮层门、主菜单作用域、overlayOpen）；单拔 overlayOpen 是等价变异，三层一起拔才红', async ({
  page,
}) => {
  // 修复轮 3 拔线变异复核发现：Q2、"Q1 附带" 两条用例焦点都落在真正的 `<input>` 上
  // （音量滑块 / 复选框），`isEditableEventTarget()` 本身就会独立挡住它们——即使
  // `handleStageKeydown` 的 `overlayOpen` 门槛被拔掉，这两条也会因为另一层护栏继续通过，
  // 测不出 `overlayOpen` 这一层本身是否还在。这条用例的焦点在 `settings-close` 上：它是 `<button>`，不落进
  // `isEditableEventTarget` 的 INPUT/TEXTAREA/SELECT 白名单，所以"焦点在非可编辑控件上"这个缺口由它补上。
  // 这条用例由三层守着：浮层门（`screenHotkeysEnabled()`，设置抽屉已登记，`App.svelte:245`）、主菜单作用域（`isKeyInMenuScope`，
  // `settings-close` 在 `.menu-stage` 之外、不是工具栏按钮）、`overlayOpen`（`MainMenu.svelte:301`）。单拔 `overlayOpen` 对这条用例是
  // 等价变异，三层一起拔才红（2c 修复轮 1 审查的拔线结果）。点唱机那条键盘路径（焦点在工具栏按钮上）不是这条用例的焦点形态，
  // 由下面「32c 2c 修复轮 2」那条用例测：它的键要过登记、`:301`、`:158` 三处，三处一起拔才红。
  // 改动原因（32c 第一阶段审查第 2 条）：设置抽屉是官方 `OsuFocusedOverlayContainer`，收到 Back 就收起（`OsuFocusedOverlayContainer.cs:102-117`），
  // 第一下 Esc 只关抽屉、背后的主菜单不动；旧断言「Esc 没有关设置」是整页设置的行为。
  const errors = collectPageErrors(page)
  // 修复轮 5 item 6（核实第 4 轮一·5 次要缺口）：改走 gotoSongSelect + toolbar-home，与本文件
  // 其余用例一致，不再直接 page.goto('/') 裸等主菜单——SHARED-RULES §2.3.a 的字面要求。
  await gotoMainMenuInitial(page)

  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await page.getByTestId('menu-button-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()

  const closeButton = page.getByTestId('settings-close')
  await closeButton.focus()
  await page.keyboard.press('ArrowRight')
  // 方向键之后：焦点仍在关闭按钮上，主菜单仍是 topLevel（这是这条用例的拔线点，放在 Esc 之前）。
  await expect(closeButton).toBeFocused()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')

  // 第一下 Esc：抽屉关，背后的主菜单不动；第二下 Esc 才轮到主菜单（topLevel 收回 initial）。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  expect(errors).toEqual([])
})

// 32c 2c 修复轮 2（leader 裁定第 2 条，B 案）：点唱机浮层开着时，键盘门有三处——浮层门（第 1 条登记的 `jukeboxOpen`）、`MainMenu.svelte:301`（`handleStageKeydown` 的 `overlayOpen`）、`MainMenu.svelte:158`（`handleActivateLogo()` 的 `overlayOpen`，字母键展开经过它）。
// 对照写在同一条里：点唱机关着时，焦点在工具栏按钮上按同一个字母键，主菜单会展开；点唱机开着时同一个键不会。
// 拔线实测（2c 修复轮 2）：登记与 `:301` 一起拔仍绿（`:158` 还挡着）；登记、`:301`、`:158` 三处一起拔才红。
test('32c 2c 修复轮 2：点唱机浮层开着、焦点在工具栏「点唱机」按钮上按字母键，主菜单仍是 initial（对照：点唱机关着时同一个键会展开）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await revealToolbar(page) // 118 A-03：Initial 态工具栏照官方收着（ButtonSystem.cs:462-475），先 Ctrl+T 叫出来（Toolbar.cs:44-45 收着也接收按键）

  const jukeboxToggle = page.getByTestId('toolbar-jukebox-toggle')
  // 对照（点唱机关着）：同一个字母键把主菜单展开到 topLevel；Esc 收回 initial。
  await jukeboxToggle.focus()
  await page.keyboard.press('a')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  // 118 A-03：回到 Initial，工具栏照官方再收起（ButtonSystem.cs:470-475），收完再叫出来。
  await expectToolbarHidden(page)
  await revealToolbar(page)

  // 点唱机开着，焦点在工具栏「点唱机」按钮上（R3a 的键盘路径打开），主菜单在 initial。
  await jukeboxToggle.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()
  await expect(jukeboxToggle).toBeFocused()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  // 同一个字母键：主菜单不展开。
  await page.keyboard.press('a')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  expect(errors).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 修复轮 4 item 1（leader 裁定 2026-09-24，核实方核实第 3 轮 N1 生产缺陷）：上面 Q1/Q2/Q3/
// "Q1 附带" 四条覆盖的都是"设置浮层已经打开"这一种场景。N1 抓到的是完全不同的失效模式——
// 舞台**外**的可聚焦元素（工具栏按钮、点唱机浮层内部的按钮）本身就会被 `handleStageKeydown`
// 当成主菜单自己的按键截走，不需要任何浮层打开。下面三条对应核实方原话的 R3a/R3b/R4。
// -------------------------------------------------------------------------------------------

test('修复轮 4 item 1 R3a：Initial 态、焦点在工具栏「点唱机」按钮上按回车——点唱机面板正常打开，背后主菜单不展开、不抢焦点', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await revealToolbar(page) // 118 A-03：Initial 态工具栏照官方收着（ButtonSystem.cs:462-475），先 Ctrl+T 叫出来（Toolbar.cs:44-45 收着也接收按键）

  const jukeboxToggle = page.getByTestId('toolbar-jukebox-toggle')
  await jukeboxToggle.focus()
  await page.keyboard.press('Enter')

  // 修复前：`handleStageKeydown` 没有"目标是否落在 .menu-stage 内"这层过滤，Initial 态下任意键
  // 都会被 `isExpandTriggerKey()` 命中并 `preventDefault()`——工具栏按钮的原生 Enter→click 语义
  // 被挡掉，点唱机面板永远打不开，背后菜单反而展开、焦点被抢到「开始游玩」。
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')

  expect(errors).toEqual([])
})

test('修复轮 4 item 1 R3b：Initial 态、焦点在工具栏「设置」按钮上按空格——设置浮层正常打开，背后主菜单不展开', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await revealToolbar(page) // 118 A-03：Initial 态工具栏照官方收着（ButtonSystem.cs:462-475），先 Ctrl+T 叫出来（Toolbar.cs:44-45 收着也接收按键）

  const settingsButton = page.getByTestId('toolbar-settings')
  await settingsButton.focus()
  await page.keyboard.press('Space')

  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')

  await page.getByTestId('settings-close').click()
  expect(errors).toEqual([])
})

test('修复轮 4 item 1 R4：点唱机浮层打开、焦点在「播放/暂停」按钮上按回车——正常切换播放状态，背后主菜单不展开', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)

  // 「播放/暂停」按钮 `disabled={!currentTrack}`（`JukeboxPopover.svelte`）——需要曲库非空、
  // 确实选中了一首曲目才不是 disabled 状态，随便导入一份最小夹具并选中它。
  const osuText = buildMenuTestOsu({ setId: 820012, version: 'R4Fixture', previewTimeMs: 500, lastObjectTimeMs: 6000 })
  const osz = buildMenuTestOsz({ 'fixture.osu': osuText }, toneWav(8))
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'r4.osz', mimeType: 'application/octet-stream', buffer: osz })
  await page.getByTestId('beatmap-row').first().waitFor({ state: 'visible' })
  await clickUnlessSelected(page.getByTestId('beatmap-row').first()) // 43m-a：单结果导入时已被自动选中，再点它 = 开局（本用例只要「有曲目源」）

  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await collapseMainMenu(page) // 49x：返回的主菜单是 TopLevel，本用例要 Initial（Esc 是官方 goBack）
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await expectToolbarHidden(page) // 118 A-03：回到 Initial，工具栏照官方收起
  await revealToolbar(page) // 118 A-03：Initial 态工具栏照官方收着（ButtonSystem.cs:462-475），先 Ctrl+T 叫出来（Toolbar.cs:44-45 收着也接收按键）

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  const playPause = page.getByTestId('jukebox-play-pause')
  await expect(playPause).toBeEnabled()
  // 38e（leader 裁定 2026-10-14 第 4 条）原值 → 新值 + 理由：
  //   原值：`toBeEnabled()` 之后立刻 `labelBefore = await playPause.textContent()`（不等待），回车之后断言
  //         `labelAfter !== labelBefore`。
  //   新值：先 `toHaveText('暂停', { timeout: 10_000 })` 等点唱机稳定在播，再按回车，断言标签变成「播放」
  //         （具体值，不再是「≠ 读到的旧值」）。
  //   理由：从选歌页点行到回主菜单、打开浮层之间，点唱机可能还在换首的加载窗口里（150 ms–3 s）。38e 之前窗口里
  //         浮层误报「暂停」，回车走 `pause(true)` 把标签翻成「播放」，断言碰巧成立；38e 之后窗口里读到的是
  //         「播放」，回车只是把「加载完成后播」的意图再确认一遍，标签在加载完成时自己翻成「暂停」——于是
  //         「≠ labelBefore」不需要回车就能成立，R4 就不再证明回车切换了播放状态。先等到「暂停」，之后
  //         点唱机的 `playing` 只会被暂停/换曲改变，标签从「暂停」变「播放」就只能是这次回车的效果。
  await expect(playPause).toHaveText('暂停', { timeout: 10_000 })
  await playPause.focus()
  await page.keyboard.press('Enter')

  // 修复前：这次回车会被 `handleStageKeydown` 截走——按钮不触发（播放/暂停文案不变），背后主菜单
  // 反而展开。
  await expect(playPause).toHaveText('播放', { timeout: 2000 })
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')

  expect(errors).toEqual([])
})

test('修复轮 4 item 1 R5：点唱机浮层打开后静置超过闲置阈值，背后主菜单不会闲置收起/抢焦点', async ({ page }) => {
  // 拔线复核记录：R3a/R3b/R4 三条只要靠 `isWithinMenuStage` 单独一层就能全绿（云端拔线变异—— 把
  // `App.svelte` 的 `mainMenuOverlayOpen` 改回只看 `settingsOpen`（去掉 `jukeboxOpen`）后，
  // R3a/R3b/R4 仍然 8/8 全绿），没有任何一条实际锻炼到"点唱机浮层打开状态折进 overlayOpen"这半条
  // 修复——那半条保护的是闲置收起计时器（`setInterval` 驱动，不经过 `handleStageKeydown` 的
  // 事件目标判断），不是键盘事件路径。这条补上对应的场景，镜像 Q3（同一份闲置阈值静置测试，
  // 触发源换成点唱机浮层）。
  test.setTimeout(20000) // IDLE_COLLAPSE_MS=6000，真实静置等待，同 Q3。
  const errors = collectPageErrors(page)
  // 修复轮 5 item 6（核实第 4 轮一·5 次要缺口）：改走 gotoSongSelect + toolbar-home，与本文件
  // 其余用例一致，不再直接 page.goto('/') 裸等主菜单——SHARED-RULES §2.3.a 的字面要求。
  await gotoMainMenuInitial(page)

  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  await page.waitForTimeout(6800) // > IDLE_COLLAPSE_MS(6000) + 余量。

  // 修复前：闲置计时器只看 `settingsOpen`，点唱机浮层打开时背后主菜单仍会被强行收起、抢走焦点。
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  await closeJukeboxPopover(page)
  expect(errors).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 修复轮 5（2026-09-24，核实第 4 轮后）：item 1 T7（本轮新引入的生产缺陷）+ item 4（点唱机浮层
// Esc/点外面关闭）+ item 6（真 Tab 导航到工具栏，不只是 .focus()）。
// -------------------------------------------------------------------------------------------

test('修复轮 5 item 6：真 Tab 导航到工具栏「点唱机」按钮（不是 .focus()）再按回车——点唱机面板正常打开，背后主菜单不展开', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await revealToolbar(page) // 118 A-03：Initial 态工具栏照官方收着（ButtonSystem.cs:462-475），先 Ctrl+T 叫出来（Toolbar.cs:44-45 收着也接收按键）
  // 已经在主菜单上点首页是空操作（官方 `MakeCurrent()` 对当前屏什么也不做；49x），主菜单不重建、仍是 Initial，焦点留在按钮上。
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')

  // 核实第 4 轮 p7 实测 Tab 顺序：menu-logo → toolbar-home → toolbar-jukebox-toggle → ...
  // 上面的 `toolbar-home` 点击已经把焦点留在了它自己身上（Chromium 点击 <button> 会顺带聚焦），
  // 所以只需一次真实 Tab 键（不是 `.focus()`）就到相邻的点唱机按钮——先断言真的到了，避免
  // "Tab 顺序改了、结果按到了别的按钮"这种假阳性。
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('toolbar-jukebox-toggle')).toBeFocused()
  await page.keyboard.press('Enter')

  await expect(page.getByTestId('jukebox-popover')).toBeVisible()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')

  expect(errors).toEqual([])
})

test('修复轮 5 item 1 T7：点唱机浮层开着时按 Ctrl+T 隐藏工具栏——浮层被卸载后主菜单键盘与闲置收起都要恢复（核实第 4 轮二·1，本轮新引入的生产缺陷）', async ({ page }) => {
  test.setTimeout(20000) // IDLE_COLLAPSE_MS=6000，真实静置等待。
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await revealToolbar(page) // 118 A-03：Initial 态工具栏照官方收着（ButtonSystem.cs:462-475），先 Ctrl+T 叫出来（Toolbar.cs:44-45 收着也接收按键）

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  await page.keyboard.press('Control+t')
  await expectToolbarHidden(page)
  // 118：原值「Ctrl+T 收工具栏时浮层一起被卸载」→ 新值「浮层照常开着，Esc 才关」。官方 `NowPlayingOverlay` 是独立的浮层，
  // `Toolbar.ToggleVisibility()` 只收工具栏自己（`Toolbar.cs:274-283`），不碰浮层；本仓的浮层也不再挂在工具栏的 `{#if}` 里。
  // 这条用例要守的不变量不变：浮层没了以后，主菜单的键盘与闲置收起都要恢复。
  await expect(page.getByTestId('jukebox-popover')).toHaveAttribute('data-open', 'true')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('jukebox-popover')).toHaveCount(0)
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')

  // 修复前：`jukeboxOpen` 仍为 true，`overlayOpen` 恒真，键盘完全无反应——回车不会展开菜单。
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')

  // 只测键盘只覆盖了不变量的一半——闲置收起（走 `setInterval`，不经过 `handleStageKeydown` 的
  // 事件目标判断）同样要恢复，不能是这次 Enter 恰好绕开了坏掉的 `overlayOpen` 检查。
  await page.waitForTimeout(6800) // > IDLE_COLLAPSE_MS(6000) + 余量，同 Q3/R5。
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')

  expect(errors).toEqual([])
})

test('修复轮 5 item 4：点唱机浮层打开后按 Esc 关闭（官方 NowPlayingOverlay 同为 OsuFocusedOverlayContainer，OnPressed(GlobalAction.Back)→Hide()）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await revealToolbar(page) // 118 A-03：Initial 态工具栏照官方收着（ButtonSystem.cs:462-475），先 Ctrl+T 叫出来（Toolbar.cs:44-45 收着也接收按键）

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('jukebox-popover')).toHaveCount(0)
  // Esc 之后主菜单本身没有被顺带展开/收起——`overlayOpen` 在浮层关闭的同一帧变回 false，
  // `handleStageKeydown` 处理这次 Esc 时 `overlayOpen` 仍是 true（本组件不接管这次按键），
  // 舞台停在原来的 initial。
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')

  expect(errors).toEqual([])
})

test('修复轮 5 item 4：点唱机浮层打开后点击浮层与触发按钮之外的地方——浮层关闭（官方 OnMouseDown/OnMouseUp：按下与抬起都落在范围外才 Hide()，这里用 DOM 惯用的"点外面关闭"近似）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  // 点主菜单舞台的空白处（不是 logo/工具栏，避免与那些元素自己的点击语义混在一起判断）。
  await page.mouse.click(10, 400)
  await expect(page.getByTestId('jukebox-popover')).toHaveCount(0)

  expect(errors).toEqual([])
})

test('修复轮 5 item 4：再次点击触发按钮本身（浮层已打开）——按钮自己的 toggle 正常关闭', async ({ page }) => {
  // 修复轮 6 更正：这条注释此前（修复轮 5）描述的是一次"按下即关+点击穿透"的旧实现下才会出现的
  // 竞态（先被点外面逻辑关掉、又被按钮自己的 onclick 切回打开）。修复轮 6 把"要不要吞掉这次点击"
  // 与"要不要关闭"合并到同一个 click 捕获阶段处理器里一次性决定（见 Toolbar.svelte 头注释的
  // 踩坑记录）——在这个新实现下，即使 `anchorEl.contains` 判断被破坏（把触发按钮也误判成
  // "外面"），点击会被这个处理器自己吞掉（阻止按钮自身 onclick 触发）、同时又被同一个处理器
  // 关闭，最终状态"恰好"仍是关闭——这条用例因此**不再对"锚点判断是否正确"有判别力**，改由下面
  // "点击浮层内部按钮"那条用例覆盖这一点（真正命中"内部还是外面"判断的场景）。这条留着只作为
  // 基本行为回归：按钮自身的开合 toggle 功能没有被本轮改动破坏。
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  const jukeboxToggle = page.getByTestId('toolbar-jukebox-toggle')
  await jukeboxToggle.click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  await jukeboxToggle.click()
  await expect(page.getByTestId('jukebox-popover')).toHaveCount(0)

  expect(errors).toEqual([])
})

test('修复轮 6 item 1：点击浮层内部的按钮（随机播放）——不关闭浮层，且按钮自己的动作确实生效（真正命中锚点判断本身）', async ({
  page,
}) => {
  // 这条才是对 `anchorEl.contains` 判断有判别力的场景：点击浮层内部一个与触发按钮无关的按钮
  // （随机播放），如果锚点判断把"浮层内部"也误判成"外面"，这次点击会被 click 捕获处理器吞掉
  // （随机播放不会切换）且浮层会被关闭——两条都能观察到，比上面那条"点触发按钮两次"更直接。
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  const shuffle = page.getByTestId('jukebox-shuffle')
  const pressedBefore = await shuffle.getAttribute('aria-pressed')
  await shuffle.click()

  await expect(page.getByTestId('jukebox-popover')).toBeVisible()
  await expect(shuffle).toHaveAttribute('aria-pressed', pressedBefore === 'true' ? 'false' : 'true')

  await closeJukeboxPopover(page)
  expect(errors).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 修复轮 6 item 1（核实第 5 轮一·4/二·1，推翻修复轮 5"点击穿透是网页惯用交互"的结论）：官方
// OsuFocusedOverlayContainer 打开时吃掉屏幕任意位置的点击（不穿透到下层），且要按下、抬起都在
// 浮层范围之外才关闭。O1/O2/O3 对应核实方原话的三个场景。
// -------------------------------------------------------------------------------------------

test('修复轮 6 item 1 O1：点唱机浮层打开时点击 logo——只关闭浮层，logo 不响应（官方浮层吃掉屏幕任意位置的点击，不穿透到下层）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await revealToolbar(page) // 118 A-03：Initial 态工具栏照官方收着（ButtonSystem.cs:462-475），先 Ctrl+T 叫出来（Toolbar.cs:44-45 收着也接收按键）

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  await page.getByTestId('menu-logo').click()

  // 修复前：点击穿透，logo 收到这次点击并展开菜单。
  await expect(page.getByTestId('jukebox-popover')).toHaveCount(0)
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')

  expect(errors).toEqual([])
})

test('修复轮 6 item 1 O2：展开态点唱机浮层打开时点击「开始游玩」——只关闭浮层，不进选歌页', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  await page.getByTestId('menu-button-play').click()

  // 修复前：点击穿透，「开始游玩」收到这次点击并直接进选歌页。
  await expect(page.getByTestId('jukebox-popover')).toHaveCount(0)
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await expect(page.getByTestId('song-select')).toHaveCount(0)

  expect(errors).toEqual([])
})

test('修复轮 6 item 1 O3：在浮层外按下、拖到浮层内抬起——不关闭（官方按下与抬起都要在范围外才关，这里只有按下在外）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await page.getByTestId('toolbar-jukebox-toggle').click()
  const popover = page.getByTestId('jukebox-popover')
  await expect(popover).toBeVisible()

  const popoverBox = await popover.boundingBox()
  if (!popoverBox) throw new Error('jukebox-popover boundingBox 为空，无法模拟拖拽')

  // 按下在浮层外（logo 一带），拖动到浮层内部再抬起——修复前的实现按下即关，这里会立刻关闭；
  // 官方语义（按下与抬起都要在范围外）应该保持打开。
  await page.mouse.move(640, 360)
  await page.mouse.down()
  await page.mouse.move(popoverBox.x + popoverBox.width / 2, popoverBox.y + popoverBox.height / 2, { steps: 5 })
  await page.mouse.up()

  await expect(popover).toBeVisible()

  await closeJukeboxPopover(page)
  expect(errors).toEqual([])
})

test('修复轮 6 item 1 压暗：点唱机浮层打开时主内容压暗，关闭后压暗层消失（官方 ScreenContainer.FadeColour 到 Gray(0.5)）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await expect(page.getByTestId('screen-dim')).toHaveCount(0)

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()
  await expect(page.getByTestId('screen-dim')).toHaveCount(1)

  // 02f（DEBTS D96）：`waitForTimeout(600)` 只是在等 `src/App.svelte:523` 那个 500ms 淡入跑完，
  // 500ms 过渡只剩 100ms 余量，机器一慢、或淡入的起点被推迟，就会读到中间值。改成先等终态：
  // 终态 = 1——`.screen-dim` 的规则里没有 `opacity`（`src/App.svelte:584-590`，只有 `background`），
  // 元素的静息 `opacity` 就是 1；Svelte 的 `fade` 过渡以「元素当前 computed opacity」为终点
  // （`node_modules/svelte/src/transition/index.js:63`：`const o = +getComputedStyle(node).opacity`），
  // 所以淡入的终态是 `1`，不是别的值。判据不变：下面仍然断言 `> 0.9`。
  await expect
    .poll(async () => page.getByTestId('screen-dim').evaluate((el) => Number(getComputedStyle(el).opacity)), {
      message: '压暗层淡入结束后 opacity 应该到终态 1（02f，DEBTS D96）',
    })
    .toBe(1)
  const opacity = await page.getByTestId('screen-dim').evaluate((el) => Number(getComputedStyle(el).opacity))
  expect(opacity).toBeGreaterThan(0.9)

  await closeJukeboxPopover(page)
  await expect(page.getByTestId('screen-dim')).toHaveCount(0) // 淡出过渡结束后 Svelte 才真正卸载节点。

  expect(errors).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 修复轮 6 item 4（核实第 5 轮 E3）：浮层开着时 logo 自己的键盘激活路径也要看 overlayOpen；
// 展开态 + 浮层打开时按 Esc 只应该关浮层，不应该同时把菜单收回 Initial。
// -------------------------------------------------------------------------------------------

test('修复轮 6 item 4 E3(a)（修复轮 8 item 4(d) 后改用 .focus() 直接聚焦，不再经 Tab 导航——见用例体内注释）：点唱机浮层开着时 logo 拿到焦点后按回车——logo 不响应，菜单不展开（logo 自己的键盘激活路径也要看 overlayOpen）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await revealToolbar(page) // 118 A-03：Initial 态工具栏照官方收着（ButtonSystem.cs:462-475），先 Ctrl+T 叫出来（Toolbar.cs:44-45 收着也接收按键）

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  // 修复轮 8 item 4(d) 之后，Tab/Shift+Tab 已经被焦点陷阱圈在锚点容器（触发按钮+浮层）内部，
  // 真实键盘操作不再能"Tab 到 logo"这件事本身——这条陷阱有自己单独的端到端覆盖（见下面
  // "焦点陷阱"那几条）。这里直接 `.focus()` 到 logo（与 R3a/R3b 同一惯例：绕过导航手段本身，
  // 单独隔离测试 `handleActivateLogo()` 的 `overlayOpen` 门槛这一层防御——哪怕将来有其它路径
  // （屏幕阅读器虚拟光标、未来的代码改动）能把焦点送到 logo 上，这层门槛也该继续生效）。
  // 门禁修复 05b：同 :617（下面那条「真 Tab」的注释讲了两个坑）——先等 logo 交接走完（`waitForLogoSettled`）再 `.focus()`，之后断言焦点确实在 logo 上、再按回车。
  // 焦点落空时回车会按在点唱机按钮上（点击后焦点还在它那里）、把浮层关掉，下面「浮层还开着」红得莫名其妙；先断言焦点，红的位置才对。
  await expect(page.getByTestId('shared-logo')).toHaveAttribute('data-logo-owner', 'menu')
  await waitForLogoSettled(page)
  await page.getByTestId('menu-logo').focus()
  await expect(page.getByTestId('menu-logo')).toBeFocused()
  await page.keyboard.press('Enter')

  // 修复前：logo 自己的 onkeydown 直接 preventDefault + 调用激活逻辑，不看 overlayOpen，菜单展开。
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  await closeJukeboxPopover(page)
  expect(errors).toEqual([])
})

test('修复轮 6 item 4 E3(b)：展开态打开点唱机浮层后按 Esc——只关浮层，菜单保持 topLevel（不是一次 Esc 同时关浮层又收菜单）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  // 49x 之后从选歌页点工具栏首页回来的主菜单直接是 TopLevel（官方 `MainMenu.LogoArriving(resuming)`，`MainMenu.cs:289-291`），
  // TopLevel 上再点 logo 是「开始游玩」（`ButtonSystem.cs:390-404`），会进选歌页；要 Initial 再点 logo 展开，只能冷启动（同文件其余用例的写法）。
  await gotoMainMenuInitial(page)
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  await page.keyboard.press('Escape')

  await expect(page.getByTestId('jukebox-popover')).toHaveCount(0)
  // 修复前（若还成立）：同一次 Esc 会连带把菜单收回 initial——官方 Back 只被浮层自己吃掉一次。
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')

  expect(errors).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 修复轮 6 item 6（核实第 5 轮一·6 次要缺口）：修复轮 5 的 Tab 用例从已经聚焦在工具栏里的
// `toolbar-home` 起跳，只 Tab 1 次，没有真正跨过"舞台 → 工具栏"这道边界——这条从舞台内部起跳，
// 真实走完 logo → 工具栏 这条 Tab 路径。
// -------------------------------------------------------------------------------------------

test('修复轮 6 item 6：真 Tab 从舞台内部（logo）跨过舞台边界到工具栏——回车打开点唱机面板，背后主菜单不展开', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  await revealToolbar(page) // 118 A-03：Initial 态工具栏照官方收着（ButtonSystem.cs:462-475），先 Ctrl+T 叫出来（Toolbar.cs:44-45 收着也接收按键）

  // 门禁修复 05b：`menu-logo` 是共享 logo 层里全站唯一的那颗按钮，禁用与否、可访问名称、tabindex、`is-hidden` 都由 `SharedLogo.svelte` 每帧（rAF）按当前持有者与交接帧写入；
  // `data-stage` 是主菜单自己的 DOM，一挂载就有，不代表 logo 已经交接完。从选歌页回来的交接（`select>menu:resume`，约 320 ms）里有两个坑，焦点都留不住：
  // ① 头几帧按钮还是选歌页持有者的状态（此库无谱面 ⇒ disabled、tabindex=-1），`.focus()` 对 disabled 按钮是空操作，之后按钮变可用也不会补上焦点；
  // ② 持有者换成主菜单之后，120 ms 处 alpha 降到 0，`shown` 为假 ⇒ `.shared-logo.is-hidden`（visibility: hidden），已经落在 logo 上的焦点掉到 body，hidden 那一帧调 `.focus()` 同样落空。
  // 远端帧慢时 ① 有数百毫秒；② 只要 `.focus()` 落在交接期内就可能撞上。所以先等持有者换成主菜单（防止在交接帧还没写出来时就读到「已停稳」的选歌页旧帧），再等交接走完。
  await expect(page.getByTestId('shared-logo')).toHaveAttribute('data-logo-owner', 'menu')
  await waitForLogoSettled(page)
  // 焦点先落在舞台内部的 logo 上（不是工具栏），再 Tab 三次跨过舞台边界到点唱机按钮
  // （logo → toolbar-settings → toolbar-home → toolbar-jukebox-toggle）。
  await page.getByTestId('menu-logo').focus()
  await expect(page.getByTestId('menu-logo')).toBeFocused()
  // 118 A-15：工具栏左组照官方是 [设置, 首页]（Toolbar.cs:118-130），logo 之后先到设置、再到首页（原来 logo 之后直接是首页）。
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('toolbar-settings')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('toolbar-home')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('toolbar-jukebox-toggle')).toBeFocused()
  await page.keyboard.press('Enter')

  await expect(page.getByTestId('jukebox-popover')).toBeVisible()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')

  await closeJukeboxPopover(page)
  expect(errors).toEqual([])
})

// 修复轮 8 item 4：核实方（verify-r6）指出点唱机浮层的输入处理要照官方 OsuFocusedOverlayContainer
// 精确对齐，而不是只覆盖"左键点外面关闭"这一条最简单的路径。下面四条一一对应票面给的四个子项，
// 每条都要有自己的端到端 + 能证明判别力的拔线。

test('修复轮 8 item 4(a)：点唱机浮层开着时在浮层外右键按下抬起——浮层关闭，且原生右键菜单被吞掉（官方任意鼠标键外部按下抬起都关闭；click 事件规范上只在左键才触发，右键这条路径不能靠原有的 click 捕获来关）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  await page.evaluate(() => {
    ;(window as unknown as { __ctxMenuDefaultPrevented: boolean | null }).__ctxMenuDefaultPrevented = null
    window.addEventListener(
      'contextmenu',
      (e) => {
        ;(window as unknown as { __ctxMenuDefaultPrevented: boolean | null }).__ctxMenuDefaultPrevented =
          e.defaultPrevented
      },
      { once: true },
    )
  })

  // logo 在浮层外。Playwright 的 button:'right' 点击会真实派发 pointerdown/pointerup/contextmenu，
  // 但不会有 click——这正是 item 4(a) 要单独覆盖的路径。
  await page.getByTestId('menu-logo').click({ button: 'right' })

  await expect(page.getByTestId('jukebox-popover')).not.toBeVisible()
  expect(
    await page.evaluate(() => (window as unknown as { __ctxMenuDefaultPrevented: boolean | null }).__ctxMenuDefaultPrevented),
  ).toBe(true)

  expect(errors).toEqual([])
})

test('修复轮 8 item 4(a) 补：中键在浮层外按下抬起同样关闭浮层（官方"任意鼠标键"字面包含中键，不只是左键/右键两条）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  // 修复轮 10 起，非左键（中键/右键）统一在 pointerup 里判定关闭——见 Toolbar.svelte
  // handlePointerUp 头注释；contextmenu 只负责 preventDefault，不参与关闭判定。
  await page.getByTestId('menu-logo').click({ button: 'middle' })

  await expect(page.getByTestId('jukebox-popover')).not.toBeVisible()
  expect(errors).toEqual([])
})

// 修复轮 10 item 3（核实第 7 轮 🟡）：`contextmenu` 相对 `pointerup` 的顺序因平台而异——
// Linux/macOS 上大致在按下时刻就触发（约等于按下位置，drag 到别处松开也不会跟着挪），Windows
// 上则大致在抬起之后触发（约等于抬起位置）。修复轮 8 一度把右键的关闭判定放在
// `handleContextMenuCapture` 里、用它的落点当"抬起位置"的替身——这在 Linux/macOS 顺序下等价于
// 用两次"按下位置"代替"按下+抬起"，会在"外按、拖到里面抬起"这个场景里误判成该关闭。
// 修复轮 10 改回：关闭判定只认真实的 `pointerdown`/`pointerup` 位置，与 `contextmenu` 什么时候来
// 完全无关——下面三条用 `dispatchEvent` 精确合成三种事件顺序，验证判定结果与顺序无关。
//
// ⚠️ 修复轮 12：合成事件的**任务边界**本身是被测语义的一部分，不能随手塞进同一个 `page.evaluate`。
//   · 浏览器自己派发的输入事件（UA dispatch），每调用完一个监听器、JS 调用栈清空时都会做一次
//     微任务检查点（HTML「clean up after running script」：执行上下文栈为空 ⇒ perform a microtask
//     checkpoint）。这与 UA 把 `contextmenu` 放在 `mouseup` 的同一任务还是下一个任务里派发**无关**
//     ——两种情况下 `pointerup` 监听器返回之后、`contextmenu` 监听器被调用之前，微任务都已经跑完。
//   · Svelte 5（本仓 5.56.6）的 effect 刷新走微任务：`closeJukebox()` 写 `jukeboxOpen=false` ⇒
//     `internal_set()` ⇒ `Batch.ensure()` ⇒ `queue_micro_task()` ⇒ `queueMicrotask(...)`
//     （`node_modules/svelte/src/internal/client/` 下 `reactivity/sources.js` 的 `internal_set`、
//     `reactivity/batch.js` 的 `static ensure()`、`dom/task.js` 的 `queue_micro_task`）⇒ 依赖 `jukeboxOpen` 的那个 `$effect` 在这次检查点里
//     被拆，`contextmenu` 监听器随之摘掉。
//   · 反过来，**同一段脚本里连续 `dispatchEvent`** 时调用栈从头到尾不空 ⇒ 中间**没有**检查点 ⇒
//     effect 还没拆、监听器还挂着。这是真实浏览器里不存在的时序。
//   ⇒ 「pointerup 已经关掉浮层、随后的 contextmenu 会不会被吞」这类问题，**必须**把事件拆进不同的
//   `page.evaluate`（每次 evaluate 结束都清空调用栈并跑完微任务）才测得到真实行为。
//   下面 down→contextmenu→up（第 1 条）与 Windows 顺序外按内抬（第 3 条）**没有**在 contextmenu 之前
//   发生关闭，effect 拆不拆的时机与它们的断言无关，所以仍保留单个 evaluate 的写法；只有第 2 条
//   （关闭发生在 contextmenu 之前）必须拆。
test('修复轮 10 item 3：合成顺序 down(外)→contextmenu(外)→up(内)——外按、拖到浮层内部抬起，不应该关闭（Linux/macOS 顺序，此前的实现会误关）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  await page.evaluate(() => {
    const outside = document.querySelector('[data-testid="menu-logo"]') as HTMLElement
    const inside = document.querySelector('[data-testid="jukebox-shuffle"]') as HTMLElement
    const ro = outside.getBoundingClientRect()
    const ri = inside.getBoundingClientRect()
    const outXY = { clientX: ro.x + ro.width / 2, clientY: ro.y + ro.height / 2 }
    const inXY = { clientX: ri.x + ri.width / 2, clientY: ri.y + ri.height / 2 }

    outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2, ...outXY }))
    outside.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, ...outXY }))
    inside.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 2, ...inXY }))
  })

  await expect(page.getByTestId('jukebox-popover')).toBeVisible()
  await closeJukeboxPopover(page)
  expect(errors).toEqual([])
})

// 修复轮 12 订正标题：down→up→contextmenu 是 **Windows** 顺序（contextmenu 在抬起之后），不是
// 旧标题写的「Linux/macOS 顺序」——Linux/macOS 的 contextmenu 在按下时刻就发（见上方注释）。
// Linux 顺序下「整个手势都在外面」由上面「修复轮 8 item 4(a)」那条真实右键用例覆盖
// （Playwright 在 Linux Chromium 上真实派发 down→contextmenu→up）。
//
// 修复轮 12 改写（旧写法测的不是它声称测的东西）：旧版把三个事件放进**同一个** `page.evaluate`，
// 中间没有微任务检查点 ⇒ `pointerup` 里 `closeJukebox()` 之后 effect 尚未被拆，`contextmenu` 到达时
// 监听器还挂着 ⇒ 读到 `defaultPrevented=true`。真实浏览器里 `pointerup` 监听器返回后必有一次
// 检查点（见上方「任务边界」注释），这个 `true` 只是合成时序造出来的，云端验收（`.tmp/05b-acc/`
// C04）的红正是它。现在每个事件各占一次 `page.evaluate`，并在 `pointerup` 之后先等浮层真的关掉
// ——这一步同时把「关闭判定发生在 pointerup，而不是 contextmenu」变成显式断言。
//
// 判别力（拔线 M2 = 修复轮 8 语义：`handlePointerUp` 只对中键关闭 `e.button === 1`，右键关闭挪进
// `handleContextMenuCapture` 的 `downOutside && isOutside(target)`）：down(外)+up(外) 之后浮层**仍开着**
// ⇒ 下面第一条 `not.toBeVisible()` 超时 ⇒ **红**。（即使跳过那一步，M2 下 contextmenu 自己关浮层并
// preventDefault ⇒ 末尾那条 `ctxMenuPrevented === true`（38d 改后的值）也红。）
// 干净树：pointerup 关浮层并在 38d 之后欠下一次 `contextmenu`，effect 随后被拆、但那是一次性的窗口级
// 监听器（见 `Toolbar.svelte` 的 `contextMenuOwed`）⇒ 这次 `contextmenu` 仍被 `preventDefault` ⇒ 绿。
test('修复轮 10 item 3：合成顺序 down(外)→up(外)→contextmenu(外)——按下抬起都在外面，应该关闭（Windows 顺序：contextmenu 在抬起之后；三个事件分属三次任务）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  // 每次调用都是一次独立的 `page.evaluate` ⇒ 独立任务，结束时调用栈清空、微任务跑完——
  // 与 UA 派发输入事件时「每个监听器之后都有检查点」同构。坐标取法与下一条（Windows 顺序、外按内抬）用例相同。
  const dispatchOnLogo = (type: 'pointerdown' | 'pointerup' | 'contextmenu'): Promise<boolean> =>
    page.evaluate((t) => {
      const outside = document.querySelector('[data-testid="menu-logo"]') as HTMLElement
      const r = outside.getBoundingClientRect()
      const xy = { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }
      const evt =
        t === 'contextmenu'
          ? new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, ...xy })
          : new PointerEvent(t, { bubbles: true, button: 2, ...xy })
      outside.dispatchEvent(evt)
      return evt.defaultPrevented
    }, type)

  await dispatchOnLogo('pointerdown')
  await dispatchOnLogo('pointerup')
  await expect(
    page.getByTestId('jukebox-popover'),
    'down(外)+up(外) 之后、contextmenu 之前浮层就应已关闭——关闭判定只在 pointerup（修复轮 10）；' +
      '仍开着 ⇒ 关闭判定被挪进了 contextmenu（修复轮 8 语义）',
  ).not.toBeVisible()
  const ctxMenuPrevented = await dispatchOnLogo('contextmenu')

  await expect(page.getByTestId('jukebox-popover')).not.toBeVisible()
  // 这次 contextmenu 排在 pointerup 之后——`pointerup` 先 `closeJukebox()`，把这个 effect
  // （连同 handleContextMenuCapture）拆掉了。**38d 更改（DEBTS D89）**：
  //   原值 `false`（effect 已拆 ⇒ 没人 preventDefault，被当作设计接受的次要观感瑕疵）；
  //   现值 `true`——38d 让右键关闭手势置一次性的 `contextMenuOwed`，由注册在 `onMount`（浮层
  //   effect 之外，浮层关掉后依然存活）的窗口级监听器吞掉这一次 `contextmenu` 并清掉标记。
  //   下次手势的 `pointerdown` 也会清标记。
  // 上一行那条 `not.toBeVisible()` 照旧管"关闭判定有没有被挪回 `contextmenu`"这个职责——**不在本行**，
  // 本行只是把当前行为（38d 之后：这一次要被吞）钉住，防它被静默改掉而没人注意到。
  expect(ctxMenuPrevented, '这次 contextmenu 排在 pointerup 之后：38d 的一次性标记应把它吞掉').toBe(true)

  // 68：「恰好吞一次」——欠的那一次已经被上面消费并清掉，随后一次没有 pointerdown 的 contextmenu
  // （键盘菜单键 / Shift+F10 的形状）不该再被吞。
  const secondBareCtxMenuPrevented = await dispatchOnLogo('contextmenu')
  expect(
    secondBareCtxMenuPrevented,
    '欠一次只吞一次：被吞过之后标记已清，随后没有 pointerdown 的 contextmenu 不该被 preventDefault',
  ).toBe(false)
  expect(errors).toEqual([])
})

test('修复轮 10 item 3：合成顺序 down(外)→up(内)→contextmenu(内)——Windows 顺序（contextmenu 落在抬起之后、抬起位置），外按内抬同样不应该关闭，浮层内部的原生右键菜单正常不被吞', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  const ctxMenuPrevented = await page.evaluate(() => {
    const outside = document.querySelector('[data-testid="menu-logo"]') as HTMLElement
    const inside = document.querySelector('[data-testid="jukebox-shuffle"]') as HTMLElement
    const ro = outside.getBoundingClientRect()
    const ri = inside.getBoundingClientRect()
    const outXY = { clientX: ro.x + ro.width / 2, clientY: ro.y + ro.height / 2 }
    const inXY = { clientX: ri.x + ri.width / 2, clientY: ri.y + ri.height / 2 }

    outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2, ...outXY }))
    inside.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 2, ...inXY }))
    const evt = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, ...inXY })
    inside.dispatchEvent(evt)
    return evt.defaultPrevented
  })

  await expect(page.getByTestId('jukebox-popover')).toBeVisible()
  expect(ctxMenuPrevented, '这次 contextmenu 落在浮层内部（队列区域），不该被 preventDefault').toBe(false)

  await closeJukeboxPopover(page)
  expect(errors).toEqual([])
})

// -------------------------------------------------------------------------------------------
// 38 号票的 38d（DEBTS D89）：一次性标记的**生命周期**。浮层关掉时欠下的那一次 `contextmenu`
// 只许吞那一次，不许漏到下一次手势；只有右键会欠（中键没有 `contextmenu` 事件）。
// -------------------------------------------------------------------------------------------

test('38d：浮层外的右键关掉浮层之后，下一次手势（浮层已经关着）里的右键——原生菜单不被误吞（一次性标记只吞它自己欠的那一次，随后的 pointerdown 会把它清掉）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  // 第一次手势（合成 Linux/macOS 顺序 down→contextmenu→up，全程在浮层外）：这一次能关掉浮层，
  // 但**其自己的 contextmenu 已经在 pointerup 之前到达**（被浮层那个 effect 里的捕获监听器
  // preventDefault 掉了）。68 之前 pointerup 里仍会置上标记、却没有配对的 `contextmenu` 来消费它，
  // 这正是"标记可能漏进下一个手势"的那个形状（Windows 顺序下 `contextmenu` 紧跟 `pointerup`，
  // 标记当次就被消费掉，测不出这个缺口），所以这里必须用合成的 Linux 顺序来构造第一个手势。
  // 68 之后抬起时根本不置标记；这条仍守「下一次真实右键不被误吞」，标记本身悬没悬着由下面 68 那条
  // 用没有 pointerdown 的 contextmenu 直接读。
  const dispatchOnLogo = (type: 'pointerdown' | 'contextmenu' | 'pointerup'): Promise<boolean> =>
    page.evaluate((t) => {
      const outside = document.querySelector('[data-testid="menu-logo"]') as HTMLElement
      const r = outside.getBoundingClientRect()
      const xy = { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }
      const evt =
        t === 'contextmenu'
          ? new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, ...xy })
          : new PointerEvent(t, { bubbles: true, button: 2, ...xy })
      outside.dispatchEvent(evt)
      return evt.defaultPrevented
    }, type)

  await dispatchOnLogo('pointerdown')
  await dispatchOnLogo('contextmenu') // 浮层尚在（这个 effect 还活着），正常被吞——不在这里断言。
  await dispatchOnLogo('pointerup')
  await expect(page.getByTestId('jukebox-popover')).not.toBeVisible()

  // 第二次手势：真实右键。浮层此刻已经关着，这一下的菜单不该被上一次手势的标记吞掉。
  await page.evaluate(() => {
    ;(window as unknown as { __ctxMenuDefaultPrevented2: boolean | null }).__ctxMenuDefaultPrevented2 = null
    window.addEventListener(
      'contextmenu',
      (e) => {
        ;(window as unknown as { __ctxMenuDefaultPrevented2: boolean | null }).__ctxMenuDefaultPrevented2 =
          e.defaultPrevented
      },
      { once: true },
    )
  })
  await page.getByTestId('menu-logo').click({ button: 'right' })

  expect(
    await page.evaluate(
      () => (window as unknown as { __ctxMenuDefaultPrevented2: boolean | null }).__ctxMenuDefaultPrevented2,
    ),
    '第二次手势自己的 pointerdown 应当已经清掉标记 ⇒ 这一次 contextmenu 不该被 preventDefault' +
      '（若仍读到 null，说明这一次 contextmenu 压根没派发，这条断言也就没测到东西）',
  ).toBe(false)

  expect(errors).toEqual([])
})

// 68：Linux / macOS 顺序（pointerdown → contextmenu → pointerup）关掉浮层之后，标记不该悬着。
// 上一条用例用「下一次真实右键」探标记，但真实右键自己的 pointerdown 先把标记清了，读不到悬着的标记；
// 这里改用一次**没有 pointerdown** 的 contextmenu（键盘菜单键 / Shift+F10 的形状，写法同下一条中键用例
// 的裸 contextmenu 探针）直接读标记：本次手势里 contextmenu 已在按下时到过、被浮层自己的捕获监听器吞了，
// 抬起关浮层时就不该再欠一次（同 47p 的 `swallowedInGesture`）；欠了 ⇒ 这一次键盘菜单被误吞。
test('68：浮层外的右键按 Linux 顺序（down→contextmenu→up）关掉浮层之后——随后一次没有 pointerdown 的 contextmenu（键盘菜单键形状）不被误吞（本次手势里 contextmenu 已到过，抬起时不再欠）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  // 每个事件各占一次 `page.evaluate`（任务边界的写法同上面「修复轮 12」那几条）。
  const dispatchOnLogo = (type: 'pointerdown' | 'contextmenu' | 'pointerup'): Promise<boolean> =>
    page.evaluate((t) => {
      const outside = document.querySelector('[data-testid="menu-logo"]') as HTMLElement
      const r = outside.getBoundingClientRect()
      const xy = { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }
      const evt =
        t === 'contextmenu'
          ? new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, ...xy })
          : new PointerEvent(t, { bubbles: true, button: 2, ...xy })
      outside.dispatchEvent(evt)
      return evt.defaultPrevented
    }, type)

  await dispatchOnLogo('pointerdown')
  const gestureCtxMenuPrevented = await dispatchOnLogo('contextmenu')
  await dispatchOnLogo('pointerup')
  await expect(page.getByTestId('jukebox-popover')).not.toBeVisible()
  // 手势自己的那次 contextmenu 到在按下时、浮层还开着：必须被吞（原生菜单不弹在浮层下面的内容上）。
  expect(gestureCtxMenuPrevented, '按下时到的 contextmenu 在浮层外、浮层还开着 ⇒ 要被吞').toBe(true)

  // 键盘菜单键的形状：没有配对的 pointerdown。手势已经结束、浮层已经关着，这一次不该被吞。
  const bareCtxMenuPrevented = await dispatchOnLogo('contextmenu')
  expect(
    bareCtxMenuPrevented,
    'Linux 顺序下本次手势的 contextmenu 在按下时已被吞，抬起关浮层不该再欠一次 ⇒ 随后没有 pointerdown 的 contextmenu 不该被 preventDefault' +
      '（被吞 ⇒ 标记悬着，键盘菜单被误吞）',
  ).toBe(false)

  expect(errors).toEqual([])
})

test('38d：浮层外的中键关掉浮层之后，紧接着的右键手势——原生菜单不被误吞（中键没有 contextmenu，不该欠标记）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  // 中键在浮层外按下抬起：浮层关掉（非左键统一在 pointerup 里判定，见 Toolbar.svelte），
  // 但中键不会触发 `contextmenu`，所以这里**不该**欠下任何要吞的菜单。
  await page.getByTestId('menu-logo').click({ button: 'middle' })
  await expect(page.getByTestId('jukebox-popover')).not.toBeVisible()

  // 判据（为什么还多量一次）：真实右键手势的 `pointerdown` 会清掉标记，所以只靠末尾那次真实右键，
  // **即使中键这条路径错误地置了标记也测不出来**——拔线 M3（把置标记的条件改成 `e.button !== 0`）
  // 实测 33/33 全绿，就是因为这个。真正能读到"标记到底设没设"的，只有一次**没有配 `pointerdown`**
  // 的 `contextmenu`（键盘菜单键 / Shift+F10 就是这个形状）：中键既然不该欠菜单，这一次就不该被
  // `preventDefault`。这一条是 M3 唯一的判别点，末尾那次真实右键守的是"中键关掉浮层之后不会把菜单
  // 吞进下一个手势"这个可观察行为。
  const bareCtxMenuPrevented = await page.evaluate(() => {
    const logo = document.querySelector('[data-testid="menu-logo"]') as HTMLElement
    const r = logo.getBoundingClientRect()
    const evt = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: r.x + r.width / 2,
      clientY: r.y + r.height / 2,
    })
    logo.dispatchEvent(evt)
    return evt.defaultPrevented
  })
  expect(
    bareCtxMenuPrevented,
    '中键没有 contextmenu 事件、不该欠标记 ⇒ 一次没有 pointerdown 的 contextmenu 不该被 preventDefault' +
      '（被吞 ⇒ 中键错误地置了标记）',
  ).toBe(false)

  await page.evaluate(() => {
    ;(window as unknown as { __ctxMenuDefaultPrevented3: boolean | null }).__ctxMenuDefaultPrevented3 = null
    window.addEventListener(
      'contextmenu',
      (e) => {
        ;(window as unknown as { __ctxMenuDefaultPrevented3: boolean | null }).__ctxMenuDefaultPrevented3 =
          e.defaultPrevented
      },
      { once: true },
    )
  })
  // 真实右键（浮层已关）。这一次的 pointerdown 会清掉标记，所以这里预期是 false。
  await page.getByTestId('menu-logo').click({ button: 'right' })

  expect(
    await page.evaluate(
      () => (window as unknown as { __ctxMenuDefaultPrevented3: boolean | null }).__ctxMenuDefaultPrevented3,
    ),
  ).toBe(false)

  expect(errors).toEqual([])
})

test('修复轮 8 item 4(b)：两段互不相关、各自都没有触发关闭的鼠标手势残留的标志不会叠加——随后键盘 Tab+Enter 激活浮层内部按钮（合成 click，没有自己的 pointerdown/pointerup）不会被误判成"外部按下+外部抬起"而误关浮层', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  // 手势1：浮层内部按下（downOutside=false）→ 浮层外部抬起（upOutside=true，右键没有 click 跟随，
  //   不会触发任何重置）——残留 upOutside=true。
  // 手势2：浮层外部按下（downOutside=true）——故意不派发配对的抬起，模拟拖出窗口丢失后续事件的
  //   半截手势。若 pointerdown 开头不重置 upOutside，这里就叠出 downOutside=true && upOutside=true
  //   两个都是"stale"值，且都不是这次手势本身产生的。
  await page.evaluate(() => {
    const shuffle = document.querySelector('[data-testid="jukebox-shuffle"]') as HTMLElement
    const logo = document.querySelector('[data-testid="menu-logo"]') as HTMLElement
    const r1 = shuffle.getBoundingClientRect()
    const r2 = logo.getBoundingClientRect()
    const inside = { x: r1.x + r1.width / 2, y: r1.y + r1.height / 2 }
    const outside = { x: r2.x + r2.width / 2, y: r2.y + r2.height / 2 }

    shuffle.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 2, clientX: inside.x, clientY: inside.y }),
    )
    logo.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 2, clientX: outside.x, clientY: outside.y }))

    logo.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: outside.x, clientY: outside.y }))
    // 手势2 到此中断，没有配对的 pointerup。
  })

  // 两段手势都不满足"外部按下且外部抬起"的完整闭合条件，浮层此刻应仍然打开。
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  await page.getByTestId('jukebox-shuffle').focus()
  await page.keyboard.press('Enter')

  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  await closeJukeboxPopover(page)
  expect(errors).toEqual([])
})

test('修复轮 8 item 4(c)：点唱机浮层开着时页面任意位置的滚轮被吞掉，按住 Alt 例外（官方 OnScroll 同一条例外，留给调音量用）', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  // 修复轮 10 item 1 之后，锚点容器（触发按钮+浮层）内部的滚轮会被放行——`.click()` 会把鼠标
  // 移到触发按钮中心，若不显式挪开，紧接着的 `page.mouse.wheel()` 会落在锚点内部而不是"页面
  // 任意位置"，测不出这条用例本来要测的"浮层外滚轮被吞"。显式悬停到浮层外的 logo 上。
  await page.getByTestId('menu-logo').hover()

  await page.evaluate(() => {
    ;(window as unknown as { __wheelPrevented: boolean | null }).__wheelPrevented = null
    // Toolbar.svelte 自己的滚轮处理器在 window 的**捕获阶段** preventDefault+stopPropagation——
    // stopPropagation 会连它自己在 window 上的冒泡阶段监听都拦掉（同一节点还没走到冒泡阶段，
    // 事件传播就已经在捕获阶段的这一步被叫停了）。这个观察者必须同样注册在捕获阶段、且晚于
    // Toolbar 的监听器（浮层已经打开，Toolbar 的监听器已经先注册），同节点同阶段的监听器按
    // 注册顺序依次执行，才能在 Toolbar 调用 preventDefault 之后读到 `defaultPrevented===true`。
    window.addEventListener(
      'wheel',
      (e) => {
        ;(window as unknown as { __wheelPrevented: boolean | null }).__wheelPrevented = e.defaultPrevented
      },
      { capture: true, once: true },
    )
  })
  await page.mouse.wheel(0, 200)
  expect(await page.evaluate(() => (window as unknown as { __wheelPrevented: boolean | null }).__wheelPrevented)).toBe(
    true,
  )

  await page.evaluate(() => {
    ;(window as unknown as { __wheelPreventedAlt: boolean | null }).__wheelPreventedAlt = null
    // 同上一段的理由：捕获阶段 + 晚于 Toolbar 注册。
    window.addEventListener(
      'wheel',
      (e) => {
        ;(window as unknown as { __wheelPreventedAlt: boolean | null }).__wheelPreventedAlt = e.defaultPrevented
      },
      { capture: true, once: true },
    )
  })
  await page.keyboard.down('Alt')
  await page.mouse.wheel(0, 200)
  await page.keyboard.up('Alt')
  expect(
    await page.evaluate(() => (window as unknown as { __wheelPreventedAlt: boolean | null }).__wheelPreventedAlt),
  ).toBe(false)

  await closeJukeboxPopover(page)
  expect(errors).toEqual([])
})

// 修复轮 10 item 1（核实第 7 轮 🟠，修复轮 8 item 4(c) 引入的生产缺陷）：官方 NowPlayingOverlay
// 的播放列表是 `OsuScrollContainer`（`Overlays/Music/Playlist.cs:25`）——子节点先于
// `OsuFocusedOverlayContainer.OnScroll` 收到滚轮事件，浮层自己的列表照样能滚，被吃掉的只是浮层
// 外面的滚轮。修复轮 8 的 `handleWheelCapture` 对任意目标都无差别 preventDefault，把浮层自己的
// 队列也锁死了——实测：14 首曲目时队列 `scrollHeight` 362、`clientHeight` 160，鼠标在队列上滚
// 300，`scrollTop` 仍是 0。
test('修复轮 10 item 1：点唱机浮层自己的播放队列能正常滚动（≥14 首时队列可滚），浮层外的滚轮仍然被吞', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  // 这条用例只关心"浮层自己的队列 DOM 能不能正常滚动"，不关心队列条目是不是从真实谱面库导入
  // 来的——实测过用批量导入 14 份合成 .osz 撑队列，会撞上库的导入/去重细节（14 份即使
  // `setId`/标题都各不相同，仍然会被库合并成"同一集合的 14 个难度"，具体在哪一步合并的没有
  // 继续深挖，那是导入/去重的正确性问题，不是这条用例想测的滚轮行为），改成直接用
  // `Toolbar.svelte` 暴露的测试专用钩子 `__owJukeboxFillTestQueue` 造 14 条最小 `JukeboxTrack`
  // 塞进队列——与本仓一贯的 `window.__ow*` 钩子同一惯例。
  await page.evaluate(() => (window as unknown as { __owJukeboxFillTestQueue: (n: number) => void }).__owJukeboxFillTestQueue(40))

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  // 132：播放列表默认收着（官方要点列表钮），先展开；列表高度是官方的 510（`PlaylistOverlay.PLAYLIST_HEIGHT`，每行 20，约 25 行），14 首不再溢出，所以队列改成 40 首。
  await openJukeboxPlaylist(page.getByTestId('jukebox-popover'))
  const queue = page.getByTestId('jukebox-queue')
  await expect(queue).toBeVisible()
  await expect(page.getByTestId('jukebox-queue-item')).toHaveCount(40)

  const { scrollHeight, clientHeight } = await queue.evaluate((el) => ({
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
  }))
  expect(scrollHeight, `队列 scrollHeight=${scrollHeight} clientHeight=${clientHeight}，40 首应该已经溢出可滚动`).toBeGreaterThan(
    clientHeight,
  )

  const scrollTopBefore = await queue.evaluate((el) => el.scrollTop)
  expect(scrollTopBefore).toBe(0)

  // 鼠标悬停在队列上滚动——目标落在锚点容器内部，handleWheelCapture 应该直接放行，不吞不拦。
  const box = (await queue.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, 300)

  // `page.mouse.wheel` 只等滚轮事件派发完，不等滚动落地（Playwright 文档："this method does not wait
  // for the scrolling to finish before returning"）。本机实测 scrollTop 在滚轮事件之后约 32ms 才变
  // （scroll 事件同时才触发），而紧接着的一次 CDP 往返只要几毫秒——"滚完立刻读一次"是在跟帧节奏赛跑
  // （本机空闲 10/10 读到 0；DEBTS D78）。要等的前置条件是「滚动落地」：轮询到 scrollTop 离开 0。
  // 队列真被锁死（修复轮 8 的缺陷）时它永远是 0，照样在期限内红。
  await expect
    .poll(() => queue.evaluate((el) => el.scrollTop), {
      message: '鼠标在队列上滚动后 scrollTop 应该增加，浮层自己的列表不该被锁死',
    })
    .toBeGreaterThan(0)

  // 对照：浮层外面（logo 所在的舞台区域）的滚轮仍然要被吞掉，不能因为这次修复连外部滚轮的
  // 拦截也一并放行了。
  await page.evaluate(() => {
    ;(window as unknown as { __wheelPreventedOutside: boolean | null }).__wheelPreventedOutside = null
    window.addEventListener(
      'wheel',
      (e) => {
        ;(window as unknown as { __wheelPreventedOutside: boolean | null }).__wheelPreventedOutside = e.defaultPrevented
      },
      { capture: true, once: true },
    )
  })
  await page.getByTestId('menu-logo').hover()
  await page.mouse.wheel(0, 200)
  expect(
    await page.evaluate(() => (window as unknown as { __wheelPreventedOutside: boolean | null }).__wheelPreventedOutside),
  ).toBe(true)

  await closeJukeboxPopover(page)
  expect(errors).toEqual([])
})

test('修复轮 8 item 4(d)：点唱机浮层开着时 Tab/Shift+Tab 焦点被困在锚点容器（触发按钮+浮层）内部，逃不出去；焦点若已经落在锚点外面，再按 Tab 会被拉回锚点内部第一个可聚焦元素', async ({
  page,
}) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()

  // 默认没有播放列表：上一首/下一首/播放暂停三个按钮都是 disabled，锚点容器内可聚焦的只剩
  // 触发按钮本身（第一个）、随机播放、关闭（最后一个）。
  await page.getByTestId('jukebox-progress').focus()
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('toolbar-jukebox-toggle')).toBeFocused()

  await page.keyboard.press('Shift+Tab')
  await expect(page.getByTestId('jukebox-progress')).toBeFocused()

  // 焦点若因为 Tab 之外的途径（.focus()、屏幕阅读器虚拟光标等）落到锚点外面，陷阱也要把它拉
  // 回锚点内部第一个元素，而不是放行到锚点外的下一个可聚焦元素。
  await page.getByTestId('toolbar-home').focus()
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('toolbar-jukebox-toggle')).toBeFocused()

  await closeJukeboxPopover(page)
  expect(errors).toEqual([])
})
