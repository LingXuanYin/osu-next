import type { Page } from '@playwright/test'
import { waitForNextRenderFrame } from './gameplayReady'

/**
 * 暂停之后、读游玩区像素 / 断言之前，把暂停菜单藏掉，并等游玩光标与菜单光标淡完。**调用时游戏必须已经暂停**（调用方先等到 `data-play-state === 'paused'`）：光标只在暂停叠层盖住指针之后才淡出。
 *
 * 藏菜单用 `opacity:0`，不能用 `visibility:hidden`：后者让叠层退出命中测试，17e 之后光标按「指针下的元素」判显隐，于是把指针当成还停在舞台上，游玩光标不淡出、停在原处盖住要量的像素
 * （门禁 S9b 39f 量到 circle 直径 236 而不是 281.25，正是光标盖住上缘那一列）。产品里暂停叠层整屏吃悬停（官方 `GameplayMenuOverlay.cs:44`），悬停提供者换了，旧光标 `Hide`
 * （`GlobalCursorDisplay.cs:76-91`）、`PopOut` 淡到 0.05（`OsuCursorContainer.cs:129-139`，`POP_MAX_MS` 450 ms 内走完）。`opacity:0` 保留叠层的命中，用例里的光标于是照产品行为淡出。
 *
 * 读数：游玩光标 `window.__owOsuCursorLayer().cursor.alpha`（17c，只有 osu 渲染器装这个钩子，其余模式缺钩子按 0 算），菜单光标 `window.__owMenuCursor().alpha`（17e），都要 ≤ 0.06。
 * `opacity:0` 下 Playwright 仍把叠层算作可见，点 `pause-resume` 不会超时，不用先撤销样式。
 */
export async function hidePauseMenuForPixels(page: Page): Promise<void> {
  await page.addStyleTag({ content: '[data-testid="pause-menu"] { opacity: 0 !important; }' })
  await page.waitForFunction(
    () => {
      const w = window as unknown as { __owOsuCursorLayer?: () => { cursor: { alpha: number } }; __owMenuCursor?: () => { alpha: number } }
      return (w.__owOsuCursorLayer?.().cursor.alpha ?? 0) <= 0.06 && (w.__owMenuCursor?.().alpha ?? 0) <= 0.06
    },
    undefined,
    { timeout: 5000 },
  )
  await waitForNextRenderFrame(page)
}
