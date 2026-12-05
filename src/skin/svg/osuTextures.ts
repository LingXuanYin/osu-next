// osu!standard 游玩物件纹理。几何比例常量（BORDER_THICKNESS 等）逐字取自官方
// `osu.Game.Rulesets.Osu/Skinning/Argon/ArgonMainCirclePiece.cs`
// （`git show pinned-b11b274d:osu.Game.Rulesets.Osu/Skinning/Argon/ArgonMainCirclePiece.cs`）——
// 这些是写在 .cs 里的纯数值公式，按 CLAUDE.md 版权判据可抄；层次结构（外暗填充/外亮渐变/
// 内暗渐变/内亮填充/描边）与官方一致，但**这里没有照抄 Argon 的具体绘制代码**（那是 CompositeDrawable
// + 逐帧动画 transform，属于渲染层，从零写），只借用了它公开的比例常量与"深-亮-深-亮-描边"五层结构
// 这个视觉设计思路，用纯静态 SVG 重新画出对应的静息帧。
//
// 命中圈数字（1/2/3/...）不在这里画：官方 Argon 本身也不是位图数字，是直接用 `OsuSpriteText`
// 画文字（`ArgonMainCirclePiece.number` 字段），属于渲染层职责（用 `--font-family-base` 画文字），
// 不是皮肤纹理——这与 07 号票要单独设计的 HUD 计分位图数字字体是两件不同的事，本文件不重复。

import { circle, defs, linearGradient, radialGradient, ring, svgDataUri } from './primitives.ts'
import { NEUTRAL_WHITE, TINT_BASE } from '../colours.ts'

const OBJECT_RADIUS = 64
const DIAMETER = OBJECT_RADIUS * 2 // 128，与官方 OsuHitObject.OBJECT_DIMENSIONS 的直径一致
const BORDER_THICKNESS = DIAMETER * (2 / 58) // 官方 ArgonMainCirclePiece.BORDER_THICKNESS 公式
const GRADIENT_THICKNESS = BORDER_THICKNESS * 2.5
const OUTER_GRADIENT_DIAMETER = DIAMETER - BORDER_THICKNESS * 4
const INNER_GRADIENT_DIAMETER = OUTER_GRADIENT_DIAMETER - GRADIENT_THICKNESS * 2
const INNER_FILL_DIAMETER = INNER_GRADIENT_DIAMETER - GRADIENT_THICKNESS * 2

/** 命中圈本体：会被 ruleset `.tint` 乘上连击色，全无彩色。四层「深填充→亮渐变→暗渐变→深填充」
 *  呼应 Argon 的层次，但纯几何重画，不含任何数字/描边。 */
export function hitcircleBody(): string {
  const c = DIAMETER / 2
  const outerG = radialGradient('outer', [
    { offset: 0, colour: TINT_BASE[0] },
    { offset: 1, colour: TINT_BASE[2] },
  ])
  const innerG = radialGradient('inner', [
    { offset: 0, colour: TINT_BASE[3] },
    { offset: 1, colour: TINT_BASE[4] },
  ])
  const body =
    defs(outerG.defs + innerG.defs) +
    circle(c, c, DIAMETER / 2 - 0.5, { fill: TINT_BASE[5] }) +
    circle(c, c, OUTER_GRADIENT_DIAMETER / 2, { fill: outerG.ref }) +
    circle(c, c, INNER_GRADIENT_DIAMETER / 2, { fill: innerG.ref }) +
    circle(c, c, INNER_FILL_DIAMETER / 2, { fill: TINT_BASE[5] })
  return svgDataUri(DIAMETER, DIAMETER, body)
}

/** 命中圈描边环：Argon 的 `RingPiece` 静息帧恒为白色（命中后才由渲染层做颜色 transform），
 *  永不参与 `.tint`。 */
export function hitcircleOverlay(): string {
  const c = DIAMETER / 2
  const r = DIAMETER / 2 - BORDER_THICKNESS / 2
  const body = ring(c, c, r, NEUTRAL_WHITE, BORDER_THICKNESS)
  return svgDataUri(DIAMETER, DIAMETER, body)
}

/**
 * #123：会被缩小显示的环形贴图（Argon 边框的各档、approach 圈）每边留的透明边（贴图单位；`RASTER_SCALE` 3 倍栅格下是 9 个光栅像素）。
 * 环的外缘若正好贴到贴图边缘，上下左右四个端点处的精灵四边形边界本身就是硬边，纹理过滤（含 mipmap）管不到；留一圈透明边，边缘的抗锯齿才落在贴图里面。
 * 渲染层按「画布边长 / 环的外径」放大精灵，屏上的环半径不变。
 */
export const RING_TEXTURE_PAD = 3

/** Argon 边框（`argonCircleBorder` / `argonCircleBorderFade` 各档）的画布边长：外径 128 + 两侧透明边 = 134。渲染层的精灵边长 = 外径 × 134 / 128。 */
export const ARGON_BORDER_CANVAS = DIAMETER + 2 * RING_TEXTURE_PAD

/** 预判圈的环宽（贴图单位 = 命中圈直径 / 128）：本仓自选，沿用 Argon 边框厚度的 1.1 倍（4.8552）。 */
const APPROACH_RING_WIDTH = BORDER_THICKNESS * 1.1
/**
 * 预判圈贴图的画布边长（贴图单位）。#123：官方 `DefaultApproachCircle.cs:24-26` 的目的是让环在撞上命中圈时消失、而不是盖到边框上，
 * 所以缩放收到 1 时环的**内缘**要正好落在命中圈的外缘（直径 128，半径 64）：环占 [64, 64 + 4.8552]，外缘 68.855，再留透明边 3，画布取 2 × ceil(71.855) = 144。
 * 渲染层按「画布单位 × 命中圈直径 / 128 × approach 缩放」定精灵的边长（`OsuPlayfieldRenderer` 的 `frameApproachCanvasRatio`），不是盲乘官方的 128/118。
 */
export const APPROACH_CIRCLE_CANVAS = 2 * Math.ceil(OBJECT_RADIUS + APPROACH_RING_WIDTH + RING_TEXTURE_PAD)

/** 预判圈：命中前从外侧收缩到命中圈边缘的圆环。满白、满不透明：颜色是 accent（`DefaultApproachCircle.cs:39`），由渲染层 `.tint`；
 *  0.9 的不透明度只在渲染层乘一次（`DrawableHitCircle.cs:190` 的 `FadeTo(0.9f, …)`）。#123 之前这里烘进了 88% 灰与 0.9，屏上只有官方的约 0.71 倍亮。 */
export function approachCircle(): string {
  const size = APPROACH_CIRCLE_CANVAS
  const c = size / 2
  const body = ring(c, c, OBJECT_RADIUS + APPROACH_RING_WIDTH / 2, NEUTRAL_WHITE, APPROACH_RING_WIDTH)
  return svgDataUri(size, size, body)
}

/**
 * 反向箭头：draft §2.5 明确列出的"必须自绘"三个例外之一（官方引用的是资源包贴图名，不可抄
 * 文件名，只能照抄它传达的几何——一个指向滑条尽头方向的实心三角）。tintable，随连击色染色。
 * 17f：朝右（+x），与导入皮肤的 `reversearrow` 同一个约定——渲染层把箭头旋转到朝向角（官方 `DrawableSliderRepeat.UpdateSnakingPosition`
 * 的 `Arrow.Rotation = atan2(…)`，图默认指向 +x）。内置外观目前画的是 `argon-reversearrow-*`，这张图只在导入皮肤缺 `reversearrow` 的回落里留着。
 */
export function reverseArrow(): string {
  const size = 64
  const side = size * 0.62
  const h = (side * Math.sqrt(3)) / 2
  const c = size / 2
  const d = `M ${c + (2 / 3) * h} ${c} L ${c - h / 3} ${c - side / 2} L ${c - h / 3} ${c + side / 2} Z`
  return svgDataUri(size, size, `<path d="${d}" fill="${TINT_BASE[0]}"/>`)
}

/** 跟随点（Argon 外观，没有导入皮肤时的内置样子）：两个右箭头，第二个在 X = 4 叠在第一个上；第一个乘 `Gray(0.2)`；
 *  整体竖向渐变 FC618F（顶）→ BB1A41（底）。出处 `osu.Game.Rulesets.Osu/Skinning/Argon/ArgonFollowPoint.cs:13-38`（渐变在 `:19`，灰度 0.2 在 `:28`，X = 4 在 `:34`）。
 *  渐变是固定色，所以 catalogue 里 `followpoint` 不是 tintable（连击色不乘它）。加色混合由渲染层设 `blendMode`（同 `:14`）。
 *  箭头是自绘的折线（不用 FontAwesome 字形），尺寸 8 × 8 的箭头在 12 × 8 的画布里错开 4。 */
const FOLLOW_POINT_TOP = { r: 0xfc, g: 0x61, b: 0x8f }
const FOLLOW_POINT_BOTTOM = { r: 0xbb, g: 0x1a, b: 0x41 }
const FOLLOW_POINT_FIRST_ARROW_GREY = 0.2

function hexScaled(c: { r: number; g: number; b: number }, k: number): string {
  return '#' + [c.r, c.g, c.b].map((v) => Math.round(v * k).toString(16).padStart(2, '0')).join('')
}

export function followPoint(): string {
  // 渐变按整个 12 × 8 的包围盒取（userSpaceOnUse，y 从 0 到 8），与官方父级上的 `ColourInfo.GradientVertical` 同一范围。
  // `primitives.ts` 的 linearGradient 用包围盒单位，每个箭头各拉一遍，这里不用。
  const gradient = (id: string, k: number): string =>
    `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="8">` +
    `<stop offset="0" stop-color="${hexScaled(FOLLOW_POINT_TOP, k)}"/>` +
    `<stop offset="1" stop-color="${hexScaled(FOLLOW_POINT_BOTTOM, k)}"/></linearGradient>`
  // 箭头的路径：8 × 8 的框，线宽 2.2，路径退后半个线宽（1.1），外缘正好落在框内。
  // 第一个箭头乘 Gray(0.2)：渐变是逐点线性插值，逐色道乘常数与先插值再乘等价，所以直接把色值乘 0.2 写进渐变。
  const arrow = (left: number, stroke: string): string =>
    `<path d="M ${left + 1.1} 1.1 L ${left + 6.9} 4 L ${left + 1.1} 6.9" fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`
  const body = defs(gradient('fpDim', FOLLOW_POINT_FIRST_ARROW_GREY) + gradient('fpTop', 1)) + arrow(0, 'url(#fpDim)') + arrow(4, 'url(#fpTop)')
  return svgDataUri(12, 8, body)
}

// ============================================================
// 17b S2b：Argon 命中圈的分层纹理（内置外观；导入皮肤走 `hitcircle` / `hitcircleoverlay` 那一路，不用这些）
// ============================================================
//
// 层序与几何照 `ArgonMainCirclePiece.cs:62-112`：外填充、外渐变、内渐变、内填充、kiai 光、数字（文字，渲染层画）、闪光、边框。
// 官方各层的颜色是「强调色 × 一个灰度系数」（`:137-142`：`Darken(a)` = 各色道乘 1/(1+a)，`Color4Extensions.cs:113`），所以这里每层画成对应灰度的无彩色图、由渲染层 `.tint` 乘强调色：
//   外填充、内填充 ×1/5（`Darken(4)`）；外渐变 竖向 ×1 → ×1/1.1（`GradientVertical(c, c.Darken(0.1))`）；内渐变 竖向 ×1/1.5 → ×1/1.6。
// 竖向渐变在 SVG 里用「对象包围盒、从上到下」（`linearGradient(…, 90)`），官方 `ColourInfo.GradientVertical(上, 下)` 同向。
// 每张图都在 128 × 128 的画布里（官方 `circle_size`），渲染层按同一个比例缩放，各层的相对大小因此不用在运行期再算。
// 这些都是纯几何重画，不含任何官方位图或字形。

const ARGON_FILL_GREY = 1 / 5
const ARGON_OUTER_GRADIENT_BOTTOM_GREY = 1 / 1.1
const ARGON_INNER_GRADIENT_TOP_GREY = 1 / 1.5
const ARGON_INNER_GRADIENT_BOTTOM_GREY = 1 / 1.6

/** 灰度系数 → 无彩色色值（S = 0）。 */
function greyOf(k: number): string {
  return `hsl(0, 0%, ${Math.round(k * 10000) / 100}%)`
}

/** 竖向（上 → 下）灰度渐变，上端系数 `top`、下端系数 `bottom`；可选地带上每端的不透明度。 */
function verticalGreyGradient(id: string, top: number, bottom: number, topOpacity?: number, bottomOpacity?: number): { defs: string; ref: string } {
  return linearGradient(
    id,
    [
      { offset: 0, colour: greyOf(top), opacity: topOpacity },
      { offset: 1, colour: greyOf(bottom), opacity: bottomOpacity },
    ],
    90,
  )
}

/** 外填充：`:65-72` 比圈小 1（避免渗出边框）的暗色圆，×1/5。 */
export function argonCircleOuterFill(): string {
  const c = DIAMETER / 2
  return svgDataUri(DIAMETER, DIAMETER, circle(c, c, (DIAMETER - 1) / 2, { fill: greyOf(ARGON_FILL_GREY) }))
}

/** 外渐变：`:73-78` 直径 `OUTER_GRADIENT_SIZE` 的圆，竖向 ×1 → ×1/1.1。命中后它缩小并变白（渲染层缩放 + tint）。 */
export function argonCircleOuterGradient(): string {
  const c = DIAMETER / 2
  const g = verticalGreyGradient('og', 1, ARGON_OUTER_GRADIENT_BOTTOM_GREY)
  return svgDataUri(DIAMETER, DIAMETER, defs(g.defs) + circle(c, c, OUTER_GRADIENT_DIAMETER / 2, { fill: g.ref }))
}

/** 内层：`:79-90` 内渐变（直径 `INNER_GRADIENT_SIZE`，竖向 ×1/1.5 → ×1/1.6）与其上的内填充（直径 `INNER_FILL_SIZE`，×1/5）。命中时两者一起 150 ms 淡出，所以画在同一张图里。 */
export function argonCircleInner(): string {
  const c = DIAMETER / 2
  const g = verticalGreyGradient('ig', ARGON_INNER_GRADIENT_TOP_GREY, ARGON_INNER_GRADIENT_BOTTOM_GREY)
  const body =
    defs(g.defs) +
    circle(c, c, INNER_GRADIENT_DIAMETER / 2, { fill: g.ref }) +
    circle(c, c, INNER_FILL_DIAMETER / 2, { fill: greyOf(ARGON_FILL_GREY) })
  return svgDataUri(DIAMETER, DIAMETER, body)
}

/** kiai 光：`:91-101` 圆形遮罩（直径 `circle_size`）里的白色矩形，渲染层乘强调色（`:139`）、加色混合、alpha 取 `kiaiFlashAlphaAt`。 */
export function argonCircleKiai(): string {
  const c = DIAMETER / 2
  return svgDataUri(DIAMETER, DIAMETER, circle(c, c, DIAMETER / 2, { fill: NEUTRAL_WHITE }))
}

// 边框的厚度档（17b S2b-F1）。官方 `RingPiece` 的边宽固定（`BORDER_THICKNESS`），命中后 `ResizeTo`（`ArgonMainCirclePiece.cs:195`）只改外径；
// Pixi 的精灵按整体缩放，环会跟着变细，所以边框做成 `ARGON_BORDER_BANK_COUNT` 张厚度不同的环：第 k 档的外径比（画布里的外径 / 128）取 `r_k`，
// 纹理里的边宽取 `BORDER_THICKNESS / r_k`；精灵缩到外径比 r 时，屏上的边宽 = 纹理边宽 × r，选最接近 r 的那一档，屏上边宽 = `BORDER_THICKNESS × r / r_k`，与目标 `BORDER_THICKNESS` 的偏差不超过半个档距 /
// 最小档的外径比（0.019 / 0.81 = 2.35%；不分档时缩到最小处偏差是 −19.1%）。
// 档位覆盖的外径比范围：1（命中前）到 `ARGON_BORDER_BANK_MIN_RATIO`（命中后 OutElasticHalf 的最小外径 103.564 / 128 = 0.8091，取 0.81）。
/** 边框厚度档的数目（第 0 档就是命中前的原尺寸）。 */
export const ARGON_BORDER_BANK_COUNT = 6
/** 最后一档的外径比。 */
export const ARGON_BORDER_BANK_MIN_RATIO = 0.81

/** 第 `index` 档的外径比：1 → `ARGON_BORDER_BANK_MIN_RATIO` 等距。 */
export function argonBorderBankRatio(index: number): number {
  return 1 - ((1 - ARGON_BORDER_BANK_MIN_RATIO) * index) / (ARGON_BORDER_BANK_COUNT - 1)
}

/** 精灵的外径比为 `ratio`（外径 / 128）时用哪一档：最接近的那档，超出范围的取两端。不分配。 */
export function argonBorderBankIndex(ratio: number): number {
  const k = Math.round(((1 - ratio) / (1 - ARGON_BORDER_BANK_MIN_RATIO)) * (ARGON_BORDER_BANK_COUNT - 1))
  return Math.max(0, Math.min(ARGON_BORDER_BANK_COUNT - 1, k))
}

/** 纹理总表里的名字：第 0 档沿用原名，其余加档号。 */
export function argonBorderBankName(base: 'argon-circle-border' | 'argon-circle-borderfade', index: number): string {
  return index === 0 ? base : `${base}-${index}`
}

/** 第 `index` 档的纹理边宽（画布像素）：屏上边宽要等于 `BORDER_THICKNESS`，精灵缩到 `r_k` 时纹理里要画 `BORDER_THICKNESS / r_k`。 */
function borderBankThickness(index: number): number {
  return BORDER_THICKNESS / argonBorderBankRatio(index)
}

/**
 * 边框：`:111`（`RingPiece(BORDER_THICKNESS)`，`RingPiece.cs:14-31`）直径 `circle_size`、边宽 `BORDER_THICKNESS` 的白环（第 0 档）。
 * 命中后渲染层把它 tint 成强调色并缩小，缩小时换成边宽更大的档（见上面的厚度档说明），屏上边宽保持不变。
 */
export function argonCircleBorder(bank = 0): string {
  const c = ARGON_BORDER_CANVAS / 2
  const thickness = borderBankThickness(bank)
  return svgDataUri(ARGON_BORDER_CANVAS, ARGON_BORDER_CANVAS, ring(c, c, DIAMETER / 2 - thickness / 2, NEUTRAL_WHITE, thickness))
}

/**
 * 边框的竖向 alpha 渐变层：同一个环，alpha 自上（1）而下（0）线性变化。命中后边框的颜色要过渡到 `GradientVertical(accent.Opacity(0.5), accent.Opacity(0))`（`:188-191`），
 * 竖向变化的只有 alpha，一张 Pixi 精灵画不出来；渲染层用「一层均匀 alpha 的 `argonCircleBorder` + 这一层」两层同色叠出来（算式见 `osuFeedbackCurves.ts` 的 `splitVerticalAlpha`）。
 * 厚度档同 `argonCircleBorder`，两层在同一时刻用同一档。
 */
export function argonCircleBorderFade(bank = 0): string {
  const c = ARGON_BORDER_CANVAS / 2
  const thickness = borderBankThickness(bank)
  const g = linearGradient(
    'bf',
    [
      { offset: 0, colour: NEUTRAL_WHITE, opacity: 1 },
      { offset: 1, colour: NEUTRAL_WHITE, opacity: 0 },
    ],
    90,
  )
  return svgDataUri(ARGON_BORDER_CANVAS, ARGON_BORDER_CANVAS, defs(g.defs) + ring(c, c, DIAMETER / 2 - thickness / 2, g.ref, thickness))
}

/** 闪光（`FlashPiece`，`:243-274`）：直径 `OBJECT_RADIUS`（64）的圆，`EdgeEffect` 是发光，半径 `OBJECT_RADIUS × (HitLighting ? 1.2 : 0.6)`（`:271`；设置「命中光效」开 / 关）。 */
const FLASH_SHAPE_RADIUS = OBJECT_RADIUS / 2
const FLASH_GLOW_RADIUS = OBJECT_RADIUS * 1.2
const FLASH_GLOW_RADIUS_DIM = OBJECT_RADIUS * 0.6

/**
 * 闪光的发光图：圆内 alpha 1，圆外沿半径线性取 (1 − d / R)，再平方（framework 的发光边缘：`CompositeDrawable.DrawNode.cs:134-137` 把 `BlendRange` 设成发光半径来出线性渐变，
 * `AlphaExponent = 2`，`sh_Masking.h:110` 的 `pow(alphaFactor, g_AlphaExponent)`）。用 8 段折线逼近这条二次曲线。白色，渲染层乘强调色、加色混合。
 * 画布边长 = 2 × ceil(圆半径 32 + 发光半径)：开 → 218（发光半径 76.8），关 → 142（发光半径 38.4）。
 */
function flashGlow(glowRadius: number): string {
  const canvas = 2 * Math.ceil(FLASH_SHAPE_RADIUS + glowRadius)
  const c = canvas / 2
  const stops: Array<{ offset: number; colour: string; opacity: number }> = [
    { offset: 0, colour: NEUTRAL_WHITE, opacity: 1 },
    { offset: round4(FLASH_SHAPE_RADIUS / c), colour: NEUTRAL_WHITE, opacity: 1 },
  ]
  const steps = 8
  for (let i = 1; i <= steps; i++) {
    const u = i / steps // 发光带里走过的比例
    stops.push({ offset: round4((FLASH_SHAPE_RADIUS + glowRadius * u) / c), colour: NEUTRAL_WHITE, opacity: round4((1 - u) * (1 - u)) })
  }
  const g = radialGradient('fl', stops)
  return svgDataUri(canvas, canvas, defs(g.defs) + circle(c, c, c, { fill: g.ref }))
}

/** 设置「命中光效」开（缺省）时的闪光：发光半径 1.2 倍，画布 218。 */
export function argonCircleFlash(): string {
  return flashGlow(FLASH_GLOW_RADIUS)
}

/** 设置「命中光效」关时的闪光：发光半径 0.6 倍，画布 142（`ArgonMainCirclePiece.cs:271`）。 */
export function argonCircleFlashDim(): string {
  return flashGlow(FLASH_GLOW_RADIUS_DIM)
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000
}

/**
 * Argon 跟随圈（`ArgonFollowCircle.cs:28-60`）：直径 128 的圆形遮罩，边宽 4、内填充 alpha 0.3、加色混合，边框与填充同一条竖向渐变 强调色 → 强调色.Darken(0.5)（×1 → ×1/1.5）。
 * 画成无彩色的白 → 灰（0.667）竖向渐变，渲染层乘强调色、设加色混合。边框盖在填充之上，边框内侧是 alpha 1（官方边框区域不透出填充）。
 */
export function argonFollowCircle(): string {
  const size = 128
  const c = size / 2
  const fill = verticalGreyGradient('ff', 1, 1 / 1.5, 0.3, 0.3)
  const edge = verticalGreyGradient('fe', 1, 1 / 1.5)
  const body = defs(fill.defs + edge.defs) + circle(c, c, c, { fill: fill.ref }) + ring(c, c, c - 2, edge.ref, 4)
  return svgDataUri(size, size, body)
}

/** 判定环爆的小环、大环（`ArgonJudgementPiece.cs:101-145`）：外径 9 / 14、边宽 4 的白环（`RingPiece(4)` 缩成对应尺寸）。渲染层乘判定色、加色混合。 */
function argonJudgementRing(outer: number): string {
  const c = outer / 2
  return svgDataUri(outer, outer, ring(c, c, outer / 2 - 2, NEUTRAL_WHITE, 4))
}
export function argonJudgementRingSmall(): string {
  return argonJudgementRing(9)
}
export function argonJudgementRingLarge(): string {
  return argonJudgementRing(14)
}

/** Argon 滑条 tick miss 的圆点（`ArgonJudgementPieceSliderTickMiss.cs:31-38`）：直径 `ArgonSliderScorePoint.SIZE`（12）的实心圆，渲染层乘判定结果色、加色混合。 */
export function argonJudgementDot(): string {
  return svgDataUri(12, 12, circle(6, 6, 6, { fill: NEUTRAL_WHITE }))
}

/** 滑条球：跟 hitcircle 内层同一套灰阶渐变，尺寸更小、无描边——沿滑条路径移动的实心指示点。 */
export function sliderBall(): string {
  const size = 96
  const c = size / 2
  const g = radialGradient('g', [
    { offset: 0, colour: TINT_BASE[0] },
    { offset: 1, colour: TINT_BASE[3] },
  ])
  const body = defs(g.defs) + circle(c, c, c - 2, { fill: g.ref }) + ring(c, c, c - 2, NEUTRAL_WHITE, 2)
  return svgDataUri(size, size, body)
}

/** 滑条跟随圈：跟随光标显示"仍在滑条判定范围内"的外圈，白色未染色（跟 hitcircleOverlay 同理，
 *  这是状态提示而非可自定义外观的物件本体）。 */
export function sliderFollowCircle(): string {
  const size = 160
  const c = size / 2
  const body = ring(c, c, c - 3, NEUTRAL_WHITE, 3, 0.8)
  return svgDataUri(size, size, body)
}

/** 转盘光碟主体：会随连击色/accent 染色的填充圆盘。 */
export function spinnerDisc(): string {
  const size = 256
  const c = size / 2
  const g = radialGradient('g', [
    { offset: 0, colour: TINT_BASE[1] },
    { offset: 0.85, colour: TINT_BASE[3] },
    { offset: 1, colour: TINT_BASE[4] },
  ])
  const body = defs(g.defs) + circle(c, c, c - 4, { fill: g.ref })
  return svgDataUri(size, size, body)
}

/**
 * 转盘外圈光效弧：draft §2.5 第二个"必须自绘"例外（官方转盘光效弧同样引用非 MIT 贴图/着色器）。
 * 画成固定白色细圆环，永不 tint——转速/进度相关的角度动画由渲染层用 stroke-dasharray 或旋转
 * transform 驱动，这里只给静态满环。
 */
export function spinnerRing(): string {
  const size = 300
  const c = size / 2
  const body = ring(c, c, c - 3, NEUTRAL_WHITE, 3, 0.9)
  return svgDataUri(size, size, body)
}

/** 转盘中心柔光：径向渐变到透明，白色，不参与 tint（模拟一层氛围光晕，不是任何具体物件的贴图）。 */
export function spinnerGlow(): string {
  const size = 200
  const c = size / 2
  const g = radialGradient('g', [
    { offset: 0, colour: NEUTRAL_WHITE, opacity: 0.5 },
    { offset: 1, colour: NEUTRAL_WHITE, opacity: 0 },
  ])
  const body = defs(g.defs) + circle(c, c, c, { fill: g.ref })
  return svgDataUri(size, size, body)
}

// ============================================================
// 17f：内置转盘（Argon，`ArgonSpinnerDisc.cs`、`ArgonSpinnerTicks.cs`）与滑条球、折返箭头的自绘图
// ============================================================
//
// 都是纯几何重画，不含官方位图或字形；官方里引用资源包贴图名的部分（折返箭头的边饰 `repeat-edge-piece`、进度弧的辉光贴图 / 着色器）不可抄，这里自绘。
// 逻辑画布的 1 个单位就是 1 个 osu!px，渲染层把精灵放到对应的 osu 尺寸上（再乘画布比例）。

/** 官方 `ArgonMainCirclePiece.OUTER_GRADIENT_SIZE`（≈ 110.345）与 `GRADIENT_THICKNESS`（≈ 11.034）。滑条球、折返箭头边饰、滑条体的几何都用它们。 */
export const ARGON_OUTER_GRADIENT_SIZE = OUTER_GRADIENT_DIAMETER
export const ARGON_GRADIENT_THICKNESS = GRADIENT_THICKNESS

/** 转盘填充圆（`ArgonSpinnerDisc.cs:79-93`）的画布：盘内填充圆的直径 368（盘 384 − 2 × 8 的内边距）、`EdgeEffect.Shadow` 半径 40，整张图 448。图按 1/4 比例画（半径 46 + 发光 10 = 56），渲染层放大 4 倍；平滑渐变，放大不糊。 */
export const ARGON_SPINNER_FILL_TEXTURE_SCALE = 4
export const ARGON_SPINNER_FILL_FULL_SIZE = 448
/**
 * 填充圆：圆内 alpha 1，圆外发光半径 40 内按 (1 − d / R)² 衰减（同 `argonCircleFlash` 的发光曲线，framework 的边缘发光）。白色，渲染层乘设计令牌色、按填充圆透明度（0.2–0.6）淡显。
 */
export function argonSpinnerFill(): string {
  const size = ARGON_SPINNER_FILL_FULL_SIZE / ARGON_SPINNER_FILL_TEXTURE_SCALE
  const c = size / 2
  const shape = 184 / ARGON_SPINNER_FILL_TEXTURE_SCALE
  const glow = 40 / ARGON_SPINNER_FILL_TEXTURE_SCALE
  const stops: Array<{ offset: number; colour: string; opacity: number }> = [
    { offset: 0, colour: NEUTRAL_WHITE, opacity: 1 },
    { offset: round4(shape / c), colour: NEUTRAL_WHITE, opacity: 1 },
  ]
  const steps = 8
  for (let i = 1; i <= steps; i++) {
    const u = i / steps
    stops.push({ offset: round4((shape + glow * u) / c), colour: NEUTRAL_WHITE, opacity: round4((1 - u) * (1 - u)) })
  }
  const g = radialGradient('sf', stops)
  return svgDataUri(size, size, defs(g.defs) + circle(c, c, c, { fill: g.ref }))
}

/** 刻度（`ArgonSpinnerTicks.cs:30-53`）：30 × 5 的圆角条（圆角 5 > 半高，即胶囊）、2 宽白边、`EdgeEffect.Shadow` 白 0.2 半径 30。画布四周各留 30 放发光。 */
export const ARGON_SPINNER_TICK_WIDTH = 30
export const ARGON_SPINNER_TICK_HEIGHT = 5
export const ARGON_SPINNER_TICK_GLOW = 30
export function argonSpinnerTick(): string {
  const w = ARGON_SPINNER_TICK_WIDTH
  const h = ARGON_SPINNER_TICK_HEIGHT
  const pad = ARGON_SPINNER_TICK_GLOW
  // 发光：30 层逐层外扩的胶囊，每层 0.2 / 30，累计在条边上约 0.2，向外线性衰减到 0（层数多到每层只差 1–2 个灰阶，肉眼看不出分层；第一轮视觉验证里 10 层有可见的圈带）。
  const layers = 30
  let body = ''
  for (let i = layers; i >= 1; i--) {
    const d = (pad * i) / layers
    body += `<rect x="${round4(pad - d)}" y="${round4(pad - d)}" width="${round4(w + 2 * d)}" height="${round4(h + 2 * d)}" rx="${round4(h / 2 + d)}" fill="${NEUTRAL_WHITE}" fill-opacity="${round4(0.2 / layers)}"/>`
  }
  // 条本身：白边 2（画在内侧），里面透明（官方里面是透明度 0 的方块）。
  body += `<rect x="${pad + 1}" y="${pad + 1}" width="${w - 2}" height="${h - 2}" rx="${(h - 2) / 2}" fill="none" stroke="${NEUTRAL_WHITE}" stroke-width="2"/>`
  return svgDataUri(w + 2 * pad, h + 2 * pad, body)
}

/**
 * 滑条球的填充（`ArgonSliderBall.cs:19-45`）：直径 `OUTER_GRADIENT_SIZE` 的圆，竖向渐变 上沿 ×1 → 下沿 ×1/1.5（官方 `GradientVertical(accent, accent.Darken(0.5))`）。
 * 画成无彩色的白 → 灰，渲染层乘连击色；渐变方向不随球旋转，所以这张图不转，只有方向标记转。
 */
export function argonSliderBallFill(): string {
  const size = OUTER_GRADIENT_DIAMETER
  const c = size / 2
  const g = verticalGreyGradient('bf', 1, 1 / 1.5)
  return svgDataUri(size, size, defs(g.defs) + circle(c, c, c, { fill: g.ref }))
}

/** 滑条球的白边（`BorderThickness = GRADIENT_THICKNESS`，画在圆内侧）。永不 tint。 */
export function argonSliderBallBorder(): string {
  const size = OUTER_GRADIENT_DIAMETER
  const c = size / 2
  return svgDataUri(size, size, ring(c, c, c - GRADIENT_THICKNESS / 2, NEUTRAL_WHITE, GRADIENT_THICKNESS))
}

/** 滑条球的方向标记：官方是 48 的 `AngleRight` 图标缩放 (0.6, 0.8)，即 28.8 × 38.4；这里自绘一个同尺寸包围盒的白色单箭头（朝右）。 */
export const ARGON_SLIDER_BALL_ARROW_WIDTH = 48 * 0.6
export const ARGON_SLIDER_BALL_ARROW_HEIGHT = 48 * 0.8
export function argonSliderBallArrow(): string {
  const w = ARGON_SLIDER_BALL_ARROW_WIDTH
  const h = ARGON_SLIDER_BALL_ARROW_HEIGHT
  const stroke = 5.4
  const body = `<path d="M ${round4(stroke / 2 + 3)} ${round4(stroke / 2 + 2)} L ${round4(w - stroke / 2 - 3)} ${round4(h / 2)} L ${round4(stroke / 2 + 3)} ${round4(h - stroke / 2 - 2)}" fill="none" stroke="${NEUTRAL_WHITE}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>`
  return svgDataUri(w, h, body)
}

/** 折返箭头的胶囊（`ArgonReverseArrow.cs:49-55`）：40 × 20 的白色 `Circle`。永不 tint。 */
export function argonReverseArrowCapsule(): string {
  return svgDataUri(40, 20, `<rect x="0" y="0" width="40" height="20" rx="10" fill="${NEUTRAL_WHITE}"/>`)
}

/** 折返箭头的图标（`AngleDoubleRight`，尺寸 16，`:56-61`）：自绘的白色双箭头，渲染层乘「连击色 Darken(4)」（÷ 5）。 */
export function argonReverseArrowIcon(): string {
  const stroke = 2.6
  const chevron = (x0: number): string => `<path d="M ${x0} 2.6 L ${x0 + 4.6} 8 L ${x0} 13.4" fill="none" stroke="${NEUTRAL_WHITE}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>`
  return svgDataUri(16, 16, chevron(3.2) + chevron(8.4))
}

/**
 * 折返箭头的边饰：官方是资源包里的 `Gameplay/osu/repeat-edge-piece`（不可抄，也不在参照树里），直径 `OUTER_GRADIENT_SIZE`，循环里沿箭头局部 x 轴位移 0 → −12。
 * 这里自绘一个同尺寸的原创边饰：圈边上在箭头身后（−x）的一段白弧，宽 `BORDER_THICKNESS`，永不 tint。
 * 位置的依据：官方循环里这一件按「move_out」向 −x 位移 12（`ArgonReverseArrow.cs:95-112`，箭头默认朝 +x），位移方向是「向外」，所以它在身后；
 * 折返总在滑条端点、箭头指向路径内侧，身后正是滑条端点的圆头，这段弧与滑条体圆头的边缘重合。第一轮视觉验证里原先画在前方（浮在滑条体里面），改到身后。
 */
export function argonReverseArrowEdge(): string {
  const size = OUTER_GRADIENT_DIAMETER
  const c = size / 2
  const r = c - BORDER_THICKNESS / 2
  const half = (Math.PI / 180) * 38
  const x1 = c - r * Math.cos(half)
  const y1 = c + r * Math.sin(half)
  const x2 = c - r * Math.cos(half)
  const y2 = c - r * Math.sin(half)
  const body = `<path d="M ${round4(x1)} ${round4(y1)} A ${round4(r)} ${round4(r)} 0 0 1 ${round4(x2)} ${round4(y2)}" fill="none" stroke="${NEUTRAL_WHITE}" stroke-width="${round4(BORDER_THICKNESS)}" stroke-linecap="round"/>`
  return svgDataUri(size, size, body)
}
