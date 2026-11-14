// mania 游玩区在画布里的缩放与内容框（D397、48i）。纯函数，不 import Pixi。
//
// 官方依据（pinned-b11b274d，参照树只读；框架 = osu-framework pinned-framework-2026.629.0）：
//   - `osu.Game.Rulesets.Mania/UI/ManiaPlayfieldAdjustmentContainer.cs:35-61`：宽高比 < 1（严格小于）且只有一个舞台时，
//     Strategy = Maximum，TargetDrawSize = (1024, base_width × max(舞台宽 / 宽高比 / (base_width × side_gap), 1))，
//     base_scale = 1.25，base_width = 768 / base_scale = 614.4，side_gap = 0.9；其它情形 Strategy = Minimum，TargetDrawSize = (1024, 768)。
//     Maximum 一支不看皮肤（`:42` 只问宽高比与舞台数）。
//   - `DrawSizePreservingFillContainer.cs:44-70`：内容缩放 = Minimum 取两轴「画布 / 目标」比值的小者、Maximum 取大者；
//     内容尺寸 = 1 / 缩放（`content.Size = 1 / Scale`），即画布 / 缩放：两支的内容框都填满画布，没有偏移。
//     Minimum 时内容框至少 1024 × 768：比 4:3 宽的画布横向更宽，比 4:3 窄（高）的画布竖向更高；舞台竖向跟着内容框高度走。

import { GAME_AREA_SIZE } from '../../engine/PlayfieldTransform.ts'

/** 竖屏放大前的基准宽（官方 `base_width = 768 / 1.25`）。 */
const BASE_WIDTH = 768 / 1.25
/** 舞台被缩小到比画布窄时，两侧合计留 10%（官方 `side_gap = 0.9`）。 */
const SIDE_GAP = 0.9

export interface ManiaPlayfieldFit {
  /** 逻辑单位 → 画布像素。 */
  readonly scale: number
  /** 内容框的宽、高（逻辑单位）= 画布 / 缩放。 */
  readonly frameWidth: number
  readonly frameHeight: number
  /** 内容框左上角在画布里的位置（画布像素）：内容框填满画布，恒为 0。 */
  readonly offsetX: number
  readonly offsetY: number
}

export function maniaPlayfieldFit(args: { canvasWidth: number; canvasHeight: number; stageCount: 1 | 2; stageWidth: number }): ManiaPlayfieldFit {
  const { canvasWidth, canvasHeight } = args
  const aspect = canvasWidth / canvasHeight
  let scale: number
  if (aspect < 1 && args.stageCount === 1) {
    const targetHeight = BASE_WIDTH * Math.max(args.stageWidth / aspect / (BASE_WIDTH * SIDE_GAP), 1)
    scale = Math.max(canvasWidth / GAME_AREA_SIZE.width, canvasHeight / targetHeight)
  } else {
    scale = Math.min(canvasWidth / GAME_AREA_SIZE.width, canvasHeight / GAME_AREA_SIZE.height)
  }
  return { scale, frameWidth: canvasWidth / scale, frameHeight: canvasHeight / scale, offsetX: 0, offsetY: 0 }
}
