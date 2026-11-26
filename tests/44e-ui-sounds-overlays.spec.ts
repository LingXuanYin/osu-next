// 44 段 E：壳层浮层与设置的界面音效端到端——通知（E10）、设置提示条与音量条（E11）、浮层与下拉（E22、C16）、设置页控件（C3 复选框、C4 滑条、C13 / C14 按钮与外链、C15 表单行、
// H 表侧栏钮 / 恢复默认 / 改键槽）、文本框打字反馈（C5）、改键抓键反馈与冲突提示、点唱机浮层、首次运行向导。
//
// 运行：node tools/local/e2e.mjs 44e 42480 --gpu tests/44e-ui-sounds-overlays.spec.ts
//
// 读数：只读钩子 `window.__owUiSounds()`（helper `tests/helpers/uiSounds44.ts`）。它记的是「被要求播放」的每一次触发，不测音质，只断言触发条件、样本、音高范围、声像与计数。
// 期望值取官方常量（`pinned-b11b274d`）：悬停音高 ±2%（`HoverSounds.cs:46`）、点击 ±1%（`HoverClickSounds.cs:59`）、设置面板声像 -0.6（`SettingsPanel.cs:62-63`）、
// 通知托盘声像 +0.6（`NotificationOverlay.cs:36`）、点唱机声像 +0.45（`NowPlayingOverlay.cs:62`）、滑条刻度音节流 30 ms 严格（`OsuSliderBar.cs:66`）与音高
// `0.99 + [0, 0.02) + 归一化值 × 0.2`（`:77-81`）、音量条刻度音音高 `0.99 + [0, 0.02) + 显示音量 × 0.1`（`VolumeMeter.cs:295`）、文本框每个框自己的 15 ms 节流与
// 音高 `0.98 + [0, 0.04)`（`OsuTextBox.cs:301-318`）。
//
// 结构：每一条规则的声音断言包在 `row('行名', …)` 里，失败记成带行名的软断言、测试继续往下走（界面操作不依赖声音），所以拔线时每一行各自红、互不遮挡；
// 一次拔多条线也能逐行读出红的是哪几行（`row` 的行名就是下表的「行」）。
//
// 拔线（先红后绿由单测接缝满足；下面是只有端到端才能证明的接线：在 `src/` 里就地删掉那一行，红了再 `git checkout --` 还原，不另建副本；结果见 44-evidence/segE/e2e-wires.md）：
//   w1  `notifications.ts` `pushError` 里的 `sounds.popIn('error')`                 ⇒ N1.弹出 红；
//   w1b `NotificationTray.svelte` 关闭钮的 `use:hoverClickSounds`                    ⇒ N1.关闭钮悬停、N1.关闭钮点击 红；
//   w2  `notifications.ts` `close()` 里的 `sounds.popOut`                            ⇒ N1.收起 红；
//   w3  `notifications.ts` `toggleTrayVisible` 里的 `sounds.trayToggled`             ⇒ N2.托盘收起、N2.托盘展开 红；
//   w4  `OnScreenDisplay.svelte` 里的 `playOsdSound`                                 ⇒ O1.关、O1.开 红；
//   w5  `VolumeOverlay.svelte` 里的 `meterSounds[id].onDisplay`                      ⇒ O2.刻度音 红；
//   w6  `VolumeOverlay.svelte` 订阅里的 `.hover()`                                    ⇒ O2.出现选中、O2.换选中 红；
//   w7  `SettingsScreen.svelte` 根上的 `use:settingControlSounds`                    ⇒ S2、S3 复选框、S4、S6、K1 冲突提示按钮 各行红；
//   w8  `SettingsScreen.svelte` onMount 里的弹出音                                    ⇒ S1.弹出 红；
//   w8b `SettingsScreen.svelte` 的 `outrostart` 收起音与卸载补响                      ⇒ S1.收起 红；
//   w9  `SettingsScreen.svelte` 侧栏钮的 `data-ui-sounds="sidebar"`                  ⇒ S2 各行红（样本集变回 button）；
//   w10 `RevertToDefaultButton.svelte` 的 `use:hoverClickSounds`                     ⇒ S3.恢复默认悬停、S3.恢复默认点击 红；
//   w11 `SettingsScreen.svelte` 三个文本框的 `use:textInputSounds`                   ⇒ S5 各行红；
//   w12 `KeybindsPanel.svelte` 按键槽的 `use:hoverSounds`                            ⇒ K1.按键槽悬停 红；
//   w13 `KeybindsPanel.svelte` `onKeyDown` 里的 `randomKeyPressSample`               ⇒ K1.抓键 红；
//   w14a `KeyBindingConflictPopover.svelte`（253 起冲突提示搬到这里）弹出时的 `error`  ⇒ K1.冲突弹出 红；
//   w14b `KeyBindingConflictPopover.svelte` 收起时的 `overlayPopOut`                  ⇒ K1.冲突收起 红；
//   w15 `Dropdown.svelte` 的 `dropdownOpen`、w15b 头部 `use:hoverClickSounds`、w15c 条目 `use:hoverSounds`、w15d `dropdownClose` ⇒ D1 对应行红；
//   w16 `JukeboxPopover.svelte` 的弹出音、w16b 收起音、w16c 按钮的 `use:hoverClickSounds` ⇒ J1 对应行红；
//   w17 `FirstRunSetup.svelte` 的弹出 / 收起 `$effect`、w17b 根上的 `use:settingControlSounds` ⇒ F1 对应行红；
//   w18 `Dropdown.svelte` 根上的 `data-ui-sounds="own"`                              ⇒ D1.委托不碰下拉 红（委托与下拉自己的点击音叠响）；
//   w19 `KeybindsPanel.svelte` 按键槽的 `data-ui-sounds="own"`                       ⇒ K1.委托不碰按键槽 红。

import { test, expect, type Page, type Locator } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, revealToolbar } from './helpers/navigation'
import { waitForTrayAnimations } from './helpers/motion118'
import { openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'
import { importSets, type TestSet } from './helpers/jukeboxFlow'
import { byTag, clearUiSounds, playsOf, readUiSounds, uiSoundsAfterSettle, waitForUiSounds, type UiSoundEvent } from './helpers/uiSounds44'

test.setTimeout(120_000)

const SFX_STEREO_STRENGTH = 0.6
const SET_E: TestSet = { setId: 844401, title: '44e 丙', audioSeconds: 20, lastObjectMs: 5000 }

/** 一行规则的声音断言组：失败记成带行名的软断言，测试往下走。 */
async function row(name: string, body: () => Promise<void>): Promise<void> {
  try {
    await body()
  } catch (error) {
    const first = String(error instanceof Error ? error.message : error).split('\n')[0]
    expect.soft(false, `[行 ${name}] ${first}`).toBe(true)
  }
}

/** 等一批触发出现；等不到抛错（只在 `row` 里用）。 */
const waitFor = (page: Page, predicate: (e: UiSoundEvent) => boolean, n = 1): Promise<UiSoundEvent[]> => waitForUiSounds(page, predicate, n, 1500)

async function gotoMainMenu(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10_000 })
  await revealToolbar(page) // 118 A-03：冷启动落在 Initial，工具栏照官方收着（ButtonSystem.cs:462-475）；Ctrl+T 叫出来（Toolbar.cs:44-45 收着也接收按键）
}

async function centre(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox()
  expect(box, '没有 bounding box').not.toBeNull()
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 }
}

/** 把指针放到远离控件的空白处，再停一会儿让悬停时间戳过期（20 ms 全局节流），随后移上来的 pointerover 才是真的「进入」。 */
async function parkPointer(page: Page): Promise<void> {
  await page.mouse.move(2, 2)
  await page.waitForTimeout(60)
  await clearUiSounds(page)
}

/**
 * 先等控件停稳再取中心：设置抽屉、键位子面板都是滑入的，滑入途中取到的中心，指针移过去时控件已经走开了
 * （K1 本机诊断：同一个按键槽 50 ms 内 x 从 293 走到 346，点击落在左边的动作名上；改前的基线上 K1 也偶发红，见 c-ux-shell 报告）。
 * 停稳 = 相隔 100 ms 的两次包围盒相同。
 */
async function hoverOver(page: Page, locator: Locator): Promise<void> {
  let prev = await centre(locator)
  await expect
    .poll(
      async () => {
        await page.waitForTimeout(100)
        const next = await centre(locator)
        const still = Math.abs(next.x - prev.x) < 0.5 && Math.abs(next.y - prev.y) < 0.5
        prev = next
        return still
      },
      { message: '控件停稳（滑入走完）', timeout: 5000 },
    )
    .toBe(true)
  await page.mouse.move(prev.x, prev.y)
}

const selectsOf = (events: readonly UiSoundEvent[], tag: string): UiSoundEvent[] => playsOf(byTag(events, tag)).filter((e) => e.sample.startsWith('select:') || e.sample === 'selectDisabled')
const samplesOf = (events: readonly UiSoundEvent[], tag: string): string[] => playsOf(byTag(events, tag)).map((e) => e.sample)

function expectHoverPitch(e: UiSoundEvent): void {
  expect(e.pitch).toBeGreaterThanOrEqual(0.98)
  expect(e.pitch).toBeLessThan(1.02)
}
function expectClickPitch(e: UiSoundEvent): void {
  expect(e.pitch).toBeGreaterThanOrEqual(0.99)
  expect(e.pitch).toBeLessThan(1.01)
}

/** 悬停音：等到指定来源标记与样本，音高在 ±2% 内。 */
async function expectHover(page: Page, tag: string, sample: string): Promise<void> {
  const hit = await waitFor(page, (e) => e.tag === tag && e.sample === sample)
  expectHoverPitch(hit[0]!)
}

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await expect(page.getByTestId('settings-search')).toBeFocused()
}

async function closeSettings(page: Page): Promise<void> {
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
}

/** 滚到并停在控件上：设置页内容很长，先滚进视口再取位置；滚完把指针挪开，避免滚动带出来的合成悬停混进随后的读数。 */
async function reveal(page: Page, locator: Locator): Promise<void> {
  await locator.scrollIntoViewIfNeeded()
  await parkPointer(page)
}

// ────────────────────────────────────────────────────────────────────────
// N1 / N2  E10 通知
// ────────────────────────────────────────────────────────────────────────
test('N1 通知：错误通知弹出播错误样本（一次），点关闭钮关闭播收起样本；关闭钮悬停加点击（缺省集）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  await clearUiSounds(page)

  await page.evaluate((m) => (window as unknown as { __owPushTestNotification: (m: string) => string }).__owPushTestNotification(m), '44e-n1')
  const card = page.getByTestId('notification-item').filter({ hasText: '44e-n1' })
  await expect(card).toBeVisible()
  await row('N1.弹出', async () => {
    const popIn = await waitFor(page, (e) => e.tag === 'notification-pop-in:error')
    expect(popIn).toHaveLength(1)
    expect(popIn[0]!.sample).toBe('notificationError')
    expect(popIn[0]!.pan).toBe(0)
    expect(popIn[0]!.volume).toBe(1)
  })

  // 关闭钮悬停 / 点击（官方通知关闭钮是 `OsuClickableContainer`，缺省集悬停加点击）
  await waitForTrayAnimations(page) // 118：卡片从自身宽度滑入 500 ms（Notification.cs:257-267），停稳再取关闭钮的位置
  await parkPointer(page)
  await hoverOver(page, card.getByTestId('notification-dismiss'))
  await row('N1.关闭钮悬停', () => expectHover(page, 'notification-dismiss', 'hover:default'))

  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  await expect(card).toHaveCount(0)
  await row('N1.关闭钮点击', async () => {
    const clicks = await waitFor(page, (e) => e.tag === 'notification-dismiss' && e.sample === 'select:default')
    expect(clicks).toHaveLength(1)
    expectClickPitch(clicks[0]!)
  })
  await row('N1.收起', async () => {
    const popOut = await waitFor(page, (e) => e.tag === 'notification-pop-out')
    expect(popOut.map((e) => e.sample)).toEqual(['overlayPopOut'])
    expect(popOut[0]!.pan).toBe(0)
  })
  expect(errors).toEqual([])
})

test('N2 通知托盘开合：弹出 / 收起缺省样本，声像 +0.6（NotificationOverlay.cs:36），各一次', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  await parkPointer(page)

  // 托盘缺省是展开的（32c F：`aria-expanded` 一开始就是 true），所以第一下是收起、第二下是展开。
  const bell = page.getByTestId('toolbar-notifications')
  await expect(bell).toHaveAttribute('aria-expanded', 'true')
  await bell.click()
  await expect(bell).toHaveAttribute('aria-expanded', 'false')
  await row('N2.托盘收起', async () => {
    const closed = await waitFor(page, (e) => e.tag === 'notification-tray-toggle')
    expect(closed.map((e) => [e.sample, e.pan])).toEqual([['overlayPopOut', SFX_STEREO_STRENGTH]])
  })

  await clearUiSounds(page)
  await bell.click()
  await expect(bell).toHaveAttribute('aria-expanded', 'true')
  await row('N2.托盘展开', async () => {
    const opened = await waitFor(page, (e) => e.tag === 'notification-tray-toggle')
    expect(opened.map((e) => [e.sample, e.pan])).toEqual([['overlayPopIn', SFX_STEREO_STRENGTH]])
    expect(await uiSoundsAfterSettle(page, (e) => e.tag === 'notification-tray-toggle')).toHaveLength(1)
  })
  expect(errors).toEqual([])
})

// ────────────────────────────────────────────────────────────────────────
// O1 / O2  E11 设置提示条与音量条
// ────────────────────────────────────────────────────────────────────────
test('O1 设置提示条：F10 翻转布尔设置，关播 osd-off、开播 osd-on（各一次，音高 1）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await clearUiSounds(page)

  await page.keyboard.press('F10')
  await expect(page.getByTestId('osd-toast-value')).toHaveText('关')
  await row('O1.关', async () => {
    const off = await waitFor(page, (e) => e.tag === 'osd-toast')
    expect(off.map((e) => e.sample)).toEqual(['osdOff'])
    expect(off[0]!.pitch).toBe(1)
  })

  await page.waitForTimeout(100)
  await clearUiSounds(page)
  await page.keyboard.press('F10')
  await expect(page.getByTestId('osd-toast-value')).toHaveText('开')
  await row('O1.开', async () => {
    const on = await waitFor(page, (e) => e.tag === 'osd-toast')
    expect(on.map((e) => e.sample)).toEqual(['osdOn'])
    expect(await uiSoundsAfterSettle(page, (e) => e.tag === 'osd-toast')).toHaveLength(1)
  })
  expect(errors).toEqual([])
})

test('O2 音量条：浮层出现时主音量条被选中、播 button 集悬停音；补间里整数变化播刻度音（>30 ms 间隔、音高 0.99 + [0,0.02) + 显示音量 × 0.1）；悬停到另一条再播一次悬停音', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await clearUiSounds(page)

  // 主音量缺省 60%（38f T4）；连按几次，补间 400 ms 里显示的整数会变几次
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Alt+ArrowUp')
    await page.waitForTimeout(40)
  }
  await expect(page.getByTestId('volume-overlay')).toHaveAttribute('data-visible', 'true')
  await expect(page.getByTestId('volume-overlay')).toHaveAttribute('data-selected', 'master')
  await page.waitForTimeout(450) // 补间 400 ms 走完（浮层最后一次调整后 1 秒收起，下面的悬停要赶在它之前）
  const events = (await readUiSounds(page)).events

  // 悬停到音乐条：选中变了，再播一次悬停音。趁浮层还没自动收起先把操作做完、再逐行断言（行失败的收尾要花时间，会让浮层在断言之前收起）。
  await clearUiSounds(page)
  await hoverOver(page, page.getByTestId('volume-meter-music'))
  await expect(page.getByTestId('volume-overlay')).toHaveAttribute('data-selected', 'music')
  const afterHover = (await readUiSounds(page)).events

  await row('O2.出现选中', async () => {
    expect(playsOf(byTag(events, 'volume-meter-hover')).map((e) => e.sample)).toEqual(['hover:button'])
  })
  await row('O2.刻度音', async () => {
    const ticks = playsOf(byTag(events, 'volume-tick'))
    expect(ticks.length, '主音量上调：补间里显示的整数变化，至少响一声').toBeGreaterThanOrEqual(1)
    for (const tick of ticks) {
      expect(tick.sample).toBe('notchTick')
      expect(tick.pitch).toBeGreaterThanOrEqual(0.99 + 0.6 * 0.1)
      expect(tick.pitch).toBeLessThan(0.99 + 0.02 + 1.0 * 0.1)
    }
    for (let i = 1; i < ticks.length; i++) expect(ticks[i]!.atMs - ticks[i - 1]!.atMs, `第 ${i} 声与上一声的间隔`).toBeGreaterThan(30)
  })
  await row('O2.换选中', async () => {
    expect(playsOf(byTag(afterHover, 'volume-meter-hover')).map((e) => e.sample)).toEqual(['hover:button'])
  })
  expect(errors).toEqual([])
})

// ────────────────────────────────────────────────────────────────────────
// S1–S6  设置抽屉
// ────────────────────────────────────────────────────────────────────────
test('S1 设置抽屉开合：弹出 settings-pop-in、收起缺省样本，声像 -0.6（SettingsPanel.cs:62-63），各一次', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  await parkPointer(page)

  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await row('S1.弹出', async () => {
    const opened = await waitFor(page, (e) => e.tag === 'settings-pop-in')
    expect(opened.map((e) => [e.sample, e.pan, e.volume])).toEqual([['settingsPopIn', -SFX_STEREO_STRENGTH, 1]])
  })

  await clearUiSounds(page)
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
  await row('S1.收起', async () => {
    const closed = await waitFor(page, (e) => e.tag === 'settings-pop-out')
    expect(closed.map((e) => [e.sample, e.pan])).toEqual([['overlayPopOut', -SFX_STEREO_STRENGTH]])
    expect(await uiSoundsAfterSettle(page, (e) => e.tag === 'settings-pop-out', 400), '收起只响一次（过渡开始响过，卸载时不补响）').toHaveLength(1)
  })
  expect(errors).toEqual([])
})

test('S2 侧栏分区钮（SidebarButton）：悬停播 sidebar 集悬停音、点击播 sidebar 集点击音', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  await openSettings(page)
  await parkPointer(page)

  await hoverOver(page, page.getByTestId('settings-nav-general'))
  await row('S2.侧栏悬停', () => expectHover(page, 'sidebar:settings-nav-general', 'hover:sidebar'))

  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  await row('S2.侧栏点击', async () => {
    const click = await waitFor(page, (e) => e.tag === 'sidebar:settings-nav-general' && e.sample === 'select:sidebar')
    expectClickPitch(click[0]!)
  })
  expect(errors).toEqual([])
})

test('S3 复选框与恢复默认：整行悬停（缺省集）、用户改值响 check-on / check-off（无点击音）；恢复默认钮悬停加点击，值被程序改回时不响开关音', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  await openSettings(page)
  const toggle = page.getByTestId('settings-show-unicode-toggle')
  const checkRow = page.locator('label.toggle-row', { has: toggle })
  await reveal(page, checkRow)

  await hoverOver(page, checkRow)
  await row('S3.复选框整行悬停', () => expectHover(page, 'check:settings-show-unicode-toggle', 'hover:default'))

  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  await expect(toggle).toBeChecked()
  const afterCheck = (await readUiSounds(page)).events
  await row('S3.用户勾选', async () => {
    expect(samplesOf(afterCheck, 'check:settings-show-unicode-toggle')).toEqual(['checkOn'])
  })
  await row('S3.复选框无点击音', async () => {
    expect(selectsOf(afterCheck, 'check:settings-show-unicode-toggle'), '复选框整行只有悬停，没有点击音').toEqual([])
  })

  // 恢复默认钮（settings 样式）：值不等于缺省才出现；悬停加点击，缺省集
  const revert = page.getByTestId('settings-revert-prefer-original-metadata')
  await expect(revert).toHaveAttribute('data-state', 'shown')
  await page.waitForTimeout(500) // 滑出的位移动画（200 ms）走完再取位置
  await parkPointer(page)
  await hoverOver(page, revert)
  await row('S3.恢复默认悬停', () => expectHover(page, 'revert:settings-revert-prefer-original-metadata', 'hover:default'))
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  await expect(toggle, '恢复默认把值改回关').not.toBeChecked()
  const afterRevert = (await readUiSounds(page)).events
  await row('S3.恢复默认点击', async () => {
    expect(selectsOf(afterRevert, 'revert:settings-revert-prefer-original-metadata').map((e) => e.sample)).toEqual(['select:default'])
  })
  await row('S3.程序改值不响开关音', async () => {
    expect(samplesOf(afterRevert, 'check:settings-show-unicode-toggle'), '程序改值不响开关音（官方只在用户改值时响）').toEqual([])
  })

  // 再勾再取消 → check-off
  await parkPointer(page)
  await hoverOver(page, checkRow)
  await page.mouse.down()
  await page.mouse.up()
  await expect(toggle).toBeChecked()
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  await expect(toggle).not.toBeChecked()
  await row('S3.用户取消勾选', async () => {
    expect(samplesOf((await readUiSounds(page)).events, 'check:settings-show-unicode-toggle')).toEqual(['checkOff'])
  })
  expect(errors).toEqual([])
})

test('S4 滑条：用户改值才响刻度音（音高 0.99 + [0,0.02) + 归一化值 × 0.2、相邻两声 > 30 ms）；滑条本体悬停加点击、整行另有悬停', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  await openSettings(page)
  const slider = page.getByTestId('settings-menu-cursor-size') // 0.5 .. 2，缺省 1
  const sliderRow = page.locator('label.slider-row', { has: slider })
  await reveal(page, sliderRow)

  // 悬停：先进整行（label 文字上），再进滑条本体
  await hoverOver(page, sliderRow.locator('.slider-label'))
  await row('S4.整行悬停', () => expectHover(page, 'row:settings-menu-cursor-size', 'hover:default'))
  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await hoverOver(page, slider)
  await row('S4.滑条本体悬停', () => expectHover(page, 'slider:settings-menu-cursor-size', 'hover:default'))

  // 键盘改值（`input` 事件）：每次隔 60 ms
  await slider.focus()
  await clearUiSounds(page)
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(60)
  }
  const events = (await readUiSounds(page)).events
  await row('S4.刻度音', async () => {
    const ticks = playsOf(byTag(events, 'slider:settings-menu-cursor-size')).filter((e) => e.sample === 'notchTick')
    expect(ticks.length, '四次改值、每次隔 60 ms、值都变了：四声').toBe(4)
    for (const tick of ticks) {
      // 值 1.01 .. 1.04，归一化 0.34 .. 0.36
      expect(tick.pitch).toBeGreaterThanOrEqual(0.99 + 0.34 * 0.2 - 1e-9)
      expect(tick.pitch).toBeLessThan(0.99 + 0.02 + 0.36 * 0.2 + 1e-9)
    }
    for (let i = 1; i < ticks.length; i++) expect(ticks[i]!.atMs - ticks[i - 1]!.atMs).toBeGreaterThan(30)
  })
  await row('S4.键盘改值无点击音', async () => {
    expect(selectsOf(events, 'slider:settings-menu-cursor-size'), '键盘改值不响点击音').toEqual([])
  })

  // 程序改值（恢复默认）不响刻度音
  await clearUiSounds(page)
  await page.getByTestId('settings-revert-menu-cursor-size').click()
  await expect(slider).toHaveValue('1')
  await row('S4.程序改值无刻度音', async () => {
    expect(playsOf((await readUiSounds(page)).events).filter((e) => e.sample === 'notchTick')).toEqual([])
  })
  expect(errors).toEqual([])
})

test('S5 文本框打字反馈：加字符播随机的按键样本（音高 0.98 + [0,0.04)）、大写播 caps、删除播 delete、回车不播（设置搜索是 SearchTextBox，AllowCommit 为假）；每个框 15 ms 节流', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  await openSettings(page)
  const search = page.getByTestId('settings-search')
  await search.focus()
  await clearUiSounds(page)

  await page.keyboard.type('ab', { delay: 80 })
  await row('S5.加字符', async () => {
    const typed = playsOf(byTag((await readUiSounds(page)).events, 'settings-search'))
    expect(typed).toHaveLength(2)
    for (const e of typed) {
      expect(e.sample).toMatch(/^keyPress[1-4]$/)
      expect(e.pitch).toBeGreaterThanOrEqual(0.98)
      expect(e.pitch).toBeLessThan(1.02)
    }
  })

  await clearUiSounds(page)
  await page.keyboard.type('C')
  await page.waitForTimeout(60)
  await page.keyboard.press('Backspace')
  await page.waitForTimeout(60)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(60)
  // 设置搜索框是官方 `SettingsSearchTextBox`（`SearchTextBox`），`AllowCommit => false`（`SearchTextBox.cs:13`），回车只做输入法收尾（`:51-63`），不响确认音。
  await row('S5.大写、删除、回车不响确认', async () => {
    const typed = playsOf(byTag((await readUiSounds(page)).events, 'settings-search'))
    expect(typed.map((e) => e.sample), '搜索框回车不响确认音：SearchTextBox.cs:13 AllowCommit => false，:51-63').toEqual(['keyCaps', 'keyDelete'])
  })

  // 改键子面板的搜索框用同一个 action（先清掉主搜索词，否则「配置」按钮被过滤隐藏）
  await search.fill('')
  await openKeybindsSubPanel(page)
  const sub = page.getByTestId('settings-keybinds-subpanel-search')
  await sub.focus()
  await clearUiSounds(page)
  await page.keyboard.type('z')
  await row('S5.子面板搜索框', async () => {
    const subSound = await waitFor(page, (e) => e.tag === 'settings-keybinds-subpanel-search')
    expect(subSound[0]!.sample).toMatch(/^keyPress[1-4]$/)
  })
  expect(errors).toEqual([])
})

test('S6 设置页按钮：普通按钮是 button 集悬停加点击；外链同；导入文件按钮（label 套文件框）是 button 集', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  await openSettings(page)

  // 运行设置向导按钮（SettingsButtonV2 = OsuButton）
  const wizardButton = page.getByTestId('settings-run-setup-wizard')
  await reveal(page, wizardButton)
  await hoverOver(page, wizardButton)
  await row('S6.按钮悬停', () => expectHover(page, 'button:settings-run-setup-wizard', 'hover:button'))

  // 外链（学习更多）：这里只测悬停（点击会开新标签页）
  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await hoverOver(page, page.getByTestId('settings-link-learn-more'))
  await row('S6.外链悬停', () => expectHover(page, 'button:settings-link-learn-more', 'hover:button'))

  // 皮肤导入（123 E-17：站内样式的 button，点它再去开隐藏的文件框；原来是 label 套文件框）
  const importButton = page.getByTestId('settings-skin-import-button')
  await reveal(page, importButton)
  await hoverOver(page, importButton)
  await row('S6.文件按钮悬停', () => expectHover(page, 'button:settings-skin-import-button', 'hover:button'))
  expect(errors).toEqual([])
})

// ────────────────────────────────────────────────────────────────────────
// K1  改键槽、抓键反馈、冲突提示
// ────────────────────────────────────────────────────────────────────────
test('K1 改键：按键槽只悬停（缺省集，无点击音）；抓键时每次按下（非重复）播一个按键样本；冲突提示弹出播 error、收起播缺省收起样本；冲突两颗按钮是 button 集', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)
  await clearUiSounds(page)
  await openKeybindsSubPanel(page)
  await row('K1.子面板弹出', async () => {
    const subOpened = await waitFor(page, (e) => e.tag === 'settings-subpanel-pop-in')
    expect(subOpened.map((e) => [e.sample, e.pan])).toEqual([['settingsPopIn', -SFX_STEREO_STRENGTH]])
  })
  const left = page.locator('[data-testid="keybinds-slot"][data-action="leftButton"][data-slot-index="0"]')
  await parkPointer(page)

  await hoverOver(page, left)
  await row('K1.按键槽悬停', () => expectHover(page, 'keybind-slot', 'hover:default'))
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  await expect(left).toHaveText(/./)
  const afterSlotClick = (await readUiSounds(page)).events
  await row('K1.按键槽无点击音', async () => {
    expect(selectsOf(afterSlotClick, 'keybind-slot'), '按键槽只有悬停音').toEqual([])
  })
  await row('K1.委托不碰按键槽', async () => {
    expect(samplesOf(afterSlotClick, 'button:keybinds-slot'), '委托不碰按键槽').toEqual([])
  })

  // 抓键：按下 X（rightButton 的缺省）——一次按键样本；重复按下不再响
  await clearUiSounds(page)
  await page.keyboard.down('x')
  await page.keyboard.down('x') // repeat = true
  await page.keyboard.up('x')
  await expect(page.getByTestId('keybinds-conflict-dialog')).toBeVisible()
  const afterCapture = (await readUiSounds(page)).events
  await row('K1.抓键', async () => {
    const keys = playsOf(byTag(afterCapture, 'keybind-capture-key'))
    expect(keys, '抓键：首次按下一声，重复不响').toHaveLength(1)
    expect(keys[0]!.sample).toMatch(/^keyPress[1-4]$/)
  })
  await row('K1.冲突弹出', async () => {
    const errorPlays = playsOf(byTag(afterCapture, 'keybind-conflict-pop-in'))
    expect(errorPlays.map((e) => [e.sample, e.pan])).toEqual([['error', 0]])
  })

  // 冲突提示的按钮（button 集）
  await parkPointer(page)
  await hoverOver(page, page.getByTestId('keybinds-conflict-apply'))
  await row('K1.冲突按钮悬停', () => expectHover(page, 'button:keybinds-conflict-apply', 'hover:button'))

  await clearUiSounds(page)
  await page.getByTestId('keybinds-conflict-keep').click()
  await expect(page.getByTestId('keybinds-conflict-dialog')).toHaveCount(0)
  const afterKeep = (await readUiSounds(page)).events
  await row('K1.冲突收起', async () => {
    expect(playsOf(byTag(afterKeep, 'keybind-conflict-pop-out')).map((e) => e.sample)).toEqual(['overlayPopOut'])
  })
  await row('K1.冲突按钮点击', async () => {
    expect(selectsOf(afterKeep, 'button:keybinds-conflict-keep').map((e) => e.sample)).toEqual(['select:button'])
  })

  // 子面板返回钮是侧栏钮（sidebar 集）；子面板收起
  await clearUiSounds(page)
  await page.getByTestId('settings-keybinds-subpanel-back').click()
  await expect(page.getByTestId('keybinds-panel')).not.toBeVisible()
  const afterBack = (await readUiSounds(page)).events
  await row('K1.返回钮点击', async () => {
    expect(selectsOf(afterBack, 'sidebar:settings-keybinds-subpanel-back').map((e) => e.sample)).toEqual(['select:sidebar'])
  })
  await row('K1.子面板收起', async () => {
    expect(playsOf(byTag(afterBack, 'settings-subpanel-pop-out')).map((e) => [e.sample, e.pan])).toEqual([['overlayPopOut', -SFX_STEREO_STRENGTH]])
  })
  expect(errors).toEqual([])
})

// ────────────────────────────────────────────────────────────────────────
// D1  下拉
// ────────────────────────────────────────────────────────────────────────
test('D1 下拉：打开播 dropdownOpen、关闭播 dropdownClose（各一次）；Form 头部只悬停、斜切头部悬停加点击；条目悬停（缺省集）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  await openSettings(page)

  // Form 形态：设置页语言
  const trigger = page.getByTestId('settings-language-select')
  await reveal(page, trigger)
  await hoverOver(page, trigger)
  await row('D1.Form 头部悬停', async () => {
    const hover = await waitFor(page, (e) => e.tag === 'dropdown-header:settings-language-select')
    expect(hover.map((e) => e.sample)).toEqual(['hover:default'])
  })
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  const afterOpen = (await readUiSounds(page)).events
  await row('D1.打开', async () => {
    expect(playsOf(byTag(afterOpen, 'dropdown-open:settings-language-select')).map((e) => e.sample)).toEqual(['dropdownOpen'])
  })
  await row('D1.Form 头部无点击音', async () => {
    expect(selectsOf(afterOpen, 'dropdown-header:settings-language-select'), 'Form 形态的头部没有点击音').toEqual([])
  })
  await row('D1.委托不碰下拉', async () => {
    expect(samplesOf(afterOpen, 'button:settings-language-select'), '委托不碰下拉').toEqual([])
  })

  // 条目悬停
  const listId = await trigger.getAttribute('aria-controls')
  await page.waitForFunction((id) => {
    const menu = document.getElementById(id!)?.closest('.dd-menu')
    return menu != null && menu.getAnimations().length === 0 && getComputedStyle(menu).opacity === '1'
  }, listId)
  const items = page.locator(`#${listId} [role="option"]`)
  await page.waitForTimeout(60)
  await clearUiSounds(page)
  await hoverOver(page, items.nth(1))
  await row('D1.条目悬停', async () => {
    const itemHover = await waitFor(page, (e) => e.tag === 'dropdown-item:settings-language-select')
    expect(itemHover.map((e) => e.sample)).toEqual(['hover:default'])
  })

  await clearUiSounds(page)
  await page.keyboard.press('Escape')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await row('D1.关闭', async () => {
    const closed = await waitFor(page, (e) => e.tag === 'dropdown-close:settings-language-select')
    expect(closed.map((e) => e.sample)).toEqual(['dropdownClose'])
  })
  await closeSettings(page)

  // 斜切形态（选歌页排序，库里要有谱面才可用）：头部 HoverClickSounds
  await gotoSongSelect(page)
  await importSets(page, [SET_E])
  const sort = page.getByTestId('sort-select')
  await expect(sort).toBeEnabled()
  await parkPointer(page)
  await hoverOver(page, sort)
  await row('D1.斜切头部悬停', async () => {
    const sortHover = await waitFor(page, (e) => e.tag === 'dropdown-header:sort-select')
    expect(sortHover.map((e) => e.sample)).toEqual(['hover:default'])
  })
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  await expect(sort).toHaveAttribute('aria-expanded', 'true')
  const afterSortOpen = (await readUiSounds(page)).events
  await row('D1.斜切头部点击', async () => {
    expect(selectsOf(afterSortOpen, 'dropdown-header:sort-select').map((e) => e.sample)).toEqual(['select:default'])
  })
  await row('D1.斜切打开', async () => {
    expect(playsOf(byTag(afterSortOpen, 'dropdown-open:sort-select')).map((e) => e.sample)).toEqual(['dropdownOpen'])
  })
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])
})

// ────────────────────────────────────────────────────────────────────────
// J1  点唱机浮层
// ────────────────────────────────────────────────────────────────────────
test('J1 点唱机浮层：打开播弹出、关闭播收起，声像 +0.45；随机钮悬停加点击（button 集），无曲目时上一首 / 下一首 / 播放禁用，点击播禁用样本', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  await parkPointer(page)

  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toBeVisible()
  await row('J1.弹出', async () => {
    const opened = await waitFor(page, (e) => e.tag === 'jukebox-pop-in')
    expect(opened.map((e) => [e.sample, e.pan])).toEqual([['overlayPopIn', SFX_STEREO_STRENGTH * 0.75]])
  })

  const shuffle = page.getByTestId('jukebox-shuffle')
  await parkPointer(page)
  await hoverOver(page, shuffle)
  await row('J1.随机钮悬停', () => expectHover(page, 'jukebox-shuffle', 'hover:button'))
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  await row('J1.随机钮点击', async () => {
    const click = await waitFor(page, (e) => e.tag === 'jukebox-shuffle' && e.sample === 'select:button')
    expectClickPitch(click[0]!)
  })

  const next = page.getByTestId('jukebox-next')
  await expect(next).toBeDisabled()
  await parkPointer(page)
  await hoverOver(page, next)
  await row('J1.禁用态悬停不响', async () => {
    expect(await uiSoundsAfterSettle(page, (e) => e.tag === 'jukebox-next' && e.sample.startsWith('hover:')), '禁用态悬停不响').toEqual([])
  })
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  await row('J1.禁用态点击', async () => {
    const disabledClick = await waitFor(page, (e) => e.tag === 'jukebox-next')
    expect(disabledClick.map((e) => e.sample)).toEqual(['selectDisabled'])
  })

  await clearUiSounds(page)
  await page.getByTestId('toolbar-jukebox-toggle').click()
  await expect(page.getByTestId('jukebox-popover')).toHaveCount(0)
  await row('J1.收起', async () => {
    const closed = await waitFor(page, (e) => e.tag === 'jukebox-pop-out')
    expect(closed.map((e) => [e.sample, e.pan])).toEqual([['overlayPopOut', SFX_STEREO_STRENGTH * 0.75]])
  })
  expect(errors).toEqual([])
})

// ────────────────────────────────────────────────────────────────────────
// F1  首次运行向导
// ────────────────────────────────────────────────────────────────────────
test('F1 首次运行向导：开合播缺省弹出 / 收起样本（声像 0）；语言钮与「下一步」是缺省集、关闭钮与导入按钮是 button 集、复选框整行悬停加开关音；返回钮用自己的声音，委托不重复', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  await openSettings(page)
  await page.getByTestId('settings-run-setup-wizard').click()
  const wizard = page.getByTestId('first-run-setup')
  await expect(wizard).toBeVisible()
  await row('F1.弹出', async () => {
    const opened = await waitFor(page, (e) => e.tag === 'first-run-pop-in')
    expect(opened.map((e) => [e.sample, e.pan])).toEqual([['overlayPopIn', 0]])
  })
  await page.waitForTimeout(700) // 进场动画

  // 关闭钮（IconButton → button 集）
  await parkPointer(page)
  await hoverOver(page, page.getByTestId('first-run-close'))
  await row('F1.关闭钮悬停', () => expectHover(page, 'button:first-run-close', 'hover:button'))

  // 语言钮（OsuClickableContainer → 缺省集）
  const step = wizard.locator('[data-testid="first-run-step"]:not([aria-hidden="true"])')
  const language = step.locator('[data-testid^="first-run-language-"]').nth(1)
  const languageTestId = await language.getAttribute('data-testid')
  await parkPointer(page)
  await hoverOver(page, language)
  await row('F1.语言钮悬停', () => expectHover(page, `default:${languageTestId}`, 'hover:default'))

  // 复选框（整行悬停 + 用户改值响开关音）
  const checkRow = wizard.locator('label.frs-checkbox')
  await parkPointer(page)
  await hoverOver(page, checkRow)
  await row('F1.复选框整行悬停', () => expectHover(page, 'check:first-run-show-unicode', 'hover:default'))
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  await row('F1.复选框开关音', async () => {
    const toggled = await waitFor(page, (e) => e.tag === 'check:first-run-show-unicode')
    expect(toggled).toHaveLength(1)
    expect(['checkOn', 'checkOff']).toContain(toggled[0]!.sample)
  })

  // 返回钮：自带声音，委托跳过（外层标 own）
  await parkPointer(page)
  await hoverOver(page, page.getByTestId('first-run-back'))
  await row('F1.返回钮自带声音', async () => {
    const back = await waitFor(page, (e) => e.sample === 'hover:default')
    expect(back[0]!.tag).toBe('screen-back:first-run-back')
  })

  // 下一步（ShearedButton → 缺省集，点击音）；进入第二步
  await parkPointer(page)
  await hoverOver(page, page.getByTestId('first-run-next'))
  await row('F1.下一步悬停', () => expectHover(page, 'default:first-run-next', 'hover:default'))
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  await row('F1.下一步点击', async () => {
    const nextClick = await waitFor(page, (e) => e.tag === 'default:first-run-next' && e.sample === 'select:default')
    expectClickPitch(nextClick[0]!)
  })
  await expect(wizard).toHaveAttribute('data-step', 'beatmaps')
  await page.waitForTimeout(700)

  // 第二步：导入按钮（button 集）
  await parkPointer(page)
  await hoverOver(page, page.getByTestId('first-run-import-files'))
  await row('F1.导入按钮悬停', () => expectHover(page, 'button:first-run-import-files', 'hover:button'))

  // 收起：Esc → 返回上一步，再 Esc → 关闭
  await clearUiSounds(page)
  await page.keyboard.press('Escape')
  await expect(wizard).toHaveAttribute('data-step', 'welcome')
  await page.keyboard.press('Escape')
  await expect(wizard).toHaveCount(0)
  await row('F1.收起', async () => {
    const closed = await waitFor(page, (e) => e.tag === 'first-run-pop-out')
    expect(closed.map((e) => [e.sample, e.pan])).toEqual([['overlayPopOut', 0]])
  })
  expect(errors).toEqual([])
})
