// 光标 + 拖尾：Q38 裁定默认对齐 lazer 现代默认 `UI/Cursor/{OsuCursor, CursorTrail}`，不是为兼容
// 旧位图皮肤而存在的 legacy 缩放/叠加实现。两者都**不参与** `.tint`——光标颜色是独立的皮肤/用户
// 设置项，不随谱面连击色变化（`config.ts` 的 `CursorExpand`/`CursorRotate` 等标志描述的是行为，
// 不是颜色来源）。

import { circle, defs, radialGradient, ring, svgDataUri } from './primitives.ts'
import { NEUTRAL_WHITE } from '../colours.ts'

/** 光标：柔光外圈 + 实心内点，白色。渲染层可用皮肤/用户配置的强调色再乘一层，
 *  但静息纹理本身是中性色，不预设任何主题色。 */
export function cursor(): string {
  const size = 64
  const c = size / 2
  const glow = radialGradient('glow', [
    { offset: 0, colour: NEUTRAL_WHITE, opacity: 0.55 },
    { offset: 1, colour: NEUTRAL_WHITE, opacity: 0 },
  ])
  const body =
    defs(glow.defs) +
    circle(c, c, c, { fill: glow.ref }) +
    circle(c, c, size * 0.12, { fill: NEUTRAL_WHITE }) +
    ring(c, c, size * 0.12, NEUTRAL_WHITE, 1.5, 0.6)
  return svgDataUri(size, size, body)
}

/** 拖尾单帧：径向渐变到透明的柔光点，渲染层沿光标历史路径按时间间隔戳印多份、整体做 alpha 衰减。 */
export function cursorTrail(): string {
  const size = 48
  const c = size / 2
  const g = radialGradient('g', [
    { offset: 0, colour: NEUTRAL_WHITE, opacity: 0.4 },
    { offset: 1, colour: NEUTRAL_WHITE, opacity: 0 },
  ])
  const body = defs(g.defs) + circle(c, c, c, { fill: g.ref })
  return svgDataUri(size, size, body)
}
