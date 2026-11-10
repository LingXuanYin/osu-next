// 太鼓的 Random，以及改咚咔类型时同步改采样的那一步（22k 的 Swap 复用它）。
//
// 官方 `TaikoModRandom.ApplyToBeatmap`（osu.Game.Rulesets.Taiko/Mods/TaikoModRandom.cs:20-32，pinned-b11b274d）：
// `new Random((int)Seed)`，对 `taikoBeatmap.HitObjects` 的每个顶层 `Hit` 调用一次 `rng.Next(2)`，0 为 Centre（咚）、
// 1 为 Rim（咔）；DrumRoll 与 Swell 不抽数（:27-31）。
//
// 官方 `Hit.Type` 的 setter（osu.Game.Rulesets.Taiko/Objects/Hit.cs:23-27）只写 `type.Value`；采样是在值变化时由
// `BindValueChanged`（:36-40）调 `updateSamplesFromType`（:55-71）同步的：改成 Rim 时，若现在没有 rim 采样就追加一份
// `CreateHitSampleInfo(HIT_CLAP)`（:63-64）；改成 Centre 时去掉所有 hitclap 与 hitwhistle（:67-68）。值没变就什么都不做。
// 所以 RD 不只改类型，也改声音（hitclap 是咔的声音）。

import type { HitSample } from '../../beatmap/types.ts'
import type { TaikoHitDef, TaikoHitType, TaikoObjectDef } from './convert.ts'
import { deriveTaikoDrumSample } from './TaikoRuleset.ts'

/** `Hit.getRimSamples()`（Hit.cs:53）：名为 hitclap 或 hitwhistle 的采样。 */
function isRimSample(sample: HitSample): boolean {
  return sample.name === 'hitclap' || sample.name === 'hitwhistle'
}

/**
 * `Hit.CreateHitSampleInfo(HIT_CLAP)`（osu.Game/Rulesets/Objects/HitObject.cs:229-243）：沿用已有的非 normal 采样（否则
 * 沿用 normal 采样）的整组字段，名字换成 hitclap。官方 `LegacyHitSampleInfo.With`（ConvertHitObjectParser.cs:665-668）
 * 连 `IsLayered` 一起带过去，所以直接用 TaikoRuleset.ts 里的 `deriveTaikoDrumSample`（它就是这条规则的本仓实现），
 * 不另起一份字段挑选。
 */
function createClapSample(samples: readonly HitSample[]): HitSample {
  return deriveTaikoDrumSample(samples, 'hitclap')
}

/**
 * `Hit.Type` 的 setter 连同 `updateSamplesFromType` 的效果（Hit.cs:23-27、:55-71）：
 * - 值没变：原样返回（BindValueChanged 只在值真的变化时触发，Hit.cs:36-40）。
 * - 改成 Centre：去掉所有 hitclap 与 hitwhistle（Hit.cs:67-68）。
 * - 改成 Rim：已经有 rim 采样就只改类型；否则追加一份 hitclap（Hit.cs:61-64）。
 * 返回新对象，不改入参。
 */
export function setTaikoHitType(hit: TaikoHitDef, hitType: TaikoHitType): TaikoHitDef {
  if (hit.hitType === hitType) return hit
  if (hitType === 'centre') return { ...hit, hitType, samples: hit.samples.filter((s) => !isRimSample(s)) }
  if (hit.samples.some(isRimSample)) return { ...hit, hitType }
  return { ...hit, hitType, samples: [...hit.samples, createClapSample(hit.samples)] }
}

/**
 * `TaikoModRandom.ApplyToBeatmap`（TaikoModRandom.cs:27-31）：按物件顺序，只对顶层 `Hit` 各抽一次 `next(2)`（0 咚、1 咔）。
 * `rng` 只需要 `next(maxValue)`，`DotNetRandom` 满足它。返回新数组，不改入参。
 */
export function applyTaikoRandom(objects: readonly TaikoObjectDef[], rng: { next(maxValue: number): number }): TaikoObjectDef[] {
  return objects.map((object) => {
    if (object.kind !== 'hit') return object
    return setTaikoHitType(object, rng.next(2) === 0 ? 'centre' : 'rim')
  })
}
