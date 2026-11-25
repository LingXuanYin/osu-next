// 17e：应用级菜单光标端到端——全站隐藏系统指针、提供者切换、按下与拖动旋转、设置、空闲与键盘。
//
// 运行：node tools/local/e2e.mjs 17e 42142 --gpu tests/17e-menu-cursor.spec.ts
//
// 读数：钩子 `window.__owMenuCursor()`（`src/shell/MenuCursor.svelte`：这一帧真正写进节点的姿态，含这一帧的时钟读数 `timeMs`）、
// 游玩光标的钩子 `window.__owOsuCursorLayer()`（17c）、以及页面上元素的 computed `cursor`。
// 预测值只用官方常数与公式（`pinned-b11b274d`，出处写在各处），缓动公式逐字抄在本文件里，不 import 产品里的曲线函数。
//
// 拔线（先红后绿由单测接缝满足；下面几条只有端到端才能证明的接线，在 `src/` 里就地注释掉那一行，红了再还原，不另建副本）：
//   u0 `app.css` 的 `cursor: none !important` ⇒ S1、S2 红；
//   u1 `App.svelte` 的 `<MenuCursor />` ⇒ S1、P1、A1、R1、Z1、I1、K1 红；
//   u2 `Gameplay.svelte` 的 `cursorDisplay.registerProvider(…)` ⇒ P1、P2（游玩区上菜单光标不收起）红；
//   u3 `CatchPlayfieldRenderer.providesCursor` ⇒ P2 的 catch 一条红；
//   u4 `App.svelte` 的 `cursorDisplay.setShowCursor(…)` ⇒ S1 的启动屏一条红；
//   u5 `Gameplay.svelte` 的 `cursorDisplay.setHideOnNonMouseInput(true)` ⇒ K1 红。

import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect, revealToolbar } from './helpers/navigation'
import { mapOsz25e, startLive25e } from './helpers/input25e'
import { buildOsz17b } from './helpers/osu17b-fixtures'
import { mapOsz17c, moveMouseToOsu, readCursor, readMenuCursor, readSystemCursor, startPlay17c, type MenuCursorReading } from './helpers/osu17c-fixtures'

/** 设置写回的 100 ms 防抖之后再留余量（同 `tests/32d-settings-entries.spec.ts`）。 */
const PERSIST_WAIT_MS = 600

// ---- 官方缓动（DefaultEasingFunction.cs，本文件独立抄写） ----
const outQuint = (t: number): number => (t - 1) ** 5 + 1
const ELASTIC_CONST = (2 * Math.PI) / 0.3
const ELASTIC_CONST2 = 0.3 / 4
const ELASTIC_OFFSET_FULL = 2 ** -11
const outElastic = (t: number): number => 2 ** (-10 * t) * Math.sin((t - ELASTIC_CONST2) * ELASTIC_CONST) + 1 - ELASTIC_OFFSET_FULL * t

/** 菜单光标显示（alpha 到 1，PopIn 250 ms）。 */
async function expectMenuShown(page: Page, message: string): Promise<MenuCursorReading> {
  await expect.poll(async () => (await readMenuCursor(page)).alpha, { timeout: 8000, message }).toBeGreaterThan(0.999)
  return readMenuCursor(page)
}

/** 菜单光标收起（alpha 到 0，PopOut 250 ms）。 */
async function expectMenuHidden(page: Page, message: string): Promise<void> {
  await expect.poll(async () => (await readMenuCursor(page)).alpha, { timeout: 8000, message }).toBeLessThan(0.001)
}

/** 文档里每一个元素生效的 `cursor` 计算值，不是 `none` 的列出来（取前 10 个）。 */
async function elementsWithVisibleSystemPointer(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const bad: string[] = []
    for (const el of Array.from(document.querySelectorAll('*'))) {
      const cursor = getComputedStyle(el).cursor
      if (cursor !== 'none') bad.push(`${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''}=${cursor}`)
    }
    return bad.slice(0, 10)
  })
}

async function openSettings(page: Page): Promise<void> {
  await revealToolbar(page) // 118 A-03：主菜单 Initial 态工具栏收着（官方 `ButtonSystem.cs:462-475`），刷新后回到的就是 Initial；先叫出来再点（已在显示时什么也不做）
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  // 等抽屉滑完（600 ms OutQuint，`SettingsPanel.cs:175-209`；Web Animation 播完后回到展开态的基础样式 `transform: none`）。
  // `toBeVisible` 在滑入第一帧就成立，那时量出的 `dragAnchor` 比停稳后偏左 160–250 px，帧快时落到视口左缘之外（抽屉外）。
  // 123 起抽屉照官方「按下与抬起都在浮层外就关」（`OsuFocusedOverlayContainer.cs:78-89`），拖动不豁免（framework `MouseButtonEventManager.cs:123-128`
  // 不论拖没拖都先发 MouseUp，拖动只拦 Click）——在那个点上按下、拖动、抬起会把抽屉关掉。
  await expect(page.locator('.settings-overlay'), '设置抽屉滑入停稳').toHaveCSS('transform', 'none')
}

async function closeSettings(page: Page): Promise<void> {
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()
}

/** 设置抽屉顶部标题「设置」的中心（不用滚动就在视口里，点它什么也不会发生）：按下、拖动都在这里做。 */
async function dragAnchor(page: Page): Promise<{ x: number; y: number }> {
  const box = (await page.getByTestId('settings-body').locator('header h1').boundingBox())!
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  // 前提：这一点上命中的就是这个标题（在抽屉里）。不在抽屉里，按下-抬起会按「点外面」把抽屉关掉，后面的设置操作全落空。
  const onTitle = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-testid="settings-body"] header h1') != null, at)
  expect(onTitle, `锚点 (${at.x.toFixed(1)}, ${at.y.toFixed(1)}) 命中设置标题`).toBe(true)
  return at
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// S1 全站隐藏：启动屏没有光标；主菜单、选歌、设置上每个元素的 computed cursor 都是 none，菜单光标跟着鼠标
// ───────────────────────────────────────────────────────────────────────────────────────────
test('S1 启动屏不显示光标；主菜单、选歌页、设置抽屉上系统指针不可见（含 pointer / not-allowed / text 的元素），菜单光标跟随鼠标', async ({ page }) => {
  const errors = collectPageErrors(page)
  await page.goto('/')
  // 启动屏（官方 `StartupScreen.CursorVisible => false`，`StartupScreen.cs:17`）：动了鼠标也不显示菜单光标。
  await expect(page.getByTestId('intro-screen')).toBeVisible()
  await page.mouse.move(300, 300)
  await page.mouse.move(320, 310)
  await page.waitForTimeout(600)
  expect((await readMenuCursor(page)).alpha, '启动屏上菜单光标不显示').toBeLessThan(0.001)

  // 主菜单：光标出现，位置在鼠标上。
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 10000 })
  await page.mouse.move(400, 260)
  await page.mouse.move(420, 280)
  const onMenu = await expectMenuShown(page, '主菜单上菜单光标显示')
  expect(onMenu.x).toBeCloseTo(420, 3)
  expect(onMenu.y).toBeCloseTo(280, 3)
  expect(await elementsWithVisibleSystemPointer(page), '主菜单：所有元素的 computed cursor 都是 none').toEqual([])

  // 悬停在原本写了 `cursor: pointer` 的元素上（主菜单 logo）：照样是 none。
  const logo = (await page.getByTestId('menu-logo').boundingBox())!
  await page.mouse.move(logo.x + logo.width / 2, logo.y + logo.height / 2)
  expect(await page.getByTestId('menu-logo').evaluate((el) => getComputedStyle(el).cursor), '悬停在 logo 上').toBe('none')
  expect((await expectMenuShown(page, '悬停在 logo 上菜单光标仍显示')).x).toBeCloseTo(logo.x + logo.width / 2, 1)

  // 选歌页。
  await page.getByTestId('menu-logo').click()
  await page.getByTestId('menu-button-play').click()
  await expect(page.getByTestId('song-select')).toBeVisible()
  await page.mouse.move(600, 400)
  await page.mouse.move(610, 410)
  const onSelect = await expectMenuShown(page, '选歌页上菜单光标显示')
  expect(onSelect.x).toBeCloseTo(610, 3)
  expect(await elementsWithVisibleSystemPointer(page), '选歌页：所有元素的 computed cursor 都是 none').toEqual([])

  // 设置抽屉：按钮、滑块（含滑块把手的伪元素）、文本框、复选框。
  await openSettings(page)
  await page.mouse.move(100, 300)
  await page.mouse.move(110, 310)
  await expectMenuShown(page, '设置抽屉上菜单光标显示')
  expect(await elementsWithVisibleSystemPointer(page), '设置抽屉：所有元素的 computed cursor 都是 none').toEqual([])
  const pseudo = await page.getByTestId('settings-menu-cursor-size').evaluate((el) => ({
    thumb: getComputedStyle(el, '::-webkit-slider-thumb').cursor,
    track: getComputedStyle(el, '::-webkit-slider-runnable-track').cursor,
  }))
  expect(pseudo, '滑块的把手与轨道').toEqual({ thumb: 'none', track: 'none' })
  expect(await page.getByTestId('settings-search').evaluate((el) => getComputedStyle(el).cursor), '文本框（原来是 text）').toBe('none')
  await closeSettings(page)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// S2 结算页
// ───────────────────────────────────────────────────────────────────────────────────────────
test('S2 结算页上系统指针不可见，菜单光标显示', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  // 一个物件、不打：漏判之后进结算页（HP 0 不会失败）。
  await startLive25e(page, { osz: mapOsz25e({ mode: 0, setId: 917301, objects: ['256,192,1000,1,0,0:0:0:0:'], audioMs: 4000 }) })
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 40_000 })
  await page.mouse.move(500, 300)
  await page.mouse.move(520, 320)
  const onResults = await expectMenuShown(page, '结算页上菜单光标显示')
  expect(onResults.x).toBeCloseTo(520, 3)
  expect(onResults.y).toBeCloseTo(320, 3)
  expect(await elementsWithVisibleSystemPointer(page), '结算页：所有元素的 computed cursor 都是 none').toEqual([])
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// P1 osu! 游玩区的提供者切换：游玩光标 ⇄ 菜单光标（暂停、恢复确认门、跳过按钮、指针不在舞台上）
// ───────────────────────────────────────────────────────────────────────────────────────────
test('P1 osu! 游玩：悬停游玩区时游玩光标显示、菜单光标收起；暂停菜单盖住时反过来；恢复确认门里仍是游玩光标；恢复后再切回', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  const play = await startPlay17c(page, mapOsz17c(5, 917302, '17e P1'), '17e-p1')

  await moveMouseToOsu(page, play, 256, 192)
  await expect.poll(async () => (await readCursor(page)).cursor.alpha, { timeout: 5000, message: '游玩光标显示' }).toBeGreaterThan(0.999)
  await expectMenuHidden(page, '游玩区上菜单光标收起')
  expect(await readSystemCursor(page), '游玩中系统箭头不可见').toEqual({ stage: 'none', canvas: 'none' })

  // 暂停：叠层盖住游玩区。键盘输入（Esc）之后游玩屏幕里菜单光标要等鼠标一动才出现（`Player.HideMenuCursorOnNonMouseInput`）。
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await expect.poll(async () => (await readCursor(page)).cursor.alpha, { timeout: 5000, message: '暂停后游玩光标收起' }).toBeLessThan(0.06)
  await expectMenuHidden(page, 'Esc 之后、鼠标还没动：游玩屏幕里菜单光标不显示')
  await page.mouse.move(640, 360)
  await expectMenuShown(page, '暂停菜单盖住时、鼠标一动：菜单光标显示')

  // 恢复确认门（osu! 是点橙色光标）：门盖住游玩区，但门是光标提供者——门里显示游玩光标、菜单光标收起（官方 `OsuResumeOverlay.cs:27`、`:78`、`:81-82`；128 改，原先这里断言门里是菜单光标）。
  await page.getByTestId('pause-resume').click()
  await expect(page.getByTestId('resume-gate')).toBeVisible()
  await expect.poll(async () => (await readCursor(page)).cursor.alpha, { timeout: 5000, message: '恢复确认门里游玩光标显示' }).toBeGreaterThan(0.999)
  await expectMenuHidden(page, '恢复确认门里菜单光标收起')

  // 点橙色光标放行：之后指针悬停在游玩区上，游玩光标回来、菜单光标收起。
  await page.getByTestId('resume-cursor').click()
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 5000 })
  await page.mouse.move(500, 300)
  await page.mouse.move(510, 310)
  await expect.poll(async () => (await readCursor(page)).cursor.alpha, { timeout: 5000, message: '恢复后游玩光标回来' }).toBeGreaterThan(0.999)
  await expectMenuHidden(page, '恢复后菜单光标收起')

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

test('P1b osu! 游玩：前奏跳过按钮盖在游玩区上时菜单光标显示，移开后游玩光标回来', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  // 第一个物件在 12 s：开局后跳过按钮在场（`skipIntroTarget.ts`）。
  const text = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:17e P1b
TitleUnicode:17e P1b
Artist:17e
ArtistUnicode:17e
Creator:17e
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:917303

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
256,192,12000,5,0,0:0:0:0:
120,260,30000,1,0,0:0:0:0:
`
  await startPlay17c(page, buildOsz17b(text, '17e-p1b.osu', 40000), '17e-p1b')
  await expect(page.getByTestId('skip-overlay')).toHaveAttribute('data-button-state', 'visible', { timeout: 10_000 })
  const band = (await page.getByTestId('skip-band').boundingBox())!

  await page.mouse.move(band.x + band.width / 2, band.y + band.height / 2)
  await page.mouse.move(band.x + band.width / 2 + 2, band.y + band.height / 2 + 2)
  await expectMenuShown(page, '跳过按钮盖在游玩区上：菜单光标显示')
  expect((await readCursor(page)).cursor.alpha, '此时游玩光标收起').toBeLessThan(0.06)

  await page.mouse.move(200, 200)
  await page.mouse.move(210, 210)
  await expect.poll(async () => (await readCursor(page)).cursor.alpha, { timeout: 5000, message: '移开后游玩光标回来' }).toBeGreaterThan(0.999)
  await expectMenuHidden(page, '移开后菜单光标收起')

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// P2 其余三个模式：taiko、mania 的游玩区上显示菜单光标；catch 在玩法区宽度内什么光标也不显示（两侧黑边上显示菜单光标）
// ───────────────────────────────────────────────────────────────────────────────────────────
for (const [name, mode, setId, object] of [
  ['taiko', 1, 917304, '256,192,30000,1,0,0:0:0:0:'],
  ['mania', 3, 917305, '64,192,30000,1,0,0:0:0:0:'],
] as const) {
  test(`P2 ${name} 的游玩区上显示菜单光标（没有游玩光标，官方 Playfield.Cursor 为空）`, async ({ page }) => {
    test.setTimeout(90_000)
    const errors = collectPageErrors(page)
    await startLive25e(page, { osz: mapOsz25e({ mode, setId, objects: [object], audioMs: 40000 }) })
    await page.mouse.move(640, 360)
    await page.mouse.move(650, 370)
    const r = await expectMenuShown(page, `${name} 的游玩区上菜单光标显示`)
    expect(r.x).toBeCloseTo(650, 3)
    expect(r.y).toBeCloseTo(370, 3)
    expect((await readSystemCursor(page)).stage, `${name} 游玩区的系统箭头`).toBe('none')
    expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

test('P2b catch：玩法区宽度内（含任意高度）什么光标也不显示，菜单光标也收起；两侧黑边上菜单光标显示', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await startLive25e(page, { osz: mapOsz25e({ mode: 2, setId: 917306, objects: ['256,100,30000,1,0,0:0:0:0:'], audioMs: 40000 }) })
  const viewport = page.viewportSize()!
  // 手算（`CatchPlayfieldAdjustmentContainer.cs:15-21`：游戏区 1024 × 768、玩法区占 0.8；`CatchPlayfield.cs:37-39`：悬停区是玩法区的宽度 512 osu px）：
  //   gameScale = min(W / 1024, H / 768)；游戏区左边 = (W − 1024 × gameScale) / 2；玩法区左边 = 游戏区左边 + 0.1 × 1024 × gameScale；宽 = 0.8 × 1024 × gameScale。
  const gameScale = Math.min(viewport.width / 1024, viewport.height / 768)
  const left = (viewport.width - 1024 * gameScale) / 2 + 0.1 * 1024 * gameScale
  const width = 0.8 * 1024 * gameScale
  expect(left, '前提：视口比 4:3 宽，玩法区两侧有黑边').toBeGreaterThan(40)

  await page.mouse.move(left / 2, 300) // 左侧黑边
  await page.mouse.move(left / 2 + 2, 302)
  await expectMenuShown(page, '玩法区左侧的黑边上菜单光标显示')

  for (const y of [40, 360, viewport.height - 40]) {
    await page.mouse.move(left + width / 2, y)
    await page.mouse.move(left + width / 2 + 2, y + 2)
    await expectMenuHidden(page, `玩法区内（y = ${y}）菜单光标收起，也没有别的光标`)
  }

  await page.mouse.move(left + width + (viewport.width - left - width) / 2, 300) // 右侧黑边
  await page.mouse.move(left + width + (viewport.width - left - width) / 2 + 2, 302)
  await expectMenuShown(page, '玩法区右侧的黑边上菜单光标显示')

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// A1 按下与松开的动画：缩放、叠层的数值（800 ms OutQuint 按下；500 ms OutQuint / OutElastic 松开）
// ───────────────────────────────────────────────────────────────────────────────────────────
test('A1 按下：缩放 1 → 0.90、叠层 0 → 1（800 ms OutQuint）；松开：叠层 1 → 0（500 ms OutQuint）、缩放 0.90 → 1（500 ms OutElastic）', async ({ page }) => {
  test.setTimeout(60_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)
  const at = await dragAnchor(page)
  await page.mouse.move(at.x - 10, at.y)
  await page.mouse.move(at.x, at.y)
  await expect.poll(async () => {
    const r = await readMenuCursor(page)
    return r.alpha > 0.999 && r.scale > 0.999 ? 1 : 0
  }, { timeout: 8000, message: '光标淡入走完' }).toBe(1)

  await page.evaluate(() => {
    const w = window as unknown as { __t17e: { down: number; up: number; samples: unknown[]; stop: boolean } }
    w.__t17e = { down: -1, up: -1, samples: [], stop: false }
    window.addEventListener('pointerdown', () => (w.__t17e.down = performance.now()), true)
    window.addEventListener('pointerup', () => (w.__t17e.up = performance.now()), true)
    const tick = (): void => {
      if (w.__t17e.stop) return
      const read = (window as unknown as { __owMenuCursor?: () => unknown }).__owMenuCursor
      if (read) w.__t17e.samples.push(read())
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await page.mouse.down()
  await page.waitForTimeout(1100)
  await page.mouse.up()
  await page.waitForTimeout(800)
  const { down, up, samples } = await page.evaluate(() => {
    const w = window as unknown as { __t17e: { down: number; up: number; samples: unknown[]; stop: boolean } }
    w.__t17e.stop = true
    return { down: w.__t17e.down, up: w.__t17e.up, samples: w.__t17e.samples as MenuCursorReading[] }
  })
  expect(down, '捕获到按下').toBeGreaterThan(0)
  expect(up, '捕获到松开').toBeGreaterThan(down)

  // 容差：数值 0.02（预测用的是我方页内监听的时刻，与产品监听的时刻相差在微秒级；采样时刻用这一帧的时钟读数，不含 rAF 与读数之间的间隔）。
  const pressing = samples.filter((s) => s.timeMs >= down && s.timeMs < Math.min(up, down + 800))
  expect(pressing.length, '按下期间采到足够多的帧').toBeGreaterThan(6)
  for (const s of pressing) {
    const e = outQuint((s.timeMs - down) / 800)
    expect(Math.abs(s.scale - (1 - 0.1 * e)), `按下 ${(s.timeMs - down).toFixed(0)} ms 的缩放`).toBeLessThan(0.02)
    expect(Math.abs(s.additiveAlpha - e), `按下 ${(s.timeMs - down).toFixed(0)} ms 的叠层 alpha`).toBeLessThan(0.02)
  }
  const held = samples.filter((s) => s.timeMs >= down + 850 && s.timeMs < up)
  expect(held.length).toBeGreaterThan(3)
  for (const s of held) {
    expect(s.scale, '按住：0.90').toBeCloseTo(0.9, 5)
    expect(s.additiveAlpha, '按住：叠层 1').toBeCloseTo(1, 5)
  }
  const releasing = samples.filter((s) => s.timeMs >= up && s.timeMs < up + 500)
  expect(releasing.length, '松开期间采到足够多的帧').toBeGreaterThan(6)
  for (const s of releasing) {
    const t = (s.timeMs - up) / 500
    expect(Math.abs(s.additiveAlpha - (1 - outQuint(t))), `松开 ${(s.timeMs - up).toFixed(0)} ms 的叠层 alpha`).toBeLessThan(0.02)
    expect(Math.abs(s.scale - (0.9 + 0.1 * outElastic(t))), `松开 ${(s.timeMs - up).toFixed(0)} ms 的缩放`).toBeLessThan(0.02)
  }
  expect(Math.max(...releasing.map((s) => s.scale)), '回弹越过 1（OutElastic）').toBeGreaterThan(1.001)
  const after = samples[samples.length - 1]!
  expect(after.scale, '松开 500 ms 之后回到 1').toBeCloseTo(1, 5)
  expect(after.additiveAlpha, '叠层消失').toBeCloseTo(0, 5)

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// R1 旋转：开着时按下拖动超过 80 转向拖动方向、松开回 0；关着不转；两个设置刷新后还在
// ───────────────────────────────────────────────────────────────────────────────────────────
test('R1 拖动旋转：右拖到 120 转到 −65.7°，下拖到 120 转到 24.3°，松开回 0（距离不到 80 不转）；关掉之后不转；设置刷新后保持', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)
  const at = await dragAnchor(page)
  await page.mouse.move(at.x, at.y)
  await expectMenuShown(page, '光标显示')

  // 右拖：不到 80 不转；到 120 时 offset = (120, 0)，atan2(−120, 0) = −90°，加 24.3° = −65.7°（`MenuCursorContainer.cs:160`）。
  await page.mouse.down()
  await page.mouse.move(at.x + 50, at.y, { steps: 5 })
  await page.waitForTimeout(400)
  expect((await readMenuCursor(page)).rotation, '拖动 50（不到 80）：不转').toBeCloseTo(0, 5)
  await page.mouse.move(at.x + 120, at.y, { steps: 8 })
  await expect.poll(async () => (await readMenuCursor(page)).rotation, { timeout: 3000, message: '转向拖动方向' }).toBeCloseTo(-65.7, 1)
  await page.mouse.up()
  await expect.poll(async () => Math.abs((await readMenuCursor(page)).rotation), { timeout: 3000, message: '松开后回到 0' }).toBeLessThan(0.01)

  // 下拖：offset = (0, 120)，atan2(−0, 120) = 0°，加 24.3° = 24.3°。
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x, at.y + 120, { steps: 8 })
  await expect.poll(async () => (await readMenuCursor(page)).rotation, { timeout: 3000, message: '下拖转到 24.3°' }).toBeCloseTo(24.3, 1)
  await page.mouse.up()
  await expect.poll(async () => Math.abs((await readMenuCursor(page)).rotation), { timeout: 3000, message: '松开后回到 0' }).toBeLessThan(0.01)

  // 关掉旋转（设置页真实控件）：同样的拖动不转。
  await page.getByTestId('settings-cursor-rotation-toggle').uncheck()
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x + 120, at.y, { steps: 8 })
  await page.waitForTimeout(600)
  expect((await readMenuCursor(page)).rotation, '旋转关着：不转').toBeCloseTo(0, 5)
  await page.mouse.up()

  // 刷新之后设置还在（关着）。
  await page.reload()
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
  await openSettings(page)
  await expect(page.getByTestId('settings-cursor-rotation-toggle'), '刷新后旋转开关仍是关').not.toBeChecked()
  await page.getByTestId('settings-cursor-rotation-toggle').check()

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// Z1 大小：0.5 / 1 / 2 三档成比例；值标签；刷新后保持；设置搜索
// ───────────────────────────────────────────────────────────────────────────────────────────
test('Z1 菜单光标大小：0.5、1、2 三档显示大小成比例（基准 × 设置值）；标签取两位小数内最短；刷新后保持；设置搜索检索得到两行', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await openSettings(page)
  const at = await dragAnchor(page)
  await page.mouse.move(at.x, at.y)
  await expectMenuShown(page, '光标显示')

  const slider = page.getByTestId('settings-menu-cursor-size')
  expect(await slider.getAttribute('min')).toBe('0.5')
  expect(await slider.getAttribute('max')).toBe('2')
  expect(await slider.getAttribute('step')).toBe('0.01')
  await expect(page.getByTestId('settings-menu-cursor-size-value'), '默认 1.0').toHaveText('1x')

  const sizes: Record<string, number> = {}
  for (const [value, label] of [
    ['0.5', '0.5x'],
    ['1', '1x'],
    ['2', '2x'],
    ['1.23', '1.23x'],
  ] as const) {
    await slider.fill(value)
    await expect(page.getByTestId('settings-menu-cursor-size-value')).toHaveText(label)
    // 光标走完淡入、静止（缩放 1、旋转 0）之后，盒子在屏上的宽度 = 基准边长 × 设置值。
    await expect
      .poll(async () => {
        const w = await page.getByTestId('menu-cursor-body').evaluate((el) => el.getBoundingClientRect().width)
        const r = await readMenuCursor(page)
        return r.scale > 0.999 && r.rotation === 0 ? Math.round(w * 100) / 100 : -1
      }, { timeout: 5000, message: `设置 ${value}：盒子宽度` })
      .toBeGreaterThan(0)
    sizes[value] = (await page.getByTestId('menu-cursor-body').evaluate((el) => el.getBoundingClientRect().width))
  }
  expect(sizes['1']! / sizes['0.5']!, '1 对 0.5').toBeCloseTo(2, 2)
  expect(sizes['2']! / sizes['1']!, '2 对 1').toBeCloseTo(2, 2)
  expect(sizes['1.23']! / sizes['1']!, '1.23 对 1').toBeCloseTo(1.23, 2)

  // 搜索：官方关键词「spin」、英文 Caption、中文名。
  await page.getByTestId('settings-search').fill('spin')
  await expect(page.getByTestId('settings-cursor-rotation-toggle')).toBeVisible()
  await expect(page.getByTestId('settings-menu-cursor-size')).toBeHidden()
  await page.getByTestId('settings-search').fill('菜单光标')
  await expect(page.getByTestId('settings-menu-cursor-size')).toBeVisible()
  await expect(page.getByTestId('settings-cursor-rotation-toggle')).toBeHidden()
  await page.getByTestId('settings-search').fill('')

  // 刷新后保持：把大小设成 2。设置写回有 100 ms 防抖，页面隐藏时的写出不保证提交（见 `src/settings/store.ts` `bindPersistence` 头注释），刷新前须等落盘。
  await slider.fill('2')
  await page.waitForTimeout(PERSIST_WAIT_MS)
  await page.reload()
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 15_000 })
  await page.mouse.move(300, 300)
  await page.mouse.move(310, 310)
  await expect.poll(async () => (await readMenuCursor(page)).sizePx, { timeout: 5000, message: '刷新后光标盒子边长' }).toBeCloseTo(sizes['2']!, 1)
  await openSettings(page)
  await expect(page.getByTestId('settings-menu-cursor-size'), '刷新后滑块仍在 2').toHaveValue('2')
  await page.getByTestId('settings-menu-cursor-size').fill('1')

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// I1 空闲：窗口聚焦、6 s 没有输入 ⇒ 淡出；鼠标一动再淡入；文本框占着焦点时不空闲
// ───────────────────────────────────────────────────────────────────────────────────────────
test('I1 空闲：最后一次输入之后超过 6 s 菜单光标淡出，鼠标一动再淡入；有文本框占着输入焦点时不进入空闲', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await gotoSongSelect(page)
  await page.evaluate(() => {
    const w = window as unknown as { __t17eMove: number }
    window.addEventListener('pointermove', () => (w.__t17eMove = performance.now()), true)
  })
  await page.mouse.move(700, 400)
  await page.mouse.move(710, 410)
  await expectMenuShown(page, '先显示')
  const lastMove = await page.evaluate(() => (window as unknown as { __t17eMove: number }).__t17eMove)

  // 第一次比 1 小的读数出现的时刻（这一帧的时钟读数）与最后一次输入相差 6000 ms 以上、不会晚太多。
  let dippedAt = -1
  await expect
    .poll(async () => {
      const r = await readMenuCursor(page)
      if (r.alpha < 0.999 && dippedAt < 0) dippedAt = r.timeMs
      return r.alpha
    }, { timeout: 12_000, intervals: [50], message: '空闲后淡出' })
    .toBeLessThan(0.001)
  expect(dippedAt - lastMove, '开始淡出不早于最后一次输入之后 6000 ms（`GameIdleTracker(6000)`）').toBeGreaterThanOrEqual(6000)
  expect(dippedAt - lastMove, '开始淡出不晚于 6000 ms 之后太多').toBeLessThan(6600)

  await page.mouse.move(720, 420)
  await expectMenuShown(page, '鼠标一动再淡入')

  // 文本框占着焦点：设置抽屉里的搜索框。
  await openSettings(page)
  await page.getByTestId('settings-search').click()
  await expect(page.getByTestId('settings-search')).toBeFocused()
  await page.mouse.move(300, 500)
  await page.waitForTimeout(7000)
  expect((await readMenuCursor(page)).alpha, '文本框占着焦点、超过 6 s 没有输入：不隐藏').toBeGreaterThan(0.999)
  // 焦点放开之后立刻算空闲（距上次输入已超过 6 s）。
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await expectMenuHidden(page, '焦点放开后空闲、光标淡出')

  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// K1 游玩屏幕下键盘输入：菜单光标隐藏，鼠标一动再出现；窗口失焦时恒显示
// ───────────────────────────────────────────────────────────────────────────────────────────
test('K1 游玩屏幕：键盘输入之后菜单光标隐藏、鼠标一动再出现；窗口失焦时恒显示、聚焦回来后按最近一次输入再判', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await startLive25e(page, { osz: mapOsz25e({ mode: 1, setId: 917307, objects: ['256,192,30000,1,0,0:0:0:0:'], audioMs: 40000 }) })
  await page.mouse.move(640, 360)
  await page.mouse.move(650, 370)
  await expectMenuShown(page, 'taiko 游玩区上先显示')

  await page.keyboard.press('q')
  await expectMenuHidden(page, '键盘输入后隐藏')
  await page.mouse.move(660, 380)
  await expectMenuShown(page, '鼠标一动再出现')

  await page.keyboard.press('q')
  await expectMenuHidden(page, '再次键盘输入后隐藏')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expectMenuShown(page, '窗口失焦：恒显示')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expectMenuHidden(page, '聚焦回来：最近一次输入是键盘，又隐藏')
  await page.mouse.move(670, 390)
  await expectMenuShown(page, '鼠标一动再出现')

  // 合成的 blur 会触发游玩的失焦自动暂停（`Gameplay.svelte` 的 `onWindowBlur` → `requestPause('focus')`），所以这里不再断言还在 playing；上面三次读数已经在暂停菜单盖住游玩区之前与之后都成立。
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
