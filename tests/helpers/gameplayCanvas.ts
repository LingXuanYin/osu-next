import type { Locator, Page } from '@playwright/test'

// 217：游玩的 Pixi 画布 = `playfield-stage` 里的那一块 `<canvas>`（`PixiApp` 的 `lease()` 只把它挂进这个容器）。
// 205 起结算页的准确率圈（`results-accuracy-ring`）也是 `<canvas>`，所以按「页上全部 canvas」数会把它算进去；
// 按「排除 ring」的黑名单数则会在以后再加一张 canvas 时误数。这里按容器限定：页上有几张别的 canvas 都不影响计数。

/** 游玩画布的选择器。页内读用：`page.evaluate((sel) => document.querySelectorAll(sel).length, GAMEPLAY_CANVAS)`。 */
export const GAMEPLAY_CANVAS = '[data-testid="playfield-stage"] canvas'

/** 页上的游玩画布（`expect(...).toHaveCount(n)` 用）。 */
export function gameplayCanvas(page: Page): Locator {
  return page.locator(GAMEPLAY_CANVAS)
}
