// 39e 段 1：连击内序号（src/modes/osu/osuComboIndex.ts）。
//
// 照官方 OsuHitObject.UpdateComboInformation（osu.Game.Rulesets.Osu/Objects/OsuHitObject.cs:185-209）的 IndexInCurrentCombo。
// 只算序号，不管颜色；命中圈数字 = 序号 + 1 是渲染层的事（LegacyMainCirclePiece.cs:151）。
// newCombo 用解析器给的值（src/beatmap/parser.ts:692、734 已设好谱面开头与转盘之后的物件）；
// 算法里仍照官方再判一次（OsuHitObject.cs:196），不依赖解析器的设置。

import type { HitObject } from '../../beatmap/types.ts'

export type ComboSequenceObject = { readonly kind: HitObject['kind']; readonly newCombo: boolean }

/** 每个物件的连击内序号，从 0 起。输入按谱面顺序。 */
export function osuIndexInCurrentCombo(objects: readonly ComboSequenceObject[]): number[] {
  const out: number[] = []
  let previous: number | null = null // lastObj?.IndexInCurrentCombo；谱面开头为 null
  let previousIsSpinner = false
  for (const object of objects) {
    const isSpinner = object.kind === 'spinner'
    // int inCurrentCombo = (lastObj?.IndexInCurrentCombo + 1) ?? 0;   （:191）
    let index: number = previous === null ? 0 : previous + 1
    // 转盘不开新连击（:193-196 的 this is not Spinner）；谱面开头与转盘之后的物件开新连击（:196-198）。
    if (!isSpinner && (object.newCombo || previous === null || previousIsSpinner)) index = 0
    out.push(index)
    previous = index
    previousIsSpinner = isSpinner
  }
  return out
}
