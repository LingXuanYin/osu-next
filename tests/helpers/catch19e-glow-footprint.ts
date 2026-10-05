// 19e 号票：Argon 打击发光在任意画布点上的**预测加法贡献**——给别的票的像素测试排除发光足迹用。
//
// 模型与 `catch19e-analysis.ts` 是同一份独立复刻（`tallF`/`faintF` = `sh_Masking.h` 的 EdgeEffect Glow，
// `tallScale` = `ArgonHitExplosion.cs:102-108` 的两段缩放，`envelope` = `FadeOutFromOne(400)`），不 import
// 渲染器里本票新增的任何发光公式。只把盒心从"接盘静止在 256"推广到**快照时刻的接盘 X**：
// 官方 `HitExplosionContainer` 是 `Catcher` 的 InternalChildren（`Catcher.cs:147/:161`），条目 X 是
// 判定时的盘上位置 `positionInStack.X`（`Catcher.cs:224/:402-403`）——发光**随接盘移动**，足迹中心是
// 当前接盘 X + localOffsetX·2S，而不是物件判定时的落点。
//
// 足迹尺度（CS4、1280×720 舞台，k = S·2S·transform.scale = 0.9747 CSS px/本地单位）：faint 盒半宽 10、
// R50 ⇒ 因子 (1 − d/50)² 在盒外 d 处；α·faint 通道 ≤ 255 时贡献 ≤ 1 LSB 需 (1 − d/50)² ≤ 1/255 ⇒
// d ≥ 46.9 ⇒ |u| ≥ 56.9 本地单位 ≈ 55.5 CSS px（≈ 37 osu!px）。tall 竖条只在 |u| ≤ 1.1·(1 + 15) 内非零。

import { tallF, faintF, tallScale, envelope, rgbOf, faintRgbOf } from './catch19e-analysis.ts'
import { computeTransform, toCanvas, CATCHER_LINE_Y } from '../../src/modes/catch/CatchPlayfieldRenderer.ts'
import { csScaleNoFudge, catcherScale } from '../../src/modes/catch/geometry.ts'

/** `__owCatchPlate().hitLighting` 条目里本模型用到的字段（`render` 只用来对照，不参与预测）。 */
export interface GlowEntryInput {
  readonly startTimeMs: number
  readonly comboColourTint: number
  readonly localOffsetX: number
  readonly comboAtJudgement: number
  readonly tallAnimated: boolean
}

export interface GlowCentre {
  /** 页面 CSS 坐标下的盒心与每本地单位的 CSS px。 */
  cx: number
  cy: number
  k: number
}

export function glowCentreOf(entry: GlowEntryInput, catcherX: number, circleSize: number, stage: { width: number; height: number; left: number; top: number }): GlowCentre {
  const transform = computeTransform(stage.width, stage.height)
  const s = csScaleNoFudge(circleSize)
  const twoS = catcherScale(circleSize)
  const centre = toCanvas(transform, catcherX + entry.localOffsetX * twoS, CATCHER_LINE_Y - 10 * s * twoS)
  return { cx: stage.left + centre.x, cy: stage.top + centre.y, k: s * twoS * transform.scale }
}

/** 页面 CSS 点 (x, y) 处、时刻 `trackTimeMs` 的预测加法贡献（LSB，逐通道，所有条目求和，不截断）。 */
export function glowContributionAt(
  entries: readonly GlowEntryInput[],
  catcherX: number,
  circleSize: number,
  stage: { width: number; height: number; left: number; top: number },
  trackTimeMs: number,
  x: number,
  y: number,
): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0]
  for (const e of entries) {
    const t = trackTimeMs - e.startTimeMs
    const a = envelope(t)
    if (a <= 0) continue
    const { cx, cy, k } = glowCentreOf(e, catcherX, circleSize, stage)
    const u = (x - cx) / k
    const v = (y - cy) / k
    const { sx, sy } = tallScale(t, e.comboAtJudgement, e.tallAnimated)
    const gT = tallF(u / sx, v / sy)
    const gF = faintF(u, v)
    const tall = rgbOf(e.comboColourTint)
    const faint = faintRgbOf(tall)
    for (let c = 0; c < 3; c++) out[c] += a * (tall[c]! * gT + faint[c]! * gF)
  }
  return out
}

/** 截图像素 (px, py)（DPR 1：像素 = CSS px，覆盖 [px, px+1)）上的最大预测贡献：取像素中心与四角的最大值，
 *  对亚像素对齐不敏感（光栅化在像素中心取样；四角只让判据偏保守）。 */
export function maxGlowOverPixel(
  entries: readonly GlowEntryInput[],
  catcherX: number,
  circleSize: number,
  stage: { width: number; height: number; left: number; top: number },
  trackTimeMs: number,
  px: number,
  py: number,
): number {
  let mx = 0
  for (const [dx, dy] of [
    [0.5, 0.5],
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ] as const) {
    for (const v of glowContributionAt(entries, catcherX, circleSize, stage, trackTimeMs, px + dx, py + dy)) mx = Math.max(mx, v)
  }
  return mx
}
