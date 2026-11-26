// mania Argon 内置外观的舞台几何（段 A 纯函数）。不 import Pixi。
//
// 官方依据（pinned-b11b274d，参照树只读；R/ = osu.Game.Rulesets.Mania/）：
//   - 舞台上下各留 30：R/Skinning/Argon/ManiaArgonSkinTransformer.cs:146-148（StagePaddingTop / StagePaddingBottom = 30）。
//   - 列距左右各 1：同文件 :142-144（LeftColumnSpacing / RightColumnSpacing = 1）。UI/Stage.cs:36 的 COLUMN_SPACING 同为 1，来源不同。
//   - 列宽 60，特殊列 ×2：同文件 :150-155（ColumnWidth = 60 × (IsSpecialColumn ? 2 : 1)）。
//   - 特殊列：R/Beatmaps/StageDefinition.cs:32（Columns % 2 == 1 && column == Columns / 2）。
//   - 判定线回落 110：R/UI/Stage.cs:38（HIT_TARGET_POSITION）。Argon 的 GetConfig 没有 HitPosition 这一支（同文件 :140-161）。
//   - 框架高 768：R/UI/ManiaPlayfieldAdjustmentContainer.cs:59（TargetDrawSize = 1024 × 768）。
//   - 判定热区高 = 音符高 × 强调比例：R/Skinning/Argon/ArgonNotePiece.cs:21-22（NOTE_HEIGHT = 42，NOTE_ACCENT_RATIO = 0.82）；ArgonHitTarget.cs:22 取它。
//
// 舞台内容框 [30, 738]。Down 判定线 738 − 110 = 628。Up 判定线由 hitLineYFor（scrollDirection.ts:35）对 Down 的值取镜像：
// 镜像轴 (30 + 738) / 2 = 384，得 140。滚动长度 738 − 30 − 110 = 598，两个方向相同。
// 时间跨度的分子不在这里算（票面裁定 L2：按判定线位置，见 scrollSpeed.ts:65-66）。

import { hitLineYFor, type ScrollDirection, type StageBand } from './scrollDirection.ts'

/** 舞台上下各留白（ManiaArgonSkinTransformer.cs:146-148）。 */
export const ARGON_STAGE_PADDING = 30
/** 判定线回落值，距舞台内容框底边（UI/Stage.cs:38）。 */
export const ARGON_HIT_POSITION = 110
/** 普通列宽（ManiaArgonSkinTransformer.cs:153 的 60）。 */
export const ARGON_COLUMN_WIDTH = 60
/** 特殊列宽的倍数（同行 `isSpecialColumn ? 2 : 1`）。 */
export const ARGON_SPECIAL_COLUMN_FACTOR = 2
/**
 * 内置外观用到的全部列宽（普通列、特殊列）：`argonStageGeometry` 只会给出这两种宽。350：列纹理在装配期按它们预先烘好，
 * 开局第一帧不再现烘（`ManiaPlayfieldRenderer.create` → `ArgonTextures.prewarm`）。
 */
export const ARGON_COLUMN_WIDTHS: readonly number[] = [ARGON_COLUMN_WIDTH, ARGON_COLUMN_WIDTH * ARGON_SPECIAL_COLUMN_FACTOR]
/** 列距，左右各一份（ManiaArgonSkinTransformer.cs:142-144）。 */
export const ARGON_COLUMN_SPACING = 1
/** 框架高（ManiaPlayfieldAdjustmentContainer.cs:59）。 */
export const ARGON_FRAME_HEIGHT = 768
/** 音符高（ArgonNotePiece.cs:21）。 */
export const ARGON_NOTE_HEIGHT = 42
/** 强调比例（ArgonNotePiece.cs:22）。 */
export const ARGON_NOTE_ACCENT_RATIO = 0.82

export interface ArgonStageGeometry {
  /** 舞台内容框顶边（= 舞台上留白）。 */
  readonly stageTop: number
  /** 舞台内容框底边（= 框架高 − 下留白）。 */
  readonly stageBottom: number
  /** 判定线纵坐标（画布逻辑单位，y 向下）。 */
  readonly hitLineY: number
  /** 滚动长度：判定线到内容框另一边的距离。 */
  readonly scrollLength: number
  /** 每列宽度，按列序（0 起）。 */
  readonly columnWidths: readonly number[]
  /** 列距（左右各一份）。 */
  readonly columnSpacing: number
  /** 舞台总宽 = Σ(列宽 + 2 × 列距)。 */
  readonly stageWidth: number
  /** 判定热区高（34.44）。 */
  readonly hitTargetHeight: number
}

/**
 * 特殊列：列数为奇数时取中间那一列（StageDefinition.cs:32）。1 列时唯一的一列是特殊列。
 */
export function argonIsSpecialColumn(columns: number, index: number): boolean {
  return columns % 2 === 1 && index === Math.floor(columns / 2)
}

/**
 * Argon 内置外观的舞台几何。
 *
 * - `direction` 为 Down 时判定线在 628；为 Up 时取 Down 值关于舞台中线的镜像（hitLineYFor），得 140。
 * - `hitPosition` 缺省 110（官方回落值）。只测参数化；builtin 路径不传。
 * - 列宽：普通列 60，特殊列 120。舞台宽 = Σ(列宽 + 2 × 列距)。
 */
export function argonStageGeometry(args: { columns: number; direction: ScrollDirection; hitPosition?: number }): ArgonStageGeometry {
  const hitPosition = args.hitPosition ?? ARGON_HIT_POSITION
  const stageTop = ARGON_STAGE_PADDING
  const stageBottom = ARGON_FRAME_HEIGHT - ARGON_STAGE_PADDING
  const stage: StageBand = { top: stageTop, bottom: stageBottom }
  const hitLineY = hitLineYFor(args.direction, stageBottom - hitPosition, stage)
  const scrollLength = stageBottom - stageTop - hitPosition

  const columnWidths: number[] = []
  for (let index = 0; index < args.columns; index++) {
    const special = argonIsSpecialColumn(args.columns, index)
    columnWidths.push(special ? ARGON_COLUMN_WIDTH * ARGON_SPECIAL_COLUMN_FACTOR : ARGON_COLUMN_WIDTH)
  }
  const stageWidth = columnWidths.reduce((sum, width) => sum + width + 2 * ARGON_COLUMN_SPACING, 0)

  return {
    stageTop,
    stageBottom,
    hitLineY,
    scrollLength,
    columnWidths,
    columnSpacing: ARGON_COLUMN_SPACING,
    stageWidth,
    hitTargetHeight: ARGON_NOTE_HEIGHT * ARGON_NOTE_ACCENT_RATIO,
  }
}
