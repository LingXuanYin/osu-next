// 难度详情区随 mod 实时更新——34 号票验收面 2。只吃 `readonly string[]` acronym（与
// `difficulty/registry.ts`/`difficulty/rateMods.ts` 的 `mods` 参数同一个形状）。
//
// **43i（DEBTS D119）：HR / EZ 的标量公式不再在这里独立移植一份。** 22c 关票后公式的唯一出处是
// `src/mods/applyModsToBeatmap.ts` 的 `applyModsToDifficulty`（官方 `IApplicableToDifficulty` 的
// 移植，22d 关票后与官方逐项一致，D118），本模块改为调用它，只保留官方**显示层专属**的那一层：
//   - `Ruleset.GetAdjustedDisplayDifficulty` 的变速换算（osu!/catch 的 AR preempt、osu!/taiko 的
//     OD great 窗口，各 ruleset 的 override 见下）；
//   - mania 把 HR / EZ 乘在**判定窗时长**上再反推 OD（`ManiaRuleset.cs:427-451`）。
// 改动带来的显示值差异（逐项对照过，见报告「D119」一节）：
//   - 所有值现在带官方 float32 语义（`applyModsToDifficulty` 内部 `Math.fround`），此前是纯 double；
//   - mania 的 **CS** 在 EZ 下也减半（官方基类 `ModEasy`；此前这里写「mania 的 CS 永远不改」）；
//   - taiko / mania 的 **AR** 在 EZ 下减半（同上；两者都不展示 AR，显示值不变）。
//
// 公式来源（`../ppy-osu-ref/osu`，`pinned-b11b274d`）：
//   - `osu.Game/Rulesets/Ruleset.cs:412-421` `GetAdjustedDisplayDifficulty` 基类：对每个
//     `IApplicableToDifficulty` mod 施加一次——本仓即 `applyModsToDifficulty`。
//   - `osu.Game.Rulesets.Osu/OsuRuleset.cs:385-399`、`osu.Game.Rulesets.Catch/CatchRuleset.cs:281-292`、
//     `osu.Game.Rulesets.Taiko/TaikoRuleset.cs:283-294`：在基类之上叠加变速换算（osu!/catch 的
//     preempt、osu!/taiko 的 great 窗口）——**catch 从不碰 OD**（`CatchHitObject.CreateHitWindows()
//     => HitWindows.Empty`，纯位置判定，`GetBeatmapAttributesForDisplay` 里根本没有 OD 这一项）。
//   - `osu.Game.Rulesets.Mania/ManiaRuleset.cs:427-451`：mania 的 HR / EZ 乘在 perfect 窗口时长上，
//     再反推回 OD（源文件注释解释了为什么乘窗口与乘 OD 不等价）。
//   - `osu.Game/Beatmaps/IBeatmapDifficultyInfo.cs`：`DifficultyRange`/`InverseDifficultyRange`
//     互为反函数，本模块 `linearDifficultyRange`/`inverseLinearDifficultyRange` 是它们的直接移植。

import type { RulesetId } from '../beatmap/types.ts'
import { clockRateForMods } from '../difficulty/rateMods.ts'
import type { SelectedModSettings } from '../mods/modSettings.ts'
import { applyModsToDifficulty } from '../mods/applyModsToBeatmap.ts'

export interface DifficultyStats {
  cs: number
  ar: number
  od: number
  hp: number
}

function hasAcronym(mods: readonly string[], acronym: string): boolean {
  return mods.includes(acronym)
}

/**
 * 官方 `IBeatmapDifficultyInfo.DifficultyRange(value, min, mid, max)`：以 5 为中点的分段线性映射，
 * `min`/`mid`/`max` 分别是难度 0/5/10 时的值（按**声明位置**而非数值大小排序，见 `difficultyRanges.ts`
 * 里同一份公式的移植对这一点的详细注释——本模块独立移植一份而不是 import 那个文件，因为那个文件属于
 * `src/difficulty/`，本票不允许跨越那条文件所有权边界，即使只是读一个纯函数）。
 */
function linearDifficultyRange(value: number, min: number, mid: number, max: number): number {
  if (value > 5) return mid + (max - mid) * ((value - 5) / 5)
  if (value < 5) return mid + (mid - min) * ((value - 5) / 5)
  return mid
}

/** 官方 `IBeatmapDifficultyInfo.InverseDifficultyRange`：上面那个函数的反函数。 */
function inverseLinearDifficultyRange(mappedValue: number, min: number, mid: number, max: number): number {
  const sameSign = Math.sign(mappedValue - mid) === Math.sign(max - mid)
  return sameSign ? ((mappedValue - mid) / (max - mid)) * 5 + 5 : ((mappedValue - mid) / (mid - min)) * 5 + 5
}

const PREEMPT_MIN = 450
const PREEMPT_MID = 1200
const PREEMPT_MAX = 1800

/** osu!/catch 共用——两个模式的 `HitObject.PREEMPT_{MIN,MID,MAX}` 数值完全相同
 *  （`CatchHitObject.cs`/`OsuHitObject`，见头注释引用）。 */
function applyRateToApproachRate(ar: number, clockRate: number): number {
  const preemptMs = linearDifficultyRange(ar, PREEMPT_MAX, PREEMPT_MID, PREEMPT_MIN) / clockRate
  return inverseLinearDifficultyRange(preemptMs, PREEMPT_MAX, PREEMPT_MID, PREEMPT_MIN)
}

/** great 判定窗（未 floor、未减 0.5 的原始线性值——`odToHitWindows`/`OsuHitWindows.SetDifficulty`
 *  那个 floor-0.5 是**渲染成毫秒整数供玩家读**的版本，官方 `GetAdjustedDisplayDifficulty` 显式
 *  说明这里必须用变速前的原始线性值再除以 rate，floor 要放在最后，否则两次舍入顺序错了会跟官方
 *  显示的 AR/OD 数字不一致——`applyRateToHitWindowDifficulty` 之后如果要再转成"多少毫秒"展示，
 *  才是 floor-0.5 的时机，本模块目前只展示难度值本身，不需要走到那一步）。 */
// ⚠️ **catch 不在这张表里，是刻意的**：官方 `CatchHitObject.CreateHitWindows() => HitWindows.Empty`
// ——catch 是纯位置判定，**根本没有时间判定窗**。相应地 `CatchRuleset.GetAdjustedDisplayDifficulty`
// 只对 AR 做变速换算、从不碰 OD，`GetBeatmapAttributesForDisplay` 产出的属性只有 CS / AR / HP，
// **没有 OD 这一项**。
// 此前这里给 catch 填了与 osu! 相同的 [80,50,20] 并让 OD 走同一条变速换算，等于**凭空造了一个
// 官方不存在的数字**给玩家看（选 catch 难度 + 开 DT/HR 时选歌页会显示一个编出来的 OD）。
const GREAT_WINDOW_RANGE_BY_MODE: Partial<Record<RulesetId, readonly [number, number, number]>> = {
  osu: [80, 50, 20],
  taiko: [50, 35, 20],
}

/** 该模式在选歌页到底展不展示 OD——官方 `GetBeatmapAttributesForDisplay` 里 catch 没有 OD 项。 */
export function modeShowsOverallDifficulty(mode: RulesetId): boolean {
  return mode !== 'catch'
}

function applyRateToHitWindowDifficulty(od: number, clockRate: number, mode: RulesetId): number {
  const range = GREAT_WINDOW_RANGE_BY_MODE[mode]
  if (!range) return od
  const [min, mid, max] = range
  const windowMs = linearDifficultyRange(od, min, mid, max) / clockRate
  return inverseLinearDifficultyRange(windowMs, min, mid, max)
}

/**
 * mania 的 perfect 判定窗范围，`ManiaHitWindows.PERFECT_WINDOW_RANGE`（`ManiaHitWindows.cs:12`：
 * `(22.4, 19.4, 13.9)`）。
 */
const MANIA_PERFECT_WINDOW_RANGE: readonly [number, number, number] = [22.4, 19.4, 13.9]

/** mania 专属的显示换算（官方 `ManiaRuleset.cs:427-451`）：HR / EZ 的 `HIT_WINDOW_DIFFICULTY_MULTIPLIER`
 *  乘在 **perfect 窗口时长**上，再反推回 OD——官方源码原话解释了为什么"乘窗口"与"乘 OD"不等价
 *  （窗口时长作为 OD 的函数不是线性的），stable 在选歌页把这一步做错、当作其它 ruleset 的 OD 缩放。
 *  注意：**官方这里不施加变速 mod**（`ManiaHitWindows.SpeedMultiplier` 的设计目的就是让真实时间里的
 *  判定窗与速率无关），因此本函数只读 HR / EZ，不读 DT/HT/NC/DC（22d 的 D115 那条规则属游玩路径，
 *  显示路径不适用，见 `ManiaRuleset.cs:431` 的注释）。 */
function applyManiaDisplayOd(od: number, mods: readonly string[]): number {
  const perfectWindow = linearDifficultyRange(od, ...MANIA_PERFECT_WINDOW_RANGE)
  const adjusted = hasAcronym(mods, 'HR')
    ? perfectWindow / 1.4
    : hasAcronym(mods, 'EZ')
      ? perfectWindow * 1.4
      : perfectWindow
  return inverseLinearDifficultyRange(adjusted, ...MANIA_PERFECT_WINDOW_RANGE)
}

/**
 * 主入口：给定原始 CS/AR/OD/HP + 所选 mod 列表，算出选歌页详情区应该显示的"有效值"。
 * 顺序固定为「`IApplicableToDifficulty`（HR/EZ 标量） → 该 ruleset 的显示层换算」，与官方
 * `Ruleset.GetAdjustedDisplayDifficulty` → 各 ruleset override 完全一致。
 */
export function applyDifficultyMods(mode: RulesetId, stats: DifficultyStats, mods: readonly string[] = [], settings?: SelectedModSettings): DifficultyStats {
  // 第 ③ 步的单一出处（spec 450）。`DifficultySection` 的另外两个字段（`sliderMultiplier`/
  // `sliderTickRate`）不在本模块的展示面上，原样透传输入值。
  const after = applyModsToDifficulty(mode, { circleSize: stats.cs, approachRate: stats.ar, overallDifficulty: stats.od, hpDrainRate: stats.hp, sliderMultiplier: 0, sliderTickRate: 0 }, mods, settings)
  const scaled: DifficultyStats = { cs: after.circleSize, ar: after.approachRate, od: after.overallDifficulty, hp: after.hpDrainRate }
  const clockRate = clockRateForMods(mods, settings)

  if (mode === 'mania') {
    return { ...scaled, od: applyManiaDisplayOd(scaled.od, mods) }
  }

  // catch 只做 AR 的变速换算（`CatchRuleset.cs:281-292` 只碰 ApproachRate，OD 不在展示面上）。
  const ar = mode === 'osu' || mode === 'catch' ? applyRateToApproachRate(scaled.ar, clockRate) : scaled.ar
  const od = applyRateToHitWindowDifficulty(scaled.od, clockRate, mode)
  return { ...scaled, ar, od }
}
