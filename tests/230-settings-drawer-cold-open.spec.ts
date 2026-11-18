// 230：冷启动后第一次打开设置抽屉，点击任务里不该再付首次样式与布局。
// 229 的读数（远端，RTX 4090 D）：冷启动单跑 click 到下一个宏任务 89-167 ms，暖态（第二次打开）26-39 ms。差出来的是抽屉第一次展开时的首次样式与布局
// （收起时 `content-visibility: hidden`，约 1100 个元素从没布过局；`handleOpened()` 里聚焦搜索框强制整份布局）。官方 `SettingsOverlay` 常驻且已布局（`SettingsPanel.cs:181-185`）。
// 修法：抽屉预挂、分区挂齐之后，在空闲期把这一次布局提前付掉（`prewarmDrawerLayout`，`drawerAnimator.ts`）。
//
// 判据：同一个页面里，第一次打开（冷）与之后的打开（暖）各量 click 到下一个宏任务的时长，冷的不得比暖的多出一截（冷 ≤ 两次暖读数的较大者 × 1.5 + 40 ms）。
// 暖读数取较大者：暖态单次读数在 15–50 ms 间抖（远端 ×5 里出现过 15.1），取最小值会让阈值被一次低离群值拉到 62 ms 而误红；改前冷读数 144–158 ms，仍远在阈值（≤ 约 108 ms）之上。
// 用同页的暖读数当基准，是因为绝对毫秒数随机器与负载变；冷 / 暖的差才是「首次布局」这一项。
// 40 ms 的余量依据：预热之后，冷启动点击任务里的样式 / 布局 / 聚焦已与暖态同量级（trace：冷启动不再有整树 Layout，预解锁读 0.6 ms），
// 剩下的差在首次绘制与光栅 / GPU 任务（远端 trace：冷 RasterTask 19+10 ms、GPUTask 52 ms，暖态 3–8 ms；见 tools/local/README.md「量长帧先分冷暖」），
// 那是 142 一类的首次渲染成本，不归抽屉布局，也不是改前的 134–164 ms。改前读数（暖 27–33 ms）对应的阈值约 55–90 ms，仍判红。
//
// 拔线：删掉 `warmDrawerLayout` 的调用（`App.svelte` 里 `SettingsScreen` 的 `onIdleMounted`）→ 应红。
//
//   node tools/local/e2e.mjs c-settcold 42971 --gpu tests/230-settings-drawer-cold-open.spec.ts
import { test, expect, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoMainMenuInitial, revealToolbar } from './helpers/navigation'

test.setTimeout(120_000)
test.use({ viewport: { width: 1280, height: 720 } })

const DRAWER = '.settings-overlay'

/** 在 document 上装一次性捕获监听（先于 Svelte 的委托处理）：记下 click 的时刻，再记 click 之后第一个宏任务的时刻。 */
async function armClickProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __open?: number }
    w.__open = undefined
    document.addEventListener(
      'click',
      () => {
        const clickAt = performance.now()
        setTimeout(() => {
          w.__open = performance.now() - clickAt
        }, 0)
      },
      { once: true, capture: true },
    )
  })
}

async function openOnce(page: Page): Promise<number> {
  await armClickProbe(page)
  await page.getByTestId('toolbar-settings').click()
  await page.waitForFunction(() => (window as unknown as { __open?: number }).__open !== undefined, undefined, { timeout: 5000 })
  const ms = await page.evaluate(() => (window as unknown as { __open: number }).__open)
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  return ms
}

async function closeAndSettle(page: Page): Promise<void> {
  await page.getByTestId('settings-close').click()
  await expect
    .poll(
      () =>
        page.evaluate((sel) => {
          const d = document.querySelector<HTMLElement>(sel)!
          return { cv: getComputedStyle(d).contentVisibility, anims: d.getAnimations().length }
        }, DRAWER),
      { message: '收起停稳', timeout: 6000 },
    )
    .toMatchObject({ cv: 'hidden', anims: 0 })
}

test('冷启动第一次打开设置：click 到下一个宏任务的时长与暖态同量级', async ({ page }) => {
  const errors = collectPageErrors(page)
  await gotoMainMenuInitial(page)
  await revealToolbar(page)

  // 等抽屉预挂、八个分区挂齐（140 的空闲分片，最迟约 1.6 s + 预挂 2 s 兜底），再留一段空闲给预热；整个过程不碰抽屉。
  await page.locator('[data-testid="settings-section-graphics"]').waitFor({ state: 'attached', timeout: 20_000 })
  await page.waitForTimeout(2500)
  expect(await page.evaluate((sel) => document.querySelector<HTMLElement>(sel)!.dataset.shown ?? null, DRAWER), '预热期间抽屉不应被打开过').not.toBe('true')

  const cold = await openOnce(page)
  await closeAndSettle(page)
  const warm1 = await openOnce(page)
  await closeAndSettle(page)
  const warm2 = await openOnce(page)
  const warm = Math.max(warm1, warm2)

  test.info().annotations.push({ type: 'open-readings', description: `冷 ${cold.toFixed(1)} ms；暖 ${warm1.toFixed(1)} / ${warm2.toFixed(1)} ms` })
  expect(cold, `冷启动第一次打开 ${cold.toFixed(1)} ms，暖态 ${warm.toFixed(1)} ms：冷的不应比暖的多出一截首次样式与布局`).toBeLessThanOrEqual(warm * 1.5 + 40)
  expect(errors).toEqual([])
})
