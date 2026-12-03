import { expect, type Locator, type Page } from '@playwright/test'

// 217：游玩的 Pixi 画布 = `playfield-stage` 里的那一块 `<canvas>`（`PixiApp` 的 `lease()` 只把它挂进这个容器）。
// 205 起结算页的准确率圈（`results-accuracy-ring`）曾经也是 `<canvas>`（#17 PR-B 换成 DOM 的评级牌，结算页没有 canvas 了），按「页上全部 canvas」数会把它算进去；
// 按「排除 ring」的黑名单数则会在以后再加一张 canvas 时误数。这里按容器限定：页上有几张别的 canvas 都不影响计数。

/** 游玩画布的选择器。页内读用：`page.evaluate((sel) => document.querySelectorAll(sel).length, GAMEPLAY_CANVAS)`。 */
export const GAMEPLAY_CANVAS = '[data-testid="playfield-stage"] canvas'

/** 页上的游玩画布（`expect(...).toHaveCount(n)` 用）。 */
export function gameplayCanvas(page: Page): Locator {
  return page.locator(GAMEPLAY_CANVAS)
}

// 只数舞台有一个盲区：游玩屏卸载后 `playfield-stage` 随 `Gameplay` 一起移出 DOM，结算页与选歌页上「舞台里有几张」几乎恒为 0；
// 画布要是留在了舞台之外（挂在别处没摘）就看不见。所以结算 / 退出之后另按身份判断：游玩中记下这一块，之后它不得仍在文档里。

/** 游玩中调用一次（画布已在舞台里之后）：记下这一块游玩画布的身份，之后 `expectGameplayCanvasDetached` 按它判断。 */
export async function rememberGameplayCanvas(page: Page): Promise<void> {
  const found = await page.evaluate((sel) => {
    const el = document.querySelector(sel)
    ;(window as unknown as { __owGameplayCanvas?: Element }).__owGameplayCanvas = el ?? undefined
    return el !== null
  }, GAMEPLAY_CANVAS)
  expect(found, '记下游玩画布时舞台里应已有它').toBe(true)
}

/** 结算 / 退出之后：舞台里的游玩画布计数为 0，且游玩中记下的那一块已不在文档里（按身份，不数页上别的 canvas）。 */
export async function expectGameplayCanvasDetached(page: Page, message = '游玩画布已移出 DOM'): Promise<void> {
  await expect(gameplayCanvas(page), message).toHaveCount(0)
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const el = (window as unknown as { __owGameplayCanvas?: Element }).__owGameplayCanvas
          return el ? el.isConnected : 'unremembered'
        }),
      { message, timeout: 10_000 },
    )
    .toBe(false)
}
