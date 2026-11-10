// mania 滚动方向（设置项「滚动方向」：Down 默认，Up 上行）的纵向坐标变换。纯函数，不 import Pixi。
// 坐标系：画布逻辑单位，y 向下为正，与 ManiaPlayfieldRenderer.ts 的 yLogical 同一套。
//
// 官方依据（pinned-b11b274d，参照树只读）：
//   - 方向枚举：osu.Game.Rulesets.Mania/UI/ManiaScrollingDirection.cs:10-17（Up = ScrollingDirection.Up，Down = ScrollingDirection.Down）。
//   - 物件位置：osu.Game/Rulesets/UI/Scrolling/ScrollingHitObjectContainer.cs:39 `axisInverted` 只对 Down（与 Right）为真，
//     :103 `axisInverted ? -scrollPosition : scrollPosition`。Up 不取反，未来的物件 Y 为正，即在判定线下方，从底部进入。
//   - 判定线：osu.Game.Rulesets.Mania/UI/Components/HitPositionPaddedContainer.cs:39-41：
//     Up 时 Padding.Top = hitPosition（判定线距顶部 hitPosition），否则 Padding.Bottom = hitPosition（距底部）。
//     键区热区的锚点：osu.Game.Rulesets.Mania/UI/Components/ColumnHitObjectArea.cs:50-53。
//   - 本仓判定线：hitPosition 默认 150（ManiaPlayfieldRenderer.ts 的 STAGE_BOTTOM_MARGIN + HIT_LINE_FROM_BOTTOM = 60 + 90），
//     Down 判定线 y = 768 − 150 = 618，滚动长度 L = 618 − 60 = 558。
//
// 镜像：Up 的判定线 y = 150 = 768 − 618，即关于舞台中线镜像。舞台上下边距都是 60
// （ManiaPlayfieldRenderer.ts 的 STAGE_TOP_MARGIN = STAGE_BOTTOM_MARGIN = 60），所以舞台中线等于画布中线 384，
// 也与官方 Up 的字面语义（距顶部 hitPosition）一致。函数把舞台上下沿作为参数，20j 改几何时镜像轴跟着走。

/** 滚动方向（对应设置项的 Down、Up）。 */
export type ScrollDirection = 'down' | 'up'

/** 舞台上下沿（画布逻辑坐标，y 向下）。镜像轴 = (top + bottom) / 2。 */
export interface StageBand {
  readonly top: number
  readonly bottom: number
}

function mirror(y: number, stage: StageBand): number {
  return stage.top + stage.bottom - y
}

/**
 * 判定线的纵坐标。`downHitLineY` 是 Down 布局下判定线的纵坐标（本仓 = 618）。
 * Up 时取它关于舞台中线的镜像（本仓 = 150，即官方 `Padding.Top = hitPosition` 的结果）。
 */
export function hitLineYFor(direction: ScrollDirection, downHitLineY: number, stage: StageBand): number {
  return direction === 'down' ? downHitLineY : mirror(downHitLineY, stage)
}

/**
 * 物件的纵坐标。
 *
 * - `relative`：物件相对判定线的时间比例，即 `ScrollPositioner.positionAt` 的返回值（scrollAlgorithm.ts:129-133）。
 *   正值 = 还没到判定线，单位是「占多少个 scrollLength」。与 ManiaPlayfieldRenderer.ts 的 `relative` 同一含义。
 * - Down：`y = downHitLineY − relative × L`，与渲染器现有的 `hitLineYLogical − relative × scrollLengthLogical`
 *   （ManiaPlayfieldRenderer.ts:365、:382、:421）逐值相同。长条头尾（:457-458）先把 relative 夹到不小于 0 再代入，
 *   这一步在调用方，本函数不夹。
 * - Up：对 Down 的结果关于舞台中线取镜像，即 `y = hitLineYFor('up') + relative × L`。
 */
export function noteYFor(args: {
  readonly relative: number
  readonly direction: ScrollDirection
  readonly downHitLineY: number
  readonly scrollLength: number
  readonly stage: StageBand
}): number {
  const down = args.downHitLineY - args.relative * args.scrollLength
  return args.direction === 'down' ? down : mirror(down, args.stage)
}

/** 旧版皮肤贴图的部件（翻转符号按部件分开）。 */
export type LegacyFlipPart = 'note' | 'holdBody' | 'holdTail' | 'columnLight' | 'keyArea' | 'judgementLine'

/**
 * 旧版皮肤贴图的纵向缩放符号（Scale.Y 的正负；−1 即翻转）。
 *
 * - note：`LegacyNotePiece.cs:68-78` `OnDirectionChanged`，Up 时 `directionContainer.Scale = (1, −1)`，Down 时 `One`。
 * - holdTail：`LegacyHoldNoteTailPiece.cs:47-53`，先把方向取反再交给基类，所以尾部与音符符号相反：Down 翻转，Up 不翻转。
 * - holdBody：`LegacyBodyPiece.cs:189` `scaleDirection = Down ? 1 : −1`，:197 Stretch 样式 `Scale = (1, scaleDirection)`。
 *   非 Stretch 样式在 :212 还乘 `max(1, 32800 / DrawHeight)`，那是幅度，不在本函数内，符号与 Stretch 相同。
 * - columnLight：`LegacyColumnBackground.cs:66-78`，Up 时容器 `Scale = (1, −1)`，Down 时 `One`。
 * - keyArea：`LegacyKeyArea.cs:76-89`，Up 时 upSprite、downSprite 的 `Scale = (1, −1)`，Down 时 `One`。
 * - judgementLine：`LegacyHitTarget.cs:64-76`，Up 时 directionContainer `Scale = (1, −1)`，Down 时 `One`。
 *   只靠锚点的部件（打击光、长条光、舞台前景）不进这张表：它们的 Scale 恒为正，方向只改锚点。
 */
export function legacyVerticalScaleSign(part: LegacyFlipPart, direction: ScrollDirection): 1 | -1 {
  const up = direction === 'up'
  switch (part) {
    case 'note':
      return up ? -1 : 1
    case 'holdTail':
      return up ? 1 : -1
    case 'holdBody':
      return up ? -1 : 1
    case 'columnLight':
    case 'keyArea':
    case 'judgementLine':
      return up ? -1 : 1
  }
}
