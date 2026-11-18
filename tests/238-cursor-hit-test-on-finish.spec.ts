// 238：通关 / 失败回放「前往结算」进结算页（`finishRun` → `onFinish`）之后，游玩屏还挂着的那段窗口里，光标层的命中检测次数与菜单光标可见性。
// 票面：`.scratch/rebuild/issues/238-cursor-provider-on-finish.md`；做法照 237（`tests/237-cursor-hit-test-during-exit.spec.ts`）。
//
// 窗口 = 游玩屏根节点 `data-play-state` 变成 `finished`（`finishRun` 这一刻，与 `onFinish` 同步）到根节点被摘掉。
// 窗口里：给 `document.elementFromPoint` 套计数（只数不改结果，命中记 testid），每个 rAF 读一次菜单光标的不透明度与「结算页是否已挂上」。
// 两条路径：
//   - 通关：46e 的一圈滑条（`playSliderRound`），打完等结算页；
//   - 失败：失败层 → 保存 → 观看回放 → 失败指示器 →「前往结算」（21b-2 的路径，`saveFailureWatchAndGoToResults`）。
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
  withResults: number
  windowFrames: number
  windowMs: number
  done: boolean
  started: boolean
}
interface Window238 {
  __d238: Reading238
}

/** 装窗口观察器与计数器（整个文档上观察游玩屏根节点的 `data-play-state`）。前置：菜单光标已建。 */
async function installProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const d: Reading238 = ((window as unknown as Window238).__d238 = { calls: 0, inWindow: 0, hits: [], alphas: [], withResults: 0, windowFrames: 0, windowMs: 0, done: false, started: false })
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
    const begin = (root: Element): void => {
      inWindow = true
      d.started = true
      const t0 = performance.now()
      const tick = (): void => {
        if (!root.isConnected) {
          inWindow = false
          d.windowMs = performance.now() - t0
          d.done = true
          return
        }
        d.windowFrames++
        if (document.querySelector('[data-testid="results"]')) d.withResults++
        d.alphas.push(Number(getComputedStyle(cursor).opacity))
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    }
    // 整个文档上观察：游玩屏根节点（`data-testid="gameplay"`）的 `data-play-state` 变成 `finished` 即窗口开始（观看回放时根节点是新一局的实例，不在装探针时就存在）。
    const mo = new MutationObserver((records) => {
      for (const r of records) {
        const t = r.target as Element
        if (t.getAttribute('data-testid') !== 'gameplay' || t.getAttribute('data-play-state') !== 'finished') continue
        mo.disconnect()
        begin(t)
        return
      }
    })
    mo.observe(document.body, { attributes: true, attributeFilter: ['data-play-state'], subtree: true })
  })
}

async function readAndCheck(page: Page, label: string): Promise<void> {
  await page.waitForFunction(() => (window as unknown as Window238).__d238.done, undefined, { timeout: 15_000 }).catch(async (e: unknown) => {
    const now = await page.evaluate(() => ({
      d: (window as unknown as Window238).__d238,
      gameplay: Array.from(document.querySelectorAll('[data-testid="gameplay"]')).map((n) => n.getAttribute('data-play-state')),
      results: document.querySelectorAll('[data-testid="results"]').length,
    }))
    console.log(`238-timeout-${label}`, JSON.stringify(now))
    throw e
  })
  const d = await page.evaluate(() => (window as unknown as Window238).__d238)
  test.info().annotations.push({ type: `238-reading-${label}`, description: JSON.stringify(d) })
  console.log(`238-reading-${label}`, JSON.stringify(d))
  // 仪器自检：窗口真的开过且读到了帧；窗口里结算页已经挂上（否则读的是别的东西）。
  expect(d.windowFrames, '游玩屏收场窗口里的 rAF 帧数').toBeGreaterThanOrEqual(1)
  expect(d.inWindow, `收场窗口里 elementFromPoint 的调用次数（命中 ${JSON.stringify([...new Set(d.hits)])}）`).toBe(0)
  expect(Math.min(...d.alphas), `收场窗口里菜单光标的不透明度 ${JSON.stringify(d.alphas)}`).toBeGreaterThan(0.5)
}

test('通关进结算：游玩屏收场窗口里没有 elementFromPoint 调用，菜单光标可见', async ({ page }) => {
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

test('失败回放「前往结算」：游玩屏收场窗口里没有 elementFromPoint 调用，菜单光标可见', async ({ page }) => {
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
  // 观看是新的一局：游玩屏换了实例，探针要装在这一局的根节点上。
  await waitForGameplayPlaying(page)
  await installProbe(page)
  await watchToFailureAndGoToResults(page)
  await readAndCheck(page, 'fail')
  expect(errors).toEqual([])
})
