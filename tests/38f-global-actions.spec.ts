// 38f（第一阶段写好，未跑）：全局动作、音量浮层、设置变更提示条的端到端。
//
// **第二阶段接线之前不能跑**：本文件的用例依赖 `App.svelte` 把 `dispatchGlobalKey`（`src/shell/globalActions.ts`）、
// `createVolumeController`（`src/shell/volumeControl.ts`）与音量浮层界面接进来；现在它们只有逻辑层与单测，
// 用例会必然红。第二阶段接线后才跑，并在跑之前核对下列 testid（第一阶段还没有这些界面）：
//   · `volume-overlay`（音量浮层，第二阶段新增，`data-visible` 为 `true` / `false`）；
//   · 键位面板里的 `keybinds-panel` / `keybinds-tab-global` / `keybinds-global-category-select` / `keybinds-slot`
//     （已存在，改键的具体步骤在 T3 里，第二阶段按实际结构核对）。
//
// 范围（leader 裁定，2026-10-29）：
//   · 皮肤切换（randomSkin / previousSkin / nextSkin）本票不做，本文件不写皮肤用例；
//   · 三条音量键照官方不进追踪集：音量的反馈是音量浮层，不是设置提示条，所以音量键不写「提示条」断言。
// 待 leader 裁定（写在这里，裁定前对应用例不启用）：
//   · 票面「按 Alt+↑ → 音量变化且提示条出现」与官方不同：官方在浮层隐藏时的首个音量键只出浮层、不改音量
//     （VolumeOverlay.cs:100-112）。本文件按官方写（T2 第一次按只出浮层，第二次才变），裁定改口后再改 T2。
//   · takeScreenshot（F12）的浏览器落法：T5 写的是「下载 PNG」，裁定前 `test.fixme`。
//
// 官方出处见 `src/shell/volumeControl.ts`、`src/shell/globalActions.ts`、`src/shell/musicHotkeys.ts`、`src/settings/osd.ts` 的文件头。

import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { installLoaderClock, loaderRoot } from './helpers/loader16b'
import { clickStart, importSets, openJukeboxPopover, playSingleCircleToResults, rowOf, type TestSet } from './helpers/jukeboxFlow'

const SET_R: TestSet = { setId: 843931, title: '38f 结算 甲', audioSeconds: 40, lastObjectMs: 1_500 }
const SET_X: TestSet = { setId: 843932, title: '38f 乙', audioSeconds: 50, lastObjectMs: 30_000 }

type Buses = { master: number; music: number; effect: number }

/** 三条音量总线的当前读数（App.svelte 的 `__owAudioBusVolumes`，已存在）。焦点在后台时是「设置值 × 失焦系数」，只比较变化方向。 */
async function readBuses(page: Page): Promise<Buses | null> {
  return page.evaluate(() => {
    const read = (window as unknown as { __owAudioBusVolumes?: () => Buses }).__owAudioBusVolumes
    return read ? read() : null
  })
}

function overlay(page: Page): Locator {
  return page.getByTestId('volume-overlay')
}

/** 托盘里的提示条（与 32b 的 spec 同一个出口）。 */
function trayItems(page: Page): Locator {
  return page.getByTestId('notification-item')
}

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
}

async function closeSettings(page: Page): Promise<void> {
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()
}

/** 在选歌页上按住 Alt 滚一格（Playwright 的鼠标事件会带上当前按住的修饰键）。 */
async function altWheel(page: Page, deltaY: number): Promise<void> {
  await page.keyboard.down('Alt')
  await page.mouse.wheel(0, deltaY)
  await page.keyboard.up('Alt')
}

test.describe('38f：全局动作、音量浮层、设置变更提示条', () => {
  test('T1 选歌页：纯滚轮归列表（音量不变、不出浮层）；Alt+滚轮调主音量、出浮层，约 1 秒后自动收起（验收 2）', async ({ page }) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importSets(page, [SET_X])
    await expect(page.getByTestId('song-select')).toBeVisible()

    const before = await readBuses(page)
    expect(before, '前置：__owAudioBusVolumes 钩子存在').not.toBeNull()
    await page.mouse.move(640, 360)
    await page.mouse.wheel(0, 120)
    await expect(overlay(page)).toHaveAttribute('data-visible', 'false')
    expect(await readBuses(page), '纯滚轮不改音量').toEqual(before)

    await altWheel(page, -120)
    await expect(overlay(page)).toHaveAttribute('data-visible', 'true')
    await expect.poll(async () => (await readBuses(page))?.master ?? 0, { message: 'Alt+滚轮调了主音量' }).toBeGreaterThan(before!.master)
    await expect(overlay(page)).toHaveAttribute('data-visible', 'false', { timeout: 3_000 })
    expect(errors, '零 console 错误').toEqual([])
    // 拔线：`decideWheelVolume` 的 select 分支改成恒返回 adjust:true（纯滚轮也调音量）→ 第一段断言「纯滚轮不改音量」红。
  })

  test('T2 Alt+↑：隐藏时第一次只出浮层（官方），第二次起改主音量；浮层自动收起（验收 2，待 leader 裁定）', async ({ page }) => {
    await gotoSongSelect(page)
    await importSets(page, [SET_X])
    const before = await readBuses(page)
    expect(before).not.toBeNull()

    await page.keyboard.press('Alt+ArrowUp')
    await expect(overlay(page)).toHaveAttribute('data-visible', 'true')
    expect((await readBuses(page))?.master, '首键只出浮层，不改音量').toBeCloseTo(before!.master, 6)

    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(async () => (await readBuses(page))?.master ?? 0).toBeGreaterThan(before!.master)
    await expect(overlay(page)).toHaveAttribute('data-visible', 'false', { timeout: 3_000 })
    // 拔线：`dispatchGlobalKey` 不再分发 increaseVolume（例如 App.svelte 没接进来）→ 第二次按键后音量不变，红。
    // 拔线：`createVolumeController` 的隐藏分支改成「先改音量再出浮层」→ 首键音量就变，红。
  })

  test('T3 改键后走新键，旧键不再生效（先重绑一次再按，证明走的是改键表）（验收 2）', async ({ page }) => {
    await gotoSongSelect(page)
    await importSets(page, [SET_X])
    await openSettings(page)
    await page.getByTestId('keybinds-tab-global').click()
    await page.getByTestId('keybinds-global-category-select').selectOption('audioControl')
    // 第二阶段核对：把「增大音量」的第一个槽位改成 Ctrl+↑（具体的捕获按键步骤按 KeybindsPanel 的结构写）。
    const slot = page.getByTestId('keybinds-slot').filter({ hasText: '增大音量' }).first()
    await slot.click()
    await page.keyboard.press('Control+ArrowUp')
    await closeSettings(page)

    const before = await readBuses(page)
    await page.keyboard.press('Alt+ArrowUp')
    await page.keyboard.press('Alt+ArrowUp')
    expect((await readBuses(page))?.master, '旧键 Alt+↑ 不再改音量').toBeCloseTo(before!.master, 6)

    await page.keyboard.press('Control+ArrowUp')
    await page.keyboard.press('Control+ArrowUp')
    await expect.poll(async () => (await readBuses(page))?.master ?? 0).toBeGreaterThan(before!.master)
    // 拔线：`resolveDispatchBindings` 换成写死的默认键（不读 globalShortcutOverrides）→ 新键 Ctrl+↑ 无效，红。
  })

  test('T4 设置变更提示条：同一个设置连改两次，托盘里只剩一条；改成新值（替换，不堆叠）（D147 提示条部分）', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettings(page)
    await page.getByTestId('settings-fps-toggle').click()
    await expect(trayItems(page)).toHaveCount(1)
    await expect(trayItems(page).first()).toContainText('FPS 表：开')

    await page.getByTestId('settings-fps-toggle').click()
    await expect(trayItems(page), '连改两次只剩一条').toHaveCount(1)
    await expect(trayItems(page).first()).toContainText('FPS 表：关')
    await closeSettings(page)
    // 拔线：`src/settings/osd.ts` 的 pushInfo 去掉 `id: 'settings-osd'`（退回每次新建一条）→ 第二次点击后托盘有两条，红。
  })

  test('T5 截图键 F12：下载一张 PNG（待 leader 裁定落法，裁定前 fixme）（D303）', async ({ page }) => {
    test.fixme(true, '待 leader 裁定 takeScreenshot 的浏览器落法（票面「开工时照官方定，写明裁定」）')
    await gotoSongSelect(page)
    const download = page.waitForEvent('download')
    await page.keyboard.press('F12')
    const file = await download
    expect(file.suggestedFilename()).toMatch(/^osu_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.png$/)
    // 拔线：`takeScreenshot` 的处理函数不接 → 没有下载事件，红。
  })

  test('T6 Ctrl+N 通知托盘的显示切换（D303：toggleNotifications 是工具栏通知按钮的热键）', async ({ page }) => {
    await gotoSongSelect(page)
    const tray = page.getByTestId('notification-tray')
    const shownBefore = await tray.isVisible()
    await page.keyboard.press('Control+n')
    await expect.poll(async () => tray.isVisible()).toBe(!shownBefore)
    await page.keyboard.press('Control+n')
    await expect.poll(async () => tray.isVisible()).toBe(shownBefore)
    // 拔线：`dispatchGlobalKey` 的 handlers 不含 toggleNotifications → 托盘不切换，红。
  })

  test('T7 音乐热键（选歌页）：F5 切到下一首并弹「下一首」提示；F1 切到上一首（D179）', async ({ page }) => {
    await gotoSongSelect(page)
    const rows = await importSets(page, [SET_R, SET_X])
    await rowOf(rows, SET_R).click()
    const popover = await openJukeboxPopover(page)
    const title = popover.getByTestId('jukebox-current-title')
    await expect(title).toHaveText(SET_R.title)

    await page.keyboard.press('F5')
    await expect(title).toHaveText(SET_X.title)
    await expect(trayItems(page).filter({ hasText: '下一首' })).toHaveCount(1)

    await page.keyboard.press('F1')
    await expect(title).toHaveText(SET_R.title)
    // 拔线：`musicOutcome` 对 musicNext 的结果恒为 NOT_HANDLED（或 dispatch 的 handlers 不含 musicNext）→ 标题不变，红。
  })

  test('T8 音乐热键（结算页）：选中被锁，F5 / F1 不换曲、不弹提示；播放暂停照常（D179）', async ({ page }, testInfo: TestInfo) => {
    test.setTimeout(180_000)
    await gotoSongSelect(page)
    const rows = await importSets(page, [SET_R, SET_X])
    await rowOf(rows, SET_R).click()
    await clickStart(page, rows, SET_R)
    await waitForGameplayPlaying(page)
    await playSingleCircleToResults(page, testInfo, SET_R.lastObjectMs)
    await expect(page.getByTestId('results')).toBeVisible({ timeout: 15_000 })

    const popover = await openJukeboxPopover(page)
    const title = popover.getByTestId('jukebox-current-title')
    await expect(title).toHaveText(SET_R.title)

    await page.keyboard.press('F5')
    await page.keyboard.press('F1')
    await expect(title, '选中被锁：不换曲').toHaveText(SET_R.title)
    await expect(trayItems(page).filter({ hasText: '下一首' })).toHaveCount(0)
    await expect(trayItems(page).filter({ hasText: '上一首' })).toHaveCount(0)
    // 拔线：`musicOutcome` 的 musicNext / musicPrev 分支去掉 `if (locks.selectionLocked)` → 标题换成 SET_X，红。
  })

  test('T9 过渡屏（加载页）滚轮调音量、出浮层（D212）', async ({ page }) => {
    await installLoaderClock(page)
    await gotoSongSelect(page)
    const rows = await importSets(page, [SET_X])
    const before = await readBuses(page)
    await clickStart(page, rows, SET_X)
    await expect(loaderRoot(page)).toBeVisible()

    await page.mouse.move(640, 360)
    await page.mouse.wheel(0, -120)
    await expect(overlay(page)).toHaveAttribute('data-visible', 'true')
    await expect.poll(async () => (await readBuses(page))?.master ?? 0).toBeGreaterThan(before!.master)
    // 拔线：`decideWheelVolume` 的 loader 分支改成 adjust:false（或 App.svelte 的加载页没挂全局滚轮）→ 音量不变，红。
  })

  test('T10 游玩屏滚轮回归：锁定时纯滚轮不调音量，Alt+滚轮照调（gameplayScrollLocksVolume 行为不变）', async ({ page }) => {
    test.setTimeout(180_000)
    await gotoSongSelect(page)
    const rows = await importSets(page, [SET_X])
    await clickStart(page, rows, SET_X)
    await waitForGameplayPlaying(page)

    const before = await readBuses(page)
    await page.mouse.move(640, 360)
    await page.mouse.wheel(0, 120)
    expect(await readBuses(page), '锁定（默认）时纯滚轮不调').toEqual(before)

    await altWheel(page, -120)
    await expect.poll(async () => (await readBuses(page))?.master ?? 0).toBeGreaterThan(before!.master)
    // 拔线：`src/screens/Gameplay.svelte` 的 `handleGameplayWheel` 里 `shouldAllowGameplayScroll` 的判断（:388）去掉、恒放行（副本里改）→ 锁定时纯滚轮也调音量，第一段断言红。
    // 回归：本票不改 Gameplay.svelte 的 handleGameplayWheel，这条用例红了就是本票误伤了游玩屏。
  })
})
