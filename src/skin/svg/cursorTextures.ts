// 光标 + 拖尾：Q38 裁定默认对齐 lazer 现代默认 `UI/Cursor/{OsuCursor, CursorTrail}`，不是为兼容
// 旧位图皮肤而存在的 legacy 缩放/叠加实现。两者都**不参与** `.tint`——光标颜色是独立的皮肤/用户
// 设置项，不随谱面连击色变化（`config.ts` 的 `CursorExpand`/`CursorRotate` 等标志描述的是行为，
// 不是颜色来源）。

import { circle, defs, linearGradient, radialGradient, ring, svgDataUri } from './primitives.ts'
import { NEUTRAL_WHITE } from '../colours.ts'

// ---- 17c：内置光标（Argon）的各层（`ArgonCursor.cs:25-76`、`ArgonCursorTrail.cs`、`CursorRippleVisualiser.cs:102-105`，pinned-b11b274d）----
// 单位：渲染器把每张图画成下面的「显示尺寸」（osu 像素，随游玩区缩放）；SVG 里每 osu 像素取几个单位见各函数。
// 外环、内环共用同一块 56 单位的画布（28 osu px，`OsuCursor.SIZE`，`OsuCursor.cs:25`），因为官方内环是外环的子节点、跟着外环一起缩放。

/** 光标本体（外环、内环）的显示尺寸（osu px）。 */
export const CURSOR_RING_SIZE_OSU = 28
/** 中心点的显示尺寸（osu px）：直径 28 × 0.2 = 5.6（`ArgonCursor.cs:68`），画布留 0.2 px 的边，取 6。 */
export const CURSOR_DOT_SIZE_OSU = 6
/** 光晕的显示尺寸（osu px）：中心点半径 2.8 + 光晕在屏幕上伸出的 20 × 0.2 = 4（见 `argonCursorGlow`）= 6.8，直径 13.6，取整 14。 */
export const CURSOR_GLOW_SIZE_OSU = 14
/** 拖尾图的显示宽度（官方 `Texture.DisplayWidth`，`CursorTrail.cs:201`；本仓取 SVG 的逻辑尺寸 48）。拖尾的间距与片宽都以它为基准。 */
export const CURSOR_TRAIL_DISPLAY_WIDTH = 48
/** 涟漪环的显示尺寸（osu px）：`OsuHitObject.OBJECT_DIMENSIONS` = 128（`CursorRippleVisualiser.cs:104`）。 */
export const CURSOR_RIPPLE_SIZE_OSU = 128

/** 外环（官方 `ExpandTarget`，`ArgonCursor.cs:27-42`）：边框 6 px 的竖向渐变 + 暗填充（`Alpha 0.4`、`FC618F.Darken(0.6)` = 灰度 62.5%）。
 *  官方的粉红渐变（FC618F → BB1A41）取本站主题色：这里画无彩色的「上亮下暗」，渲染层乘 `--accent`。2 单位/px。 */
export function argonCursorRing(): string {
  const size = CURSOR_RING_SIZE_OSU * 2
  const c = size / 2
  const border = 6 * 2
  const gradient = linearGradient('g', [
    { offset: 0, colour: NEUTRAL_WHITE },
    { offset: 1, colour: 'hsl(0, 0%, 66%)' },
  ])
  const body =
    defs(gradient.defs) +
    circle(c, c, c - border / 2, { fill: 'hsl(0, 0%, 62.5%)', fillOpacity: 0.4 }) +
    ring(c, c, c - border / 2, gradient.ref, border)
  return svgDataUri(size, size, body)
}

/** 内环（`ArgonCursor.cs:43-60`）：白、边宽 2 px、不透明度 0.8。官方它是外环的子节点、与外环同尺寸；`CircularContainer` 的边框由遮罩着色器画在遮罩矩形的最外圈
 *  （`CompositeDrawable.DrawNode.cs:90-108` 的 `maskingInfo`），内环在外环自己的 6 px 渐变边之后画，所以这条 2 px 白边以 0.8 不透明度叠在渐变环的**最外缘**：
 *  外缘一圈细白边，往里是 4 px 渐变环。旧版画在渐变环内缘（半径 8 → 6 px），与官方相反。2 单位/px。 */
export function argonCursorInnerRing(): string {
  const size = CURSOR_RING_SIZE_OSU * 2
  const c = size / 2
  return svgDataUri(size, size, ring(c, c, c - 2, NEUTRAL_WHITE, 2 * 2, 0.8))
}

/** 中心点（`ArgonCursor.cs:63-69`）：白色实心圆，直径 5.6 px。4 单位/px：画布 24，半径 11.2。 */
export function argonCursorDot(): string {
  const size = CURSOR_DOT_SIZE_OSU * 4
  const c = size / 2
  return svgDataUri(size, size, circle(c, c, 2.8 * 4, { fill: NEUTRAL_WHITE }))
}

/** 光晕（`ArgonCursor.cs:70-75`：`EdgeEffectType.Glow`，`Radius = 20`，颜色 (171,255,255,100)，alpha 100/255 = 0.39）。
 *  半径 20 是**局部**单位：光点是 `Scale = 0.2` 的 `Circle`（`:68`），边缘效果在它自己的遮罩空间里算 —— `effectRect = MaskingRect.Inflate(Radius)`，再乘 `DrawInfo.Matrix` 画到屏幕
 *  （`CompositeDrawable.DrawNode.cs:123-125`，边缘效果的 `BlendRange` 也取 `Radius`，`:134`）。DrawInfo 里带着 0.2 的缩放，所以光晕在屏幕上只伸出 20 × 0.2 = 4 px，
 *  整个光点连光晕半径 2.8 + 4 = 6.8、直径 13.6。（旧版把 20 当成屏幕单位，画成 46 px 的大光斑，大了约 3.4 倍。）
 *  形状：中心点半径 2.8 以内保持 0.39，往外 4 px 平方衰减到 0（`AlphaExponent = 2`，`:135`）。官方的青白色取本站主题色，这里画无彩色，渲染层乘 `--accent-text`。4 单位/px。 */
export function argonCursorGlow(): string {
  const unitsPerPx = 4
  const size = CURSOR_GLOW_SIZE_OSU * unitsPerPx
  const c = size / 2
  const innerR = 2.8 * unitsPerPx
  const glowR = 20 * 0.2 * unitsPerPx
  const peak = 100 / 255
  const stops: Array<{ offset: number; colour: string; opacity: number }> = [{ offset: 0, colour: NEUTRAL_WHITE, opacity: Number(peak.toFixed(2)) }]
  for (let i = 0; i <= 8; i++) {
    stops.push({
      offset: Number(((innerR + (glowR * i) / 8) / c).toFixed(4)),
      colour: NEUTRAL_WHITE,
      opacity: Number((peak * (1 - i / 8) ** 2).toFixed(4)),
    })
  }
  stops.push({ offset: 1, colour: NEUTRAL_WHITE, opacity: 0 })
  const g = radialGradient('g', stops)
  return svgDataUri(size, size, defs(g.defs) + circle(c, c, c, { fill: g.ref }))
}

/** 涟漪的环（`RingPiece(3)`，`CursorRippleVisualiser.cs:102-105`；`RingPiece.cs:12-30`）：直径 128、边宽 3 的白环，边宽画在内侧。1 单位/px。 */
export function argonCursorRipple(): string {
  const size = CURSOR_RIPPLE_SIZE_OSU
  const c = size / 2
  return svgDataUri(size, size, ring(c, c, c - 3 / 2, NEUTRAL_WHITE, 3))
}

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
  const size = CURSOR_TRAIL_DISPLAY_WIDTH
  const c = size / 2
  const g = radialGradient('g', [
    { offset: 0, colour: NEUTRAL_WHITE, opacity: 0.4 },
    { offset: 1, colour: NEUTRAL_WHITE, opacity: 0 },
  ])
  const body = defs(g.defs) + circle(c, c, c, { fill: g.ref })
  return svgDataUri(size, size, body)
}
