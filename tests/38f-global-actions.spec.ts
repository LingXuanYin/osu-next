// 38f：全局动作、音量浮层、设置变更提示条（屏幕提示条）的端到端。合同是票面文末的 agent brief 与 seg2-brief。
//
// 官方出处见 `src/shell/volumeControl.ts`、`globalActions.ts`、`globalHandlers.ts`、`screenshot.ts`、`src/settings/osd.ts` 的文件头。
// 本文件只跑真实浏览器里才能证明的事：接线（App 把键与滚轮交给分发表与控制器）、浮层与提示条的 DOM、总线读数、下载。
// 规则本身（步长、加速、静音的层次、分发顺序、键位归属）在单测里：`volumeControl` / `globalActions` / `globalHandlers` / `gameplayKeyOwnership` / `screenshot` / `osd` 各自的 `*.test.mts`。
//
// 与旧版（第一阶段写好、未跑）的差别：
//   · T2：官方隐藏时第一次音量键只出浮层、不改音量（`VolumeOverlay.cs:100-112`），第二次起才改——按官方写，票面裁定 1 确认；
//   · T4：设置变更提示不进通知托盘，读屏幕提示条 `osd-toast`（裁定 5）；
//   · T5：截图落法裁定为「只在有游戏画布的屏幕、只含画布、PNG 下载」，不再 fixme；
//   · 新增：静音、元素切换只在浮层可见时有效（R13）、游玩中音量键不让位、F10、Ctrl+F7、FPS 表热键、音乐按钮滚轮、主菜单与结算页滚轮、滚轮 `deltaY` / `deltaMode` 实测。
//
// 每条用例末尾的「拔线」注释写明：改掉哪一处，哪一句断言会红。

import { selectOption } from './helpers/dropdown'
import { readFileSync } from 'node:fs'
import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { installTrackTimeCapture } from './helpers/trackTime'
import { installLoaderClock, loaderRoot } from './helpers/loader16b'
import { openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'
import { clickStart, clickStartButton, goToMenu, importSets, leaveGameplay, openJukeboxPopover, playSingleCircleToResults, rowOf, type TestSet } from './helpers/jukeboxFlow'

const SET_R: TestSet = { setId: 843931, title: '38f 结算 甲', audioSeconds: 40, lastObjectMs: 1_500 }
const SET_X: TestSet = { setId: 843932, title: '38f 乙', audioSeconds: 50, lastObjectMs: 30_000 }

type Buses = { master: number; music: number; effect: number }

/** 三条音量总线的当前读数（App.svelte 的 `__owAudioBusVolumes`，读 `audioManager.volumes`，静音时主音量是 0）。焦点在后台时是「设置值 × 失焦系数」，所以只比较变化。 */
async function readBuses(page: Page): Promise<Buses> {
  const buses = await page.evaluate(() => {
    const read = (window as unknown as { __owAudioBusVolumes?: () => Buses }).__owAudioBusVolumes
    return read ? read() : null
  })
  expect(buses, '前置：__owAudioBusVolumes 钩子存在').not.toBeNull()
  return buses!
}

const overlay = (page: Page): Locator => page.getByTestId('volume-overlay')
const toast = (page: Page): Locator => page.getByTestId('osd-toast')

/** 音量浮层此刻是不是显示（`data-visible`）。 */
async function expectOverlay(page: Page, visible: boolean, options?: { timeout?: number }): Promise<void> {
  await expect(overlay(page)).toHaveAttribute('data-visible', visible ? 'true' : 'false', options)
}

/** 在当前位置按住 Alt 滚一格（Playwright 的鼠标事件带当前按住的修饰键）。 */
async function altWheel(page: Page, deltaY: number): Promise<void> {
  await page.keyboard.down('Alt')
  await page.mouse.wheel(0, deltaY)
  await page.keyboard.up('Alt')
}

/** 等浮层自动收起：官方 1 秒后收（`VolumeOverlay.cs:190-199`）。 */
async function waitOverlayGone(page: Page): Promise<void> {
  await expectOverlay(page, false, { timeout: 4_000 })
}

/** 经设置抽屉把全局键位的第 0 个槽位改成 `key`（`key` 是 Playwright 的键名，槽位文字就是它）。改完收起抽屉。 */
async function rebindGlobal(page: Page, category: string, action: string, key: string): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await openKeybindsSubPanel(page)
  await page.getByTestId('keybinds-tab-global').click()
  await selectOption(page.getByTestId('keybinds-global-category-select'), category)
  const slot = page.locator(`[data-testid="keybinds-slot"][data-action="${action}"][data-slot-index="0"]`)
  await slot.click()
  await page.keyboard.press(key)
  await expect(slot).toHaveText(key)
  // 子面板开着时主面板（含「关闭」按钮）是 inert、被挤到子面板后面：先点返回钮，再关抽屉。
  await page.getByTestId('settings-keybinds-subpanel-back').click()
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toHaveCount(0)
}

test.describe('38f：全局动作、音量浮层、屏幕提示条', () => {
  test('T1 选歌页滚轮：纯滚轮归列表；Alt+滚轮先出浮层、再调主音量，约 1 秒后收起；并实测浏览器滚轮的 deltaY / deltaMode（验收 2）', async ({ page }, testInfo) => {
    const errors = collectPageErrors(page)
    await gotoSongSelect(page)
    await importSets(page, [SET_X])
    await expect(page.getByTestId('song-select')).toBeVisible()
    await page.evaluate(() => {
      const log: { deltaY: number; deltaMode: number }[] = []
      ;(window as unknown as { __wheelLog: typeof log }).__wheelLog = log
      window.addEventListener('wheel', (e) => log.push({ deltaY: e.deltaY, deltaMode: e.deltaMode }), { capture: true, passive: true })
    })

    const before = await readBuses(page)
    await page.mouse.move(640, 360)
    await page.mouse.wheel(0, 120)
    await expectOverlay(page, false)
    expect(await readBuses(page), '纯滚轮不改音量').toEqual(before)

    await altWheel(page, -120)
    await expectOverlay(page, true)
    expect((await readBuses(page)).master, '隐藏时的第一格只出浮层（官方 Adjust 隐藏分支）').toBeCloseTo(before.master, 6)
    await altWheel(page, -120)
    await expect.poll(async () => (await readBuses(page)).master, { message: 'Alt+滚轮第二格调了主音量' }).toBeGreaterThan(before.master)
    await waitOverlayGone(page)

    const log = await page.evaluate(() => (window as unknown as { __wheelLog: { deltaY: number; deltaMode: number }[] }).__wheelLog)
    testInfo.annotations.push({ type: 'wheel-measure', description: JSON.stringify(log) })
    expect(log.length).toBe(3)
    expect(log.map((e) => e.deltaMode), 'Chromium 里 Playwright 的滚轮是像素模式').toEqual([0, 0, 0])
    expect(log.map((e) => e.deltaY)).toEqual([120, -120, -120])
    expect(errors, '零 console 错误').toEqual([])
    // 拔线：`decideWheelVolume` 的 select 分支改成恒返回 adjust:true（纯滚轮也调）→ 第一段「纯滚轮不改音量」红；
    //       `VolumeController.adjustFromWheel` 隐藏时也调（去掉 `if (!visible) show` 分支）→ 「第一格只出浮层」红；
    //       `App.svelte` 不挂 `handleGlobalWheel` → 浮层不出现，红。
  })

  test('T2 Alt+↑ / Alt+↓：隐藏时第一次只出浮层，第二次起改主音量；浮层约 1 秒后收起（验收 2）', async ({ page }) => {
    await gotoSongSelect(page)
    await importSets(page, [SET_X])
    const before = await readBuses(page)

    await page.keyboard.press('Alt+ArrowUp')
    await expectOverlay(page, true)
    expect((await readBuses(page)).master, '首键只出浮层，不改音量').toBeCloseTo(before.master, 6)

    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(async () => (await readBuses(page)).master).toBeGreaterThan(before.master)
    const raised = (await readBuses(page)).master
    await page.keyboard.press('Alt+ArrowDown')
    await expect.poll(async () => (await readBuses(page)).master).toBeLessThan(raised)
    await waitOverlayGone(page)
    // 拔线：`dispatchGlobalKey` 不再分发 increaseVolume（App 没接进来）→ 第二次按键后音量不变，红；
    //       `handleAction` 的隐藏分支改成「先改音量再出浮层」→ 首键音量就变，红。
  })

  test('T3 元素切换只在浮层可见时有效（R13）：隐藏时 Alt+→ 不出浮层；可见时 Alt+→ 选中音乐、Alt+↑ 调的是音乐音量', async ({ page }) => {
    await gotoSongSelect(page)
    await importSets(page, [SET_X])
    const before = await readBuses(page)

    await page.keyboard.press('Alt+ArrowRight')
    await expectOverlay(page, false)

    await page.keyboard.press('Alt+ArrowUp')
    await expectOverlay(page, true)
    await expect(overlay(page)).toHaveAttribute('data-selected', 'master')
    await page.keyboard.press('Alt+ArrowRight')
    await expect(overlay(page), '官方顺序 Effect → Master → Music：Master 的下一个是 Music').toHaveAttribute('data-selected', 'music')
    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(async () => (await readBuses(page)).music).toBeGreaterThan(before.music)
    expect((await readBuses(page)).master, '主音量没动').toBeCloseTo(before.master, 6)
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(overlay(page)).toHaveAttribute('data-selected', 'master')
    // 拔线：`handleAction` 的 nextVolumeMeter / previousVolumeMeter 去掉 `if (!visible) return false` → 第一句「隐藏时 Alt+→ 不出浮层」红；
    //       `cycle` 的顺序改成 master → effect → music → 「Master 的下一个是 Music」红。
  })

  test('T4 静音（Ctrl+F4）：出浮层、总线主音量为 0；设置里的主音量不变；再按恢复；刷新后不静音（运行时状态，不落盘）', async ({ page }) => {
    await gotoSongSelect(page)
    await importSets(page, [SET_X])
    const before = await readBuses(page)
    expect(before.master).toBeGreaterThan(0)

    await page.keyboard.press('Control+F4')
    await expectOverlay(page, true)
    await expect(overlay(page)).toHaveAttribute('data-muted', 'true')
    await expect.poll(async () => (await readBuses(page)).master, { message: '静音：总线主音量为 0' }).toBe(0)

    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await expect(page.getByTestId('settings-volume-master-value'), '设置里的主音量没被静音改写').toHaveText('60%')
    await page.getByTestId('settings-close').click()
    await expect(page.getByTestId('settings-screen')).toHaveCount(0)

    await page.keyboard.press('Control+F4')
    await expect(overlay(page)).toHaveAttribute('data-muted', 'false')
    await expect.poll(async () => (await readBuses(page)).master, { message: '再按一次恢复' }).toBeGreaterThan(0)

    await page.keyboard.press('Control+F4')
    await expect(overlay(page)).toHaveAttribute('data-muted', 'true')
    await page.reload()
    await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __owAudioBusVolumes?: () => Buses }).__owAudioBusVolumes?.().master ?? -1)), { message: '刷新后不静音' }).toBeGreaterThan(0)
    await expect(overlay(page)).toHaveAttribute('data-muted', 'false')
    // 拔线：`audioSettingsBridge` 的 `computeEffectiveMaster` 不乘静音（或 `setOutputMuted` 不接）→ 「总线主音量为 0」红；
    //       静音改成写 `volumeMaster` 设置 → 设置页读到 0%、「没被改写」与「刷新后不静音」红。
  })

  test('T5 改键后走新键，旧键不再生效（先重绑一次再按，证明走的是改键表）（验收 2）', async ({ page }) => {
    await gotoSongSelect(page)
    await importSets(page, [SET_X])
    await rebindGlobal(page, 'audioControl', 'increaseVolume', 'F7')

    const before = await readBuses(page)
    await page.keyboard.press('Alt+ArrowUp')
    await page.keyboard.press('Alt+ArrowUp')
    await page.waitForTimeout(150)
    expect((await readBuses(page)).master, '旧键 Alt+↑ 不再改音量').toBeCloseTo(before.master, 6)
    await expectOverlay(page, false)

    await page.keyboard.press('F7')
    await expectOverlay(page, true)
    await page.keyboard.press('F7')
    await expect.poll(async () => (await readBuses(page)).master).toBeGreaterThan(before.master)
    // 拔线：`resolveDispatchBindings` 换成写死的默认键（不读 globalShortcutOverrides）→ 新键 F7 无效、旧键仍有效，红。
  })

  test('T6 屏幕提示条：F10 翻转「游玩中鼠标按键」，条上有名字、值、快捷键 F10、一盏灯；连按替换，不堆叠，不进通知托盘（D147、D327）', async ({ page }) => {
    await gotoSongSelect(page)
    await page.keyboard.press('F10')
    await expect(toast(page)).toHaveCount(1)
    await expect(page.getByTestId('osd-toast-title')).toHaveText('游玩中鼠标按键')
    await expect(page.getByTestId('osd-toast-value')).toHaveText('关')
    await expect(page.getByTestId('osd-toast-shortcut')).toHaveText('F10')
    await expect(page.getByTestId('osd-toast-light')).toHaveCount(1)
    await expect(page.getByTestId('osd-toast-light')).toHaveAttribute('data-lit', 'false')

    await page.keyboard.press('F10')
    await expect(page.getByTestId('osd-toast-value'), '换成新值').toHaveText('开')
    await expect(toast(page), '同一时刻只有一条').toHaveCount(1)
    await expect(page.getByTestId('osd-toast-light')).toHaveAttribute('data-lit', 'true')
    await expect(page.getByTestId('notification-item'), '提示条不进通知托盘').toHaveCount(0)
    await expect(toast(page), '1.5 秒淡出之后摘掉').toHaveCount(0, { timeout: 5_000 })
    // 拔线：`osd.ts` 的 `channel.show` 换回 `pushInfo`（进通知托盘）→ 「不进通知托盘」与 `osd-toast` 的出现，红；
    //       `OnScreenDisplay.svelte` 去掉 `{#key shown.seq}`、或 `show` 叠加而非替换 → 「同一时刻只有一条」红；
    //       `toggleGameplayMouseButtons` 处理函数不接 → F10 无反应，红。
  })

  test('T7 Ctrl+F7 循环帧率上限：提示条是「帧率上限」，五盏灯只亮一盏、快捷键 Ctrl+F7；每按一次亮灯后移一格，转满五次回到起点（D346）', async ({ page }) => {
    await gotoSongSelect(page)
    const litIndex = async (): Promise<number> => {
      await expect(page.getByTestId('osd-toast-light')).toHaveCount(5)
      const lit = await page.getByTestId('osd-toast-light').evaluateAll((els) => els.map((el) => el.getAttribute('data-lit') === 'true'))
      expect(lit.filter(Boolean), '枚举只亮当前值').toHaveLength(1)
      return lit.indexOf(true)
    }
    await page.keyboard.press('Control+F7')
    await expect(page.getByTestId('osd-toast-title')).toHaveText('帧率上限')
    await expect(page.getByTestId('osd-toast-shortcut')).toHaveText('Ctrl+F7')
    const first = await litIndex()
    for (let step = 1; step <= 5; step++) {
      await page.keyboard.press('Control+F7')
      await expect.poll(litIndex).toBe((first + step) % 5)
    }
    // 拔线：`nextFrameSync` 不回绕（越过 unlimited 不回 vsync）→ 第 5 步红；
    //       `FRAMEWORK_BINDINGS` 不登记 cycleFrameSync → 提示条不出现，红。
  })

  test('T8 FPS 表热键：官方没有默认键，改键后按它，FPS 表出现并弹提示条；再按收起（D303）', async ({ page }) => {
    await gotoSongSelect(page)
    await rebindGlobal(page, 'general', 'toggleFpsDisplay', 'F9')
    await expect(page.getByTestId('fps-meter')).toHaveCount(0)
    await page.keyboard.press('F9')
    await expect(page.getByTestId('fps-meter')).toBeVisible()
    await expect(page.getByTestId('osd-toast-title')).toHaveText('FPS 表')
    await expect(page.getByTestId('osd-toast-value')).toHaveText('开')
    await expect(page.getByTestId('osd-toast-shortcut'), '提示条上写的是改键后的键').toHaveText('F9')
    await page.keyboard.press('F9')
    await expect(page.getByTestId('fps-meter')).toHaveCount(0)
    // 拔线：`toggleFpsDisplay` 处理函数不接 → F9 后 FPS 表不出现，红；`shortcutFor` 写死默认键 → 提示条快捷键文字不是 F9，红。
  })

  test('T9 Ctrl+N 与工具栏通知按钮是同一件事（D303：toggleNotifications 是按钮的热键）', async ({ page }) => {
    await gotoSongSelect(page)
    const tray = page.getByTestId('notification-tray')
    const shownBefore = await tray.isVisible()
    await page.keyboard.press('Control+n')
    await expect.poll(async () => tray.isVisible()).toBe(!shownBefore)
    await page.getByTestId('toolbar-notifications').click()
    await expect.poll(async () => tray.isVisible(), { message: '点按钮把它切回来：同一个状态' }).toBe(shownBefore)
    await page.keyboard.press('Control+n')
    await expect.poll(async () => tray.isVisible()).toBe(!shownBefore)
    // 拔线：`globalHandlers` 的 toggleNotifications 不经 `handleToolbarNotifications`、另造一个切换 → 与按钮点击不同步，红；handlers 不含该动作 → 托盘不切换，红。
  })

  test('T10 音乐热键（选歌页）：F5 切到下一首并出「下一首」提示条；F1 切到上一首（D179）', async ({ page }) => {
    await gotoSongSelect(page)
    const rows = await importSets(page, [SET_R, SET_X])
    await rowOf(rows, SET_R).click()
    const popover = await openJukeboxPopover(page)
    const title = popover.getByTestId('jukebox-current-title')
    await expect(title).toHaveText(SET_R.title)

    await page.keyboard.press('F5')
    await expect(title).toHaveText(SET_X.title)
    await expect(page.getByTestId('osd-toast-value')).toHaveText('下一首')
    // 导入谱面本身会往托盘里放一条「导入完成」之类的通知，所以只断言没有这条音乐提示。
    await expect(page.getByTestId('notification-item').filter({ hasText: '下一首' }), '音乐提示也走提示条，不进托盘').toHaveCount(0)

    await page.keyboard.press('F1')
    await expect(title).toHaveText(SET_R.title)
    // 拔线：`musicOutcome` 对 musicNext 恒为 NOT_HANDLED（或 handlers 不含 musicNext）→ 标题不变，红。
  })

  test('T11 音乐热键（结算页）：选中被锁，F5 / F1 不换曲、不弹提示条；结算页的纯滚轮调主音量（D179、D212）', async ({ page }, testInfo: TestInfo) => {
    test.setTimeout(180_000)
    await installTrackTimeCapture(page)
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
    await expect(toast(page), '没处理就不出提示条').toHaveCount(0)
    await page.getByTestId('toolbar-jukebox-toggle').click()
    await expect(popover).toBeHidden()

    // 指针放在工具栏上：结算页的内容区是自己能滚的容器（官方 `OsuScrollContainer` 非 Alt 时先收滚轮），在它上面滚轮归它；容器之外的地方才是全局滚轮。
    const before = await readBuses(page)
    await page.getByTestId('toolbar-home').hover()
    await page.mouse.wheel(0, -120)
    await expectOverlay(page, true)
    await page.mouse.wheel(0, -120)
    await expect.poll(async () => (await readBuses(page)).master, { message: '结算页纯滚轮调了主音量' }).toBeGreaterThan(before.master)
    // 拔线：`musicOutcome` 的 musicNext / musicPrev 分支去掉 `selectionLocked` 判断 → 标题换成 SET_X，红；
    //       `wheelScreenKind` 对 results 返回 null → 滚轮后浮层不出现，红。
  })

  test('T12 主菜单的纯滚轮调主音量（官方全局滚轮转发；各屏独立决定，主菜单支持）', async ({ page }) => {
    await gotoSongSelect(page)
    await goToMenu(page)
    const before = await readBuses(page)
    await page.mouse.move(640, 360)
    await page.mouse.wheel(0, -120)
    await expectOverlay(page, true)
    await page.mouse.wheel(0, -120)
    await expect.poll(async () => (await readBuses(page)).master).toBeGreaterThan(before.master)
    // 拔线：`wheelScreenKind` 对 menu 返回 null → 浮层不出现，红。
  })

  test('T13 过渡屏（加载页）滚轮调音量、出浮层（D212）', async ({ page }) => {
    await installLoaderClock(page)
    await gotoSongSelect(page)
    const rows = await importSets(page, [SET_X])
    const before = await readBuses(page)
    await clickStartButton(rows, SET_X) // 不等游玩屏：加载页的手动时钟不走，游玩屏要等放行
    await expect(loaderRoot(page)).toBeVisible()

    await page.mouse.move(640, 360)
    await page.mouse.wheel(0, -120)
    await expectOverlay(page, true)
    await page.mouse.wheel(0, -120)
    await expect.poll(async () => (await readBuses(page)).master).toBeGreaterThan(before.master)
    // 拔线：`wheelScreenKind` 对加载页（play 的 loader 阶段）返回 null → 浮层不出现，红。
  })

  test('T14 工具栏音乐按钮上的滚轮（D327 ②）：选歌页纯滚轮本来归列表，在这个按钮上却调主音量（先出浮层再调）；主菜单上只处理一次', async ({ page }) => {
    await gotoSongSelect(page)
    await importSets(page, [SET_X])
    const before = await readBuses(page)

    // 选歌页：全局滚轮不收纯滚轮，所以只有按钮自己的处理器会让浮层出现。官方 `OnScroll` 先选中 Master、再 `Adjust`；隐藏时 `Adjust` 只出浮层（`VolumeOverlay.cs:100-112`）。
    await page.getByTestId('toolbar-jukebox-toggle').hover()
    await page.mouse.wheel(0, -100)
    await expectOverlay(page, true)
    await expect(overlay(page)).toHaveAttribute('data-selected', 'master')
    expect((await readBuses(page)).master, '第一格只出浮层').toBeCloseTo(before.master, 6)
    await page.mouse.wheel(0, -100)
    await expect.poll(async () => (await readBuses(page)).master, { message: '第二格调了主音量' }).toBeGreaterThan(before.master)
    await waitOverlayGone(page)

    // 主菜单：全局滚轮收纯滚轮。按钮处理后若不 `stopPropagation`，同一格滚轮会再被全局处理器算一遍，第一格就把音量调了。
    await goToMenu(page)
    const atMenu = await readBuses(page)
    await page.getByTestId('toolbar-jukebox-toggle').hover()
    await page.mouse.wheel(0, -100)
    await expectOverlay(page, true)
    await page.waitForTimeout(150)
    expect((await readBuses(page)).master, '主菜单上第一格也只出浮层：没有被处理两次').toBeCloseTo(atMenu.master, 6)
    await page.mouse.wheel(0, -100)
    await expect.poll(async () => (await readBuses(page)).master).toBeGreaterThan(atMenu.master)
    expect((await readBuses(page)).master - atMenu.master, '一格一步').toBeLessThan(0.0151)
    // 拔线：`Toolbar.svelte` 去掉 `onwheel` → 选歌页第一段浮层不出现，红；处理后不 `stopPropagation` → 主菜单第一格就调了音量，「没有被处理两次」红。
  })

  test('T15 游玩中的全局键不让位：Alt+↑ 照样调音量（浮层可见）、F10 照样翻转并出提示条、默认不锁滚轮时纯滚轮也调；游玩没被打断（审查裁定 4、D327）', async ({ page }) => {
    test.setTimeout(180_000)
    await gotoSongSelect(page)
    const rows = await importSets(page, [SET_X])
    await clickStart(page, rows, SET_X)
    await waitForGameplayPlaying(page)

    const before = await readBuses(page)
    await page.keyboard.press('Alt+ArrowUp')
    await expectOverlay(page, true)
    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(async () => (await readBuses(page)).master, { message: '游玩中音量键调了主音量' }).toBeGreaterThan(before.master)

    await page.keyboard.press('F10')
    await expect(page.getByTestId('osd-toast-title')).toHaveText('游玩中鼠标按键')

    const afterKeys = (await readBuses(page)).master
    await page.mouse.move(640, 360)
    await page.mouse.wheel(0, -120)
    await expect.poll(async () => (await readBuses(page)).master, { message: '默认不锁：游玩中纯滚轮也调' }).toBeGreaterThan(afterKeys)
    await expect(page.getByTestId('gameplay'), '游玩没被打断').toHaveAttribute('data-playing-state', /playing|break/)
    // 拔线：`App.svelte` 的 `handleGlobalKeydown` 恢复 `if (inGameplay) return` → 游玩中 Alt+↑ 不出浮层，红；
    //       `schema.ts` 的 `gameplayScrollLocksVolume` 默认改回 true → 纯滚轮不调，红。
  })

  test('T16 截图 F12：游玩屏下载一张 PNG（文件名 osu_日期_时间.png、画面非纯色），并弹「截图已保存」；选歌页没有画布，F12 不处理（D303）', async ({ page }) => {
    test.setTimeout(180_000)
    const downloads: string[] = []
    page.on('download', (d) => downloads.push(d.suggestedFilename()))
    await gotoSongSelect(page)
    const rows = await importSets(page, [SET_X])
    await page.keyboard.press('F12')
    await page.waitForTimeout(800)
    expect(downloads, '选歌页没有游戏画布，不截图').toEqual([])

    await clickStart(page, rows, SET_X)
    await waitForGameplayPlaying(page)
    const downloadPromise = page.waitForEvent('download', { timeout: 15_000 })
    await page.keyboard.press('F12')
    const file = await downloadPromise
    expect(file.suggestedFilename()).toMatch(/^osu_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?\.png$/)
    const bytes = readFileSync(await file.path())
    expect([...bytes.subarray(0, 8)], 'PNG 文件头').toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

    const stats = await page.evaluate(async (base64) => {
      const blob = new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: 'image/png' })
      const bitmap = await createImageBitmap(blob)
      const probe = document.createElement('canvas')
      probe.width = bitmap.width
      probe.height = bitmap.height
      const ctx = probe.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
      const colors = new Set<number>()
      for (let i = 0; i < data.length; i += 4 * 97) colors.add((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!)
      return { width: bitmap.width, height: bitmap.height, colors: colors.size }
    }, bytes.toString('base64'))
    expect(stats.width).toBeGreaterThan(100)
    expect(stats.height).toBeGreaterThan(100)
    expect(stats.colors, '画面不是纯色（取帧时画布没被清空）').toBeGreaterThan(3)

    expect(downloads.length, '一次 F12 一份下载').toBe(1)

    // 游玩中工具栏与通知托盘是收起的（官方 `FlushAllToasts` 的等价物），通知先排着，回到选歌页就看得到。
    await leaveGameplay(page)
    await expect(page.getByTestId('notification-item').filter({ hasText: `截图已保存：${file.suggestedFilename()}` })).toHaveCount(1)
    // 拔线：`takeScreenshot` 处理函数不接 → 没有下载事件，红；`captureCanvasPng` 不先 `renderNow` 就 `toBlob` → 位图是空白，「不是纯色」红；
    //       `Gameplay.svelte` 不登记取帧来源 → 游玩中 F12 不处理，红；`canTakeScreenshot` 恒真 → 选歌页误下载，第一段红。
  })
})
