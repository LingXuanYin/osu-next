// 47o：界面文字不能被鼠标拖选，页面内容不能被浏览器原生拖拽；菜单光标的拖动旋转不再被打断。
//
// 运行：node tools/local/e2e.mjs c-menu 42700 --gpu tests/47o-no-select-no-native-drag.spec.ts
//
// 官方：osu-framework 的界面文字（SpriteText）没有选择能力，只有文本框可选；也没有原生拖拽。
// 拖动旋转按 `MenuCursorContainer.cs:145-170`（距按下点超过 80 才转，角度 = atan2(−dx, dy) + 24.3°）与 `:199-212`（松开回 0）。
//
// 读数：`getSelection()`（选区）、`window.__owMenuCursor()`（17e 的菜单光标钩子）、页面里 `pointercancel` 的计数（原生拖拽开始时浏览器发的）。
// 预测值只用官方常数：右拖 120 ⇒ atan2(−120, 0) = −90°，加 24.3° = −65.7°；下拖 120 ⇒ atan2(−0, 120) = 0°，加 24.3° = 24.3°。
//
// 拔线（先红后绿由本文件满足；还原即绿）：
//   w1 `app.css` 的 `user-select: none` ⇒ T1、T2、T4 红；
//   w2 `MenuCursor.svelte` 的 `dragstart` 监听 ⇒ T2 的 img / 链接两处红。

import { test, expect, type Locator, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { openLibrary, SETS, oszOf } from './helpers/songSelect43m'
import { SET_A, bgOsz } from './helpers/songSelect43q'
import { mapOsz25e, startLive25e } from './helpers/input25e'
import { readMenuCursor } from './helpers/osu17c-fixtures'

test.use({ viewport: { width: 1280, height: 720 } })

const DRAG_PX = 120

interface Selection {
  readonly collapsed: boolean
  readonly text: string
}

const readSelection = (page: Page): Promise<Selection> => page.evaluate(() => ({ collapsed: getSelection()!.isCollapsed, text: getSelection()!.toString() }))

async function center(el: Locator): Promise<{ x: number; y: number }> {
  const box = (await el.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** 在元素中心按下、拖 120 px、松开（拖动方向右）。 */
async function dragOver(page: Page, el: Locator): Promise<void> {
  const at = await center(el)
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x + DRAG_PX, at.y, { steps: 8 })
  await page.mouse.up()
}

/** 文字上的各种选择手势：拖、双击、三击、Ctrl+A。每一种之后选区都必须是空的。 */
async function expectNoSelectionFrom(page: Page, el: Locator, where: string): Promise<void> {
  await dragOver(page, el)
  expect(await readSelection(page), `${where}：拖动 ${DRAG_PX} px 之后不应有选区`).toEqual({ collapsed: true, text: '' })
  const at = await center(el)
  await page.mouse.click(at.x, at.y, { clickCount: 2 })
  expect(await readSelection(page), `${where}：双击之后不应有选区`).toEqual({ collapsed: true, text: '' })
  await page.mouse.click(at.x, at.y, { clickCount: 3 })
  expect(await readSelection(page), `${where}：三击之后不应有选区`).toEqual({ collapsed: true, text: '' })
  await page.keyboard.press('Control+A')
  expect((await readSelection(page)).text, `${where}：Ctrl+A 之后选中的文字应为空`).toBe('')
}

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  // 123（E-05）：点抽屉外面会关抽屉。滑入（600 ms）没走完时按「当时的位置」算出的点可能已经落到抽屉外，等它停稳再量。
  await page.waitForFunction(() => (document.querySelector('.settings-overlay')?.getAnimations().length ?? 0) === 0)
}

const settingsTitle = (page: Page): Locator => page.getByTestId('settings-body').locator('header h1')

async function expectMenuShown(page: Page): Promise<void> {
  await expect.poll(async () => (await readMenuCursor(page)).alpha, { timeout: 8000, message: '菜单光标显示' }).toBeGreaterThan(0.999)
}

/**
 * 在 (x, y) 按下、朝 (dx, dy) 方向拖 120 px：读到期望的旋转，松开回 0。
 * `pointercancel` 的计数一并读：原生拖拽一开始，浏览器就发 `pointercancel`，此后收不到移动与松开。
 */
async function expectRotationDrag(page: Page, at: { x: number; y: number }, dir: 'right' | 'down', where: string): Promise<void> {
  const expected = dir === 'right' ? -65.7 : 24.3
  await page.mouse.move(at.x, at.y)
  await expectMenuShown(page)
  await page.mouse.down()
  await page.mouse.move(dir === 'right' ? at.x + DRAG_PX : at.x, dir === 'down' ? at.y + DRAG_PX : at.y, { steps: 8 })
  await expect.poll(async () => (await readMenuCursor(page)).rotation, { timeout: 3000, message: `${where}：转向拖动方向` }).toBeCloseTo(expected, 1)
  await page.mouse.up()
  await expect.poll(async () => Math.abs((await readMenuCursor(page)).rotation), { timeout: 3000, message: `${where}：松开后回到 0` }).toBeLessThan(0.01)
}

async function countPointerCancels(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __owPointerCancels: number }).__owPointerCancels)
}

async function installPointerCancelCounter(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __owPointerCancels: number }
    w.__owPointerCancels = 0
    window.addEventListener('pointercancel', () => (w.__owPointerCancels += 1), true)
  })
}

// ───────────────────────────────────────────────────────────────────────────────────────────
// T1 文字不可选：设置抽屉、选歌页、主菜单
// ───────────────────────────────────────────────────────────────────────────────────────────
test('T1 设置抽屉标题、选歌页集合面板、主菜单按钮的文字上拖选、双击、三击、Ctrl+A 都不产生选区', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await openLibrary(page, [oszOf(SETS[0]!)], SETS[0]!.diffs.length)

  // 选歌页：集合面板的文字。
  const panel = page.getByTestId('beatmap-set').first()
  await expect(panel).toBeVisible()
  await expectNoSelectionFrom(page, panel, '选歌页集合面板')

  // 设置抽屉：标题文字（17e 的拖动锚点）。
  await openSettings(page)
  await expectNoSelectionFrom(page, settingsTitle(page), '设置抽屉标题')
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()

  // 主菜单：按「首页」回去，在「开始游玩」按钮的文字上做同样的手势。
  // 49x 之后从别的屏返回主菜单就是 TopLevel（官方 `MainMenu.cs:278-297` resuming），按钮已经展开：不再点 logo
  // （TopLevel 上点 logo 就是触发「开始游玩」，`ButtonSystem.cs:390-404`），等进场（364 ms）走完、按钮停稳再量。
  await page.getByTestId('toolbar-home').click()
  await expect(page.getByTestId('main-menu')).toBeVisible()
  await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'topLevel')
  const play = page.getByTestId('menu-button-play')
  await expect(play).toBeVisible()
  let lastBox: { x: number; y: number; width: number } | null = null
  await expect
    .poll(
      async () => {
        const box = await play.boundingBox()
        const steady = box !== null && lastBox !== null && Math.abs(box.x - lastBox.x) < 0.01 && Math.abs(box.y - lastBox.y) < 0.01 && Math.abs(box.width - lastBox.width) < 0.01
        lastBox = box
        return steady
      },
      { timeout: 8000, intervals: [150], message: '「开始游玩」按钮停稳（进场与展开都走完）' },
    )
    .toBe(true)
  await expectNoSelectionFrom(page, play, '主菜单按钮')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// T1b 结算页
// ───────────────────────────────────────────────────────────────────────────────────────────
test('T1b 结算页的标题文字上拖选、双击、三击、Ctrl+A 都不产生选区', async ({ page }) => {
  test.setTimeout(90_000)
  const errors = collectPageErrors(page)
  await startLive25e(page, { osz: mapOsz25e({ mode: 0, setId: 917302, objects: ['256,192,1000,1,0,0:0:0:0:'], audioMs: 4000 }) })
  await expect(page.getByTestId('results')).toBeVisible({ timeout: 40_000 })
  await expectNoSelectionFrom(page, page.getByTestId('results-title'), '结算页标题')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// T2 拖动旋转不被打断：同一处文字连拖两次（17e R1）；在 img、链接上按下拖动（原生拖拽的两种默认来源）
// ───────────────────────────────────────────────────────────────────────────────────────────
test('T2 同一处文字连续两次拖动都转到期望的角度，在 img 与链接上按下拖动旋转正常，整个过程没有 pointercancel', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installPointerCancelCounter(page)
  await gotoSongSelect(page)
  await openSettings(page)

  // 17e R1：同一处文字（设置抽屉标题）先右拖、再下拖。没有这一票时第一次拖动会拖出文字选区，第二次按在选区上就是原生拖拽。
  const at = await center(settingsTitle(page))
  await expectRotationDrag(page, at, 'right', '标题第一次拖动')
  await expectRotationDrag(page, at, 'down', '标题第二次拖动（按在上一次拖出的选区上）')
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('settings-screen')).not.toBeVisible()

  // img 与链接：页面里这两种内容默认都能被原生拖拽。探针直接放在页面上（盖在最上面，菜单光标层不接收指针事件），代表「任何 `<img>`、任何链接」。
  await page.evaluate(() => {
    const png =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const img = document.createElement('img')
    img.src = png
    img.alt = ''
    img.dataset.testid = 'probe-img'
    img.style.cssText = 'position:fixed;left:300px;top:200px;width:80px;height:80px;z-index:2147483000;background:#c33'
    const link = document.createElement('a')
    link.href = '#probe-link'
    link.textContent = 'probe link'
    link.dataset.testid = 'probe-link'
    link.style.cssText = 'position:fixed;left:600px;top:200px;width:120px;height:40px;z-index:2147483000;color:#fff;background:#36c'
    document.body.append(img, link)
  })
  const img = await center(page.getByTestId('probe-img'))
  await expectRotationDrag(page, img, 'down', 'img 上拖动')
  await expectRotationDrag(page, img, 'right', 'img 上再拖一次')
  const link = await center(page.getByTestId('probe-link'))
  await expectRotationDrag(page, link, 'right', '链接上拖动')
  await expectRotationDrag(page, link, 'down', '链接上再拖一次')

  expect(await countPointerCancels(page), '整个过程里浏览器没有发过 pointercancel（原生拖拽开始时才会发）').toBe(0)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// T2b 真实的背景图：选歌页背景与集合面板背景是 `<img>`，在它们上面按下拖动，旋转正常
// ───────────────────────────────────────────────────────────────────────────────────────────
test('T2b 带背景图的谱面：在选歌页背景图所在位置按下拖动，旋转正常（回归保险：背景图层 pointer-events: none，改前也绿）', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await installPointerCancelCounter(page)
  await openLibrary(page, [bgOsz(SET_A)], 1)
  await expect(page.locator('[data-testid="song-select-background"] img')).toHaveCount(1)
  // 背景层本身不接收指针（`pointer-events: none`），按下落在它前面的元素上：选一处空白点，按下拖动。
  await expectRotationDrag(page, { x: 400, y: 400 }, 'down', '背景图所在位置')
  expect(await countPointerCancels(page), '没有 pointercancel').toBe(0)
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})

// ───────────────────────────────────────────────────────────────────────────────────────────
// T4 文本框照常可选：选歌页搜索框里拖选文字，选区非空，输入不受影响
// ───────────────────────────────────────────────────────────────────────────────────────────
test('T4 选歌页搜索框里可以拖选、可以输入', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await openLibrary(page, [oszOf(SETS[0]!)], SETS[0]!.diffs.length)
  const search = page.getByTestId('search-input')
  await search.click()
  await page.keyboard.type('abcdefghij')
  await expect(search).toHaveValue('abcdefghij')

  // 鼠标从文字起点附近拖向右：选区在输入框里，非空。（`type=search` 的右端有浏览器自带的清除钮，不从右端起拖。）
  const box = (await search.boundingBox())!
  const textLeft = await search.evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft) + parseFloat(getComputedStyle(el).borderLeftWidth))
  await page.mouse.move(box.x + textLeft + 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + textLeft + 42, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  const picked = await search.evaluate((el) => {
    const input = el as HTMLInputElement
    return { start: input.selectionStart, end: input.selectionEnd, selected: input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0) }
  })
  expect(picked.selected.length, `搜索框里的选区应非空，实际 ${JSON.stringify(picked)}`).toBeGreaterThan(0)

  // 键盘选区与输入照常：全选后输入覆盖。
  await page.keyboard.press('Control+A')
  await page.keyboard.type('xy')
  await expect(search).toHaveValue('xy')
  expect(errors, `页面错误:\n${errors.join('\n')}`).toEqual([])
})
