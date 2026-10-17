// Argon 接盘的几何（19f-a）——纯函数，不 import pixi。
//
// 官方 `ArgonCatcher`（`osu.Game.Rulesets.Catch/Skinning/Argon/ArgonCatcher.cs`，pinned-b11b274d）：
//   - `:18-22` `Anchor = TopCentre`、`Origin = Centre`、`RelativeSizeAxes = X`、`AutoSizeAxes = Y`：宽 = body 宽
//     （`Catcher.Size = BASE_SIZE = 106.75`，`Catcher.cs:41,143`），高由内容撑开 = 10；原点在 body 顶边中点，
//     所以板条垂直居中在接盘线上（y ∈ [-5, 5]）。
//   - `:26-33` 内容器 `Height = 10`。
//   - `:34-41` `Circle`（白，相对宽 `Catcher.ALLOWED_CATCH_RANGE = 0.8`，`Catcher.cs:46`，高 10 → 圆角 5）。
//   - `:53-62` 左 bumper：`Circle`，`Width = (1 - 0.8) / 2`（相对），`Height = 4`，`CentreLeft`。右 `:74-83` 镜像。
//   - `:42-52` 左长线：`Box`，α0.25，`Width = 20`（相对 ⇒ 20 × 106.75 = 2135 本地单位），`Height = 1.8`，
//     `Anchor = CentreLeft`、`Origin = CentreRight`（向左延伸）。右 `:63-73` 镜像。
//   - 全部白色、普通混合；各部件首尾相接、没有重叠（pill 右端 x = 42.7 恰是 bumper 左端），所以一个 `Graphics` 一遍画完即可。
//   - 全文不读 `AnimationState`（`SkinnableCatcher.cs:22` 只给 legacy 用）：idle / fail / kiai 在 Argon 下**没有任何视觉差别**。
//   - 1 本地单位 = `Catcher.Scale = catcherScale(CS)`（`Catcher.cs:495`）个谱面单位。
// 残影 `CatcherTrail.cs:23-29`：同一个 `SkinnableCatcher` 加法混合、α 0.4 起淡出，所以残影里也有这套板条与长线。
// hyperdash 染色整体乘在上面（`catchHyperTint.ts`）。

import { ALLOWED_CATCH_RANGE, BASE_SIZE, catcherScale } from './geometry.ts'

export const ARGON_CATCHER_PLATE_HEIGHT = 10
export const ARGON_CATCHER_BUMPER_HEIGHT = 4
export const ARGON_CATCHER_LINE_HEIGHT = 1.8
export const ARGON_CATCHER_LINE_ALPHA = 0.25
/** 长线宽 = 20 × body 宽（`ArgonCatcher.cs:50`、`:70` 的相对宽 20）。 */
export const ARGON_CATCHER_LINE_WIDTH_FACTOR = 20

export type ArgonCatcherShapeName = 'plate' | 'bumperLeft' | 'bumperRight' | 'lineLeft' | 'lineRight'

/** 一块白色圆角矩形：`x`/`y` 是左上角，坐标原点 = body 顶边中点（= 接盘线上的接盘 X），单位 = 接盘本地单位，Y 向下。 */
export interface ArgonCatcherShape {
  readonly name: ArgonCatcherShapeName
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  /** 圆角半径（官方 `Circle` = `min(w,h)/2`；`Box` = 0）。 */
  readonly radius: number
  readonly alpha: number
}

/** 五块形状，绘制顺序 = 官方 `Children` 顺序里的出现顺序（pill、左线、左 bumper、右线、右 bumper）。 */
export function argonCatcherShapes(bodyWidth: number = BASE_SIZE): readonly ArgonCatcherShape[] {
  const plateW = ALLOWED_CATCH_RANGE * bodyWidth
  const bumperW = ((1 - ALLOWED_CATCH_RANGE) / 2) * bodyWidth
  const lineW = ARGON_CATCHER_LINE_WIDTH_FACTOR * bodyWidth
  const half = bodyWidth / 2
  return [
    { name: 'plate', x: -plateW / 2, y: -ARGON_CATCHER_PLATE_HEIGHT / 2, width: plateW, height: ARGON_CATCHER_PLATE_HEIGHT, radius: Math.min(plateW, ARGON_CATCHER_PLATE_HEIGHT) / 2, alpha: 1 },
    { name: 'lineLeft', x: -half - lineW, y: -ARGON_CATCHER_LINE_HEIGHT / 2, width: lineW, height: ARGON_CATCHER_LINE_HEIGHT, radius: 0, alpha: ARGON_CATCHER_LINE_ALPHA },
    { name: 'bumperLeft', x: -half, y: -ARGON_CATCHER_BUMPER_HEIGHT / 2, width: bumperW, height: ARGON_CATCHER_BUMPER_HEIGHT, radius: Math.min(bumperW, ARGON_CATCHER_BUMPER_HEIGHT) / 2, alpha: 1 },
    { name: 'lineRight', x: half, y: -ARGON_CATCHER_LINE_HEIGHT / 2, width: lineW, height: ARGON_CATCHER_LINE_HEIGHT, radius: 0, alpha: ARGON_CATCHER_LINE_ALPHA },
    { name: 'bumperRight', x: half - bumperW, y: -ARGON_CATCHER_BUMPER_HEIGHT / 2, width: bumperW, height: ARGON_CATCHER_BUMPER_HEIGHT, radius: Math.min(bumperW, ARGON_CATCHER_BUMPER_HEIGHT) / 2, alpha: 1 },
  ]
}

/** 1 个接盘本地单位 = 多少画布像素：`catcherScale(CS)`（谱面单位）× `transform.scale`（画布像素/谱面单位）。 */
export function argonCatcherPxPerUnit(circleSize: number, transformScale: number): number {
  return catcherScale(circleSize) * transformScale
}

/** 本地点 (x, y)（原点 = 接盘线上的接盘 X，Y 向下）处白色的覆盖率：pill / bumper = 1，长线 = 0.25，其余 0。
 *  不含边缘抗锯齿（圆角只在端部做几何判定）。供 2b 像素预测与单测用。 */
export function argonCatcherCoverageAt(x: number, y: number, bodyWidth: number = BASE_SIZE): number {
  let coverage = 0
  for (const s of argonCatcherShapes(bodyWidth)) {
    if (x < s.x || x > s.x + s.width || y < s.y || y > s.y + s.height) continue
    if (s.radius > 0) {
      // 圆角矩形：只在四角的 radius×radius 小方块里按圆判定。
      const cx = Math.min(Math.max(x, s.x + s.radius), s.x + s.width - s.radius)
      const cy = Math.min(Math.max(y, s.y + s.radius), s.y + s.height - s.radius)
      if ((x - cx) ** 2 + (y - cy) ** 2 > s.radius * s.radius) continue
    }
    coverage = Math.max(coverage, s.alpha)
  }
  return coverage
}
