// 269：`waitForLogoSettled`（`tests/helpers/sharedLogo05e.ts`）不得在主菜单收起之后的原地停留期放行。
//
// 官方 `ButtonSystem` 收起（TopLevel → Initial）时 logo 先原地等 150 ms 才开始缩放（`ButtonSystem.cs:462-475`，本仓 `MainMenu.svelte` 的
// `LOGO_COLLAPSE_DELAY_MS`）。这 150 ms 里共享 logo 的圆心、直径、透明度一帧都不变；而「连续 8 帧不变」在 60 Hz 下只要 133 ms，
// 所以 Esc 之后马上去等「停稳」的用例（`05b-menu-kiai-visualiser.spec.ts:780` 一类）会在 logo 还停在收起前的尺寸时就被放行，
// 把选歌页大小的 logo（条宽 2.41 px）当成 Initial 的大 logo（期望 6.37 px）去量。
//
// 本用例用可冻结的交接时钟（`installHandoffClock`）把这段停留期做成确定的：冻结 → Esc → 此时 logo 的帧在停留期里一动不动。
//   - 只按帧数判停稳的旧写法：这 8 帧立刻凑齐，放行在收起之前的尺寸上，红；
//   - 要求「在交接时钟上也连续不变足够久」的新写法：时钟不走就不放行，推进时钟越过停留期、等缩放走完后才放行，直径落在 Initial 的 405 px 上。
import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { gotoSongSelect } from './helpers/navigation'
import { advanceHandoff, freezeHandoff, installHandoffClock, readLogoFrame, settleFrames, thawHandoff, waitForLogoSettled } from './helpers/sharedLogo05e'
import { initialScreenUnitFor } from './helpers/screenUnit117'

/** 主菜单 Initial 的球径（本地单位）：logo 贴图 460 × 0.94（`OsuLogo.cs:42`），与 05b 的 `MAIN_MENU_LOGO_DIAMETER` 同一个独立重算。 */
const MAIN_MENU_LOGO_DIAMETER = 460 * 0.94

test('269：收起后的原地停留期里 waitForLogoSettled 不放行，放行时 logo 已到 Initial 的尺寸', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installHandoffClock(page)
  await gotoSongSelect(page)
  await page.getByTestId('toolbar-home').click()
  const menu = page.getByTestId('main-menu')
  await expect(menu).toBeVisible()
  await expect(menu).toHaveAttribute('data-stage', 'topLevel') // 49x：从选歌页回来的主菜单直接是 TopLevel

  // 冻结交接时钟再按 Esc：补间起点是冻结的这一刻，停留期（150 ms）在时钟上一毫秒都没走。
  await freezeHandoff(page)
  await page.keyboard.press('Escape')
  await expect(menu).toHaveAttribute('data-stage', 'initial')
  await settleFrames(page, 3)

  const vp = page.viewportSize()
  expect(vp, '取不到视口尺寸').not.toBeNull()
  const initialDiameter = MAIN_MENU_LOGO_DIAMETER * initialScreenUnitFor(vp!.width, vp!.height)
  const heldDiameter = (await readLogoFrame(page)).diameter
  expect(Math.abs(heldDiameter - initialDiameter), `停留期里的直径 ${heldDiameter} 已经等于 Initial 的 ${initialDiameter}：用例没有落在停留期上`).toBeGreaterThan(20)

  let settled: Awaited<ReturnType<typeof waitForLogoSettled>> | null = null
  const pending = waitForLogoSettled(page).then((frame) => {
    settled = frame
  })
  await page.waitForTimeout(2500) // 墙钟走了 2.5 s（DOM 里按真实时间跑的位移早已走完）、交接时钟没动：旧写法此时早已放行
  expect(settled, `时钟冻结、停留期未过就被放行，直径 ${(settled as { diameter: number } | null)?.diameter}（Initial 应为 ${initialDiameter.toFixed(2)}）`).toBeNull()

  // 交接时钟越过停留期，等缩放走完（800 ms OutExpo）；封顶 6 s 的交接时间。
  for (let t = 0; t < 6000 && settled === null; t += 100) await advanceHandoff(page, 100)
  await thawHandoff(page)
  await pending
  const done = settled as unknown as { diameter: number } | null
  expect(done, '推进 6 s 的交接时间仍没有放行').not.toBeNull()
  expect(Math.abs(done!.diameter - initialDiameter), `放行时直径 ${done!.diameter}，Initial 应为 ${initialDiameter.toFixed(2)}`).toBeLessThan(0.5)
  expect(errors).toEqual([])
})
