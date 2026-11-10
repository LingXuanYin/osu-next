// mania Argon 内置外观的纹理烘焙（运行期逐像素生成，不读任何文件；纯函数，不 import Pixi）。
//
// 输出是「预乘 alpha 的灰度图」：像素 = (L × A, L × A, L × A, A)，L 是明度、A 是覆盖率。颜色由渲染器给精灵的 `tint` 上（槽位色，开时值着色时再乘节拍色），
// 所以每个宽度只要一张图，同宽度的音符能批成一次绘制（票面 L10、`CLAUDE.md` 「会被 tint 的元素必须画成无彩色」）。
// 取样点是纹素中心；边缘抗锯齿用有符号距离（宽 1 个纹素）。尺寸 = 逻辑尺寸 × `S`（分辨率倍数，渲染器取 3，显示时缩回逻辑尺寸）。
//
// 官方依据（pinned-b11b274d，R/Skinning/Argon/）：
//   - 音符 `ArgonNotePiece.cs`：高 42、强调区占 0.82、圆角 3.4（:21-23）；阴影盒 GradientVertical(黑 α0, 黑) 铺满（:40-44）；强调区 GradientVertical(accent.Lighten(0.1), accent)（:106-112）；
//     底边白条 Circle 高 6.8（:61-67）；图标 SpriteIcon 的位置 Y = 4、缩放 (1, 0.7)（:72-82）；整块 Masking、圆角 3.4（:30-36）。
//   - 长条头 `ArgonHoldNoteHeadPiece.cs:12-18`：图标是圆 20 × 5，Y = 2。
//   - 长条尾 `ArgonHoldNoteTailPiece.cs:44-76`：阴影盒高 0.9、强调区（0.82）底色 accent.Darken(0.6)、再叠一层 Additive 的 GradientVertical(accent α0.4, accent α0) 占强调区上半。
//
// **已知偏离**（写在这里，不另登记）：
//   - 强调区的竖直渐变 accent.Lighten(0.1) → accent 用明度梯度近似：顶 L = 1，底 L = 1/1.1，渲染器的 tint = accent × 1.1（逐通道夹到 1）。
//     通道乘 1.1 不超过 1 时与官方逐值相同；超过 1 的通道在底部偏暗（官方底部是 accent 本身）。本站配色令牌的通道都不超过 0.909，所以实际没有这个偏差。
//   - 图标字形（官方是 FontAwesome 的 AngleDown，字族名不可抄）自绘成 V 形折线；尺寸取字形的目测值（宽约 11、高约 4.6，笔画 2.6）。
//   - 长条尾的 Additive 渐变（accent × 0.4 叠在 accent × 0.625 上）与底色同乘 accent，所以合成明度 = 0.625 + 0.4 × (1 − t)，烘进同一张图（顶部超过 1 的部分夹住）。

import { ARGON_NOTE_ACCENT_RATIO, ARGON_NOTE_HEIGHT } from './argonStage.ts'

/** 预乘 alpha 的 RGBA 位图。 */
export interface ArgonBitmap {
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
}

const NOTE_H = ARGON_NOTE_HEIGHT
const ACCENT_H = NOTE_H * ARGON_NOTE_ACCENT_RATIO
const BOX_TOP = NOTE_H - ACCENT_H
const CORNER = 3.4
const BAR_H = CORNER * 2
/** 强调区底部的明度（= 1 / Lighten 系数 1.1）。 */
const BODY_BOTTOM_L = 1 / 1.1
/** 长条尾底色的明度（Darken(0.6) = 1 / 1.6）。 */
const TAIL_BASE_L = 1 / 1.6
const TAIL_GLOW_ALPHA = 0.4
const TAIL_SHADOW_H = NOTE_H * 0.9

/** 圆角矩形 [0, w] × [0, h] 的有符号距离（内部为负），点 (x, y) 以逻辑单位计。 */
function sdRoundedRect(x: number, y: number, w: number, h: number, r: number): number {
  const rr = Math.min(r, w / 2, h / 2)
  const qx = Math.abs(x - w / 2) - (w / 2 - rr)
  const qy = Math.abs(y - h / 2) - (h / 2 - rr)
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr
}

/** 抗锯齿覆盖率：距离 d（逻辑单位）、抗锯齿宽 aa（= 1 个纹素）。 */
function coverage(d: number, aa: number): number {
  const c = 0.5 - d / aa
  return c <= 0 ? 0 : c >= 1 ? 1 : c
}

function rrCoverage(x: number, y: number, w: number, h: number, r: number, aa: number): number {
  return coverage(sdRoundedRect(x, y, w, h, r), aa)
}

function create(width: number, height: number): { bitmap: ArgonBitmap; put: (i: number, j: number, luminance: number, alpha: number) => void } {
  const data = new Uint8Array(width * height * 4)
  const put = (i: number, j: number, luminance: number, alpha: number): void => {
    const o = (j * width + i) * 4
    const a = alpha <= 0 ? 0 : alpha >= 1 ? 1 : alpha
    const p = Math.round(255 * Math.min(1, Math.max(0, luminance)) * a)
    data[o] = p
    data[o + 1] = p
    data[o + 2] = p
    data[o + 3] = Math.round(255 * a)
  }
  return { bitmap: { width, height, data }, put }
}

/** 点到线段的距离。 */
function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** 音符身：阴影（黑、alpha = y / 42）与强调区（0.82 高，明度顶 1 → 底 1/1.1），整块圆角 3.4。 */
export function bakeNoteBody(widthLogical: number, S: number): ArgonBitmap {
  const w = Math.round(widthLogical * S)
  const h = Math.round(NOTE_H * S)
  const { bitmap, put } = create(w, h)
  const aa = 1 / S
  for (let j = 0; j < h; j++) {
    const y = (j + 0.5) / S
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) / S
      const outer = rrCoverage(x, y, widthLogical, NOTE_H, CORNER, aa)
      const box = rrCoverage(x, y - BOX_TOP, widthLogical, ACCENT_H, CORNER, aa)
      const l = 1 - (1 - BODY_BOTTOM_L) * Math.min(1, Math.max(0, (y - BOX_TOP) / ACCENT_H))
      const shadow = y / NOTE_H
      const alpha = box + (1 - box) * shadow
      put(i, j, alpha === 0 ? 0 : (l * box) / alpha, alpha * outer)
    }
  }
  return bitmap
}

/** 音符帽：底边白条（高 6.8 的圆头条）与图标（tap 是 V 形，hold 头是 20 × 5 的圆头横条），全白。 */
export function bakeNoteCap(widthLogical: number, S: number, icon: 'tap' | 'head'): ArgonBitmap {
  const w = Math.round(widthLogical * S)
  const h = Math.round(NOTE_H * S)
  const { bitmap, put } = create(w, h)
  const aa = 1 / S
  const cx = widthLogical / 2
  for (let j = 0; j < h; j++) {
    const y = (j + 0.5) / S
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) / S
      const outer = rrCoverage(x, y, widthLogical, NOTE_H, CORNER, aa)
      let c = rrCoverage(x, y - (NOTE_H - BAR_H), widthLogical, BAR_H, BAR_H / 2, aa)
      if (icon === 'tap') {
        // V 形：中心 (宽/2, 25)（Centre 锚 + Y = 4），折线 (−5.6, −2) → (0, 2.4) → (5.6, −2)，笔画 2.6。
        const iy = NOTE_H / 2 + 4
        const d = Math.min(distToSegment(x, y, cx - 5.6, iy - 2, cx, iy + 2.4), distToSegment(x, y, cx, iy + 2.4, cx + 5.6, iy - 2)) - 1.3
        c = Math.max(c, coverage(d, aa))
      } else {
        c = Math.max(c, rrCoverage(x - (cx - 10), y - (NOTE_H / 2 + 2 - 2.5), 20, 5, 2.5, aa))
      }
      put(i, j, 1, c * outer)
    }
  }
  return bitmap
}

/** 长条尾：阴影（高 0.9，黑，alpha = y / 37.8）与强调区（底色 0.625，上半叠 α0.4 → 0 的渐变，夹到 1），整块圆角 3.4。 */
export function bakeNoteTail(widthLogical: number, S: number): ArgonBitmap {
  const w = Math.round(widthLogical * S)
  const h = Math.round(NOTE_H * S)
  const { bitmap, put } = create(w, h)
  const aa = 1 / S
  for (let j = 0; j < h; j++) {
    const y = (j + 0.5) / S
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) / S
      const outer = rrCoverage(x, y, widthLogical, NOTE_H, CORNER, aa)
      const box = rrCoverage(x, y - BOX_TOP, widthLogical, ACCENT_H, CORNER, aa)
      const t = Math.min(1, Math.max(0, (y - BOX_TOP) / (ACCENT_H / 2)))
      const l = Math.min(1, TAIL_BASE_L + TAIL_GLOW_ALPHA * (1 - t))
      const shadow = y < TAIL_SHADOW_H ? y / TAIL_SHADOW_H : 0
      const alpha = box + (1 - box) * shadow
      put(i, j, alpha === 0 ? 0 : (l * box) / alpha, alpha * outer)
    }
  }
  return bitmap
}

/** 白色圆角盒（判定条、爆点盒、键区背景）。 */
export function bakeRoundedBox(widthLogical: number, heightLogical: number, radius: number, S: number): ArgonBitmap {
  const w = Math.round(widthLogical * S)
  const h = Math.round(heightLogical * S)
  const { bitmap, put } = create(w, h)
  const aa = 1 / S
  for (let j = 0; j < h; j++) {
    const y = (j + 0.5) / S
    for (let i = 0; i < w; i++) put(i, j, 1, rrCoverage((i + 0.5) / S, y, widthLogical, heightLogical, radius, aa))
  }
  return bitmap
}

/** 白色圆头环（上图标：22 × 14，边宽 4，`ArgonKeyArea.cs:126-135`）：外轮廓是胶囊，中间挖掉缩进 `border` 的胶囊。 */
export function bakeRing(widthLogical: number, heightLogical: number, border: number, S: number): ArgonBitmap {
  const w = Math.round(widthLogical * S)
  const h = Math.round(heightLogical * S)
  const { bitmap, put } = create(w, h)
  const aa = 1 / S
  for (let j = 0; j < h; j++) {
    const y = (j + 0.5) / S
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) / S
      const outer = rrCoverage(x, y, widthLogical, heightLogical, heightLogical / 2, aa)
      const inner = rrCoverage(x - border, y - border, widthLogical - 2 * border, heightLogical - 2 * border, (heightLogical - 2 * border) / 2, aa)
      put(i, j, 1, outer * (1 - inner))
    }
  }
  return bitmap
}

/** 白色圆（下图标的点，直径 8，`ArgonKeyArea.cs:99-123`）。 */
export function bakeDisc(diameterLogical: number, S: number): ArgonBitmap {
  return bakeRoundedBox(diameterLogical, diameterLogical, diameterLogical / 2, S)
}

/** 竖直渐变：1 × rows，alpha 自上而下从 0 升到 `alphaMax`（预乘白）。列背景的按下叠层用（`ArgonColumnBackground.cs:74-86`）。 */
export function bakeVerticalRamp(alphaMax: number, rows: number): ArgonBitmap {
  const { bitmap, put } = create(1, rows)
  for (let j = 0; j < rows; j++) put(0, j, 1, alphaMax * ((j + 0.5) / rows))
  return bitmap
}

/** 横向渐变：cols × 1，alpha 自左而右从 0 升到 1（预乘白）。大节线两端的锚条用（`DefaultBarLine.cs:47-64`，右端镜像）。 */
export function bakeHorizontalRamp(cols: number): ArgonBitmap {
  const { bitmap, put } = create(cols, 1)
  for (let i = 0; i < cols; i++) put(i, 0, 1, (i + 0.5) / cols)
  return bitmap
}
