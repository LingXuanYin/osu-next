import type { Page } from '@playwright/test'

/**
 * 点完「开始」后把指针停到视口左缘，离开过渡屏右栏的视觉组。
 * 「开始」在选歌页右侧，指针留在原处，750 ms 后右栏滑进来正好盖在它下面；官方 `InputManager` 每帧重算悬停
 * （`InputManager.cs:498-504`），`PlayerLoader.cs:514-537` 见到 `HoveredDrawables.Contains(VisualSettings)` 就预览用户的 dim / 模糊
 * （背景压暗 0.7、σ 0、亮度 1），`PlayerLoader.cs:136-145` 的悬停闸又把放行拖后（再等闲置 1500 ms 与去抖 500 ms）：
 * 本机 1280 × 720 下读到指针 (1169, 377)、视觉组 (1018–1258, 60–396)，起局被拖过 5 s，只等默认 5 s 的 `hud-health` 就超时。16e 之前过渡屏没有右栏，不用躲。
 *
 * 不用于要测过渡屏悬停闸、右栏交互、闲置计时（指针不动本身是输入）的用例：16b / 16d / 16e 一族与带手动钟面的用例保持原样。
 */
export async function parkPointerOffLoaderColumn(page: Page): Promise<void> {
  await page.mouse.move(8, 360)
}
