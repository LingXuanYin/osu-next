// 无背景图时的兜底渐变（CSS 版）。选歌页的大背景与过渡屏的缩略图兜底共用，颜色取游玩画面 Pixi 背景用的同一份常量
// （`src/engine/backdrop/layout.ts` 的 `FALLBACK_INNER_RGB` / `FALLBACK_OUTER_RGB`，裁定 5「同一份常量，不另画一份」）。
// 几何与 `fallbackGradientGeometry` 同一个：圆心 (50%, 40%)，半径 = 圆心到最远角（CSS 的 `circle farthest-corner`）。

import { FALLBACK_INNER_RGB, FALLBACK_OUTER_RGB } from '../../engine/backdrop/layout.ts'

export function fallbackGradientCss(): string {
  return `radial-gradient(circle farthest-corner at 50% 40%, rgb(${FALLBACK_INNER_RGB.join(' ')}), rgb(${FALLBACK_OUTER_RGB.join(' ')}))`
}
