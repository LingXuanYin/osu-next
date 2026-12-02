// 43q 段 1：无背景图时的兜底渐变（选歌页与过渡屏共用）。颜色是 `src/app.css` 的 `--gray-800: #161820` / `--gray-950: #0d0e13`
// 换算成 sRGB 8 位的值（`src/engine/backdrop/layout.ts`，游玩画面 Pixi 背景用同一份）；几何 = 圆心 (50%, 40%)、`farthest-corner` 的圆
// （`fallbackGradientGeometry` 的半径 = 圆心到最远角的距离）。
// 期望值：十六进制逐字节读出：#161820 = (22, 24, 32)，#0d0e13 = (13, 14, 19)。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fallbackGradientCss } from './fallbackGradient.ts'

test('兜底渐变：圆心 50% 40%、farthest-corner 的圆，内 rgb(22 24 32) → 外 rgb(13 14 19)', () => {
  assert.equal(fallbackGradientCss(), 'radial-gradient(circle farthest-corner at 50% 40%, rgb(22 24 32), rgb(13 14 19))')
})
