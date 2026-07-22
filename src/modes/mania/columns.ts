// osu!mania column-count / column-index math.
//
// docs/ALGORITHMS.md §2.7: for a beatmap authored natively for mania, column count is derived
// directly from CircleSize: columnCount = max(1, round(CS)).
//
// docs/FORMATS.md §1.3 "Mania holds": column = clamp(floor(x * columnCount / 512), 0, columnCount - 1).
// The doc explicitly notes this same x-encoding applies to plain hit-circle-typed mania notes too
// (they reuse the regular `HitCircle` wire format, `y` and radius are meaningless for them).

import { PLAYFIELD_HEIGHT, PLAYFIELD_WIDTH } from '../../engine/PixiApp'

/** docs/ALGORITHMS.md §2.7 */
export function csToColumnCount(circleSize: number): number {
  return Math.max(1, Math.round(circleSize))
}

/** docs/FORMATS.md §1.3 (mania holds section) — also used for plain circle-typed mania notes. */
export function xToColumn(x: number, columnCount: number): number {
  const column = Math.floor((x * columnCount) / PLAYFIELD_WIDTH)
  return Math.min(columnCount - 1, Math.max(0, column))
}

export function columnWidth(columnCount: number): number {
  return PLAYFIELD_WIDTH / columnCount
}

/** Centre-x of a column in playfield (0..512) space. */
export function columnCenterX(column: number, columnCount: number): number {
  return (column + 0.5) * columnWidth(columnCount)
}

/** osu.Game.Rulesets.Mania/Beatmaps/StageDefinition.cs:
 *  `IsSpecialColumn(column) => Columns % 2 == 1 && column == Columns / 2` — the odd-key-count
 *  "scratch"/special column (the centre key of 5K/7K/9K etc.) that skins colour and key
 *  differently, per the `mania-note{S}` / `mania-key{S}` filename convention (skin/LoadedSkin.ts's
 *  `SkinManiaColumnLabel = number | 'S'`). Even key counts have no special column at all. */
export function isSpecialColumn(column: number, columnCount: number): boolean {
  return columnCount % 2 === 1 && column === Math.floor(columnCount / 2)
}

// --- Visual (on-screen) column layout ------------------------------------------------------------
// Everything above this line (columnWidth/xToColumn/columnCenterX) is the beatmap FORMAT's x-
// encoding convention: a fixed uniform 512/columnCount split that real .osu files and this
// project's own mania editor (ManiaEditorCanvas.svelte) both read/write hit-object x values
// against, and must never change — it has nothing to do with how wide a column is drawn on screen.
//
// This section is that other, purely visual, concern: gameplay used to render columns by reusing
// columnWidth() directly, which stretched every column to fill the whole 512-wide playfield —
// correct for decoding, but it made a 4K stage into four ~128-wide slabs, nothing like real
// osu!mania's narrow centred stage. Official (osu.Game.Rulesets.Mania/UI/Column.cs) draws fixed
// COLUMN_WIDTH=80 / SPECIAL_COLUMN_WIDTH=70 columns in a 1024x768 reference resolution
// (UI/ManiaPlayfieldAdjustmentContainer.cs's `TargetDrawSize = new Vector2(1024, 768)`, landscape/
// default branch) — this project's playfield is 512x384, exactly half that reference at the same
// 4:3 aspect, so the same widths halve cleanly with zero distortion.

// osu.Game.Rulesets.Mania/UI/Column.cs `COLUMN_WIDTH = 80` / `SPECIAL_COLUMN_WIDTH = 70` in a
// 1024x768 reference (halved for our 512x384 playfield). 官方尺寸在数学上和我们的 letterbox 一致，
// 但用户实机反馈两轮都是"游戏区太小/占比不够"——mania 官方列宽在宽屏上确实偏窄，官方本身也允许皮肤
// 自定义列宽（LegacyManiaSkinConfiguration 的 ColumnWidth）。第一轮放宽到 ~1.5× 后用户截图仍嫌小，
// 这轮按反馈的 1.8-2.2 区间再上调到 2.0×（区间中点，好调），让舞台真正"占屏更大更主导"，仍是窄高
// 居中的 mania 观感（不是又宽又扁）——computeManiaColumnLayout() 下面的溢出保险（>0.9×512 时按比例
// 整体缩回去）在高键位数（7K 起）时会自动把这个倍率打个折扣，避免真的溢出画布，见其自身注释。
// 满高改造后（GameplayScreen 对 mania 去掉 .stage-host 上下 12% 内缩、letterbox 填满整屏高度），
// letterbox 放大倍率变大、列会自然变大，所以列宽倍率从之前偏胖的 2.0× 调回接近官方的 1.2×
// （满高下 4K 每列约 112px、整条舞台窄而极高，贴合官方 osu!mania 的瘦高观感）。
const MANIA_COLUMN_WIDTH_SCALE = 1.2
const VISUAL_COLUMN_WIDTH = 80 * MANIA_COLUMN_WIDTH_SCALE * (PLAYFIELD_HEIGHT / 768)
const VISUAL_SPECIAL_COLUMN_WIDTH = 70 * MANIA_COLUMN_WIDTH_SCALE * (PLAYFIELD_HEIGHT / 768)

export interface ManiaColumnLayout {
  /** Left edge (px, playfield space) of each column, in column order. */
  left: number[]
  /** On-screen width (px) of each column, in column order — narrower for isSpecialColumn columns. */
  width: number[]
  /** Left edge of the whole stage (all columns), centred within PLAYFIELD_WIDTH. */
  stageLeft: number
  /** Total on-screen width of the stage (sum of `width`). */
  stageWidth: number
}

/** The on-screen column layout gameplay rendering should use — narrow, horizontally centred in the
 *  playfield, official COLUMN_WIDTH/SPECIAL_COLUMN_WIDTH proportions. Deliberately independent of
 *  columnWidth()/xToColumn()/columnCenterX() above; see this section's doc comment for why they
 *  can't be unified. */
export function computeManiaColumnLayout(columnCount: number): ManiaColumnLayout {
  const width: number[] = []
  for (let c = 0; c < columnCount; c++) {
    width.push(isSpecialColumn(c, columnCount) ? VISUAL_SPECIAL_COLUMN_WIDTH : VISUAL_COLUMN_WIDTH)
  }
  let stageWidth = width.reduce((sum, w) => sum + w, 0)
  // Safety net for unusually high key counts: at the official ratio, >12 columns would overflow the
  // 512-wide playfield (stageLeft would go negative). Official's own landscape/default sizing path
  // has no automatic shrink for this (only an opt-in per-skin ColumnWidth override via skin.ini) —
  // but silently overflowing is worse than a graceful uniform scale-down here. No-op for every
  // realistic mania key count (1-10 keys stays well under this cap; even 12 is untouched).
  const maxStageWidth = PLAYFIELD_WIDTH * 0.9
  if (stageWidth > maxStageWidth) {
    const scale = maxStageWidth / stageWidth
    for (let c = 0; c < width.length; c++) width[c] *= scale
    stageWidth = maxStageWidth
  }
  const stageLeft = (PLAYFIELD_WIDTH - stageWidth) / 2
  const left: number[] = []
  let cursor = stageLeft
  for (let c = 0; c < columnCount; c++) {
    left.push(cursor)
    cursor += width[c]
  }
  return { left, width, stageLeft, stageWidth }
}
