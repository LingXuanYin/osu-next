// #17 PR-B：评级牌（R2「实心斜切牌」）：一块评级色的斜切平行四边形，字母从牌上挖空（透出牌后面的画面）。全部九档（SS、XH、S、SH、A、B、C、D、F）同一种画法，
// 结算页的大牌、右上角本地成绩卡的小牌都用它（取代 PR-3 的 `rankGlyph.ts`：金属渐变字身 + 柔光，小尺寸糊成一团）。
//
// 官方 V2 的评级图是 `DefaultClassicSkin` 的贴图（`ArgonScoreRankDisplay.cs:175`），属于 osu-resources，不能用；这里照结构自绘：
//   - 牌：`OsuGame.SHEAR` = 0.2 的平行四边形（`osu.Game/OsuGame.cs:113`），左下角在 (0, H)、右上角在 (W, 0)，顶边比底边右移 0.2 H；
//   - 字母：直立、笔画等粗的构成字（字高 100 个字单位，笔画 18），横向笔画的端头沿同一条斜切线切齐（`cuts`），所以字和牌是同一个斜度；
//   - 颜色：评级牌令牌（`--rank-plate-*`，`app.css`），组件按 `plateTokenOf` 取，竖直方向上下各混一点白 / 黑。
// 这里只给几何（纯数），画法在 `RankPlate.svelte`。坐标都在「牌高 = 100」的视框里，组件按高缩放。

import { ScoreRank } from '../../scoring/rank.ts'
import { rankLetter } from '../resultsRank.ts'

/** 斜切因子（`OsuGame.SHEAR`）。 */
export const PLATE_SHEAR = 0.2
/** 视框里的牌高。 */
export const PLATE_HEIGHT = 100

/** 牌的两种字重：大牌（结算页主位）与小牌（本地成绩卡，高约 20–30 px）。小牌字更大、笔画更粗，缩小后笔画与字间距仍有 2 px 以上。 */
export type PlateSize = 'hero' | 'compact'

interface PlateMetrics {
  /** 字高占牌高的比例。 */
  readonly letterRatio: number
  /** 笔画粗（字单位，字高 100）。 */
  readonly stroke: number
  /** 字间距（字单位）。 */
  readonly gap: number
  /** 字左右的内距（牌高的比例，不含斜切让出的那一段）。 */
  readonly padRatio: number
}

const METRICS: Readonly<Record<PlateSize, PlateMetrics>> = {
  hero: { letterRatio: 0.6, stroke: 18, gap: 10, padRatio: 0.2 },
  compact: { letterRatio: 0.64, stroke: 21, gap: 15, padRatio: 0.16 },
}

/** 一个字母的构成：`strokes` 用笔画粗描边，`fills` 直接填，`cuts` 是端头的斜切补块（在挖空的遮罩里画回牌色，把伸出去的笔画切成斜头）。 */
export interface GlyphShape {
  readonly width: number
  readonly strokes: readonly string[]
  readonly fills: readonly string[]
  readonly cuts: readonly (readonly [number, number])[][]
}

const f = (n: number): string => (Math.round(n * 1000) / 1000).toString()

/**
 * 一个字母（字高 100）的几何。只有评级会用到的六个字母：S、A、B、C、D、F。端头的斜切与牌同一个斜度（往右上倾）。
 */
export function glyphShape(ch: string, w: number): GlyphShape {
  const H = 100
  const yT = w / 2
  const yB = H - w / 2
  const ext = (PLATE_SHEAR * w) / 2 + 2.5
  const strokes: string[] = []
  const fills: string[] = []
  const cuts: [number, number][][] = []
  // 往右上倾的端头切口：过 (xe, yc) 的斜线 x(y) = xe + SHEAR·(yc − y)，切掉它右边（`cutR`）或左边（`cutL`）伸出去的笔画。
  const cutR = (xe: number, yc: number): void => {
    const y1 = yc - w / 2 - 0.8
    const y2 = yc + w / 2 + 0.8
    cuts.push([
      [xe + PLATE_SHEAR * (yc - y1), y1],
      [xe + w, y1],
      [xe + w, y2],
      [xe + PLATE_SHEAR * (yc - y2), y2],
    ])
  }
  const cutL = (xe: number, yc: number): void => {
    const y1 = yc - w / 2 - 0.8
    const y2 = yc + w / 2 + 0.8
    cuts.push([
      [xe - w, y1],
      [xe + PLATE_SHEAR * (yc - y1), y1],
      [xe + PLATE_SHEAR * (yc - y2), y2],
      [xe - w, y2],
    ])
  }
  let W: number
  switch (ch) {
    case 'S': {
      W = 84
      const xl = w / 2
      const xr = W - w / 2
      const yM = 0.485 * H
      const r1 = Math.min(24, (yM - yT) / 2 - 0.01)
      const r2 = Math.min(25, (yB - yM) / 2 - 0.01)
      strokes.push(
        `M ${f(W + ext)} ${f(yT)} L ${f(xl + r1)} ${f(yT)} A ${f(r1)} ${f(r1)} 0 0 0 ${f(xl)} ${f(yT + r1)} L ${f(xl)} ${f(yM - r1)} A ${f(r1)} ${f(r1)} 0 0 0 ${f(xl + r1)} ${f(yM)} ` +
          `L ${f(xr - r2)} ${f(yM)} A ${f(r2)} ${f(r2)} 0 0 1 ${f(xr)} ${f(yM + r2)} L ${f(xr)} ${f(yB - r2)} A ${f(r2)} ${f(r2)} 0 0 1 ${f(xr - r2)} ${f(yB)} L ${f(-ext)} ${f(yB)}`,
      )
      cutR(W, yT)
      cutL(0, yB)
      break
    }
    case 'A': {
      W = 96
      const t = w * 0.7
      const k = W / 2 - t
      const wl = w / Math.cos(Math.atan(k / H))
      const xLi = (y: number): number => wl + k * (1 - y / H)
      const xRi = (y: number): number => W - wl - k * (1 - y / H)
      const cb = 0.63 * H
      const cbb = cb + w * 0.84
      const ya = H * (1 - (W - 2 * wl) / (2 * k))
      fills.push(
        `M 0 ${f(H)} L ${f(W / 2 - t)} 0 L ${f(W / 2 + t)} 0 L ${f(W)} ${f(H)} L ${f(W - wl)} ${f(H)} L ${f(xRi(cbb))} ${f(cbb)} L ${f(xLi(cbb))} ${f(cbb)} L ${f(wl)} ${f(H)} Z ` +
          `M ${f(xLi(cb))} ${f(cb)} L ${f(W / 2)} ${f(ya)} L ${f(xRi(cb))} ${f(cb)} Z`,
      )
      break
    }
    case 'B': {
      W = 86
      const W1 = 79
      const yM = 0.475 * H
      const xs = w / 2
      const x1 = W1 - w / 2
      const x2 = W - w / 2
      const r1 = Math.min(21, (yM - yT) / 2 - 0.01)
      const r2 = Math.min(23, (yB - yM) / 2 - 0.01)
      strokes.push(`M ${f(xs)} 0 L ${f(xs)} ${f(H)}`)
      strokes.push(`M ${f(xs)} ${f(yT)} L ${f(x1 - r1)} ${f(yT)} A ${f(r1)} ${f(r1)} 0 0 1 ${f(x1)} ${f(yT + r1)} L ${f(x1)} ${f(yM - r1)} A ${f(r1)} ${f(r1)} 0 0 1 ${f(x1 - r1)} ${f(yM)} L ${f(xs)} ${f(yM)}`)
      strokes.push(`M ${f(xs)} ${f(yM)} L ${f(x2 - r2)} ${f(yM)} A ${f(r2)} ${f(r2)} 0 0 1 ${f(x2)} ${f(yM + r2)} L ${f(x2)} ${f(yB - r2)} A ${f(r2)} ${f(r2)} 0 0 1 ${f(x2 - r2)} ${f(yB)} L ${f(xs)} ${f(yB)}`)
      break
    }
    case 'C': {
      W = 84
      const xl = w / 2
      const r = Math.min(30, (yB - yT) / 2 - 0.01)
      strokes.push(`M ${f(W + ext)} ${f(yT)} L ${f(xl + r)} ${f(yT)} A ${f(r)} ${f(r)} 0 0 0 ${f(xl)} ${f(yT + r)} L ${f(xl)} ${f(yB - r)} A ${f(r)} ${f(r)} 0 0 0 ${f(xl + r)} ${f(yB)} L ${f(W + ext)} ${f(yB)}`)
      cutR(W, yT)
      cutR(W, yB)
      break
    }
    case 'D': {
      W = 90
      const xs = w / 2
      const xr = W - w / 2
      const r = Math.min(30, (yB - yT) / 2 - 0.01)
      strokes.push(`M ${f(xs)} 0 L ${f(xs)} ${f(H)}`)
      strokes.push(`M ${f(xs)} ${f(yT)} L ${f(xr - r)} ${f(yT)} A ${f(r)} ${f(r)} 0 0 1 ${f(xr)} ${f(yT + r)} L ${f(xr)} ${f(yB - r)} A ${f(r)} ${f(r)} 0 0 1 ${f(xr - r)} ${f(yB)} L ${f(xs)} ${f(yB)}`)
      break
    }
    default: {
      // F（以及任何意外字符）。
      W = 76
      const xs = w / 2
      const yM = 0.52 * H
      const Wm = W * 0.84
      strokes.push(`M ${f(xs)} 0 L ${f(xs)} ${f(H)}`)
      strokes.push(`M ${f(xs)} ${f(yT)} L ${f(W + ext)} ${f(yT)}`)
      strokes.push(`M ${f(xs)} ${f(yM)} L ${f(Wm + ext)} ${f(yM)}`)
      cutR(W, yT)
      cutR(Wm, yM)
    }
  }
  return { width: W, strokes, fills, cuts }
}

/** 摆好位置的一个字母：`x` 是它在字单位里的左缘。 */
export interface PlacedGlyph {
  readonly x: number
  readonly shape: GlyphShape
}

export interface PlateGeometry {
  /** 字母（`rankLetter` 的结果：SS、S、A…）。 */
  readonly letters: string
  /** 视框宽、高（高恒为 `PLATE_HEIGHT`）。 */
  readonly width: number
  readonly height: number
  /** 牌的平行四边形路径。 */
  readonly platePath: string
  /** 牌角的圆滑量（遮罩里牌形描一道这么粗的圆角边）。 */
  readonly cornerStroke: number
  /** 字母组：先平移到 (`letterX`, `letterY`)，再按 `letterScale` 缩放（字单位 → 视框单位）。 */
  readonly letterX: number
  readonly letterY: number
  readonly letterScale: number
  /** 字的笔画粗（字单位）。 */
  readonly stroke: number
  readonly glyphs: readonly PlacedGlyph[]
}

/** 评级牌的几何（视框里牌高 100）。宽随字数变：SS 比 A 宽。 */
export function plateGeometry(rank: ScoreRank, size: PlateSize = 'hero'): PlateGeometry {
  const m = METRICS[size]
  const letters = rankLetter(rank)
  const glyphs: PlacedGlyph[] = []
  let x = 0
  for (const ch of letters) {
    const shape = glyphShape(ch, m.stroke)
    glyphs.push({ x, shape })
    x += shape.width + m.gap
  }
  const wordWidth = x - m.gap
  const H = PLATE_HEIGHT
  const letterScale = (H * m.letterRatio) / 100
  const lw = wordWidth * letterScale
  const sh = PLATE_SHEAR * H
  const pad = H * m.padRatio
  const width = lw + pad * 2 + sh
  return {
    letters,
    width,
    height: H,
    platePath: `M ${f(sh)} 0 L ${f(width)} 0 L ${f(width - sh)} ${f(H)} L 0 ${f(H)} Z`,
    cornerStroke: H * 0.05,
    letterX: (width - lw) / 2,
    letterY: (H - H * m.letterRatio) / 2,
    letterScale,
    stroke: m.stroke,
    glyphs,
  }
}

/** 九档评级各自的牌色令牌（`app.css` 的 `--rank-plate-*`）。银色（HD / FL 打出的 XH、SH）有自己的一档，不与金 SS、蓝 S 共用。 */
export function plateTokenOf(rank: ScoreRank): string {
  switch (rank) {
    case ScoreRank.X:
      return '--rank-plate-x'
    case ScoreRank.XH:
      return '--rank-plate-xh'
    case ScoreRank.S:
      return '--rank-plate-s'
    case ScoreRank.SH:
      return '--rank-plate-sh'
    case ScoreRank.A:
      return '--rank-plate-a'
    case ScoreRank.B:
      return '--rank-plate-b'
    case ScoreRank.C:
      return '--rank-plate-c'
    case ScoreRank.D:
      return '--rank-plate-d'
    default:
      return '--rank-plate-f'
  }
}
