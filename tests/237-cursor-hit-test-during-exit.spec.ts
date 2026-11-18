// 237：暂停「退出」淡出的 200 ms 里，光标层不再每帧做命中检测（`document.elementFromPoint`）。
// 票面：`.scratch/rebuild/issues/237-cursor-hit-test-during-exit.md`；来历见 `close-2026-11-14/c-gap2.md`（236）。
//
// 现象：`cursorDisplay.resolveHoveredProvider()` 只要还有提供者登记就每帧调 `elementFromPoint`，而它会让浏览器先把这一帧写下的样式与布局算完。
// 退场期间游玩屏的提供者仍登记着，舞台又在逐帧改尺寸（131），于是每帧都是整页重算（trace 里约 13 ms/帧）。
//
// 读法：给 `document.elementFromPoint` 套一层计数（页面脚本在点「退出」之前装好，只数不改结果），窗口 = 菜单根节点被设 `aria-hidden`（`menuExit`，退场开始）
// 到菜单根节点被摘掉。同一窗口里每个 rAF 读一次菜单光标的不透明度，证明光标可见性没变。
// 先红（远端，改前）：窗口里 3–5 帧，每帧一次 elementFromPoint（命中都是 playfield-stage），菜单光标不透明度从 1 掉到 0.0005–0.1（游玩屏舞台成了悬停目标，菜单光标收起，
// 退场结束后才回来）；改后 0 次，菜单光标一直可见。
//
// 运行：node tools/local/e2e.mjs c-cursor 42850 --gpu tests/237-cursor-hit-test-during-exit.spec.ts
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { installFocusStub } from './helpers/loader16b'
import { mapOsz17c, startPlay17c } from './helpers/osu17c-fixtures'

test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
test.setTimeout(120_000)

interface Window237 {
  __d237: { calls: number; inWindow: number; hits: string[]; alphas: number[]; windowFrames: number; done: boolean }
}

test('暂停「退出」：菜单淡出的 200 ms 里没有 elementFromPoint 调用，菜单光标照常可见', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  await startPlay17c(page, mapOsz17c(5, 237001, '237'), 'c237')
  await page.waitForTimeout(1500)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pause-menu')).toBeVisible()
  await page.waitForTimeout(800)

  // 先把鼠标移到「退出」上（菜单光标此刻已在那里可见），再装计数器与窗口观察器。
  const quit = page.getByTestId('pause-quit')
  await quit.hover()
  await page.waitForTimeout(500)
  await page.evaluate(() => {
    const d = ((window as unknown as Window237).__d237 = { calls: 0, inWindow: 0, hits: [] as string[], alphas: [] as number[], windowFrames: 0, done: false })
    let inWindow = false
    const orig = document.elementFromPoint.bind(document)
    document.elementFromPoint = (x: number, y: number): Element | null => {
      const el = orig(x, y)
      d.calls++
      if (inWindow) {
        d.inWindow++
        d.hits.push(el === null ? 'null' : el.closest('[data-testid]')?.getAttribute('data-testid') ?? el.tagName)
      }
      return el
    }
    const root = document.querySelector('[data-testid="pause-menu"]') as HTMLElement
    const cursor = document.querySelector('[data-testid="menu-cursor"]') as HTMLElement
    const mo = new MutationObserver(() => {
      if (root.getAttribute('aria-hidden') !== 'true') return
      mo.disconnect()
      inWindow = true
      const tick = (): void => {
        if (!root.isConnected) {
          inWindow = false
          d.done = true
          return
        }
        d.windowFrames++
        d.alphas.push(Number(getComputedStyle(cursor).opacity))
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    mo.observe(root, { attributes: true, attributeFilter: ['aria-hidden'] })
  })
  await quit.click()
  await expect(page.getByTestId('pause-menu')).toHaveCount(0, { timeout: 10_000 })
  await page.waitForFunction(() => (window as unknown as Window237).__d237.done)
  const d = await page.evaluate(() => (window as unknown as Window237).__d237)
  test.info().annotations.push({ type: '237-reading', description: JSON.stringify(d) })
  console.log('237-reading', JSON.stringify(d))

  // 仪器自检：窗口里读到了帧（否则「0 次」可能只是窗口没开）。退场那 200 ms 里帧很长（改前远端 3–5 帧），所以只要求 ≥ 2。
  expect(d.windowFrames, '退场窗口里的 rAF 帧数').toBeGreaterThanOrEqual(2)
  expect(d.inWindow, `退场窗口里 elementFromPoint 的调用次数（命中 ${JSON.stringify([...new Set(d.hits)])}）`).toBe(0)
  // 光标可见性：窗口里菜单光标始终是可见的（不透明度 > 0.5），没有因为不再命中检测而收起。
  expect(Math.min(...d.alphas), `窗口里菜单光标的不透明度 ${JSON.stringify(d.alphas)}`).toBeGreaterThan(0.5)
  expect(errors).toEqual([])
})
