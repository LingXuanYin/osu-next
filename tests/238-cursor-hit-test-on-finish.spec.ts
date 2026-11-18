// 238：通关 / 失败回放「前往结算」进结算页（`finishRun` → `onFinish`）之后，结算页淡入期间光标层的命中检测次数与菜单光标可见性。
// 票面：`.scratch/rebuild/issues/238-cursor-provider-on-finish.md`；做法照 237（`tests/237-cursor-hit-test-during-exit.spec.ts`）。
//
// 窗口 = 结算页根节点（`results`）挂上到之后 1.5 s（覆盖结算页淡入）。窗口里：给 `document.elementFromPoint` 套计数（只数不改结果，命中记 testid），
// 每个 rAF 读一次菜单光标的不透明度、以及游玩屏根节点（`gameplay`）是否还在文档里（`gameplayAtMount` / `withGameplay`，只记读数，不断言：以后若给游玩屏加退场过渡，判据仍是 elementFromPoint 次数为 0）。
// 为什么不按「游玩屏还挂着」划窗口：先在远端量过，`finishRun` 与结算页挂上在同一次刷新里，结算页可见时游玩屏根节点已经摘掉，没有「还挂着」的窗口可划。
// 两条路径：
//   - 通关：46e 的一圈滑条（`playSliderRound`），打完等结算页；
//   - 失败：失败层 → 保存 → 观看回放 → 失败指示器 →「前往结算」（21b-2 的路径）。
//
// 运行：node tools/local/e2e.mjs c-finishcur 42840 --gpu tests/238-cursor-hit-test-on-finish.spec.ts
import { test, expect, type Page } from '@playwright/test'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { installFocusStub } from './helpers/loader16b'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'
import { waitForGameplayPlaying } from './helpers/gameplayReady'
import { installTrackTimeCapture } from './helpers/trackTime'
import { buildOsz, playSliderRound } from './helpers/results46'
import { failerOsz } from './helpers/failFixtures'
import { clickEmptySpotOnce, watchToFailureAndGoToResults } from './helpers/saveFailed21b'

test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
test.setTimeout(150_000)

interface Reading238 {
  calls: number
  inWindow: number
  hits: string[]
  alphas: number[]
  withGameplay: number
  gameplayAtMount: boolean
  windowFrames: number
  started: boolean
  done: boolean
}
interface Window238 {
  __d238: Reading238
}

const WINDOW_MS = 1500

/** 装窗口观察器与计数器（整个文档上观察结算页根节点挂上）。前置：菜单光标已建。 */
async function installProbe(page: Page): Promise<void> {
  await page.evaluate((windowMs: number) => {
    const d: Reading238 = ((window as unknown as Window238).__d238 = { calls: 0, inWindow: 0, hits: [], alphas: [], withGameplay: 0, gameplayAtMount: true, windowFrames: 0, started: false, done: false })
    let inWindow = false
    const orig = document.elementFromPoint.bind(document)
    document.elementFromPoint = (x: number, y: number): Element | null => {
      const el = orig(x, y)
      d.calls++
      if (inWindow) {
        d.inWindow++
        d.hits.push(el === null ? 'null' : (el.closest('[data-testid]')?.getAttribute('data-testid') ?? el.tagName))
      }
      return el
    }
    const cursor = document.querySelector('[data-testid="menu-cursor"]') as HTMLElement
    const begin = (): void => {
      inWindow = true
      d.started = true
      d.gameplayAtMount = document.querySelector('[data-testid="gameplay"]') !== null
      const t0 = performance.now()
      const tick = (): void => {
        if (performance.now() - t0 > windowMs) {
          inWindow = false
          d.done = true
          return
        }
        d.windowFrames++
        if (document.querySelector('[data-testid="gameplay"]')) d.withGameplay++
        d.alphas.push(Number(getComputedStyle(cursor).opacity))
        requestAnimationFrame(tick)
      }
      tick()
    }
    const mo = new MutationObserver(() => {
      if (!document.querySelector('[data-testid="results"]')) return
      mo.disconnect()
      begin()
    })
    mo.observe(document.body, { childList: true, subtree: true })
  }, WINDOW_MS)
}

async function readAndCheck(page: Page, label: string): Promise<void> {
  await page.waitForFunction(() => (window as unknown as Window238).__d238.done, undefined, { timeout: 15_000 })
  const d = await page.evaluate(() => (window as unknown as Window238).__d238)
  test.info().annotations.push({ type: `238-reading-${label}`, description: JSON.stringify(d) })
  console.log(`238-reading-${label}`, JSON.stringify(d))
  // 仪器自检：窗口真的开过且读到了帧。
  expect(d.started, '结算页挂上时窗口开了').toBe(true)
  expect(d.windowFrames, '结算页淡入窗口里的 rAF 帧数').toBeGreaterThanOrEqual(3)
  expect(d.inWindow, `结算页淡入窗口里 elementFromPoint 的调用次数（命中 ${JSON.stringify([...new Set(d.hits)])}）`).toBe(0)
  // 菜单光标：游玩中它被舞台的光标收起，进结算页后淡入到 1（官方菜单光标进屏幕时同样淡入），淡入途中不回落，窗口末尾是 1。
  const falls = d.alphas.filter((a, i) => i > 0 && a < d.alphas[i - 1]! - 1e-6).length
  expect(falls, `结算页淡入窗口里菜单光标的不透明度出现回落 ${JSON.stringify(d.alphas)}`).toBe(0)
  expect(d.alphas[d.alphas.length - 1], `窗口末尾菜单光标的不透明度 ${JSON.stringify(d.alphas)}`).toBe(1)
}

test('通关进结算：结算页淡入窗口里没有 elementFromPoint 调用，菜单光标可见', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({ name: '238-pass.osz', mimeType: 'application/octet-stream', buffer: buildOsz(238001) })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await installProbe(page)
  await playSliderRound(page, 'hold')
  await readAndCheck(page, 'pass')
  expect(errors).toEqual([])
})

test('失败回放「前往结算」：结算页淡入窗口里没有 elementFromPoint 调用，菜单光标可见', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installFocusStub(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles(failerOsz())
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20_000 })
  await waitForGameplayPlaying(page)
  await clickEmptySpotOnce(page)
  await expect(page.getByTestId('fail-menu')).toBeVisible({ timeout: 40_000 })
  const save = page.getByTestId('fail-save-button')
  await save.click()
  await expect(save).toHaveAttribute('data-state', 'saved')
  await save.click()
  await expect(page.getByTestId('watch-banner')).toBeVisible({ timeout: 30_000 })
  await waitForGameplayPlaying(page)
  await installProbe(page)
  await watchToFailureAndGoToResults(page)
  await readAndCheck(page, 'fail')
  expect(errors).toEqual([])
})
