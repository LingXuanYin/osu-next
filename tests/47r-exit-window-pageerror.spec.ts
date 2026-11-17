// 47r：退出游玩的离场窗口里，游玩屏不能因为屏幕状态已经切走而抛 pageerror。
//
// 机制（票面 `.scratch/rebuild/issues/47r-argonhud-resize-pageerror.md` 的 Agent Brief）：暂停层 / 失败层（`GameplayMenu`）用 `transition:fade|global` 淡出 200 ms；
// 点「退出」后 `screen` 立刻切到选歌，游玩屏分支要等淡出走完才卸载。这段窗口里游玩屏还挂着，它的 `beatmap` 属性是对 `screen.beatmap` 的惰性读取，
// 读到的已是选歌状态的 undefined，ArgonHud 的 ResizeObserver 回调读 `mode`（= `beatmap.general.mode`）时抛「Cannot read properties of undefined (reading 'general')」。
//
// 用例走真实入口：选歌页导入谱面 → 开始 → 暂停（或失败）→ 键盘选「退出」→ Enter → 离场窗口里改视口尺寸（让 ResizeObserver 回调被触发）。
// 为什么走键盘、为什么错开发出多次改尺寸：本机一次 `setViewportSize` 往返约 150 ms、一次 `click()` 返回前还要等元素稳定（总共超过 200 ms 的离场窗口），
// 串行「点完再改」会整个错过窗口。这里在按下 Enter 的同时就把几次改尺寸按 0 / 25 / 50 … ms 的间隔发出去，让其中几次落在窗口里。
// 前提（离场窗口真的存在）自己证明：页内的 `resize` 事件监听记下每次改尺寸那一刻的 DOM，至少一次同时看到选歌页与还没卸载的游玩屏 / 菜单，否则用例是空转的。
//
// 运行：node tools/local/e2e.mjs c-watch 42610 --gpu tests/47r-exit-window-pageerror.spec.ts

import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { failerOsz } from './helpers/failFixtures'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

test.setTimeout(120_000)

async function startFailer(page: Page): Promise<void> {
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(failerOsz())
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'playing', { timeout: 20_000 })
}

interface ResizeSample {
  atMs: number
  select: boolean
  gameplay: boolean
  menu: boolean
}

interface ExitWindow {
  /** 按下 Enter 的页内时刻（`performance.now()`）。 */
  keyAtMs: number
  /** 每次 `resize` 事件那一刻的 DOM 快照。 */
  resizes: ResizeSample[]
  /** 菜单从 DOM 里消失的页内时刻（逐帧轮询得到）。 */
  menuGoneAtMs: number | null
}

/** 页内装好：Enter 的时刻、每次 `resize` 事件时的 DOM、逐帧轮询菜单何时消失。 */
async function installExitProbe(page: Page, menuTestId: string): Promise<void> {
  await page.evaluate((menuId) => {
    const w = window as unknown as { __ow47r: { keyAtMs: number; resizes: unknown[]; menuGoneAtMs: number | null } }
    const state = { keyAtMs: -1, resizes: [] as unknown[], menuGoneAtMs: null as number | null }
    w.__ow47r = state
    const has = (id: string): boolean => document.querySelector(`[data-testid="${id}"]`) !== null
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Enter' && state.keyAtMs < 0) state.keyAtMs = performance.now()
      },
      true,
    )
    window.addEventListener('resize', () => {
      state.resizes.push({ atMs: performance.now(), select: has('song-select'), gameplay: has('gameplay'), menu: has(menuId) })
    })
    const poll = (): void => {
      if (state.keyAtMs >= 0 && state.menuGoneAtMs === null && !has(menuId)) state.menuGoneAtMs = performance.now()
      if (state.menuGoneAtMs === null) requestAnimationFrame(poll)
    }
    requestAnimationFrame(poll)
  }, menuTestId)
}

/** 按下 Enter（确认「退出」），同时把 8 次改视口尺寸按 25 ms 的间隔错开发出，等它们全部返回，再收页内的记录。 */
async function quitAndResize(page: Page, menuTestId: string): Promise<ExitWindow> {
  await installExitProbe(page, menuTestId)
  const sizes = [
    { width: 1180, height: 700 },
    { width: 1280, height: 720 },
  ]
  const pressed = page.keyboard.press('Enter')
  const resized = Array.from({ length: 8 }, async (_, i) => {
    await new Promise((resolve) => setTimeout(resolve, i * 25))
    await page.setViewportSize(sizes[i % 2]!)
  })
  await Promise.all([pressed, ...resized])
  await page.setViewportSize({ width: 1280, height: 720 })
  // 96：改尺寸的往返在远端 / 负载下会在淡出走完之前就全部返回，此刻读状态读到的 `menuGoneAtMs` 还是 null（c-play3 远端基线 ×10 的 11 次红全是「淡出走完后菜单卸载」那一条，读数是 null）。
  // 先等页内逐帧轮询记下菜单卸载的时刻再读；菜单 200 ms 淡出，给 3 s。不放宽 `expectExitWindowExercised` 的任何一条断言。
  await page.waitForFunction(() => (window as unknown as { __ow47r: ExitWindow }).__ow47r.menuGoneAtMs !== null, undefined, { timeout: 3_000 })
  return page.evaluate(() => (window as unknown as { __ow47r: ExitWindow }).__ow47r)
}

function expectExitWindowExercised(win: ExitWindow): void {
  expect(win.keyAtMs, '页内读到了 Enter').toBeGreaterThan(0)
  expect(win.resizes.length, '改尺寸生效过').toBeGreaterThan(0)
  const inWindow = win.resizes.filter((s) => s.select && s.gameplay && s.menu)
  expect(inWindow.length, '有改尺寸落在离场窗口里：选歌页已在、游玩屏与菜单还没卸载').toBeGreaterThan(0)
  // 菜单的 200 ms 淡出保持：不是按键后立刻摘掉，也不会拖过 1 s。
  expect(win.menuGoneAtMs, '淡出走完后菜单卸载').not.toBeNull()
  const fadeMs = win.menuGoneAtMs! - win.keyAtMs
  expect(fadeMs, `菜单从 Enter 到卸载 ${fadeMs.toFixed(0)} ms，淡出没有被拿掉`).toBeGreaterThanOrEqual(150)
  expect(fadeMs, '菜单没有拖过 1 s').toBeLessThan(1000)
}

async function expectBackOnSelect(page: Page): Promise<void> {
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('gameplay'), '游玩屏最终卸载').toHaveCount(0)
  await expect(page.getByTestId('song-select')).toBeVisible()
}

test.describe('47r 退出游玩的离场窗口', () => {
  test('暂停层「退出」后 200 ms 内改视口尺寸：没有 pageerror，选歌页正常出现，菜单的淡出仍在', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startFailer(page)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('pause-menu')).toBeVisible()
    await page.keyboard.press('ArrowUp') // 无选中时上键落到末尾（退出）
    await expect(page.getByTestId('pause-quit')).toHaveAttribute('data-selected', 'true')

    const win = await quitAndResize(page, 'pause-menu')
    await expectBackOnSelect(page)
    expect(errors).toEqual([])
    expectExitWindowExercised(win)
  })

  test('失败层「退出」后 200 ms 内改视口尺寸：同样没有 pageerror', async ({ page }) => {
    const errors = collectPageErrors(page)
    await startFailer(page)
    await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 30_000 })
    await page.keyboard.press('ArrowDown') // 无选中时下键落到第一个（重试）
    await page.keyboard.press('ArrowDown')
    await expect(page.getByTestId('fail-quit')).toHaveAttribute('data-selected', 'true')

    const win = await quitAndResize(page, 'fail-menu')
    await expectBackOnSelect(page)
    expect(errors).toEqual([])
    expectExitWindowExercised(win)
  })
})
