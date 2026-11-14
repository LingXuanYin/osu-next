// 48h：长条头、尾在这一帧的滚动位置（纯函数，不 import Pixi）。内置（Argon）与导入旧版皮肤两条绘制路径共用。
//
// 官方依据（pinned-b11b274d，参照树只读）：`osu.Game.Rulesets.Mania/Objects/Drawables/DrawableHoldNote.cs:255-271`。
// 长条整体按头的时刻滚动，头挂在 sizingContainer 靠判定线的一端，身子与尾被它遮罩：
//   - 开始时刻之前：`sizingContainer.Height = 1`，头在自己的滚动位置；提前命中的也一样（`:261-262` 注释：照 stable，到开始时刻才停）。
//   - 开始之后，`Head.IsHit && !Result.DroppedHoldAfter(StartTime) && DrawHeight > 0`（`:263`）：`Height = 1 − yOffset / DrawHeight`，
//     头停在判定线，身子从判定线起截短。
//   - 条件不成立时 Height 保持上一次的值：头没命中就一直是 1（头、身、尾一起越过判定线）；开始之后松过手（之后再按住也算，
//     `HoldNoteJudgementResult.DroppedHoldAfter` 只问有没有）就冻结在松手那一刻，头连同剩下的身子从判定线起随长条继续滚
//     （`DrawableHoldNoteHead.cs:56-64`，`:60` 注释：命中时停在判定线，松手后滚过判定线）。
// 冻结的是截掉的比例（Height 是相对长条长度的比例），所以这里按比例算：头 = 头的滚动位置 + 截掉的比例 × 长条长度。
// 长度不变时它就是「头的滚动位置 − 松手那一刻头的滚动位置」，即从松手时刻起按滚动速度走过的距离。
//
// 尾不画到头的另一侧：官方的尾经代理画在同一个遮罩里（`:121-125`），遮罩的下沿跟着头走，越过头的部分被遮掉；
// 本仓的尾是一张精灵，取 max(尾, 头)，钉住时与改动前一样停在判定线上。

import type { ScrollPositioner } from './scrollAlgorithm.ts'

export interface HoldNoteSpanArgs {
  /** 滚动定位（`ScrollPositioner.positionAt`：物件时刻在某个游玩时刻的相对位置，> 0 = 还没到判定线）。 */
  readonly positioner: Pick<ScrollPositioner, 'positionAt'>
  /** 头（= 长条的开始时刻）与尾的时刻。 */
  readonly headTimeMs: number
  readonly tailTimeMs: number
  readonly nowMs: number
  /** 头已判且是命中（官方 `Head.IsHit`）。 */
  readonly headHit: boolean
  /** 开始时刻之后第一次结束按住的时刻（官方 `Result.DroppedHoldAfter(StartTime)` 开始为真的那一刻，`ManiaHoldState.droppedHoldAtMs`）；没有为 `null`。 */
  readonly droppedAtMs: number | null
}

/** 头、尾此刻的相对位置（与 `positionAt` 同一单位，> 0 = 还没到判定线）；身子铺在两者之间。 */
export interface HoldNoteSpan {
  readonly head: number
  readonly tail: number
}

export function holdNoteSpan(args: HoldNoteSpanArgs): HoldNoteSpan {
  const { positioner, headTimeMs, tailTimeMs, nowMs } = args
  const head = positioner.positionAt(headTimeMs, nowMs)
  const tail = positioner.positionAt(tailTimeMs, nowMs)
  if (nowMs < headTimeMs || !args.headHit) return { head, tail }
  const length = tail - head
  if (!(length > 0)) return { head, tail }
  const dropped = args.droppedAtMs !== null && args.droppedAtMs <= nowMs
  // 截掉的比例：钉住时是此刻越过判定线的那一截；松过手是松手那一刻的那一截（同一个定位器求那一刻的位置）。
  let cut: number
  if (!dropped) {
    cut = -head / length
  } else {
    const at = args.droppedAtMs as number
    const headAtDrop = positioner.positionAt(headTimeMs, at)
    const lengthAtDrop = positioner.positionAt(tailTimeMs, at) - headAtDrop
    cut = lengthAtDrop > 0 ? -headAtDrop / lengthAtDrop : 0
  }
  const shownHead = head + cut * length
  return { head: shownHead, tail: Math.max(tail, shownHead) }
}
