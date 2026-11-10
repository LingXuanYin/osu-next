// 太鼓的 Swap（SW，22k）。
//
// 官方 `TaikoModSwap.ApplyToBeatmap`（osu.Game.Rulesets.Taiko/Mods/TaikoModSwap.cs:26-35，pinned-b11b274d）：对每个顶层 `Hit`，
// `hit.Type = hit.Type == Centre ? Rim : Centre`；鼓卷与摇铃不动。它是 `IApplicableToBeatmap`，排在转谱、默认值与后处理之后
// （`WorkingBeatmap.cs:345-349`，P9），和 RD 同相位，两者互斥（`TaikoModSwap.cs:23`、`TaikoModRandom.cs:18`）。
//
// `Hit.Type` 的 setter 会同步采样（Hit.cs:36-47、:55-71）：咚→咔追加 hitclap，咔→咚去掉 hitclap 与 hitwhistle。这一步已经在 22f 的
// `setTaikoHitType` 里（RD 也用它），SW 直接复用，不另写一份。大音符只看 hitfinish（TaikoStrongableHitObject.cs:66），不受影响。

import type { TaikoObjectDef } from './convert.ts'
import { setTaikoHitType } from './taikoRandom.ts'

/** 每个顶层 Hit 的咚咔互换，采样跟着改。返回新数组，不改入参。 */
export function applyTaikoSwap(objects: readonly TaikoObjectDef[]): TaikoObjectDef[] {
  return objects.map((object) => (object.kind === 'hit' ? setTaikoHitType(object, object.hitType === 'centre' ? 'rim' : 'centre') : object))
}
