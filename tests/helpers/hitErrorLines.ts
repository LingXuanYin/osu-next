// 342：误差条线的读数（测试钩子 `window.__owHitErrorLines`，见 `src/screens/hud/hitErrorLinesHook.ts`）。
// 线画在画布上，所以测试读模型状态：判定、纵向位置（0 上 → 1 下）、是否在快淡中。按创建顺序，与原来 DOM 里的顺序一致。
import type { Page } from '@playwright/test'

export interface HitErrorLineRead {
  readonly id: number
  readonly result: number
  readonly y: number
  readonly quick: boolean
  /** 创建与结束的时刻（`performance.now()`）。 */
  readonly startMs: number
  readonly endMs: number
  /** 线的中心在画布上的纵坐标（CSS 像素，画布顶为 0）：渲染器量的，不是测试自己算的。 */
  readonly centreYPx: number
}

/** 某一侧（`left` / `right` / `legacy` / `json<n>` / `playfield`）当前模型里的线。 */
export function readHitErrorLines(page: Page, side: string): Promise<HitErrorLineRead[]> {
  return page.evaluate((s) => {
    const meters = (window as unknown as { __owHitErrorLines?: () => { side: string; lines: unknown[] }[] }).__owHitErrorLines?.() ?? []
    return meters.filter((m) => m.side === s).flatMap((m) => m.lines)
  }, side) as Promise<HitErrorLineRead[]>
}
