// mania 时值染色的「部件用哪个时刻查色」：单键、长条头、长条尾各取自己的时刻，长条身不上色。
// 节拍分数与色板在 `../shared/beatDivisorColour.ts`（osu!、catch 的 Synesthesia 共用）；这里只有 mania 的物件形状。
// 作用对象（裁定 6、票面更正 4，`DrawableNote.cs:130`、`HoldNote.cs:37`、`:52`）：单键、长条头、长条尾，长条身不上色。

/** 单键或长条的一个部件。长条身（`holdBody`）不上色。 */
export type NotePart = 'tap' | 'holdHead' | 'holdBody' | 'holdTail'

/** 查色所需的物件时刻：单键只有 `time`；长条有头、尾两个时刻。 */
export type TimedNote =
  | { readonly kind: 'tap'; readonly time: number }
  | { readonly kind: 'hold'; readonly headTime: number; readonly tailTime: number }

/**
 * 部件用哪个时刻查色；`null` 表示不上色。部件与物件类型须一致（单键配 tap，长条的三个部件配 hold）。
 *
 * - tap、holdHead：物件自己的 StartTime（DrawableNote.cs:130；长条头即 headTime）。
 * - holdTail：长条尾的 StartTime 被设为结束时刻（HoldNote.cs:37、:52），所以用 tailTime。
 * - holdBody：DrawableHoldNoteBody 没有染色代码（DrawableHoldNoteBody.cs:8 起），返回 null。
 */
export function beatSnapTimeFor(part: NotePart, note: TimedNote): number | null {
  switch (part) {
    case 'tap':
      return note.kind === 'tap' ? note.time : null
    case 'holdHead':
      return note.kind === 'hold' ? note.headTime : null
    case 'holdTail':
      return note.kind === 'hold' ? note.tailTime : null
    case 'holdBody':
      return null
  }
}
