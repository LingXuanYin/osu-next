// 43q 段 1：无背景图时的兜底渐变（选歌页与过渡屏共用）。颜色是 `src/app.css` 的 `--gray-800: hsl(245 9% 16%)` / `--gray-950: hsl(245 10% 6%)`
// 换算成 sRGB 8 位的值（`src/engine/backdrop/layout.ts`，游玩画面 Pixi 背景用同一份）；几何 = 圆心 (50%, 40%)、`farthest-corner` 的圆
// （`fallbackGradientGeometry` 的半径 = 圆心到最远角的距离）。
// 期望值手算：
//   hsl(245 9% 16%)：a = 0.09 × 0.16 = 0.0144；R = 0.16 − 0.0144 × (5/6) = 0.148 → 37.74 → 38；G = 0.16 − 0.0144 × 1 = 0.1456 → 37.13 → 37；
//                    B = 0.16 + 0.0144 = 0.1744 → 44.47 → 44。
//   hsl(245 10% 6%)：a = 0.1 × 0.06 = 0.006；R = 0.06 − 0.006 × (5/6) = 0.055 → 14.03 → 14；G = 0.054 → 13.77 → 14；B = 0.066 → 16.83 → 17。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fallbackGradientCss } from './fallbackGradient.ts'

test('兜底渐变：圆心 50% 40%、farthest-corner 的圆，内 rgb(38 37 44) → 外 rgb(14 14 17)', () => {
  assert.equal(fallbackGradientCss(), 'radial-gradient(circle farthest-corner at 50% 40%, rgb(38 37 44), rgb(14 14 17))')
})
