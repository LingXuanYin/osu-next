// 81：旧版皮肤 mania 长条「出问题之后变暗」的数值（官方 pinned-b11b274d）。
// `LegacyBodyPiece.cs:173-179`、`LegacyHoldNoteHeadPiece.cs:31-44`、`LegacyHoldNoteTailPiece.cs:32-45` 三处同一段：
//   using (BeginAbsoluteSequence(missingStartTime.Value.Value)) this.FadeColour(Colour4.DarkGray, 60);
// 即从 `MissingStartTime` 起 60 ms、线性（`FadeColour` 默认 `Easing.None`）、从当前颜色（白，再乘节拍色是各件自己的 tint）渐变到 DarkGray
// （`Colour4.DarkGray` = (169, 169, 169)）。颜色是乘在件原有的着色上的（`Drawable.Colour` 与子件的 `Colour` 相乘）。

import { holdMissingStartMs, type ManiaHoldState } from './ManiaRuleset.ts'

/** 渐变时长（毫秒）。 */
export const HOLD_MISSING_DIM_MS = 60

/** `Colour4.DarkGray` 的通道值（0-255）。 */
export const HOLD_MISSING_DARK_GRAY = 169

/** 起点之前为 1，之后 60 ms 内线性降到 169/255，之后恒定；没有起点（`null`）恒为 1。 */
export function holdMissingDimFactor(missingStartMs: number | null, nowMs: number): number {
  if (missingStartMs === null) return 1
  const progress = Math.min(1, Math.max(0, (nowMs - missingStartMs) / HOLD_MISSING_DIM_MS))
  return 1 + (HOLD_MISSING_DARK_GRAY / 255 - 1) * progress
}

/** 0xRRGGBB 每个通道乘 `factor`（四舍五入回 8 位）。`factor` 为 1 时原样返回。 */
export function multiplyTint(rgb: number, factor: number): number {
  if (factor === 1) return rgb
  const r = Math.round(((rgb >> 16) & 255) * factor)
  const g = Math.round(((rgb >> 8) & 255) * factor)
  const b = Math.round((rgb & 255) * factor)
  return (r << 16) | (g << 8) | b
}

/** 这一帧长条头、身、尾共用的变暗系数（三件同一个起点、同一段渐变）。 */
export function holdDimFactorAt(hold: Pick<ManiaHoldState, 'headMissedAtMs' | 'bodyBrokenAtMs' | 'tailMissedAtMs'>, nowMs: number): number {
  return holdMissingDimFactor(holdMissingStartMs(hold), nowMs)
}
