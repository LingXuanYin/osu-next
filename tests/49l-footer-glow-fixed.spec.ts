// 49l：页脚按钮底部的发光层固定用按钮自己的强调色，不随 Mods 浮层色相变。
//
// 官方 `ScreenFooterButton.UpdateDisplay`（`ScreenFooterButton.cs:235-256`，pinned-b11b274d）：随浮层色相变的只有用 `colourProvider` 的角色——
// 按钮底（`:237`）、文字 / 图标 / 底条（`:238-239`）；发光层 `glowBox`（`:255`）取的是按钮自己的 `buttonAccentColour`，浮层打开 / 关闭全程不变。
// 页脚背景同样随色相变（`ScreenFooter.cs:331-338`）。浮层关闭后节点在出场动效期间（约 500 ms，inert）仍挂在 DOM 上，与官方出场淡出期间同样存在，不改（本文件不断言它）。
//
// 判据：打开前、打开后 400 ms、关闭后 500 ms 三个时刻，在同一帧里读 Mods 按钮发光层（`::before`）的计算背景，三者相同；
// 另外整个打开 → 关闭过程中逐帧读它，出现过的不同取值恰好 1 个（排除「中间变过又变回来」）；
// 同一时刻读页脚背景色：打开后确实变成浮层色相（对照，证明读到的是一个会变的东西，不是一个读不到变化的探针）。
import { expect, test, type Page } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { openLibrary } from './helpers/songSelect43m'
import { closeSongSelectMods, openSongSelectMods } from './helpers/songSelect43d'
import { SET_C, bgOsz } from './helpers/songSelect43q'

test.use({ viewport: { width: 1280, height: 720 } })

interface Reading {
  /** 三个页脚按钮发光层的计算背景（Mods / Random / Options）。 */
  glow: { mods: string; random: string; options: string }
  footerBg: string
  modsButtonBg: string
}

/** 同一次 evaluate（同一帧）里读完。 */
function read(page: Page): Promise<Reading> {
  return page.evaluate(() => {
    const glow = (id: string): string => getComputedStyle(document.querySelector(`[data-testid="${id}"]`)!, '::before').backgroundImage
    return {
      glow: { mods: glow('footer-mods'), random: glow('random-button'), options: glow('footer-options') },
      footerBg: getComputedStyle(document.querySelector('[data-testid="song-select-footer"]')!).backgroundColor,
      modsButtonBg: getComputedStyle(document.querySelector('[data-testid="footer-mods"]')!).backgroundColor,
    }
  })
}

/** 逐帧记录 Mods 按钮发光层的计算背景与页脚背景色，出现过的不同取值都留下来。 */
async function startSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __glow?: { stop: () => { glow: string[]; footer: string[]; frames: number } } }
    const glow = new Set<string>()
    const footer = new Set<string>()
    let frames = 0
    let on = true
    const tick = (): void => {
      if (!on) return
      glow.add(getComputedStyle(document.querySelector('[data-testid="footer-mods"]')!, '::before').backgroundImage)
      footer.add(getComputedStyle(document.querySelector('[data-testid="song-select-footer"]')!).backgroundColor)
      frames++
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    w.__glow = {
      stop: () => {
        on = false
        return { glow: [...glow], footer: [...footer], frames }
      },
    }
  })
}

async function stopSampler(page: Page): Promise<{ glow: string[]; footer: string[]; frames: number }> {
  return page.evaluate(() => (window as unknown as { __glow: { stop: () => { glow: string[]; footer: string[]; frames: number } } }).__glow.stop())
}

test('49l：Mods 浮层打开 / 关闭全程，页脚按钮发光层的颜色不变；页脚背景与按钮底色照常随色相变', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = collectPageErrors(page)
  await openLibrary(page, [bgOsz(SET_C)], 1)
  await expect(page.getByTestId('footer-mods')).toBeEnabled({ timeout: 20_000 })
  await page.mouse.move(0, 0)

  const closedBefore = await read(page)
  await startSampler(page)

  await openSongSelectMods(page)
  await page.waitForTimeout(400)
  const open400 = await read(page)

  await closeSongSelectMods(page) // 点关闭钮并等浮层卸载（出场 500 ms 走完）
  await page.waitForTimeout(500)
  const closedAfter = await read(page)
  const sampled = await stopSampler(page)

  test.info().annotations.push({
    type: 'glow',
    description: `frames=${sampled.frames} distinctGlow=${sampled.glow.length} distinctFooterBg=${sampled.footer.length} glow(mods)=${closedBefore.glow.mods.slice(0, 90)}`,
  })

  // 发光层：三个时刻相同（Mods 按钮；Random / Options 同理）。
  expect(open400.glow.mods, '打开后 400 ms：Mods 按钮发光层与打开前相同').toBe(closedBefore.glow.mods)
  expect(closedAfter.glow.mods, '关闭后 500 ms：Mods 按钮发光层与打开前相同').toBe(closedBefore.glow.mods)
  expect(closedBefore.glow.mods, '读到的是一个渐变背景，不是空值').toMatch(/linear-gradient/)
  // 59：三个按钮各有自己的强调色，发光层读它 ⇒ 三个发光层的颜色两两不同（打开前后都不变，下面几条已断言）。
  expect(new Set([closedBefore.glow.mods, closedBefore.glow.random, closedBefore.glow.options]).size, '三个按钮的发光层颜色两两不同').toBe(3)
  expect(open400.glow.random).toBe(closedBefore.glow.random)
  expect(open400.glow.options).toBe(closedBefore.glow.options)
  expect(closedAfter.glow.random).toBe(closedBefore.glow.random)
  expect(closedAfter.glow.options).toBe(closedBefore.glow.options)
  // 全程逐帧：只出现过一种取值。
  expect(sampled.frames, '逐帧采样至少采到几十帧').toBeGreaterThan(20)
  expect(sampled.glow, '打开 → 关闭全程发光层的计算背景只有一种取值').toHaveLength(1)

  // 对照：页脚背景与按钮底色在浮层开着时确实换了色相，关闭后换回。
  expect(open400.footerBg, '浮层开着时页脚背景换成浮层色相').not.toBe(closedBefore.footerBg)
  expect(open400.modsButtonBg, '浮层开着时按钮底色换成浮层色相').not.toBe(closedBefore.modsButtonBg)
  expect(closedAfter.footerBg, '关闭后页脚背景换回').toBe(closedBefore.footerBg)
  expect(sampled.footer.length, '页脚背景在过程中确实变过（采样器读得到变化）').toBeGreaterThanOrEqual(2)
  expect(errors).toEqual([])
})
