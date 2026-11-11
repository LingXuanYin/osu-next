// 39i：旧版 HUD 各件的位置、缩放、边距与文字格式。出处（`pinned-b11b274d`，规则表在 `.scratch/rebuild/lane-reports-2026-10-01/39i-evidence/rules-table.md`）：
//   - 分数 / 准确率：`LegacyScoreCounter.cs`、`LegacyAccuracyCounter.cs`，默认位置在 `LegacySkin.cs:426-470`；
//   - 连击（osu / taiko）：`LegacyDefaultComboCounter.cs`，默认位置在 `OsuLegacySkinTransformer.cs:63-118`；
//   - 连击（mania）：`LegacyManiaComboCounter.cs`、`ManiaLegacySkinTransformer.cs:99-129`；
//   - 按键计数：`OsuLegacySkinTransformer.cs:65-73`。
// 位置用 `hudLayout.ts` 的 `Placement`（单位 = 一个官方单位，由 `--hud-u` 换成像素）；边距是官方组件自己的 `Margin`，画面里做成盒子的内边距。

import type { Placement, ScrollDirection } from './hudLayout.ts'

export interface Margin {
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly left: number
}

/** `LegacyScoreCounter.cs:20-24`：缩放 0.96、水平边距 10；锚点与原点都是右上。 */
export const LEGACY_SCORE = {
  placement: { anchor: { x: 1, y: 0 }, origin: { x: 1, y: 0 }, position: { x: 0, y: 0 }, scale: { x: 0.96, y: 0.96 } },
  margin: { top: 0, right: 10, bottom: 0, left: 10 },
} as const satisfies { placement: Placement; margin: Margin }

/** `LegacyAccuracyCounter.cs:17-21`：缩放 0.6 × 0.96、边距 (竖 9，横 17)。 */
export const LEGACY_ACCURACY = {
  margin: { top: 9, right: 17, bottom: 9, left: 17 },
} as const satisfies { margin: Margin }

/**
 * 准确率的位置（`LegacySkin.cs:431-434`）：Y = 分数计数器（缩放 0.96 后）绘制盒的下沿。官方用 "000000" 的排版高度（`LegacyScoreCounter` 按字体排出来的一行高）
 * 乘 0.96；这里让调用方传该字体一行的高度（官方单位）。
 */
export function legacyAccuracyPlacement(scoreRowHeight: number): Placement {
  const scale = 0.6 * 0.96
  return { anchor: { x: 1, y: 0 }, origin: { x: 1, y: 0 }, position: { x: 0, y: scoreRowHeight * 0.96 }, scale: { x: scale, y: scale } }
}

/** `LegacyDefaultComboCounter.cs:52-57`：左下锚点与原点、缩放 1.28、四边边距 10。 */
export const LEGACY_COMBO = {
  placement: { anchor: { x: 0, y: 1 }, origin: { x: 0, y: 1 }, position: { x: 0, y: 0 }, scale: { x: 1.28, y: 1.28 } },
  margin: { top: 10, right: 10, bottom: 10, left: 10 },
} as const satisfies { placement: Placement; margin: Margin }

/**
 * 官方为了对齐 stable 把连击数字的缩放支点设在 `(0, 0.625 × 高 + 9)`（显示值）与 `(3, …)`（大弹出副本）（`LegacyDefaultComboCounter.cs:127-134`）。
 * 高是该字体一行的高度（官方单位，未乘 1.28）。
 */
export function comboTextPivots(rowHeight: number): { displayed: { x: number; y: number }; popOut: { x: number; y: number } } {
  const y = 0.625 * rowHeight + 9
  return { displayed: { x: 0, y }, popOut: { x: 3, y } }
}

/**
 * mania 连击（`ManiaLegacySkinTransformer.cs:105-110`、`LegacyManiaComboCounter.cs:107-125`）：顶部居中锚点、中心原点、Y = 皮肤的 `ComboPosition`；
 * 上行滚动时锚点换成底边、Y 取反。`ComboPosition` 取绝对值再按方向定号。
 */
export function maniaComboPlacement(comboPosition: number, scrollDirection: ScrollDirection): Placement {
  const y = Math.abs(comboPosition)
  return scrollDirection === 'up'
    ? { anchor: { x: 0.5, y: 1 }, origin: { x: 0.5, y: 0.5 }, position: { x: 0, y: -y }, scale: { x: 1, y: 1 } }
    : { anchor: { x: 0.5, y: 0 }, origin: { x: 0.5, y: 0.5 }, position: { x: 0, y }, scale: { x: 1, y: 1 } }
}

/** `OsuLegacySkinTransformer.cs:65-73`：中右锚点、右上原点、位置 (0, −40 × 1.6)。 */
export function keyCounterPlacement(): Placement {
  return { anchor: { x: 1, y: 0.5 }, origin: { x: 1, y: 0 }, position: { x: 0, y: -40 * 1.6 }, scale: { x: 1, y: 1 } }
}

/** 分数文字（`GameplayScoreCounter.cs:30-38`，Standardised）：取整后补零到 6 位，不加千分位；超过 6 位原样。 */
export function formatLegacyScore(score: number): string {
  return String(Math.round(score)).padStart(6, '0')
}
