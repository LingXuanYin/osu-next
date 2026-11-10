// 39e 段 2：连击信息（连击内序号、连击序号、含偏移的连击序号）。osu 与 catch 共用同一个函数。
//
// 照官方 OsuHitObject.UpdateComboInformation（osu.Game.Rulesets.Osu/Objects/OsuHitObject.cs:185-209）；
// CatchHitObject.UpdateComboInformation（osu.Game.Rulesets.Catch/Objects/CatchHitObject.cs:158-182）逐字相同，
// 只是把 Spinner 换成 BananaShower。两处注释都写明「这段算法 osu 与 catch 共用，改一处要改另一处」。
// 本仓的 'spinner' 在 catch 里就是香蕉雨（convert.ts 的 convertSpinner），所以一个函数覆盖两个模式。
//
// 约定（与官方数值一致，不做 0 起的换算）：
//   - 第一个新连击的 ComboIndex 是 1，不是 0（官方 :189、:200 `index++`）。官方内置皮肤的连击色表为此特意错位，
//     ArgonSkin.cs:53-54 的注释写着「this starts from index 1, not 0」。
//   - ComboIndexWithOffsets 每次新连击加 ComboOffset + 1（:201）。谱面第一个物件同样要加（lastObj == null 也走这个分支）。
//   - 转盘 / 香蕉雨永不开新连击，即使带着新连击位（:196 `this is not Spinner`）；它们之后的第一个物件强制新连击（:196 `lastObj is Spinner`）。
//
// 独立出处的测试向量：LegacyBeatmapDecoderTest.cs:455-476、:1191-1230（ppy 自己的 hitobject-combo-offset.osu、spinner-between-objects.osu）。

import type { HitObject } from './types.ts'

export type ComboSequenceObject = Pick<HitObject, 'kind' | 'newCombo' | 'comboColourSkip'>

export interface ComboInformation {
  /** 官方 IndexInCurrentCombo，从 0 起。命中圈数字是它加 1（LegacyMainCirclePiece.cs:151、ArgonMainCirclePiece）。 */
  readonly indexInCurrentCombo: number
  /** 官方 ComboIndex：每开一次新连击加 1，第一个连击是 1。内置皮肤与 .osk 导入皮肤的连击色按它取（IHasComboInformation.cs:70）。 */
  readonly comboIndex: number
  /** 官方 ComboIndexWithOffsets：开新连击时加 ComboOffset + 1。谱面自带连击色按它取（LegacyBeatmapSkin.cs:89-90）。 */
  readonly comboIndexWithOffsets: number
}

/** 逐物件的连击信息。输入按谱面顺序（含转盘 / 香蕉雨）。 */
export function computeComboInformation(objects: readonly ComboSequenceObject[]): ComboInformation[] {
  const out: ComboInformation[] = []
  let last: ComboInformation | null = null
  let lastIsSpinner = false
  for (const object of objects) {
    const isSpinner = object.kind === 'spinner'
    let comboIndex = last?.comboIndex ?? 0 // :189
    let comboIndexWithOffsets = last?.comboIndexWithOffsets ?? 0 // :190
    let indexInCurrentCombo = last === null ? 0 : last.indexInCurrentCombo + 1 // :191
    if (!isSpinner && (object.newCombo || last === null || lastIsSpinner)) {
      // :196-202
      indexInCurrentCombo = 0
      comboIndex++
      comboIndexWithOffsets += object.comboColourSkip + 1
    }
    const info: ComboInformation = { indexInCurrentCombo, comboIndex, comboIndexWithOffsets }
    out.push(info)
    last = info
    lastIsSpinner = isSpinner
  }
  return out
}
