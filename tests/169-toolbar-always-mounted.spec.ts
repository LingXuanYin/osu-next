// 169：工具栏常驻挂载、隐藏态切换（照官方 `Toolbar`：`OsuGame` 加载时就一直在，只在 `Show()` / `Hide()` 之间切状态，`Toolbar.cs` 的 `PopIn` / `PopOut`）。
//
// 动机（163 的诊断）：点 logo 后 200 ms 工具栏第一次出现，新挂上的子树要在那一帧里同步重算样式（11–32 ms），而重算躲不掉：谁先读谁付。
// 常驻挂载后，子树的样式与布局在空闲时就已算好，出现那一帧只切状态、起位移 / 透明度动画。
//
// 四条：
//   A 收起态的契约：不在视口里、不可见、`inert`（不可聚焦、不吃指针、对辅助技术隐藏）；Tab 走不进去；顶边一行点击不会点到工具栏里的按钮。
//   B 出现 / 收起的完整一轮（点 logo → 展开 → Ctrl+T 收起 → 再出现）：状态切换对，收起态每次都符合 A。
//   C `expectToolbarHidden` 自检：人为制造「收起时工具栏还能被点到 / 聚焦到」的缺陷，断言必须红（不能因为改成属性检查就什么都抓不到）。
//   D 度量：点 logo 后出现那一帧工具栏自己触发的强制样式 / 布局（`showForced`），冷 / 暖各一档；改前远端 19.4–21.3 ms（暖）、14.6–34.1 ms（冷），改后远端 ×6 冷 / 暖 12 次读到 2.2–4.9 ms（brief 目标 < 5）；判据留 8 ms 的余量，防远端噪声把 4.9 抖成 5.1，改前最小值是 14.6 ms，仍拦得住。
//     共享 logo 读几何那一份（`logoReads`）不是工具栏的：点 logo 后前 400 ms 主菜单按钮行自己的 width 动画把布局弄脏，读的人付钱（见 170 的 spec 头注释），这里只记录不判。

import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { parallaxOffAtBoot } from './helpers/firstRunStorage41'
import { expectToolbarHidden } from './helpers/toolbarHidden'
import { clickAndRead, freshPage, recordReading, toInitial } from './helpers/toolbarShowProbe'

test.use({ storageState: parallaxOffAtBoot })

/** 出现那一帧工具栏自己触发的强制样式 / 布局（ms）。brief：改前 ≥ 10、改后 < 5；这里留余量，见头注释 D。 */
const SHOW_FRAME_BOUND_MS = 8

test.describe('169 工具栏常驻挂载、隐藏态切换', () => {
  test('A 主菜单 Initial：收起态下工具栏常驻、不可见、不可聚焦、不吃指针', async ({ page }) => {
    const errors = collectPageErrors(page)
    await toInitial(page)
    await expectToolbarHidden(page, '主菜单 Initial 态工具栏收着')

    // Tab 十次：焦点任何时候都不在工具栏里。
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Tab')
      const inside = await page.evaluate(() => document.activeElement?.closest('[data-testid="toolbar"]') !== null)
      expect(inside, `第 ${i + 1} 次 Tab 后焦点落进了收起的工具栏`).toBe(false)
    }

    // 顶边一行三个位置（左组、中间、右组按钮在展开时所在的横向位置）真实点击：不会点到按钮。
    const expanded = (): Promise<string[]> =>
      page.evaluate(() => ['toolbar-settings', 'toolbar-jukebox-toggle', 'toolbar-notifications'].map((id) => document.querySelector(`[data-testid="${id}"]`)?.getAttribute('aria-expanded') ?? 'absent'))
    const before = await expanded()
    expect(before).not.toContain('absent')
    const size = page.viewportSize()!
    for (const x of [30, 120, size.width / 2, size.width - 130, size.width - 30]) {
      await page.mouse.click(x, 20)
    }
    expect(await expanded(), '点了顶边一行：三个按钮的展开状态都没变（通知托盘缺省是开的，所以只比前后）').toEqual(before)
    await expect(page.getByTestId('jukebox-popover')).toBeHidden()
    await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial')
    expect(errors).toEqual([])
  })

  test('B 点 logo 展开 → Ctrl+T 收起 → Ctrl+T 再出现：状态切换对，每次收起都是隐藏态', async ({ page }) => {
    const errors = collectPageErrors(page)
    await toInitial(page)
    await page.getByTestId('menu-logo').click()
    const toolbar = page.getByTestId('toolbar')
    await expect(toolbar).toHaveAttribute('data-shown', 'true')
    await expect(toolbar, '展开后可见').toBeVisible()
    await expect(toolbar, '展开后不是 inert').not.toHaveAttribute('inert', /.*/)
    await expect(page.getByTestId('toolbar-home')).toBeVisible()

    await page.keyboard.press('Control+t')
    await expectToolbarHidden(page, 'Ctrl+T 收起')

    await page.keyboard.press('Control+t')
    await expect(toolbar).toHaveAttribute('data-shown', 'true')
    await expect(toolbar, 'Ctrl+T 再出现').toBeVisible()
    await expect(toolbar).not.toHaveAttribute('inert', /.*/)
    expect(errors).toEqual([])
  })

  test('C 自检：收起时工具栏被人为弄成「还能被点到 / 聚焦到」，expectToolbarHidden 必须红', async ({ page }) => {
    await toInitial(page)
    await expectToolbarHidden(page, '基线：收着')
    const mutate = async (name: string, change: () => void): Promise<void> => {
      await page.evaluate(change)
      await expect(expectToolbarHidden(page, name, 600), `${name}：断言应当红`).rejects.toThrow()
      await page.reload()
      await expect(page.getByTestId('main-menu')).toHaveAttribute('data-stage', 'initial', { timeout: 15_000 })
    }
    await mutate('去掉 inert', () => document.querySelector('[data-testid="toolbar"]')!.removeAttribute('inert'))
    await mutate('visibility 改回可见', () => ((document.querySelector('[data-testid="toolbar"]') as HTMLElement).style.visibility = 'visible'))
    await mutate('收起姿态失效（回到 0 位置、不透明）并摘掉 inert 与 visibility', () => {
      const bar = document.querySelector('[data-testid="toolbar"]') as HTMLElement
      bar.removeAttribute('inert')
      bar.style.visibility = 'visible'
      bar.style.translate = '0 0'
      bar.style.opacity = '1'
      bar.dataset.shown = 'false'
    })
    await mutate('从 DOM 里撤掉（旧约定）', () => document.querySelector('[data-testid="toolbar"]')!.remove())
  })

  test('D 冷：新浏览器里第一次点 logo，出现那一帧工具栏自己触发的强制样式小', async ({ page }) => {
    const errors = collectPageErrors(page)
    await toInitial(page)
    const reading = await clickAndRead(page)
    recordReading(test.info(), '169', 'cold', reading)
    await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
    expect(reading.showForced, `出现窗口内工具栏自己的强制读：${JSON.stringify(reading.calls)}`).toBeLessThan(SHOW_FRAME_BOUND_MS)
    expect(errors).toEqual([])
  })

  test('D 暖：同一浏览器先走一遍再开新上下文，出现那一帧工具栏自己触发的强制样式小', async ({ browser }) => {
    const first = await freshPage(browser, test.info())
    await toInitial(first)
    await clickAndRead(first)
    await first.context().close()

    const page = await freshPage(browser, test.info())
    const errors = collectPageErrors(page)
    await toInitial(page)
    const reading = await clickAndRead(page)
    recordReading(test.info(), '169', 'warm', reading)
    await expect(page.getByTestId('toolbar')).toHaveAttribute('data-shown', 'true')
    expect(reading.showForced, `出现窗口内工具栏自己的强制读：${JSON.stringify(reading.calls)}`).toBeLessThan(SHOW_FRAME_BOUND_MS)
    expect(errors).toEqual([])
    await page.context().close()
  })
})
