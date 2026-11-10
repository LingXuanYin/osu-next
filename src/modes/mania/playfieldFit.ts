// mania 游玩区在画布里的缩放与摆放（D397）。纯函数，不 import Pixi。
//
// 官方依据（pinned-b11b274d，参照树只读；框架 = osu-framework pinned-framework-2026.629.0）：
//   - `osu.Game.Rulesets.Mania/UI/ManiaPlayfieldAdjustmentContainer.cs:30-53`：宽高比 < 1（严格小于）且只有一个舞台时，
//     Strategy = Maximum，TargetDrawSize = (1024, base_width × max(舞台宽 / 宽高比 / (base_width × side_gap), 1))，
//     base_scale = 1.25，base_width = 768 / base_scale = 614.4，side_gap = 0.9；其它情形 Strategy = Minimum，TargetDrawSize = (1024, 768)。
//   - `DrawSizePreservingFillContainer.cs:46-70`：内容缩放 = Minimum 取两轴「画布 / 目标」比值的小者、Maximum 取大者；内容尺寸 = 画布 / 缩放（填满画布）。
//
// 本仓 Minimum 一向是「1024×768 的框居中、四周留边」（`GAME_AREA_SIZE`），这里保持（D397 只改竖屏单舞台那一支）；
// 官方的 Minimum 内容框其实填满画布（窄屏时比 768 高），那一点偏差不在本票范围。Maximum 一支内容框填满画布，无偏移，与官方一致。

import { GAME_AREA_SIZE } from '../../engine/PlayfieldTransform.ts'

/** 竖屏放大前的基准宽（官方 `base_width = 768 / 1.25`）。 */
const BASE_WIDTH = 768 / 1.25
/** 舞台被缩小到比画布窄时，两侧合计留 10%（官方 `side_gap = 0.9`）。 */
const SIDE_GAP = 0.9

export interface ManiaPlayfieldFit {
  /** 逻辑单位 → 画布像素。 */
  readonly scale: number
  /** 逻辑框的宽、高（逻辑单位）：Minimum 是 1024×768；Maximum 是画布 / 缩放。 */
  readonly frameWidth: number
  readonly frameHeight: number
  /** 逻辑框左上角在画布里的位置（画布像素）。 */
  readonly offsetX: number
  readonly offsetY: number
}

export function maniaPlayfieldFit(args: { canvasWidth: number; canvasHeight: number; stageCount: 1 | 2; stageWidth: number }): ManiaPlayfieldFit {
  const { canvasWidth, canvasHeight } = args
  const aspect = canvasWidth / canvasHeight
  if (aspect < 1 && args.stageCount === 1) {
    const targetHeight = BASE_WIDTH * Math.max(args.stageWidth / aspect / (BASE_WIDTH * SIDE_GAP), 1)
    const scale = Math.max(canvasWidth / GAME_AREA_SIZE.width, canvasHeight / targetHeight)
    return { scale, frameWidth: canvasWidth / scale, frameHeight: canvasHeight / scale, offsetX: 0, offsetY: 0 }
  }
  const scale = Math.min(canvasWidth / GAME_AREA_SIZE.width, canvasHeight / GAME_AREA_SIZE.height)
  return {
    scale,
    frameWidth: GAME_AREA_SIZE.width,
    frameHeight: GAME_AREA_SIZE.height,
    offsetX: (canvasWidth - GAME_AREA_SIZE.width * scale) / 2,
    offsetY: (canvasHeight - GAME_AREA_SIZE.height * scale) / 2,
  }
}
