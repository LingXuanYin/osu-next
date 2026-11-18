// 32c：设置抽屉的端到端 spec。第一阶段写（当时只写不跑）；第二阶段 2a 起在本机独显上跑（2026-10-29），断言的每一条都写了端到端拔线。
//
// 覆盖的票面验收（`.scratch/rebuild/issues/32c-settings-side-drawer.md`）与范围追加：
//   A. 入口与几何：工具栏「设置」按钮打开；抽屉贴左、宽 570（官方 `SettingsPanel.WIDTH`）；压暗屏幕；推屏到 28.5 px。
//      拔线：`settingsDrawerMotion.ts` 的 `SETTINGS_PUSH_TARGET` 改成 0 ⇒ 推屏断言红；`App.svelte` 去掉 `.screen-dim` 的 `settingsOpen` ⇒ 压暗断言红。
//   B. 时序：抽屉的 Web Animation 时长为 600 ms（官方 `TRANSITION_LENGTH`）。拔线：`SETTINGS_DRAWER_SLIDE_MS` 改成 500 ⇒ 红。
//      注意：`in:`/`out:` 的 css 由 Svelte 转成 CSS 动画；缓动曲线这里不断言（Svelte 把自定义 css 采样成线性关键帧，OutQuint 由 css 函数本身保证，单测 `settingsDrawerMotion.test.mts` 与 App 的 `drawerStyle` 管）。
//   C. 焦点：Tab 与 Shift+Tab 各连按 30 次，焦点始终在抽屉里；关闭（按钮或 Escape）后焦点回到打开它的「设置」按钮。
//      拔线：`App.svelte` 的 focusin 守卫整段注释掉 ⇒ 「焦点始终在抽屉里」红；`openSettings` 不记 `settingsOpener` ⇒ 「回到按钮」红。
//   D. 背景隔离：屏幕区域带 `aria-hidden` 与指针挡板（190 起不再设 `inert`，整树样式重算，见 `190-stage-inert.spec.ts`）；「设置」按钮与抽屉不在其下。拔线：`App.svelte` 的 `aria-hidden={stageBlocked ? ...}` 删掉 ⇒ 红。
//   E. 搜索（故事 315）：搜「打击音」只剩「谱面打击音」一项，所在分区是唯一可见的皮肤分区；无匹配给空状态；清空后全部可见。
//      拔线：`settingsSearch.ts` 的 `searchSettings` 恒返回全可见 ⇒ 「只剩一项」与空状态两条都红（这是票面要求的拔线）。
//   F. 互斥（2c 裁定 1，官方 `OsuGame.cs:1259-1260`）：开抽屉不收托盘；开着时切一项被跟踪的设置，提示进托盘；开着时点通知按钮，
//      抽屉关、托盘展开、焦点留在按钮上；关着时点通知按钮照旧收起。
//      拔线 F1：`App.svelte` 的 `openSettings` 加回 `if (isTrayVisible()) toggleTrayVisible()` ⇒ 开抽屉后托盘收起，F 红。
//      拔线 F2：`handleToolbarNotifications` 去掉 `settingsOpen = false` ⇒ 抽屉不关，F 红。
//   G. 全局动作照样生效：抽屉打开时 Ctrl+T 仍切换工具栏（官方 GlobalActionContainer 是 Prioritised，OsuGame 的全局动作照样收到）。
//      拔线：`App.svelte` 的 `handleGlobalKeydown` 加上 `if (settingsOpen) return` ⇒ 红。
//   H. 选歌页热键不响应：抽屉打开时 ArrowRight（选中下一个谱面集）不切换选中；关闭后切换。拔线：`SongSelect.svelte` 的
//      `handleSongSelectKeydown` 删掉 `screenHotkeysEnabled()` 那一行 ⇒ 「打开时不切换」红。
//   I. 改键行显示描述、不显示 id（D254 前半）。拔线：`KeybindsPanel.svelte` 的 `actionDescription(actionId)` 改回 `actionId` ⇒ 红。
//   J. 数值用定宽原语（D273）与 FPS 表字号/字距（D273）。拔线：`FpsMeter.svelte` 的 13 px 改回 0.75rem ⇒ 红。
//   K. 不回归：第二阶段回归清单见 32c 报告（`ls tests | grep -i setting` 为 `32b-settings-reach-game`、`32c-settings-drawer` 两个，
//      加上 `grep -rln settings tests/*.spec.ts` 的 33 个，共 33 个文件，逐个列在报告里）。
//
//   K. 改键录入（D302，第二阶段）：录入期间 Escape、Tab 录成绑定，抽屉还开着；「取消」与失焦（点到录入之外）不录；「清除」把这一格写成空。
//      拔线：`KeybindsPanel.svelte` 的 `onKeyDown` 把 Escape 再当成取消 ⇒ K1 红；`keybindEditorLogic.ts` 的 `capturePointerEffect` 的 'elsewhere' 改成 'record' ⇒ K3 红。
//   S. 搜索框常驻焦点（第一阶段审查裁定 4，第二阶段）：抽屉里点空白处再打字，字进设置的搜索框；录入期间打的字不进搜索框。
//      拔线：`SettingsScreen.svelte` 的 `onWindowKeydown` 去掉 `searchEl.focus()` ⇒ S1 红。
//
//   H / H2 / H3：选歌页方向键的浮层门（H 抽屉开着不切换、H2 关掉后切换）。H3：关抽屉后焦点在工具栏「设置」按钮上，方向键照常切换（第二阶段 2b，裁定 2：作用域把工具栏按钮算进来，`src/shell/screenKeyScope.ts`）。
//      拔线：`screenKeyScope.ts` 的 `keyTargetPlaceOf` 里 `inToolbar` 恒为假 ⇒ H3 与 M1 都红。
//   M1 / M2：主菜单（第二阶段 2b，裁定 2 的第二处）。M1：关抽屉后焦点在工具栏「设置」按钮上，主菜单的热键照常展开；M2：同一按钮上按 Enter 打开抽屉，主菜单不展开。
//      拔线：同上（M1 红）；`keyInScreenScope` 去掉 `BUTTON_ACTIVATION_KEYS` 的判断 ⇒ M2 红（主菜单先 preventDefault 掉 Enter，按钮的 click 不发生）。
//   I8（票面第 8 条）：抽屉开着时进入游玩。找到的真实入口是装载过渡屏，过渡屏被浮层挡住，游玩放不过去。
//
// 入口说明：工具栏「设置」按钮（A–K、S、I8）与 Ctrl+O（O1–O3，第一阶段补上）。主菜单的设置入口由 `MainMenu.svelte` 的 `onSettings` 触发，没有稳定的 testid，这里不覆盖。

import { selectOption } from './helpers/dropdown'
import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoMainMenuInitial, gotoSongSelect, revealToolbar } from './helpers/navigation'
import { blurToBody, songSelectWithLibrary } from './helpers/songSelect43l'
import {
  DEFAULT_FIXTURE,
  advanceLoaderClock,
  advanceToAssembled,
  installFocusStub,
  installLoaderClock,
  loaderOsz,
  loaderRoot,
  openLibraryWith,
  startFromSelect,
} from './helpers/loader16b'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'
import { closeKeybindsSubPanel, openKeybindsSubPanel } from './helpers/keybindsSubPanel32d'

/** 官方常数（字面量，不从实现里导入，改实现常数时这里的期望不跟着变）。 */
const OFFICIAL_DRAWER_WIDTH = 570 // SettingsPanel.cs:49
const OFFICIAL_TRANSITION_MS = 600 // SettingsPanel.cs:37
const OFFICIAL_PUSH_PX = 570 * 0.05 // OsuGame.cs:108、:1740

async function openSettingsFromToolbar(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
}

async function closeSettingsWithButton(page: Page): Promise<void> {
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).toBeHidden()
}

/** 抽屉外壳（App.svelte 的 `.settings-overlay`）。 */
function drawerShell(page: Page) {
  return page.locator('.settings-overlay')
}

async function focusInsideDrawer(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const shell = document.querySelector('.settings-overlay')
    return shell !== null && shell.contains(document.activeElement)
  })
}

// ---- 夹具：最小的 .osz（照 32b 的 `buildOsz`/`buildOsu`，只保留开局所需的段落） ------------------
function buildOsz(osuText: string, fileName: string, durationMs = 12000): Buffer {
  const wavDataUri = synthSoundDataUri({ durationMs, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  return Buffer.from(zipSync({ [fileName]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes }))
}

function buildOsu(title: string, setId: number, timeMs: number): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
AudioLeadIn: 0
PreviewTime: 0
Mode: 0

[Metadata]
Title:32c ${title}
TitleUnicode:32c ${title}
Artist:32c-spec
ArtistUnicode:32c-spec
Creator:32c-spec
Version:${title}
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[Events]

[HitObjects]
200,150,${timeMs},5,0,0:0:0:0:
`
}

test.describe('32c 设置抽屉（第一阶段结构）', () => {
  test('A 入口与几何：贴左、宽 570、压暗屏幕、推屏 28.5（外层单位 × s1）', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)
    // 46c：设置面板在屏幕层之外，尺寸是外层单位 × s1（s1 = min(W/1024, H/768)）。
    const viewport = page.viewportSize()!
    const s1 = Math.min(viewport.width / 1024, viewport.height / 768)

    // 抽屉贴左：位移动画走完之后 x 为 0，宽为官方 570。
    await expect.poll(async () => (await drawerShell(page).boundingBox())?.x).toBe(0)
    const box = await drawerShell(page).boundingBox()
    expect(box).not.toBeNull()
    expect(box!.width).toBeCloseTo(OFFICIAL_DRAWER_WIDTH * s1, 1)

    await expect(page.getByTestId('screen-dim')).toBeVisible()
    // 推屏：每帧 DampContinuously 趋近，到位后落在目标值（`App.svelte` 的 pushStep 到位即归位）。124 / F-02 起照官方只平移（`OsuGame.cs:1749` 的 X），读屏幕外层 `transform` 的 x 分量。
    await expect
      .poll(async () => page.locator('.screen-stage').evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform === 'none' ? undefined : getComputedStyle(el).transform).m41))
      .toBeCloseTo(OFFICIAL_PUSH_PX * s1, 1)
  })

  test('B 时序：抽屉的进场动画时长为 600 ms（官方 TRANSITION_LENGTH）', async ({ page }) => {
    await gotoSongSelect(page)
    // 65 (a)：点击之前给 `Element.prototype.animate` 包一层，记下抽屉外壳每一次动画的 `duration`（参数原样转发，返回原来的 Animation）。
    // 原来点击之后才用 `expect.poll` 读 `getAnimations()`：Svelte 的 `in:` 过渡在 introend 时把动画撤掉（`transitions.js:257-262`），第一次取样只要晚于 600 ms
    // （冷启动或有负载时，点「设置」前后的协议往返就可能用掉一两秒），读到的就是空列表，而且以后一直是空的。
    // Svelte 5 的 css 过渡走 `element.animate(keyframes, { duration })`（先一个 `duration: delay` 的占位动画，再是主动画，`transitions.js:405`、`:466`），所以在调用处记录，
    // 断言不再依赖什么时候取样。
    await page.evaluate(() => {
      const w = window as unknown as { __ow32cDrawerAnimateDurations?: Array<number | null> }
      const durations: Array<number | null> = (w.__ow32cDrawerAnimateDurations = [])
      const original = Element.prototype.animate
      Element.prototype.animate = function (this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions): Animation {
        if (this.classList.contains('settings-overlay')) durations.push(typeof options === 'number' ? options : typeof options?.duration === 'number' ? options.duration : null)
        return original.call(this, keyframes, options)
      }
    })
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __ow32cDrawerAnimateDurations?: Array<number | null> }).__ow32cDrawerAnimateDurations ?? []))
      .toContain(OFFICIAL_TRANSITION_MS)
  })

  test('C 焦点：Tab 与 Shift+Tab 各连按 30 次，焦点始终在抽屉里；关闭后焦点回到「设置」按钮', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)
    await expect(page.getByTestId('settings-search')).toBeFocused()

    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Tab')
      expect(await focusInsideDrawer(page), `Tab 第 ${i + 1} 次后焦点离开了抽屉`).toBe(true)
    }
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Shift+Tab')
      expect(await focusInsideDrawer(page), `Shift+Tab 第 ${i + 1} 次后焦点离开了抽屉`).toBe(true)
    }

    await closeSettingsWithButton(page)
    await expect(page.getByTestId('toolbar-settings')).toBeFocused()
  })

  test('C2 Escape 关闭抽屉，焦点同样回到「设置」按钮', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await expect(page.getByTestId('toolbar-settings')).toBeFocused()
  })

  test('D 背景屏幕被隔离（aria-hidden、不设 inert）；「设置」按钮不在隔离之下（再点一次要能关抽屉）', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)
    await expect(page.locator('.screen-stage')).toHaveAttribute('aria-hidden', 'true')
    await expect(page.locator('.screen-stage')).not.toHaveAttribute('inert', /.*/)
    const toolbarInert = await page.getByTestId('toolbar-settings').evaluate((el) => el.closest('[inert], [aria-hidden="true"]') !== null)
    expect(toolbarInert).toBe(false)

    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await expect(page.locator('.screen-stage')).not.toHaveAttribute('aria-hidden', /.*/)
  })

  test('E 搜索：只在非首分区出现的关键词只剩那一项；没有匹配给空状态；清空后全部可见', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)

    await page.getByTestId('settings-search').fill('打击音')
    await expect(page.getByTestId('settings-beatmap-hitsounds-toggle')).toBeVisible()
    await expect(page.getByTestId('settings-volume-master')).toBeHidden()
    await expect(page.getByTestId('settings-section-input')).toBeHidden()
    await expect(page.getByTestId('settings-section-gameplay')).toBeVisible()
    await expect(page.getByTestId('settings-search-empty')).toHaveCount(0)

    await page.getByTestId('settings-search').fill('没有这个设置xyzzy')
    await expect(page.getByTestId('settings-search-empty')).toBeVisible()

    await page.getByTestId('settings-search').fill('')
    await expect(page.getByTestId('settings-volume-master')).toBeVisible()
    await expect(page.getByTestId('settings-search-empty')).toHaveCount(0)
  })

  // 38f 改：原标题「开着时切一项设置，提示进托盘」、断言读通知托盘第一条。设置变更提示现在走自己的屏幕提示条通道（官方 `OnScreenDisplay`，不进通知托盘，38f 票面裁定 5），
  // 所以改成「提示出现在屏幕提示条、托盘里没有」。其余（开抽屉不收托盘、点通知按钮的互斥）原样。
  test('F 互斥（2c 裁定 1）：开抽屉不收托盘；开着时切一项设置，提示出现在屏幕提示条（不进托盘）；开着时点通知按钮，抽屉关、托盘展开、焦点留在按钮上；关着时点通知按钮照旧收起', async ({ page }) => {
    await gotoSongSelect(page)
    const tray = page.getByTestId('toolbar-notifications')
    await expect(tray).toHaveAttribute('aria-expanded', 'true')
    await openSettingsFromToolbar(page)
    await expect(tray).toHaveAttribute('aria-expanded', 'true')

    await page.getByTestId('settings-fps-toggle').check()
    const toast = page.getByTestId('osd-toast')
    await expect(toast).toBeVisible({ timeout: 5000 })
    await expect(toast).toContainText('FPS 表')
    await expect(page.getByTestId('notification-item').filter({ hasText: 'FPS 表' }), '提示条不进通知托盘').toHaveCount(0)

    await tray.click()
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await expect(tray).toHaveAttribute('aria-expanded', 'true')
    await expect(tray).toBeFocused()

    await tray.click()
    await expect(tray).toHaveAttribute('aria-expanded', 'false')
  })

  test('G 全局动作照样生效：抽屉打开时 Ctrl+T 仍切换工具栏', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)
    await page.keyboard.press('Control+t')
    await expect(page.getByTestId('toolbar')).toBeHidden()
    await page.keyboard.press('Control+t')
    await expect(page.getByTestId('toolbar')).toBeVisible()
  })

  // H 系列：选歌页的方向键在抽屉开着时不响应（D109 浮层门），关掉之后响应。焦点先 blur 到 body：焦点在搜索框里时方向键属于文本框，证明不了门。
  async function addTwoSetsForArrowKeys(page: Page): Promise<void> {
    const first = buildOsz(buildOsu('gate-a', 832101, 2000), 'ga.osu')
    const second = buildOsz(buildOsu('gate-b', 832102, 2000), 'gb.osu')
    await page.getByTestId('osz-file-input').setInputFiles({ name: 'ga.osz', mimeType: 'application/octet-stream', buffer: first })
    await page.getByTestId('osz-file-input').setInputFiles({ name: 'gb.osz', mimeType: 'application/octet-stream', buffer: second })
    await expect(page.getByTestId('beatmap-set')).toHaveCount(2, { timeout: 20000 })
  }

  test('H 选歌页热键：抽屉打开时 ArrowRight 不切换选中（焦点在 body 上，证明的是浮层门）', async ({ page }) => {
    await gotoSongSelect(page)
    await addTwoSetsForArrowKeys(page)

    const before = await page.getByTestId('selected-title').textContent()
    await openSettingsFromToolbar(page)
    await blurToBody(page)
    // 守卫放行的键不 preventDefault：这一条在 keydown 派发的同一刻就定下来，同步读，拔掉任何一道门都立即红。
    await page.evaluate(() => {
      const w = window as unknown as { __hPrevented: boolean | null }
      w.__hPrevented = null
      window.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') w.__hPrevented = e.defaultPrevented }, { once: true })
    })
    await page.keyboard.press('ArrowRight')
    expect(await page.evaluate(() => (window as unknown as { __hPrevented: boolean | null }).__hPrevented)).toBe(false)
    // 轮播的选中是 rAF 之后才落下的：实测（拔掉两道门的副本）按键后 75–400 ms 才变，所以负向断言要等够，不能按键后立即读。
    await page.waitForTimeout(1000)
    await expect(page.getByTestId('selected-title')).toHaveText(before ?? '')
  })

  test('H2 选歌页热键：抽屉关掉之后，焦点在 body 上 ArrowRight 照常切换选中', async ({ page }) => {
    await gotoSongSelect(page)
    await addTwoSetsForArrowKeys(page)

    const before = await page.getByTestId('selected-title').textContent()
    await openSettingsFromToolbar(page)
    await closeSettingsWithButton(page)
    await blurToBody(page)
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId('selected-title')).not.toHaveText(before ?? '')
  })

  // H3（2a 审查裁定 2）：关抽屉后焦点归位到工具栏「设置」按钮（票面 D236 验收）。官方关闭后焦点清空（`FocusedOverlayContainer.cs:23-26`），
  // 键照常到屏幕；我方的按钮在选歌页根节点之外，作用域判断把它算进来之后方向键照常切换。
  test('H3 选歌页热键：关抽屉后焦点在工具栏「设置」按钮上，ArrowRight 照常切换选中', async ({ page }) => {
    await gotoSongSelect(page)
    await addTwoSetsForArrowKeys(page)

    const before = await page.getByTestId('selected-title').textContent()
    await openSettingsFromToolbar(page)
    await closeSettingsWithButton(page)
    await expect(page.getByTestId('toolbar-settings')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId('selected-title')).not.toHaveText(before ?? '')
  })

  // M1 / M2（2a 审查裁定 2，主菜单）：同一个作用域判断，主菜单的热键照样要认工具栏按钮。M1：方向键照常展开；M2：按钮上的 Enter 归按钮，
  // 抽屉照常打开，主菜单不因为 Initial 态「任意键展开」先 preventDefault 掉它。
  // 49x：从选歌页点首页回来的主菜单是 TopLevel（官方 `LogoArriving(resuming)`），要 Initial 态就冷启动（`helpers/navigation.ts` 的 `gotoMainMenuInitial`）。

  test('M1 主菜单热键：关抽屉后焦点在工具栏「设置」按钮上，ArrowRight 照常把主菜单展开（不是被当成背后的按钮）', async ({ page }) => {
    await gotoMainMenuInitial(page)
    await revealToolbar(page) // 118 A-03：Initial 态工具栏照官方收着（ButtonSystem.cs:462-475），先 Ctrl+T 叫出来（Toolbar.cs:44-45）
    await openSettingsFromToolbar(page)
    await closeSettingsWithButton(page)
    await expect(page.getByTestId('toolbar-settings')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  })

  test('M2 主菜单热键：工具栏「设置」按钮上按 Enter 打开抽屉，主菜单不展开（Enter 归按钮）', async ({ page }) => {
    await gotoMainMenuInitial(page)
    await revealToolbar(page) // 118 A-03：Initial 态工具栏照官方收着（ButtonSystem.cs:462-475），先 Ctrl+T 叫出来（Toolbar.cs:44-45）
    await openSettingsFromToolbar(page)
    await closeSettingsWithButton(page)
    await expect(page.getByTestId('toolbar-settings')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  })

  test('O1 Ctrl+O 打开设置抽屉，再按一次关闭（官方 ToolbarButton.cs:197：快捷键等于点一下设置按钮）', async ({ page }) => {
    // 拔线：`App.svelte` 的 `shouldToggleSettingsFromHotkey` 分支删掉 ⇒ 第一次 Ctrl+O 不开抽屉，「打开」断言红。
    // 拔线：`resolveGlobalBindings('overlays', …)` 那一行删掉 ⇒ `toggleSettings` 永远不命中，同样红。
    await gotoSongSelect(page)
    await page.keyboard.press('Control+o')
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.keyboard.press('Control+o')
    await expect(page.getByTestId('settings-screen')).toBeHidden()
  })

  test('O2 Ctrl+O 的自动重复键不切换（官方 ToolbarButton.cs:197 的 !e.Repeat）', async ({ page }) => {
    // 拔线：`shouldToggleSettingsFromHotkey` 改成只看 `hit`（去掉 `!repeat`）⇒ 合成的 repeat 键把抽屉打开，「仍然关着」断言红。
    // 注意：用例先保证抽屉是关着的，只派发一个 `repeat: true` 的合成 keydown。断言「仍然关着」才能证明 `!repeat` 生效；
    // 若只按非重复键、看它开着，证明不了任何东西。
    await gotoSongSelect(page)
    await expect(page.getByTestId('settings-screen')).toBeHidden()
    await page.evaluate(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, repeat: true, bubbles: true }))
    })
    await expect(page.getByTestId('settings-screen')).toBeHidden()
  })

  test('O3 改键后新键照样能开关抽屉：证明走的是改键表，不是写死的 Ctrl+O', async ({ page }) => {
    // 拔线：`toggleSettings` 的分发写死成 `'control','o'` ⇒ 改键后新键无效、旧键仍有效，断言红。
    await gotoSongSelect(page)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await openKeybindsSubPanel(page)
    await page.getByTestId('keybinds-tab-global').click()
    await selectOption(page.getByTestId('keybinds-global-category-select'), 'overlays')
    const slot = page.locator('[data-testid="keybinds-slot"][data-action="toggleSettings"][data-slot-index="0"]')
    await slot.click()
    await page.keyboard.press('F8')
    await expect(slot).toHaveText('F8')
    // 原值 → 新值（32d 修复）：子面板开着时主面板的「关闭」是 inert 的，点不到；先用返回钮收回子面板再关抽屉。
    await closeKeybindsSubPanel(page)
    await closeSettingsWithButton(page)
    await expect(page.getByTestId('settings-screen')).toBeHidden()

    await page.keyboard.press('F8')
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    // 旧键 Ctrl+O 已不再绑定 toggleSettings：抽屉开着时按它不关抽屉（断言仍可见，语义是「旧键无效」）。
    await page.keyboard.press('Control+o')
    await expect(page.getByTestId('settings-screen')).toBeVisible()
  })

  test('I 改键行显示动作描述，不显示内部 id（D254 前半）', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)
    await openKeybindsSubPanel(page)
    await page.getByTestId('keybinds-tab-ruleset').click()
    const names = await page.locator('[data-testid="keybinds-action-row"] .action-name').allTextContents()
    expect(names.length).toBeGreaterThan(0)
    expect(names).toContain('左键')
    for (const id of ['leftButton', 'rightButton']) {
      expect(names.join('\n')).not.toContain(id)
    }
  })

  test('J 数值用定宽原语（D273）；FPS 表字号与字距照官方 FPSCounter.cs', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)
    await expect(page.getByTestId('settings-volume-master-value').locator('.fixed-width')).toHaveCount(1)

    await page.getByTestId('settings-fps-toggle').check()
    const render = page.getByTestId('fps-meter-render')
    const raf = page.getByTestId('fps-meter-raf')
    await expect(render).toBeVisible()
    expect(await render.evaluate((el) => getComputedStyle(el).fontSize)).toBe('13px')
    expect(await render.evaluate((el) => getComputedStyle(el).letterSpacing)).toBe('-2px')
    expect(await raf.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px')
    expect(await raf.evaluate((el) => getComputedStyle(el).letterSpacing)).toBe('-1px')
  })

  // K 系列（D302）：改键录入照官方。`KeyBindingRow.cs:360-372`：录入期间任何键都录成绑定（Escape、Tab 也是）；
  // `:216-223` 取消按钮、`:224-231` 清除按钮、`:542-545` 失焦（取消录入）。
  async function startCaptureOnLeftButton(page: Page) {
    await openSettingsFromToolbar(page)
    await openKeybindsSubPanel(page)
    await page.getByTestId('keybinds-tab-ruleset').click()
    const slot = page.locator('[data-testid="keybinds-slot"][data-action="leftButton"][data-slot-index="0"]')
    const before = (await slot.textContent())?.trim() ?? ''
    await slot.click()
    await expect(slot).toContainText('按下新键')
    return { slot, before }
  }

  test('K1 改键录入：录入期间按 Escape 录成绑定，抽屉还开着（官方 KeyBindingRow.cs:360-372）', async ({ page }) => {
    // 拔线：`KeybindsPanel.svelte` 的 `onKeyDown` 留着 `if (e.key === 'Escape') { cancelCapture(); return }` ⇒ 槽位仍是「按下新键…」，红。
    await gotoSongSelect(page)
    const { slot } = await startCaptureOnLeftButton(page)
    await page.keyboard.press('Escape')
    await expect(slot).toHaveText('Esc') // 123（E-11）：官方 ReadableKeyCombinationProvider 把 Escape 读作 Esc
    await expect(page.getByTestId('settings-screen')).toBeVisible()
  })

  test('K2 改键录入：点「取消」，绑定不变（官方 KeyBindingRow.cs:216-223）', async ({ page }) => {
    // 拔线：取消按钮不 `cancelCapture()` ⇒ 录入态一直挂着，`keybinds-capture-cancel` 不消失，红。
    await gotoSongSelect(page)
    const { slot, before } = await startCaptureOnLeftButton(page)
    await page.getByTestId('keybinds-capture-cancel').click()
    await expect(page.getByTestId('keybinds-capture-cancel')).toHaveCount(0)
    await expect(slot).toHaveText(before)
  })

  test('K3 改键录入：点到录入之外是失焦，取消录入、绑定不变（官方 KeyBindingRow.cs:542-545）', async ({ page }) => {
    // 拔线：`capturePointerEffect` 的 'elsewhere' 改成 'record' ⇒ 点标题把鼠标左键录给这一格：要么槽位变了，要么弹出冲突框（左键已绑在第 2 槽），两种都红。
    await gotoSongSelect(page)
    const { slot, before } = await startCaptureOnLeftButton(page)
    // 32d 2b：原值点主面板的 `h1`（「设置」标题）；改键界面搬进子面板后，主面板被 inert、点不到，新值点子面板的页眉 `h2`（同样是录入之外的非控件处）。
    await page.getByTestId('settings-keybinds-subpanel').locator('h2').click()
    await expect(page.getByTestId('keybinds-capture-cancel')).toHaveCount(0)
    await expect(page.getByTestId('keybinds-conflict-dialog')).toHaveCount(0)
    await expect(slot).toHaveText(before)
  })

  test('K4 改键录入：点「清除」，这一格写成空（(空)）（官方 KeyBindingRow.cs:224-231、:496-503）', async ({ page }) => {
    // 拔线：`clearCapturedSlot` 不写 `withSlotCleared` ⇒ 槽位仍是原值，红。
    await gotoSongSelect(page)
    const { slot } = await startCaptureOnLeftButton(page)
    await page.getByTestId('keybinds-capture-clear').click()
    await expect(slot).toHaveText('(空)')
    await expect(page.getByTestId('keybinds-capture-clear')).toHaveCount(0)
  })

  // S 系列（第一阶段审查裁定 4，官方 `SettingsPanel.cs:190-191` HoldFocus）：搜索框常驻焦点。
  test('S1 搜索框常驻焦点：抽屉里点一下空白处再打字，字进设置的搜索框，不进选歌页的搜索框', async ({ page }) => {
    // 拔线：`SettingsScreen.svelte` 的 `onWindowKeydown` 去掉 `searchEl.focus()` ⇒ 字没有进设置搜索框，红。
    await songSelectWithLibrary(page)
    await openSettingsFromToolbar(page)
    await page.getByTestId('settings-screen').locator('h1').click()
    await page.keyboard.type('zzz')
    await expect(page.getByTestId('settings-search')).toHaveValue('zzz')
    await expect(page.getByTestId('search-input')).toHaveValue('')
  })

  test('S2 改键录入期间打的字不进搜索框：录入的是绑定，焦点不交还（改键录入不交还，见 settingsSearchFocus.ts）', async ({ page }) => {
    // 拔线：`onWindowKeydown` 不看 `defaultPrevented` ⇒ 录入中按下 q（还没松开），焦点被交给设置搜索框，下面「焦点仍在录入的那一格」红。
    // 注意：只断言字没进搜索框证明不了什么——录入在 keydown 上 `preventDefault`，字本来就不会插入，所以断言的是焦点。
    await songSelectWithLibrary(page)
    const { slot } = await startCaptureOnLeftButton(page)
    await page.keyboard.down('q')
    await expect(slot).toBeFocused()
    await page.keyboard.up('q')
    await expect(slot).toHaveText('Q')
    await expect(page.getByTestId('settings-search')).toHaveValue('')
    // 32d 2b：改键界面在子面板里，子面板自己的搜索框也不该收到录入的字（新增断言）。
    await expect(page.getByTestId('settings-keybinds-subpanel-search')).toHaveValue('')
    await expect(page.getByTestId('search-input')).toHaveValue('')
  })

  // I8（票面第 8 条，第一阶段审查裁定 7「抽屉开着时进入游玩」）。找到的真实入口：装载过渡屏。选歌页点「开始」之后、游玩挂上之前，
  // 工具栏仍可点。浮层有焦点时过渡屏停在 waiting（16b 的 `overlayFocused`），放不过去，所以抽屉开着时进不了游玩；关掉抽屉后才放行。
  // 其余入口在抽屉开着时都被门或 inert 挡住（选歌页开局、主菜单开始、结算页），见 2a 报告。
  test('I8 抽屉开着时过渡屏放不过去，游玩不开始；关掉抽屉后才放行，抽屉不留在游玩里', async ({ page }) => {
    // 拔线：`PlayerLoader.svelte` 的 `overlayFocused: overlayOpen` 改成 false ⇒ 抽屉开着时过渡屏照样放行，下面「仍在 waiting」红。
    await installLoaderClock(page)
    await installFocusStub(page)
    await openLibraryWith(page, loaderOsz(DEFAULT_FIXTURE))
    await startFromSelect(page)
    await advanceToAssembled(page)
    await openSettingsFromToolbar(page)
    await advanceLoaderClock(page, 5000)
    await expect(loaderRoot(page)).toHaveAttribute('data-loader-phase', 'waiting')
    await expect(page.getByTestId('settings-screen')).toBeVisible()

    await closeSettingsWithButton(page)
    await advanceLoaderClock(page, 3000)
    await waitForGameplayPlaying(page)
    await expect(page.getByTestId('settings-screen')).toBeHidden()
  })
})
