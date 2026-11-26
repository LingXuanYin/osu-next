// 44 段 A：界面音效层与壳层挂点的端到端——工具栏与返回键的悬停 / 点击、确认对话框、主菜单按钮、菜单光标点击音、effect 为 0 无声。
//
// 运行：node tools/local/e2e.mjs 44a 42440 --gpu tests/44a-ui-sounds-shell.spec.ts
//
// 读数：只读钩子 `window.__owUiSounds()`（`src/audio/ui/uiSounds.ts`，helper `tests/helpers/uiSounds44.ts`）。它记的是「被要求播放」的每一次触发，
// 不测音质，只断言触发条件与计数。期望值取官方常量：悬停音高 ±2%（`HoverSounds.cs:46`）、点击 ±1%（`HoverClickSounds.cs:59`）、
// 全局悬停节流 20 ms（`OsuGameBase.cs:100`）、光标点击音高基准 ±1%、声像 ±0.6（`MenuCursorContainer.cs:243-245`、`OsuGameBase.cs:95`）。
//
// 拔线（先红后绿由单测接缝满足；下面几条只有端到端才能证明的接线，在 `src/` 里就地注释掉那一行，红了再还原，不另建副本，结果见 44-evidence/e2e-wires.md）：
//   w1 `Toolbar.svelte` 四个按钮的 `use:hoverClickSounds`        ⇒ T1 红；
//   w2 `ScreenBackButton.svelte` 的 `use:hoverClickSounds`        ⇒ T2 红；
//   w3 `ConfirmDialog.svelte` 确定 / 取消两颗按钮的 `use:hoverClickSounds` ⇒ D1 红；
//   w4 `ConfirmDialog.svelte` 弹出 / 收起音的 `$effect`            ⇒ D1 红；
//   w5 `MainMenu.svelte` 的 `handleActivatePlay` / `handleActivateSettings` 里的 `uiSounds.play` ⇒ M1 红；
//   w6 `MainMenuButton.svelte` 的 `startHover` 里的 `uiSounds.play`  ⇒ M1 红；
//   w7 `MenuCursor.svelte` 的 `mousedown` / `mouseup` 监听           ⇒ C1、C2 红；
//   w8 `menuCursorService.ts` 的 `playTap`                           ⇒ C1、C2 红；
//   w9 `uiSounds.ts` 的 `canPlay` 去掉 `effect > 0`（`uiSoundsAudible`） ⇒ V1 红；
//   w4b `ConfirmDialog.svelte` 收起音（`$effect` 的清理函数）          ⇒ D1 红（`:170`）；
//   w10 `ConfirmDialog.svelte` 危险钮的 `use:hoverClickSounds`        ⇒ D1 红（`:155`）；
//   w11 `MainMenu.svelte` `handleActivateLogo` 里的 logo 点击音        ⇒ M1 红（`:189`）；
//   w12 `MainMenu.svelte` `playStageChangeSounds`                      ⇒ M2 红（`:252`）；
//   w13 `MainMenu.svelte` `onMount` 里的重现 swoosh                    ⇒ M2 红（`:262`）。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, revealToolbar } from './helpers/navigation'
import { buildMenuTestOsu, buildMenuTestOsz, toneWav } from './helpers/menu05b'
import { byTag, clearUiSounds, playsOf, readUiSounds, uiSoundsAfterSettle, waitForUiSounds, type UiSoundEvent } from './helpers/uiSounds44'
import { deleteSetViaMenu } from './helpers/panelMenu293'

test.setTimeout(120_000)

const SFX_STEREO_STRENGTH = 0.6

async function gotoMainMenu(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10_000 })
  await revealToolbar(page) // 118 A-03：冷启动落在 Initial，工具栏照官方收着（ButtonSystem.cs:462-475）；Ctrl+T 叫出来（Toolbar.cs:44-45 收着也接收按键）
}

async function centre(page: Page, testid: string): Promise<{ x: number; y: number }> {
  const box = await page.getByTestId(testid).boundingBox()
  expect(box, `${testid} 没有 bounding box`).not.toBeNull()
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 }
}

/** 把指针放到离工具栏很远的空白处，让随后移上来的 pointerenter 是真的「进入」。 */
async function parkPointer(page: Page): Promise<void> {
  await page.mouse.move(20, 400)
}

const hoverOf = (events: readonly UiSoundEvent[], tag: string): UiSoundEvent[] => playsOf(byTag(events, tag)).filter((e) => e.sample.startsWith('hover:'))
const selectOf = (events: readonly UiSoundEvent[], tag: string): UiSoundEvent[] => playsOf(byTag(events, tag)).filter((e) => e.sample.startsWith('select:') || e.sample === 'selectDisabled')

// ───────────────────────────────────────────────────────────────────────────────────────────
// T1 工具栏（H 表工具栏行：官方 ToolbarButton 悬停加点击，样本集 default）
// ───────────────────────────────────────────────────────────────────────────────────────────
test('T1 工具栏按钮：悬停播悬停音（音高 ±2%）、左键点击播点击音（音高 ±1%）；全局悬停节流内不连响；按着鼠标键进入不响悬停音', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  await expect(page.getByTestId('toolbar-settings')).toBeVisible()

  // ① 悬停
  await parkPointer(page)
  await clearUiSounds(page)
  const settings = await centre(page, 'toolbar-settings')
  await page.mouse.move(settings.x, settings.y)
  const hovers = await waitForUiSounds(page, (e) => e.tag === 'toolbar-settings' && e.sample === 'hover:default')
  expect(hovers).toHaveLength(1)
  expect(hovers[0]!.pitch).toBeGreaterThanOrEqual(0.98)
  expect(hovers[0]!.pitch).toBeLessThan(1.02)
  expect(hovers[0]!.volume).toBe(1)
  expect(hovers[0]!.pan).toBe(0)
  expect(await uiSoundsAfterSettle(page, (e) => e.tag === 'toolbar-settings' && e.sample.startsWith('select:'))).toEqual([])

  // ② 左键点击：打开设置抽屉
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  const clicks = await waitForUiSounds(page, (e) => e.tag === 'toolbar-settings' && e.sample === 'select:default')
  expect(clicks).toHaveLength(1)
  expect(clicks[0]!.pitch).toBeGreaterThanOrEqual(0.99)
  expect(clicks[0]!.pitch).toBeLessThan(1.01)
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()

  // ③ 悬停音之间永远隔着 ≥ 20 ms（全局一个时间戳，任意两个控件互相计入）：快速扫过四个按钮
  await parkPointer(page)
  await page.waitForTimeout(100)
  await clearUiSounds(page)
  for (const id of ['toolbar-settings', 'toolbar-notifications', 'toolbar-jukebox-toggle', 'toolbar-home']) {
    const c = await centre(page, id)
    await page.mouse.move(c.x, c.y)
  }
  await page.waitForTimeout(150)
  const sweep = playsOf((await readUiSounds(page)).events).filter((e) => e.sample === 'hover:default')
  expect(sweep.length).toBeGreaterThanOrEqual(1)
  for (let i = 1; i < sweep.length; i++) expect(sweep[i]!.atMs - sweep[i - 1]!.atMs, `第 ${i} 与 ${i - 1} 条悬停音的间隔`).toBeGreaterThanOrEqual(20)

  // ④ 按着鼠标键进入控件（拖动、滚动）不响悬停音
  await parkPointer(page)
  await page.waitForTimeout(100)
  await clearUiSounds(page)
  await page.mouse.down()
  const home = await centre(page, 'toolbar-home')
  await page.mouse.move(home.x, home.y)
  expect(await uiSoundsAfterSettle(page, (e) => e.sample.startsWith('hover:'))).toEqual([])
  await page.mouse.up()

  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// T2 返回键（H 表返回键行：官方 ScreenBackButton : ShearedButton，悬停加点击）
// ───────────────────────────────────────────────────────────────────────────────────────────
test('T2 返回键：悬停播悬停音、点击播点击音，点击后回到主菜单', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await parkPointer(page)
  await clearUiSounds(page)
  const back = await centre(page, 'footer-back')
  await page.mouse.move(back.x, back.y)
  const hovers = await waitForUiSounds(page, (e) => e.tag === 'screen-back:footer-back' && e.sample === 'hover:default')
  expect(hovers).toHaveLength(1)
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  const clicks = await waitForUiSounds(page, (e) => e.tag === 'screen-back:footer-back' && e.sample === 'select:default')
  expect(clicks).toHaveLength(1)
  expect(clicks[0]!.pitch).toBeGreaterThanOrEqual(0.99)
  expect(clicks[0]!.pitch).toBeLessThan(1.01)
  await expect(page.getByTestId('main-menu')).toBeVisible()
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// D1 确认对话框（H 表对话框按钮行；官方 DialogOverlay 弹出 / 收起样本）
// ───────────────────────────────────────────────────────────────────────────────────────────
test('D1 确认对话框：弹出播一声、收起播一声；取消钮悬停加点击用 dialogCancel 样本集；危险钮用 button 样本集', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  const osu = buildMenuTestOsu({ setId: 844001, version: 'Sounds44a', previewTimeMs: 500, lastObjectTimeMs: 2000 })
  await page.getByTestId('osz-file-input').setInputFiles({ name: 'sounds44a.osz', mimeType: 'application/octet-stream', buffer: buildMenuTestOsz({ 'fixture.osu': osu }, toneWav(3)) })
  await expect(page.getByTestId('beatmap-row')).toHaveCount(1)

  await clearUiSounds(page)
  await deleteSetViaMenu(page, page.getByTestId('beatmap-set'))
  const pops = await waitForUiSounds(page, (e) => e.tag === 'confirm-dialog-pop-in')
  expect(pops).toHaveLength(1)
  expect(pops[0]!.sample).toBe('dialogPopIn')
  expect(playsOf((await readUiSounds(page)).events, 'dialogPopOut')).toHaveLength(0)

  // 危险钮：悬停（button 样本集），短点击（不按住）播点击音，不确认
  await parkPointer(page)
  await page.waitForTimeout(100)
  await clearUiSounds(page)
  const danger = await centre(page, 'confirm-dialog-confirm')
  await page.mouse.move(danger.x, danger.y)
  const dangerHover = await waitForUiSounds(page, (e) => e.tag === 'confirm-danger' && e.sample === 'hover:button')
  expect(dangerHover).toHaveLength(1)

  // 取消钮：悬停与点击
  await page.waitForTimeout(40)
  await clearUiSounds(page)
  const cancel = await centre(page, 'confirm-dialog-cancel')
  await page.mouse.move(cancel.x, cancel.y)
  const cancelHover = await waitForUiSounds(page, (e) => e.tag === 'confirm-cancel' && e.sample === 'hover:dialogCancel')
  expect(cancelHover).toHaveLength(1)
  await page.mouse.down()
  await page.mouse.up()
  const cancelClick = await waitForUiSounds(page, (e) => e.tag === 'confirm-cancel' && e.sample === 'select:dialogCancel')
  expect(cancelClick).toHaveLength(1)
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  const outs = await waitForUiSounds(page, (e) => e.tag === 'confirm-dialog-pop-out')
  expect(outs).toHaveLength(1)
  expect(outs[0]!.sample).toBe('dialogPopOut')
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// M1 主菜单按钮（E6：不经通用悬停与点击音，自己的样本，没有音高随机、没有节流）
// ───────────────────────────────────────────────────────────────────────────────────────────
test('M1 主菜单按钮：展开后悬停播自己的悬停样本，触发播自己的触发样本；整个过程没有通用的 hover: / select: 触发', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  await parkPointer(page)
  await clearUiSounds(page)

  // 展开前悬停按钮（收起态，宽度为 0）不响
  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  // logo 点击音：Initial → TopLevel 响一次
  const logoClicks = await waitForUiSounds(page, (e) => e.tag === 'menu-logo')
  expect(logoClicks).toHaveLength(1)
  expect(logoClicks[0]!.sample).toBe('menuLogoSelect')

  // 展开动画走完（宽度 ≥ 128 才算悬停）
  await expect.poll(async () => (await page.getByTestId('menu-button-play').boundingBox())?.width ?? 0, { timeout: 5000 }).toBeGreaterThan(150)
  // 展开后「开始游玩」落在点击 logo 时指针停的地方（05b 的记录），按钮会因为落在指针下而自己悬停一次：先把指针移开，让后面的进入是真的进入。
  await parkPointer(page)
  await page.waitForTimeout(150)
  await clearUiSounds(page)
  const play = await centre(page, 'menu-button-play')
  await page.mouse.move(play.x, play.y)
  const hovers = await waitForUiSounds(page, (e) => e.tag === 'menu-button-hover:play')
  expect(hovers).toHaveLength(1)
  expect(hovers[0]!.sample).toBe('menuButtonHover')
  expect(hovers[0]!.pitch).toBe(1) // 官方这里没有音高随机

  // 设置按钮：触发播通用按钮点击样本（官方 sampleName 为空串），不经 HoverClickSounds
  await page.mouse.move(20, 400)
  await clearUiSounds(page)
  const settings = await centre(page, 'menu-button-settings')
  await page.mouse.move(settings.x, settings.y)
  await waitForUiSounds(page, (e) => e.tag === 'menu-button-hover:settings')
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  const settingsTrigger = await waitForUiSounds(page, (e) => e.tag === 'menu-button-settings')
  expect(settingsTrigger).toHaveLength(1)
  expect(settingsTrigger[0]!.sample).toBe('select:button')
  expect(settingsTrigger[0]!.pitch).toBe(1)
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-close').click()

  // 开始游玩：专属触发样本，只响一次
  await page.mouse.move(20, 400)
  await page.waitForTimeout(100)
  const playAgain = await centre(page, 'menu-button-play')
  await page.mouse.move(playAgain.x, playAgain.y)
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  const playTrigger = await waitForUiSounds(page, (e) => e.tag === 'menu-button-play')
  expect(playTrigger).toHaveLength(1)
  expect(playTrigger[0]!.sample).toBe('menuButtonPlay')
  await expect(page.getByTestId('song-select')).toBeVisible()

  // 主菜单按钮不经通用悬停与点击音：这三个标签里没有通用样本
  const all = (await readUiSounds(page)).events
  expect(all.filter((e) => e.tag.startsWith('menu-button') && (e.sample.startsWith('hover:') || e.sample.startsWith('select:') && e.sample !== 'select:button'))).toEqual([])
  expect(errors).toEqual([])
})

test('M2 主菜单收起与重现：Esc 收起响 swoosh 加「回到 logo」；从别的屏回来响重现 swoosh（第一次进入不响）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  // 第一次进入主菜单（Intro 之后）不响重现音
  expect(playsOf((await readUiSounds(page)).events, 'menuReappearSwoosh')).toHaveLength(0)

  await page.getByTestId('menu-logo').click()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  await clearUiSounds(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
  const stage = await waitForUiSounds(page, (e) => e.tag === 'menu-stage', 2)
  expect(stage.map((e) => e.sample)).toEqual(['menuLogoSwoosh', 'menuBackToLogo'])

  // 去选歌页再回来：回来的那一次响重现 swoosh
  await page.getByTestId('menu-logo').click()
  await page.getByTestId('menu-button-play').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await clearUiSounds(page)
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  const reappear = await waitForUiSounds(page, (e) => e.tag === 'menu-reappear')
  expect(reappear).toHaveLength(1)
  expect(reappear[0]!.sample).toBe('menuReappearSwoosh')
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// C1 / C2 菜单光标的按下与松开点击音（E12）
// ───────────────────────────────────────────────────────────────────────────────────────────
async function showMenuCursorAt(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.move(x, y)
  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __owMenuCursor?: () => { alpha: number } }).__owMenuCursor?.().alpha ?? 0), { timeout: 8000 })
    .toBeGreaterThan(0.999)
}

test('C1 菜单光标：按下播一声（音量 1、音高 [0.99, 1.01)），松开播一声（音量 0.8、音高 [0.79, 0.81)），声像随光标横向位置 ±0.6', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  const vw = page.viewportSize()!.width

  for (const x of [Math.round(vw * 0.1), Math.round(vw * 0.5), Math.round(vw * 0.9)]) {
    await showMenuCursorAt(page, x, 420)
    await clearUiSounds(page)
    await page.mouse.down()
    const down = await waitForUiSounds(page, (e) => e.tag === 'cursor-tap')
    expect(down).toHaveLength(1)
    expect(down[0]!.sample).toBe('cursorTap')
    expect(down[0]!.volume).toBe(1)
    expect(down[0]!.pitch).toBeGreaterThanOrEqual(0.99)
    expect(down[0]!.pitch).toBeLessThan(1.01)
    const expectedPan = ((x / vw) * 2 - 1) * SFX_STEREO_STRENGTH
    expect(Math.abs(down[0]!.pan - expectedPan)).toBeLessThan(0.001)

    await page.mouse.up()
    const both = await waitForUiSounds(page, (e) => e.tag === 'cursor-tap', 2)
    expect(both).toHaveLength(2)
    expect(both[1]!.volume).toBe(0.8)
    expect(both[1]!.pitch).toBeGreaterThanOrEqual(0.79)
    expect(both[1]!.pitch).toBeLessThan(0.81)
  }
  expect(errors).toEqual([])
})

test('C2 菜单光标：不节流（连续两次点击各响）；两个键同时按着时，先松开一个不响，全松开才响一次', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  await showMenuCursorAt(page, 300, 420)

  // 连续两次点击：4 声（2 按下 + 2 松开），按下之间没有 20 ms 节流
  await clearUiSounds(page)
  await page.mouse.down()
  await page.mouse.up()
  await page.mouse.down()
  await page.mouse.up()
  const four = await waitForUiSounds(page, (e) => e.tag === 'cursor-tap', 4)
  expect(four.map((e) => e.volume)).toEqual([1, 0.8, 1, 0.8])

  // 左键 + 中键：两次按下各响；松开中键（左键仍按着）不响；松开左键（全松开）响一次
  await clearUiSounds(page)
  await page.mouse.down({ button: 'left' })
  await page.mouse.down({ button: 'middle' })
  await waitForUiSounds(page, (e) => e.tag === 'cursor-tap', 2)
  await clearUiSounds(page)
  await page.mouse.up({ button: 'middle' })
  expect(await uiSoundsAfterSettle(page, (e) => e.tag === 'cursor-tap')).toEqual([])
  await page.mouse.up({ button: 'left' })
  const last = await waitForUiSounds(page, (e) => e.tag === 'cursor-tap')
  expect(last).toHaveLength(1)
  expect(last[0]!.volume).toBe(0.8)
  expect(errors).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// V1 effect 音量为 0 无声
// ───────────────────────────────────────────────────────────────────────────────────────────
test('V1 音效音量为 0：界面音效的触发照记，但都不交给音频输出（audible 为假，startedCount 为 0）；调回之后恢复有声', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenu(page)
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  const slider = page.getByTestId('settings-volume-effect')

  // 先确认默认（0.6）下有声：点一下抽屉标题让上下文在手势里起来，再点工具栏按钮看 audible
  await slider.fill('0')
  await slider.dispatchEvent('input')
  await expect(page.getByTestId('settings-volume-effect-value')).toHaveText('0%')
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __owAudioBusVolumes: () => { effect: number } }).__owAudioBusVolumes().effect)).toBe(0)

  await parkPointer(page)
  await page.waitForTimeout(100)
  await clearUiSounds(page)
  const home = await centre(page, 'toolbar-home')
  await page.mouse.move(home.x, home.y)
  const muted = await waitForUiSounds(page, (e) => e.tag === 'toolbar-home' && e.sample === 'hover:default')
  expect(muted[0]!.audible).toBe(false)
  expect((await readUiSounds(page)).startedCount).toBe(0)

  // 调回 60%：同一个按钮再悬停，audible 为真（点击这一下已经给过手势，上下文在运行）
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await slider.fill('60')
  await slider.dispatchEvent('input')
  await expect(page.getByTestId('settings-volume-effect-value')).toHaveText('60%')
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()
  await parkPointer(page)
  await page.waitForTimeout(100)
  await clearUiSounds(page)
  await page.mouse.move(home.x, home.y)
  const audible = await waitForUiSounds(page, (e) => e.tag === 'toolbar-home' && e.sample === 'hover:default')
  expect(audible[0]!.audible).toBe(true)
  expect((await readUiSounds(page)).startedCount).toBe(1)
  expect(errors).toEqual([])
})
