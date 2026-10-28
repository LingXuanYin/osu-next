// 32c 第一阶段：设置抽屉的端到端 spec。**本阶段只写不跑**（brief：第一阶段不开浏览器；第二阶段用 impeccable 定版式后再跑）。
// 这里只保证它能过 `tsc -p tsconfig.tests.json`，断言的每一条都写了端到端拔线（副本里改什么、哪条要红）。
//
// 覆盖的票面验收（`.scratch/rebuild/issues/32c-settings-side-drawer.md`）与范围追加：
//   A. 入口与几何：工具栏「设置」按钮打开；抽屉贴左、宽 570（官方 `SettingsPanel.WIDTH`）；压暗屏幕；推屏到 28.5 px。
//      拔线：`settingsDrawerMotion.ts` 的 `SETTINGS_PUSH_TARGET` 改成 0 ⇒ 推屏断言红；`App.svelte` 去掉 `.screen-dim` 的 `settingsOpen` ⇒ 压暗断言红。
//   B. 时序：抽屉的 Web Animation 时长为 600 ms（官方 `TRANSITION_LENGTH`）。拔线：`SETTINGS_DRAWER_SLIDE_MS` 改成 500 ⇒ 红。
//      注意：`in:`/`out:` 的 css 由 Svelte 转成 CSS 动画；缓动曲线这里不断言（Svelte 把自定义 css 采样成线性关键帧，OutQuint 由 css 函数本身保证，单测 `settingsDrawerMotion.test.mts` 与 App 的 `drawerStyle` 管）。
//   C. 焦点：Tab 与 Shift+Tab 各连按 30 次，焦点始终在抽屉里；关闭（按钮或 Escape）后焦点回到打开它的「设置」按钮。
//      拔线：`App.svelte` 的 focusin 守卫整段注释掉 ⇒ 「焦点始终在抽屉里」红；`openSettings` 不记 `settingsOpener` ⇒ 「回到按钮」红。
//   D. 背景 inert：屏幕区域带 `inert`；「设置」按钮与抽屉不在 inert 之下。拔线：`App.svelte` 的 `inert={settingsOpen}` 删掉 ⇒ 红。
//   E. 搜索（故事 315）：搜「打击音」只剩「谱面打击音」一项，所在分区是唯一可见的皮肤分区；无匹配给空状态；清空后全部可见。
//      拔线：`settingsSearch.ts` 的 `searchSettings` 恒返回全可见 ⇒ 「只剩一项」与空状态两条都红（这是票面要求的拔线）。
//   F. 互斥：抽屉打开时托盘收起；托盘重新打开时抽屉关闭。拔线：`App.svelte` 的 `subscribeTrayVisible` 回调删掉 ⇒ 红。
//   G. 全局动作照样生效：抽屉打开时 Ctrl+T 仍切换工具栏（官方 GlobalActionContainer 是 Prioritised，OsuGame 的全局动作照样收到）。
//      拔线：`App.svelte` 的 `handleGlobalKeydown` 加上 `if (settingsOpen) return` ⇒ 红。
//   H. 选歌页热键不响应：抽屉打开时 ArrowRight（选中下一个谱面集）不切换选中；关闭后切换。拔线：`SongSelect.svelte` 的
//      `handleSongSelectKeydown` 删掉 `screenHotkeysEnabled()` 那一行 ⇒ 「打开时不切换」红。
//   I. 改键行显示描述、不显示 id（D254 前半）。拔线：`KeybindsPanel.svelte` 的 `actionDescription(actionId)` 改回 `actionId` ⇒ 红。
//   J. 数值用定宽原语（D273）与 FPS 表字号/字距（D273）。拔线：`FpsMeter.svelte` 的 13 px 改回 0.75rem ⇒ 红。
//   K. 不回归：第二阶段回归清单见 32c 报告（`ls tests | grep -i setting` 为 `32b-settings-reach-game`、`32c-settings-drawer` 两个，
//      加上 `grep -rln settings tests/*.spec.ts` 的 33 个，共 33 个文件，逐个列在报告里）。
//
// 入口说明：`App.svelte` 没有接 Ctrl+O（`toggleSettings`）；主菜单的设置入口由 `MainMenu.svelte` 的 `onSettings` 触发，没有稳定的 testid。
// 所以本 spec 只从工具栏「设置」按钮进；快捷键入口与主菜单入口不在这里覆盖（写进报告）。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { synthSoundDataUri } from '../src/skin/audio/wavSynth.ts'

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
  await expect(page.getByTestId('settings-screen')).toHaveCount(0)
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
  test('A 入口与几何：贴左、宽 570、压暗屏幕、推屏 28.5 px', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)

    // 抽屉贴左：位移动画走完之后 x 为 0，宽为官方 570。
    await expect.poll(async () => (await drawerShell(page).boundingBox())?.x).toBe(0)
    const box = await drawerShell(page).boundingBox()
    expect(box).not.toBeNull()
    expect(box!.width).toBe(OFFICIAL_DRAWER_WIDTH)

    await expect(page.getByTestId('screen-dim')).toBeVisible()
    // 推屏：每帧 DampContinuously 趋近，到位后落在目标值（`App.svelte` 的 pushStep 到位即归位）。
    await expect
      .poll(async () => {
        const raw = await page.locator('.screen-stage').evaluate((el) => getComputedStyle(el).getPropertyValue('--settings-push').trim())
        return Number.parseFloat(raw)
      })
      .toBeCloseTo(OFFICIAL_PUSH_PX, 6)
  })

  test('B 时序：抽屉的进场动画时长为 600 ms（官方 TRANSITION_LENGTH）', async ({ page }) => {
    await gotoSongSelect(page)
    await page.getByTestId('toolbar-settings').click()
    // 进场动画在 600 ms 内结束；轮询读取它的时长（Svelte 把 css 过渡转成 Web Animation）。
    await expect
      .poll(() =>
        drawerShell(page).evaluate((el) => el.getAnimations().map((a) => (a.effect ? a.effect.getComputedTiming().duration : null))),
      )
      .toContain(OFFICIAL_TRANSITION_MS)
    await expect(page.getByTestId('settings-screen')).toBeVisible()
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
    await expect(page.getByTestId('settings-screen')).toHaveCount(0)
    await expect(page.getByTestId('toolbar-settings')).toBeFocused()
  })

  test('D 背景屏幕 inert；「设置」按钮不在 inert 之下（再点一次要能关抽屉）', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)
    await expect(page.locator('.screen-stage')).toHaveAttribute('inert', '')
    const toolbarInert = await page.getByTestId('toolbar-settings').evaluate((el) => el.closest('[inert]') !== null)
    expect(toolbarInert).toBe(false)

    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toHaveCount(0)
    await expect(page.locator('.screen-stage')).not.toHaveAttribute('inert', '')
  })

  test('E 搜索：只在非首分区出现的关键词只剩那一项；没有匹配给空状态；清空后全部可见', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)

    await page.getByTestId('settings-search').fill('打击音')
    await expect(page.getByTestId('settings-beatmap-hitsounds-toggle')).toBeVisible()
    await expect(page.getByTestId('settings-volume-master')).toBeHidden()
    await expect(page.getByTestId('settings-section-keybinds')).toBeHidden()
    await expect(page.getByTestId('settings-section-skin')).toBeVisible()
    await expect(page.getByTestId('settings-search-empty')).toHaveCount(0)

    await page.getByTestId('settings-search').fill('没有这个设置xyzzy')
    await expect(page.getByTestId('settings-search-empty')).toBeVisible()

    await page.getByTestId('settings-search').fill('')
    await expect(page.getByTestId('settings-volume-master')).toBeVisible()
    await expect(page.getByTestId('settings-search-empty')).toHaveCount(0)
  })

  test('F 互斥：抽屉打开时托盘收起；托盘重新打开时抽屉关闭', async ({ page }) => {
    await gotoSongSelect(page)
    await expect(page.getByTestId('toolbar-notifications')).toHaveAttribute('aria-expanded', 'true')
    await openSettingsFromToolbar(page)
    await expect(page.getByTestId('toolbar-notifications')).toHaveAttribute('aria-expanded', 'false')

    await page.getByTestId('toolbar-notifications').click()
    await expect(page.getByTestId('settings-screen')).toHaveCount(0)
    await expect(page.getByTestId('toolbar-notifications')).toHaveAttribute('aria-expanded', 'true')
  })

  test('G 全局动作照样生效：抽屉打开时 Ctrl+T 仍切换工具栏', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)
    await page.keyboard.press('Control+t')
    await expect(page.getByTestId('toolbar')).toBeHidden()
    await page.keyboard.press('Control+t')
    await expect(page.getByTestId('toolbar')).toBeVisible()
  })

  test('H 选歌页热键：抽屉打开时 ArrowRight 不切换选中；关闭后切换', async ({ page }) => {
    await gotoSongSelect(page)
    const first = buildOsz(buildOsu('gate-a', 832101, 2000), 'ga.osu')
    const second = buildOsz(buildOsu('gate-b', 832102, 2000), 'gb.osu')
    await page.getByTestId('osz-file-input').setInputFiles({ name: 'ga.osz', mimeType: 'application/octet-stream', buffer: first })
    await page.getByTestId('osz-file-input').setInputFiles({ name: 'gb.osz', mimeType: 'application/octet-stream', buffer: second })
    await expect(page.getByTestId('beatmap-set')).toHaveCount(2, { timeout: 20000 })

    const before = await page.getByTestId('selected-title').textContent()
    await openSettingsFromToolbar(page)
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId('selected-title')).toHaveText(before ?? '')

    await closeSettingsWithButton(page)
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId('selected-title')).not.toHaveText(before ?? '')
  })

  test('O1 Ctrl+O 打开设置抽屉，再按一次关闭（官方 ToolbarButton.cs:197：快捷键等于点一下设置按钮）', async ({ page }) => {
    // 拔线：`App.svelte` 的 `shouldToggleSettingsFromHotkey` 分支删掉 ⇒ 第一次 Ctrl+O 不开抽屉，「打开」断言红。
    // 拔线：`resolveGlobalBindings('overlays', …)` 那一行删掉 ⇒ `toggleSettings` 永远不命中，同样红。
    await gotoSongSelect(page)
    await page.keyboard.press('Control+o')
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.keyboard.press('Control+o')
    await expect(page.getByTestId('settings-screen')).toHaveCount(0)
  })

  test('O2 Ctrl+O 的自动重复键不切换（官方 ToolbarButton.cs:197 的 !e.Repeat）', async ({ page }) => {
    // 拔线：`shouldToggleSettingsFromHotkey` 改成只看 `hit`（去掉 `!repeat`）⇒ 合成的 repeat 键把抽屉打开，「仍然关着」断言红。
    // 注意：用例先保证抽屉是关着的，只派发一个 `repeat: true` 的合成 keydown。断言「仍然关着」才能证明 `!repeat` 生效；
    // 若只按非重复键、看它开着，证明不了任何东西。
    await gotoSongSelect(page)
    await expect(page.getByTestId('settings-screen')).toHaveCount(0)
    await page.evaluate(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, repeat: true, bubbles: true }))
    })
    await expect(page.getByTestId('settings-screen')).toHaveCount(0)
  })

  test('O3 改键后新键照样能开关抽屉：证明走的是改键表，不是写死的 Ctrl+O', async ({ page }) => {
    // 拔线：`toggleSettings` 的分发写死成 `'control','o'` ⇒ 改键后新键无效、旧键仍有效，断言红。
    await gotoSongSelect(page)
    await page.getByTestId('toolbar-settings').click()
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    await page.getByTestId('keybinds-tab-global').click()
    await page.getByTestId('keybinds-global-category-select').selectOption('overlays')
    const slot = page.locator('[data-testid="keybinds-slot"][data-action="toggleSettings"][data-slot-index="0"]')
    await slot.click()
    await page.keyboard.press('F8')
    await expect(slot).toHaveText('F8')
    await closeSettingsWithButton(page)
    await expect(page.getByTestId('settings-screen')).toHaveCount(0)

    await page.keyboard.press('F8')
    await expect(page.getByTestId('settings-screen')).toBeVisible()
    // 旧键 Ctrl+O 已不再绑定 toggleSettings：抽屉开着时按它不关抽屉（断言仍可见，语义是「旧键无效」）。
    await page.keyboard.press('Control+o')
    await expect(page.getByTestId('settings-screen')).toBeVisible()
  })

  test('I 改键行显示动作描述，不显示内部 id（D254 前半）', async ({ page }) => {
    await gotoSongSelect(page)
    await openSettingsFromToolbar(page)
    await page.getByTestId('keybinds-tab-ruleset').click()
    const names = await page.locator('[data-testid="keybinds-action-row"] .action-name').allTextContents()
    expect(names.length).toBeGreaterThan(0)
    expect(names).toContain('左键')
    for (const id of ['leftButton', 'rightButton', 'smoke']) {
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
})
